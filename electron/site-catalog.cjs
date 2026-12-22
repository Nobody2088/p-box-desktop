'use strict'

/**
 * PBox 桌面端 · 站点连通目录（SiteCatalog）
 *
 * 数据 = 代码内置的 3 个分组 + 24 个站点（只读，不可改删） + 用户自定义分组/站点。
 * 自定义数据持久化到 `desktop-data/tool-sites.json`：
 *   - 仅保存自定义分组/站点；内置项永远来自代码；
 *   - 文件缺失或损坏 → 回退为空自定义并继续（不阻塞启动/元数据读取）；
 *   - 写入使用同目录临时文件 + rename 原子替换，权限 0600；
 *   - 所有写操作串行执行（避免并发 CRUD 相互覆盖）。
 *
 * 面向 API 的错误统一为 SiteCatalogError（带 HTTP status + 中文 message），
 * engine 通过 _runTool/_toolHttpError 转成 HttpError 并输出 {code,message,error}。
 */

const crypto = require('node:crypto')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const net = require('node:net')
const path = require('node:path')

const CATALOG_VERSION = 1
const DEFAULT_PORT = 443
const DEFAULT_GROUP_ICON = 'globe-2'
const MAX_GROUP_NAME = 24
const MAX_GROUP_HINT = 60
const MAX_SITE_NAME = 30
const MAX_DOMAIN_LENGTH = 253
const MAX_RAW_DOMAIN_LENGTH = 2048
const MAX_LOGO_LENGTH = 300_000
const MAX_DOMAIN_INPUT_PREVIEW = 80

// 与 src/art.tsx 的 ICON_PATHS 键保持一致（109 个现有图标；勿使用不存在的图标名）。
const GROUP_ICONS = Object.freeze([
  'power',
  'layout-dashboard',
  'panels-top-left',
  'panel-left',
  'house',
  'globe',
  'monitor',
  'cloud',
  'cloud-upload',
  'check',
  'chevron-down',
  'chevron-right',
  'arrow-up-right',
  'arrow-down-left',
  'arrow-left',
  'arrow-up',
  'arrow-down',
  'cable',
  'server',
  'settings',
  'sliders-horizontal',
  'route',
  'list-filter',
  'activity',
  'radio',
  'chart-no-axes-combined',
  'chart-line',
  'file-text',
  'circle-help',
  'circle-plus',
  'square',
  'square-stack',
  'ellipsis',
  'minus',
  'x',
  'search',
  'star',
  'refresh-cw',
  'zap',
  'network',
  'menu',
  'shuffle',
  'shield',
  'shield-check',
  'clock-3',
  'map-pin',
  'book-open',
  'circle-user-round',
  'log-out',
  'gauge',
  'circle-stop',
  'wifi',
  'signal',
  'bell',
  'circle-dot',
  'circle-check',
  'plus',
  'link',
  'rotate-cw',
  'maximize-2',
  'minimize-2',
  'laptop',
  'audio-lines',
  'command',
  'orbit',
  'compass',
  'layers',
  'chart-spline',
  'radar',
  'tags',
  'funnel',
  'circle-power',
  'home',
  'sliders',
  'palette',
  'circle',
  'chevron-left',
  'external-link',
  'terminal',
  'download',
  'upload',
  'trash-2',
  'edit-3',
  'play',
  'pause',
  'arrow-right',
  'info',
  'folder',
  'cpu',
  'hard-drive',
  'clock',
  'list',
  'key',
  'eye',
  'eye-off',
  'copy',
  'rotate-ccw',
  'dns',
  'radio-tower',
  'bot',
  'globe-2',
  'grid-2x2',
  'link-2',
  'circle-alert',
  'brain',
  'users',
  'gamepad-2',
  'layout-grid',
  'apple',
])
const GROUP_ICON_SET = new Set(GROUP_ICONS)

// ---------------------------------------------------------------------------
// 内置分组 / 站点（只读）
// ---------------------------------------------------------------------------

const BUILTIN_GROUP_DEFS = [
  { id: 'international', label: '国际站点', hint: '常用海外服务与网站', icon: 'globe-2' },
  { id: 'ai', label: 'AI 服务', hint: 'AI 接口与对话服务', icon: 'brain' },
  { id: 'china', label: '国内站点', hint: '国内常用站点与云服务', icon: 'home' },
]

const BUILTIN_GROUPS = Object.freeze(
  BUILTIN_GROUP_DEFS.map((group) => Object.freeze({ ...group, custom: false })),
)
const BUILTIN_GROUP_IDS = new Set(BUILTIN_GROUPS.map((group) => group.id))

const SITE = (id, name, domain, category) => Object.freeze({ id, name, domain, port: DEFAULT_PORT, category })

// 顺序保持：10 国际 / 5 AI / 9 国内（与 Web 端 sitecheck 预置列表一致）。
const BUILTIN_SITE_DEFS = Object.freeze([
  // 国际站点（10）
  SITE('google', 'Google', 'www.google.com', 'international'),
  SITE('youtube', 'YouTube', 'www.youtube.com', 'international'),
  SITE('github', 'GitHub', 'github.com', 'international'),
  SITE('twitter', 'X (Twitter)', 'x.com', 'international'),
  SITE('facebook', 'Facebook', 'www.facebook.com', 'international'),
  SITE('instagram', 'Instagram', 'www.instagram.com', 'international'),
  SITE('telegram', 'Telegram', 'web.telegram.org', 'international'),
  SITE('discord', 'Discord', 'discord.com', 'international'),
  SITE('netflix', 'Netflix', 'www.netflix.com', 'international'),
  SITE('spotify', 'Spotify', 'www.spotify.com', 'international'),
  // AI 站点（5）
  SITE('chatgpt', 'ChatGPT', 'chat.openai.com', 'ai'),
  SITE('claude', 'Claude', 'claude.ai', 'ai'),
  SITE('gemini', 'Gemini', 'gemini.google.com', 'ai'),
  SITE('perplexity', 'Perplexity', 'www.perplexity.ai', 'ai'),
  SITE('coze', 'Coze', 'www.coze.com', 'ai'),
  // 国内站点（9）
  SITE('baidu', '百度', 'www.baidu.com', 'china'),
  SITE('taobao', '淘宝', 'www.taobao.com', 'china'),
  SITE('jd', '京东', 'www.jd.com', 'china'),
  SITE('bilibili', '哔哩哔哩', 'www.bilibili.com', 'china'),
  SITE('weibo', '微博', 'weibo.com', 'china'),
  SITE('zhihu', '知乎', 'www.zhihu.com', 'china'),
  SITE('douyin', '抖音', 'www.douyin.com', 'china'),
  SITE('qq', '腾讯QQ', 'www.qq.com', 'china'),
  SITE('wechat', '微信', 'weixin.qq.com', 'china'),
])

// 内置站点输出对象：除原字段外带 `logo: 'builtin:<id>'` 与 `custom: false`。
const BUILTIN_SITES = Object.freeze(
  BUILTIN_SITE_DEFS.map((site) => Object.freeze({ ...site, logo: `builtin:${site.id}`, custom: false })),
)
const BUILTIN_SITE_IDS = new Set(BUILTIN_SITES.map((site) => site.id))

// ---------------------------------------------------------------------------
// 错误
// ---------------------------------------------------------------------------

class SiteCatalogError extends Error {
  constructor(status, message) {
    super(message)
    this.name = 'SiteCatalogError'
    this.status = Number.isInteger(status) ? status : 500
  }
}

// ---------------------------------------------------------------------------
// 校验 / 规范化辅助
// ---------------------------------------------------------------------------

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function hasControlChars(value) {
  return /[\u0000-\u001f\u007f]/.test(value)
}

/** 统计字符数（按 Unicode 码点，中文/emoji 各算 1 个字符）。 */
function charLength(value) {
  return Array.from(value).length
}

function normalizeGroupName(value) {
  if (typeof value !== 'string') throw new SiteCatalogError(400, '请输入分组名称')
  const name = value.trim()
  if (!name) throw new SiteCatalogError(400, '请输入分组名称')
  if (hasControlChars(name)) throw new SiteCatalogError(400, '分组名称不能包含控制字符')
  if (charLength(name) > MAX_GROUP_NAME) throw new SiteCatalogError(400, `分组名称不能超过 ${MAX_GROUP_NAME} 个字符`)
  return name
}

function normalizeGroupHint(value) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new SiteCatalogError(400, '分组说明格式无效')
  const hint = value.trim()
  if (hasControlChars(hint)) throw new SiteCatalogError(400, '分组说明不能包含控制字符')
  if (charLength(hint) > MAX_GROUP_HINT) throw new SiteCatalogError(400, `分组说明不能超过 ${MAX_GROUP_HINT} 个字符`)
  return hint
}

function normalizeGroupIcon(value) {
  if (value === undefined || value === null || value === '') return DEFAULT_GROUP_ICON
  if (typeof value !== 'string') throw new SiteCatalogError(400, '分组图标无效')
  const icon = value.trim()
  if (!icon) return DEFAULT_GROUP_ICON
  if (!GROUP_ICON_SET.has(icon)) throw new SiteCatalogError(400, `分组图标无效：${icon.slice(0, 40)}`)
  return icon
}

function normalizeSiteName(value) {
  if (typeof value !== 'string') throw new SiteCatalogError(400, '请输入站点名称')
  const name = value.trim()
  if (!name) throw new SiteCatalogError(400, '请输入站点名称')
  if (hasControlChars(name)) throw new SiteCatalogError(400, '站点名称不能包含控制字符')
  if (charLength(name) > MAX_SITE_NAME) throw new SiteCatalogError(400, `站点名称不能超过 ${MAX_SITE_NAME} 个字符`)
  return name
}

/** 端口：undefined/null/'' → fallback；其余必须是 1–65535 的整数（接受纯数字字符串）。 */
function normalizePort(value, fallback = DEFAULT_PORT) {
  if (value === undefined || value === null || value === '') return fallback
  let n
  if (typeof value === 'number') n = value
  else if (typeof value === 'string' && /^\s*\d+\s*$/.test(value)) n = Number(value)
  else n = NaN
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new SiteCatalogError(400, '端口必须是 1–65535 之间的整数')
  }
  return n
}

/** 从用户输入中粗略取出未规范化前的 host 部分（用于拒绝 127.1 / 123.456 等 IPv4 简写）。 */
function extractRawHost(input) {
  let rest = input
  const scheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.exec(rest)
  if (scheme) rest = rest.slice(scheme[0].length)
  else if (rest.startsWith('//')) rest = rest.slice(2)
  rest = rest.split(/[/?#]/, 1)[0]
  const at = rest.lastIndexOf('@')
  if (at >= 0) rest = rest.slice(at + 1)
  if (rest.startsWith('[')) {
    const end = rest.indexOf(']')
    if (end > 0) return rest.slice(1, end).toLowerCase()
    return rest.toLowerCase()
  }
  const colon = rest.lastIndexOf(':')
  if (colon >= 0 && /^\d*$/.test(rest.slice(colon + 1))) rest = rest.slice(0, colon)
  return rest.toLowerCase().replace(/\.+$/, '')
}

/**
 * 域名/IP 规范化：允许粘贴完整 URL、带协议/路径/端口、大小写混合、末尾点、IDN；
 * 仅保留 host（小写；IPv6 去掉方括号），端口由独立字段 `port` 决定（默认 443）。
 * 校验：域名标签规则 / IPv4 / IPv6；拒绝空、空白、超长、非法字符、带凭据的 URL。
 */
function normalizeDomain(raw) {
  if (typeof raw !== 'string') throw new SiteCatalogError(400, '请输入站点域名或 IP 地址')
  const input = raw.trim()
  if (!input) throw new SiteCatalogError(400, '请输入站点域名或 IP 地址')
  if (input.length > MAX_RAW_DOMAIN_LENGTH) {
    throw new SiteCatalogError(400, `站点域名过长（最多 ${MAX_DOMAIN_LENGTH} 个字符）`)
  }
  if (/\s/.test(input)) throw new SiteCatalogError(400, '站点域名不能包含空格')
  if (hasControlChars(input)) throw new SiteCatalogError(400, '站点域名不能包含控制字符')

  // 已规范化的裸 IPv6（如持久化后重新加载 / 直接编辑保存的 ::1）直接接受。
  if (net.isIP(input) === 6) return input.toLowerCase()

  let candidate = input
  if (candidate.startsWith('//')) candidate = `http:${candidate}`
  else if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) candidate = `http://${candidate}`

  let parsed
  try {
    parsed = new URL(candidate)
  } catch {
    throw new SiteCatalogError(400, `站点域名格式无效：${input.slice(0, MAX_DOMAIN_INPUT_PREVIEW)}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SiteCatalogError(400, '站点域名仅支持域名、IPv4 或 http(s) 地址')
  }
  if (parsed.username || parsed.password) {
    throw new SiteCatalogError(400, '站点域名不能包含用户名或密码')
  }

  let host = parsed.hostname || ''
  if (!host) throw new SiteCatalogError(400, '请输入站点域名或 IP 地址')

  // IPv6 字面量（URL.hostname 形如 "[::1]"）：存储为不带方括号的地址。
  if (host.startsWith('[') && host.endsWith(']')) {
    const inner = host.slice(1, -1).toLowerCase()
    if (net.isIP(inner) === 6) return inner
    throw new SiteCatalogError(400, 'IPv6 地址格式无效')
  }

  host = host.toLowerCase().replace(/\.+$/, '')
  if (!host) throw new SiteCatalogError(400, '请输入站点域名或 IP 地址')
  if (host.length > MAX_DOMAIN_LENGTH) {
    throw new SiteCatalogError(400, `站点域名过长（最多 ${MAX_DOMAIN_LENGTH} 个字符）`)
  }
  const ipVersion = net.isIP(host)
  if (ipVersion === 4) {
    // WHATWG URL 会把 123.456 / 127.1 / 0x7f.1 等简写规范成另一个 IPv4；
    // 仅接受与用户书写的点分十进制完全一致的 IPv4，避免意外指向其它地址。
    if (extractRawHost(input) !== host) {
      throw new SiteCatalogError(400, `IPv4 地址格式无效：${input.slice(0, MAX_DOMAIN_INPUT_PREVIEW)}`)
    }
    return host
  }
  if (ipVersion === 6) return host
  // 纯数字/点号但不是合法 IPv4（如 999.1.1.1、123.456）→ 拒绝。
  if (/^[\d.]+$/.test(host)) throw new SiteCatalogError(400, `IPv4 地址格式无效：${host}`)

  const labels = host.split('.')
  if (!labels.length || labels.length > 127) {
    throw new SiteCatalogError(400, `站点域名格式无效：${input.slice(0, MAX_DOMAIN_INPUT_PREVIEW)}`)
  }
  for (const label of labels) {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) {
      throw new SiteCatalogError(400, `站点域名格式无效：${input.slice(0, MAX_DOMAIN_INPUT_PREVIEW)}`)
    }
  }
  return host
}

/**
 * Logo 取值：
 *   ''                                   → 无 logo（前端显示首字母 monogram）
 *   'builtin:<id>'                       → 24 个内置官方 logo 之一
 *   'data:image/(png|jpeg|webp);base64,…' → 自定义上传（总长 ≤ 300 000 字符）
 */
function normalizeLogo(value) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new SiteCatalogError(400, 'Logo 格式无效，仅支持内置 Logo 或 PNG/JPG/WebP 图片')
  const logo = value.trim()
  if (!logo) return ''
  if (logo.length > MAX_LOGO_LENGTH) {
    throw new SiteCatalogError(400, `Logo 数据过大（最多 ${MAX_LOGO_LENGTH} 个字符）`)
  }
  if (logo.startsWith('builtin:')) {
    const key = logo.slice('builtin:'.length)
    if (!BUILTIN_SITE_IDS.has(key)) {
      throw new SiteCatalogError(400, `内置 Logo 无效：${logo.slice(0, 48)}`)
    }
    return logo
  }
  if (logo.startsWith('data:image/')) {
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(logo)
    if (!match) {
      throw new SiteCatalogError(400, 'Logo 数据无效，仅支持 PNG、JPG、WebP 的 Base64 图片')
    }
    return logo
  }
  throw new SiteCatalogError(400, 'Logo 格式无效，仅支持内置 Logo 或 PNG/JPG/WebP 图片')
}

function normalizeGroupId(value, state) {
  if (typeof value !== 'string' || !value.trim()) throw new SiteCatalogError(400, '请选择所属分组')
  const groupId = value.trim()
  if (!BUILTIN_GROUP_IDS.has(groupId) && !state.groups.some((group) => group.id === groupId)) {
    throw new SiteCatalogError(400, `所属分组不存在：${groupId.slice(0, 40)}`)
  }
  return groupId
}

function validateGroupInput(input, partial) {
  if (!isPlainObject(input)) throw new SiteCatalogError(400, '请求参数格式无效')
  const out = {}
  if (!partial || input.name !== undefined) out.name = normalizeGroupName(input.name)
  if (input.hint !== undefined) out.hint = normalizeGroupHint(input.hint)
  if (input.icon !== undefined) out.icon = normalizeGroupIcon(input.icon)
  if (partial) {
    if (out.name === undefined && out.hint === undefined && out.icon === undefined) {
      throw new SiteCatalogError(400, '请提供要修改的分组信息')
    }
  } else {
    if (out.hint === undefined) out.hint = ''
    if (out.icon === undefined) out.icon = DEFAULT_GROUP_ICON
  }
  return out
}

function groupNameTaken(state, name, excludeId) {
  const needle = name.toLowerCase()
  if (BUILTIN_GROUPS.some((group) => group.label.toLowerCase() === needle)) return true
  return state.groups.some((group) => group.id !== excludeId && group.label.toLowerCase() === needle)
}

function siteNameTaken(state, name, excludeId) {
  const needle = name.toLowerCase()
  if (BUILTIN_SITES.some((site) => site.name.toLowerCase() === needle)) return true
  return state.sites.some((site) => site.id !== excludeId && site.name.toLowerCase() === needle)
}

function randomBase36(length) {
  const alphabet = '0123456789abcdefghijklmnopqrstuvwxyz'
  const bytes = crypto.randomBytes(length)
  let out = ''
  for (let i = 0; i < length; i += 1) out += alphabet[bytes[i] % 36]
  return out
}

/** 生成 `site-<base36>` / `sg-<base36>` 形式的唯一 ID。 */
function makeId(prefix, taken) {
  for (let attempt = 0; attempt < 32; attempt += 1) {
    const id = `${prefix}-${Date.now().toString(36)}${randomBase36(3)}`
    if (!taken.has(id)) return id
  }
  throw new SiteCatalogError(500, '无法生成唯一 ID，请稍后重试')
}

// ---------------------------------------------------------------------------
// 持久化文件清洗（损坏数据不阻断启动）
// ---------------------------------------------------------------------------

function sanitizePersisted(data) {
  const groups = []
  const sites = []
  if (!isPlainObject(data)) return { groups, sites }

  const groupIds = new Set(BUILTIN_GROUP_IDS)
  const groupNames = new Set(BUILTIN_GROUPS.map((group) => group.label.toLowerCase()))
  const rawGroups = Array.isArray(data.groups) ? data.groups : []
  for (const item of rawGroups) {
    if (!isPlainObject(item)) continue
    const id = typeof item.id === 'string' ? item.id.trim() : ''
    if (!/^sg-[a-z0-9]+$/.test(id) || groupIds.has(id)) continue
    if (typeof item.label !== 'string') continue
    const label = item.label.trim()
    if (!label || charLength(label) > MAX_GROUP_NAME || hasControlChars(label)) continue
    if (groupNames.has(label.toLowerCase())) continue
    let hint = ''
    if (typeof item.hint === 'string' && !hasControlChars(item.hint)) {
      hint = Array.from(item.hint.trim()).slice(0, MAX_GROUP_HINT).join('')
    }
    let icon = DEFAULT_GROUP_ICON
    if (typeof item.icon === 'string' && GROUP_ICON_SET.has(item.icon.trim())) icon = item.icon.trim()
    groupIds.add(id)
    groupNames.add(label.toLowerCase())
    groups.push({ id, label, hint, icon, custom: true })
  }

  const siteIds = new Set(BUILTIN_SITE_IDS)
  const siteNames = new Set(BUILTIN_SITES.map((site) => site.name.toLowerCase()))
  const rawSites = Array.isArray(data.sites) ? data.sites : []
  for (const item of rawSites) {
    if (!isPlainObject(item)) continue
    const id = typeof item.id === 'string' ? item.id.trim() : ''
    if (!/^site-[a-z0-9]+$/.test(id) || siteIds.has(id)) continue
    if (typeof item.name !== 'string') continue
    const name = item.name.trim()
    if (!name || charLength(name) > MAX_SITE_NAME || hasControlChars(name)) continue
    if (siteNames.has(name.toLowerCase())) continue
    let domain
    try {
      domain = normalizeDomain(item.domain)
    } catch {
      continue
    }
    let port = DEFAULT_PORT
    try {
      port = normalizePort(item.port, DEFAULT_PORT)
    } catch {
      continue
    }
    const category = typeof item.category === 'string' ? item.category.trim() : ''
    if (!groupIds.has(category)) continue
    let logo = ''
    try {
      logo = normalizeLogo(item.logo)
    } catch {
      logo = ''
    }
    siteIds.add(id)
    siteNames.add(name.toLowerCase())
    sites.push({ id, name, domain, port, category, logo, custom: true })
  }

  return { groups, sites }
}

// ---------------------------------------------------------------------------
// SiteCatalog
// ---------------------------------------------------------------------------

class SiteCatalog {
  /**
   * @param {string | { file?: string, filePath?: string, catalogFile?: string, dataDir?: string, log?: (message: string) => void }} [opts]
   */
  constructor(opts = {}) {
    const options = isPlainObject(opts) ? opts : {}
    const direct =
      typeof opts === 'string' && opts
        ? opts
        : typeof options.file === 'string' && options.file
          ? options.file
          : typeof options.filePath === 'string' && options.filePath
            ? options.filePath
            : typeof options.catalogFile === 'string' && options.catalogFile
              ? options.catalogFile
              : typeof options.dataDir === 'string' && options.dataDir
                ? path.join(options.dataDir, 'tool-sites.json')
                : null
    this.file = direct
    this.log = typeof options.log === 'function' ? options.log : null
    this._queue = Promise.resolve()
    // 仅自定义项：{ groups: [...], sites: [...] }
    this._state = { groups: [], sites: [] }
    this._loadFromDiskSync()
  }

  /** 兼容 engine 的 async 初始化风格；加载已在构造时同步完成。 */
  async init() {
    return this
  }

  _log(message) {
    if (!this.log) return
    try {
      this.log(`[site-catalog] ${message}`)
    } catch {
      /* ignore logging failures */
    }
  }

  _loadFromDiskSync() {
    this._state = { groups: [], sites: [] }
    if (!this.file) return
    let raw
    try {
      raw = fs.readFileSync(this.file, 'utf8')
    } catch (err) {
      if (!err || err.code !== 'ENOENT') {
        this._log(`读取站点目录失败，已回退为空自定义：${(err && err.message) || err}`)
      }
      return
    }
    let data
    try {
      data = JSON.parse(raw)
    } catch (err) {
      this._log(`站点目录文件损坏，已回退为空自定义：${(err && err.message) || err}`)
      return
    }
    if (!isPlainObject(data)) {
      this._log('站点目录文件结构无效，已回退为空自定义')
      return
    }
    try {
      this._state = sanitizePersisted(data)
    } catch (err) {
      this._log(`站点目录文件清洗失败，已回退为空自定义：${(err && err.message) || err}`)
      this._state = { groups: [], sites: [] }
    }
  }

  _merged() {
    const groups = BUILTIN_GROUPS.map((group) => ({ ...group }))
    for (const group of this._state.groups) groups.push({ ...group })
    const sites = BUILTIN_SITES.map((site) => ({ ...site }))
    for (const site of this._state.sites) sites.push({ ...site })
    return { groups, sites }
  }

  /** 完整合并目录（内置 + 自定义，均为副本）。 */
  getCatalog() {
    return this._merged()
  }

  /** 兼容别名。 */
  snapshot() {
    return this._merged()
  }

  listSites() {
    return this._merged().sites
  }

  listGroups() {
    return this._merged().groups
  }

  _enqueue(task) {
    const run = this._queue.then(task)
    this._queue = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  async _persist(state) {
    if (!this.file) return
    const payload = {
      version: CATALOG_VERSION,
      updatedAt: new Date().toISOString(),
      groups: state.groups.map((group) => ({ ...group })),
      sites: state.sites.map((site) => ({ ...site })),
    }
    const text = `${JSON.stringify(payload, null, 2)}\n`
    const dir = path.dirname(this.file)
    const tmp = `${this.file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
    try {
      await fsp.mkdir(dir, { recursive: true })
      await fsp.writeFile(tmp, text, { encoding: 'utf8', mode: 0o600 })
      try {
        await fsp.chmod(tmp, 0o600)
      } catch {
        /* best-effort: mode option already requested 0600 */
      }
      await fsp.rename(tmp, this.file)
      try {
        await fsp.chmod(this.file, 0o600)
      } catch {
        /* best-effort */
      }
    } catch (err) {
      try {
        await fsp.unlink(tmp)
      } catch {
        /* ignore cleanup failure */
      }
      throw new SiteCatalogError(500, `保存站点配置失败：${(err && err.message) || err}`)
    }
  }

  // ---- 分组 CRUD -----------------------------------------------------------

  async createGroup(input) {
    return this._enqueue(async () => {
      const patch = validateGroupInput(input, false)
      const current = this._state
      if (groupNameTaken(current, patch.name, null)) {
        throw new SiteCatalogError(409, `分组名称已存在：${patch.name}`)
      }
      const taken = new Set([...BUILTIN_GROUP_IDS, ...current.groups.map((group) => group.id)])
      const id = makeId('sg', taken)
      const group = { id, label: patch.name, hint: patch.hint, icon: patch.icon, custom: true }
      const next = { groups: [...current.groups, group], sites: current.sites }
      await this._persist(next)
      this._state = next
      return this.getCatalog()
    })
  }

  async updateGroup(id, input) {
    return this._enqueue(async () => {
      const groupId = typeof id === 'string' ? id.trim() : ''
      if (BUILTIN_GROUP_IDS.has(groupId)) throw new SiteCatalogError(409, '内置分组不可修改')
      const current = this._state
      const index = current.groups.findIndex((group) => group.id === groupId)
      if (index < 0) throw new SiteCatalogError(404, `分组不存在：${groupId.slice(0, 60)}`)
      const patch = validateGroupInput(input, true)
      if (patch.name !== undefined && groupNameTaken(current, patch.name, groupId)) {
        throw new SiteCatalogError(409, `分组名称已存在：${patch.name}`)
      }
      const existing = current.groups[index]
      const updated = {
        ...existing,
        label: patch.name !== undefined ? patch.name : existing.label,
        hint: patch.hint !== undefined ? patch.hint : existing.hint,
        icon: patch.icon !== undefined ? patch.icon : existing.icon,
        custom: true,
      }
      const groups = current.groups.slice()
      groups[index] = updated
      const next = { groups, sites: current.sites }
      await this._persist(next)
      this._state = next
      return this.getCatalog()
    })
  }

  async deleteGroup(id) {
    return this._enqueue(async () => {
      const groupId = typeof id === 'string' ? id.trim() : ''
      if (BUILTIN_GROUP_IDS.has(groupId)) throw new SiteCatalogError(409, '内置分组不可删除')
      const current = this._state
      const exists = current.groups.some((group) => group.id === groupId)
      if (!exists) throw new SiteCatalogError(404, `分组不存在：${groupId.slice(0, 60)}`)
      const removed = current.sites.filter((site) => site.category === groupId)
      const next = {
        groups: current.groups.filter((group) => group.id !== groupId),
        sites: current.sites.filter((site) => site.category !== groupId),
      }
      await this._persist(next)
      this._state = next
      return { ...this.getCatalog(), removedSites: removed.length }
    })
  }

  // ---- 站点 CRUD -----------------------------------------------------------

  async createSite(input) {
    return this._enqueue(async () => {
      if (!isPlainObject(input)) throw new SiteCatalogError(400, '请求参数格式无效')
      const current = this._state
      const name = normalizeSiteName(input.name)
      const domain = normalizeDomain(input.domain)
      const port = normalizePort(input.port, DEFAULT_PORT)
      const category = normalizeGroupId(input.groupId, current)
      const logo = normalizeLogo(input.logo)
      if (siteNameTaken(current, name, null)) {
        throw new SiteCatalogError(409, `站点名称已存在：${name}`)
      }
      const taken = new Set([...BUILTIN_SITE_IDS, ...current.sites.map((site) => site.id)])
      const id = makeId('site', taken)
      const site = { id, name, domain, port, category, logo, custom: true }
      const next = { groups: current.groups, sites: [...current.sites, site] }
      await this._persist(next)
      this._state = next
      return { ...this.getCatalog(), site: { ...site } }
    })
  }

  async updateSite(id, input) {
    return this._enqueue(async () => {
      const siteId = typeof id === 'string' ? id.trim() : ''
      if (BUILTIN_SITE_IDS.has(siteId)) throw new SiteCatalogError(409, '内置站点不可修改')
      const current = this._state
      const index = current.sites.findIndex((site) => site.id === siteId)
      if (index < 0) throw new SiteCatalogError(404, `站点不存在：${siteId.slice(0, 60)}`)
      if (!isPlainObject(input)) throw new SiteCatalogError(400, '请求参数格式无效')
      const existing = current.sites[index]
      const hasField =
        input.name !== undefined ||
        input.domain !== undefined ||
        input.port !== undefined ||
        input.groupId !== undefined ||
        input.logo !== undefined
      if (!hasField) throw new SiteCatalogError(400, '请提供要修改的站点信息')

      let name = existing.name
      if (input.name !== undefined) {
        name = normalizeSiteName(input.name)
        if (siteNameTaken(current, name, siteId)) {
          throw new SiteCatalogError(409, `站点名称已存在：${name}`)
        }
      }
      let domain = existing.domain
      if (input.domain !== undefined) domain = normalizeDomain(input.domain)
      let port = existing.port
      if (input.port !== undefined) port = normalizePort(input.port, existing.port)
      let category = existing.category
      if (input.groupId !== undefined) category = normalizeGroupId(input.groupId, current)
      let logo = existing.logo
      if (input.logo !== undefined) logo = normalizeLogo(input.logo)

      const updated = { ...existing, name, domain, port, category, logo, custom: true }
      const sites = current.sites.slice()
      sites[index] = updated
      const next = { groups: current.groups, sites }
      await this._persist(next)
      this._state = next
      return { ...this.getCatalog(), site: { ...updated } }
    })
  }

  async deleteSite(id) {
    return this._enqueue(async () => {
      const siteId = typeof id === 'string' ? id.trim() : ''
      if (BUILTIN_SITE_IDS.has(siteId)) throw new SiteCatalogError(409, '内置站点不可删除')
      const current = this._state
      const exists = current.sites.some((site) => site.id === siteId)
      if (!exists) throw new SiteCatalogError(404, `站点不存在：${siteId.slice(0, 60)}`)
      const next = {
        groups: current.groups,
        sites: current.sites.filter((site) => site.id !== siteId),
      }
      await this._persist(next)
      this._state = next
      return { ...this.getCatalog(), removedSites: 1 }
    })
  }

  /** 恢复默认：清空全部自定义分组与站点（内置 24 站点 + 3 分组保持不变）。 */
  async reset() {
    return this._enqueue(async () => {
      const current = this._state
      const removedSites = current.sites.length
      const next = { groups: [], sites: [] }
      await this._persist(next)
      this._state = next
      return { ...this.getCatalog(), removedSites }
    })
  }

  // ---- 与 HTTP API 命名对齐的别名（便于调用方/测试按 API 名称使用） ----------

  createSiteGroup(input) {
    return this.createGroup(input)
  }

  updateSiteGroup(id, input) {
    return this.updateGroup(id, input)
  }

  deleteSiteGroup(id) {
    return this.deleteGroup(id)
  }

  resetSites() {
    return this.reset()
  }
}

module.exports = {
  SiteCatalog,
  SiteCatalogError,
  BUILTIN_GROUPS,
  BUILTIN_SITES,
  BUILTIN_GROUP_IDS,
  BUILTIN_SITE_IDS,
  GROUP_ICONS,
  DEFAULT_GROUP_ICON,
  DEFAULT_PORT,
  MAX_GROUP_NAME,
  MAX_GROUP_HINT,
  MAX_SITE_NAME,
  MAX_DOMAIN_LENGTH,
  MAX_LOGO_LENGTH,
  normalizeDomain,
  normalizePort,
  normalizeLogo,
}
