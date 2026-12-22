'use strict'

/**
 * 规则集更新服务（独立模块，供 standalone engine 接入；仅使用 Node 内置模块）
 *
 * 职责
 *  - init(): 把 bundled 内置 .srs 复制到可写 runtimeDir（不覆盖已存在的用户版本），读取/规范化
 *    stateFile，启动自动更新定时器。
 *  - 下载源：auto（jsDelivr → gh-proxy → raw GitHub）、jsdelivr、ghproxy、github、custom。
 *  - updateAll()/updateOne(tag)：后台单飞下载，并发 4；逐文件校验（`SRS` magic、大小、可选
 *    `sing-box rule-set decompile`），通过后写同目录临时文件并 rename 原子替换。
 *  - checkAutoUpdate()：按 `lastUpdate || scheduleAnchor + autoUpdateDays 天` 判断是否到期。
 *  - 所有失败保留旧文件；错误信息为精简中文。
 *
 * 自定义源地址（settings.geositeBaseUrl / geoipBaseUrl）
 *  - 可填到 rule-set 目录：`https://cdn.jsdelivr.net/gh/SagerNet/sing-geosite@rule-set`
 *    → 实际请求 `<base>/<tag>.srs`（末尾多余斜杠会去掉）。
 *  - 也可填带占位符的完整前缀：`https://.../rule-set/<tag>.srs`（`<tag>` 或 `{tag}` 均可，
 *    也会替换 `<tag>`）→ 实际请求前把占位符换成 tag。
 *  - 非空时必须为 http(s) URL，长度 ≤ 500；非 custom 源时仅保存不使用。
 *  - source=custom：对应类别 base 非空 → 只请求该自定义 URL（不回退内置镜像）；base 为空
 *    → 回退 raw GitHub（与 Web 端一致）。只要 geosite/geoip 至少一个 base 非空即可保存。
 *
 * 构造选项
 *  {
 *    bundledDir, runtimeDir, stateFile,     // 必填（均为绝对或相对路径，内部 resolve）
 *    coreBin,                              // 可选 string | () => string；返回空串则跳过校验
 *    log, onUpdated, now, fetchImpl,
 *    checkIntervalMs,                      // 默认 15 分钟
 *    timeoutMs,                            // 单 URL 下载超时，默认 12s
 *    decompileTimeoutMs,                   // decompile 校验超时，默认 12s
 *    minBytes, maxBytes,                   // 默认 16B / 16MB
 *                                          // 注意：实测上游最小合法文件 geosite-groq.srs 仅 43B
 *                                          //（`SRS\x01` 开头，decompile 通过），故下限不设为 64B。
 *    concurrency,                          // 默认 4
 *    sourceTemplates,                      // 仅测试/高级：覆盖 jsdelivr/ghproxy/github 的 URL 模板。
 *                                          // 形如 { jsdelivr: 'http://127.0.0.1:port/{tag}.srs' }，
 *                                          // 或 { jsdelivr: { geosite: '...', geoip: '...' } }，
 *                                          // 也接受 (tag, category) => url；未覆盖项使用内置模板。
 *  }
 *
 * 返回给 UI 的 `files[].source`：runtime 与 bundled 同名同大小且无 updatedTags 记录 → 'bundled'，
 * 否则（大小不同 / 有更新记录 / 仅 runtime 有）→ 'downloaded'。
 *
 * onUpdated(info)：`{ kind, success, failed, updated, total, at, tag? }`（tag 仅 kind=='one'）；
 * 回调抛错只 log，不影响状态/进度。
 */

const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const crypto = require('node:crypto')
const { execFile } = require('node:child_process')

const DAY_MS = 24 * 60 * 60 * 1000
const DEFAULT_CHECK_INTERVAL_MS = 15 * 60 * 1000
const DEFAULT_TIMEOUT_MS = 12 * 1000
const DEFAULT_DECOMPILE_TIMEOUT_MS = 12 * 1000
const DEFAULT_MIN_BYTES = 16
const DEFAULT_MAX_BYTES = 16 * 1024 * 1024
const DEFAULT_CONCURRENCY = 4
const DEFAULT_AUTO_UPDATE_DAYS = 1
const DEFAULT_SOURCE = 'auto'
const ALLOWED_AUTO_UPDATE_DAYS = [0, 1, 2, 3, 5, 7]
const ALLOWED_SOURCES = ['auto', 'jsdelivr', 'ghproxy', 'github', 'custom']
const MAX_SETTING_LENGTH = 500
const LOCAL_ONLY_TAGS = ['geoip-private', 'geosite-bt']
const LOCAL_ONLY_NOTE = '本地内置规则，不参与在线更新'
const LOCAL_NOTE = '本地规则，不参与在线更新'
const SRS_MAGIC = Buffer.from('SRS', 'ascii')
const TAG_RE = /^[A-Za-z0-9][A-Za-z0-9._@!+-]*$/
const FILE_RE = /^([A-Za-z0-9][A-Za-z0-9._@!+-]*)\.srs$/
const RUNTIME_TMP_PREFIX = '.tmp-'
const STATE_TMP_PREFIX = '.rulesets-'
const AUTO_SOURCE_ORDER = ['jsdelivr', 'ghproxy', 'github']
const CATEGORY_ORDER = { geosite: 0, geoip: 1, local: 2 }

// 默认 URL 模板（所有标签均来自本地 catalog，不含路径分隔符）。
const DEFAULT_SOURCE_TEMPLATES = {
  jsdelivr: {
    geosite: 'https://cdn.jsdelivr.net/gh/SagerNet/sing-geosite@rule-set/{tag}.srs',
    geoip: 'https://cdn.jsdelivr.net/gh/SagerNet/sing-geoip@rule-set/{tag}.srs',
  },
  ghproxy: {
    geosite: 'https://gh-proxy.com/https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/{tag}.srs',
    geoip: 'https://gh-proxy.com/https://raw.githubusercontent.com/SagerNet/sing-geoip/rule-set/{tag}.srs',
  },
  github: {
    geosite: 'https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/{tag}.srs',
    geoip: 'https://raw.githubusercontent.com/SagerNet/sing-geoip/rule-set/{tag}.srs',
  },
}

class RulesetError extends Error {
  constructor(status, message) {
    super(message)
    this.name = 'RulesetError'
    this.status = status
  }
}

// 内部下载/校验/落盘异常：message 已经是可直接展示的中文。
class UpdateError extends Error {
  constructor(message) {
    super(message)
    this.name = 'UpdateError'
  }
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key)
}

function defaultSettings() {
  return {
    autoUpdateDays: DEFAULT_AUTO_UPDATE_DAYS,
    source: DEFAULT_SOURCE,
    geositeBaseUrl: '',
    geoipBaseUrl: '',
  }
}

function cloneSettings(s) {
  return {
    autoUpdateDays: s.autoUpdateDays,
    source: s.source,
    geositeBaseUrl: s.geositeBaseUrl || '',
    geoipBaseUrl: s.geoipBaseUrl || '',
  }
}

function validIso(value) {
  if (typeof value !== 'string' || !value) return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

function isAbortError(err) {
  return !!err && (err.name === 'AbortError' || err.name === 'TimeoutError' || err.code === 'ABORT_ERR')
}

function numberOption(value, fallback, min) {
  return typeof value === 'number' && Number.isFinite(value) && value >= min ? value : fallback
}

function integerOption(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.max(min, Math.min(max, Math.floor(value)))
}

/**
 * 自定义 base 校验：先替换 <tag>/<tag> 占位符，再要求 http(s) URL。
 * 返回规范化（trim）后的值；不合法返回 null。
 */
function normalizeBaseUrl(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return ''
  if (trimmed.length > MAX_SETTING_LENGTH) return null
  if (/\s/.test(trimmed)) return null
  const probe = trimmed.replace(/<tag>/g, 'openai').replace(/\{tag\}/g, 'openai')
  try {
    const url = new URL(probe)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return trimmed
  } catch {
    return null
  }
}

/** 自定义 base → 具体 tag 的 URL：占位符替换，否则 去尾斜杠 + '/' + tag + '.srs'。 */
function buildCustomUrl(base, tag) {
  const trimmed = String(base || '').trim().replace(/\/+$/, '')
  if (trimmed.includes('<tag>') || trimmed.includes('{tag}')) {
    return trimmed.split('<tag>').join(tag).split('{tag}').join(tag)
  }
  return `${trimmed}/${tag}.srs`
}

function normalizeSettings(raw) {
  const out = defaultSettings()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  if (ALLOWED_AUTO_UPDATE_DAYS.includes(raw.autoUpdateDays)) out.autoUpdateDays = raw.autoUpdateDays
  if (ALLOWED_SOURCES.includes(raw.source)) out.source = raw.source
  for (const key of ['geositeBaseUrl', 'geoipBaseUrl']) {
    if (typeof raw[key] !== 'string') continue
    const normalized = normalizeBaseUrl(raw[key])
    if (normalized !== null) out[key] = normalized
  }
  // custom 源但两个地址都无效/为空时回退 auto，避免状态不可用。
  if (out.source === 'custom' && !out.geositeBaseUrl && !out.geoipBaseUrl) out.source = DEFAULT_SOURCE
  return out
}

function normalizeLastResult(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const kind = raw.kind === 'all' || raw.kind === 'one' ? raw.kind : null
  if (!kind) return null
  const at = validIso(raw.at)
  if (!at) return null
  const failed = []
  if (Array.isArray(raw.failed)) {
    for (const item of raw.failed) {
      if (item && typeof item.tag === 'string' && typeof item.error === 'string') {
        failed.push({ tag: item.tag, error: item.error })
      }
    }
  }
  const rawTotal = Number(raw.total)
  const rawSuccess = Number(raw.success)
  const total = Number.isFinite(rawTotal) && rawTotal >= 0 ? Math.floor(rawTotal) : failed.length
  const success = Number.isFinite(rawSuccess) && rawSuccess >= 0 ? Math.floor(rawSuccess) : Math.max(0, total - failed.length)
  return { kind, at, success, total, failed }
}

function normalizeTagMap(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [tag, value] of Object.entries(raw)) {
    if (!TAG_RE.test(tag) || tag.includes('..') || tag.endsWith('.')) continue
    const iso = validIso(value)
    if (iso) out[tag] = iso
  }
  return out
}

function normalizeSourceTemplates(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object') return out
  for (const name of AUTO_SOURCE_ORDER) {
    const value = raw[name]
    if (typeof value === 'string' || typeof value === 'function') out[name] = value
    else if (value && typeof value === 'object') out[name] = { ...value }
  }
  return out
}

function execFileAsync(file, args, options) {
  return new Promise((resolve, reject) => {
    try {
      execFile(file, args, options, (error, stdout, stderr) => {
        if (error) {
          error.stdout = stdout
          error.stderr = stderr
          reject(error)
        } else {
          resolve({ stdout, stderr })
        }
      })
    } catch (err) {
      reject(err)
    }
  })
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 读取 fetch 响应体并强制 maxBytes 上限（兼容 web ReadableStream / AsyncIterable / arrayBuffer）。 */
async function readResponseBody(res, maxBytes) {
  const tooLarge = () => new UpdateError('下载内容过大，超过大小上限')
  const headers = res && res.headers
  if (headers && typeof headers.get === 'function') {
    const rawLength = headers.get('content-length')
    if (rawLength != null) {
      const declared = Number(rawLength)
      if (Number.isFinite(declared) && declared > maxBytes) {
        try {
          await res.body?.cancel?.()
        } catch {
          /* ignore */
        }
        throw tooLarge()
      }
    }
  }

  const body = res && res.body
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader()
    const chunks = []
    let total = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value) continue
        const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value)
        total += chunk.length
        if (total > maxBytes) {
          try {
            await reader.cancel()
          } catch {
            /* ignore */
          }
          throw tooLarge()
        }
        chunks.push(chunk)
      }
    } finally {
      try {
        reader.releaseLock()
      } catch {
        /* ignore */
      }
    }
    return Buffer.concat(chunks, total)
  }

  if (body && typeof body[Symbol.asyncIterator] === 'function') {
    const chunks = []
    let total = 0
    for await (const value of body) {
      if (!value) continue
      const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value)
      total += chunk.length
      if (total > maxBytes) throw tooLarge()
      chunks.push(chunk)
    }
    return Buffer.concat(chunks, total)
  }

  if (res && typeof res.arrayBuffer === 'function') {
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length > maxBytes) throw tooLarge()
    return buf
  }
  if (Buffer.isBuffer(body)) return Buffer.from(body)
  if (typeof body === 'string') return Buffer.from(body)
  return Buffer.alloc(0)
}

class RulesetService {
  constructor(options = {}) {
    if (!options || typeof options !== 'object') {
      throw new RulesetError(500, '规则集服务配置无效')
    }
    for (const key of ['bundledDir', 'runtimeDir', 'stateFile']) {
      if (typeof options[key] !== 'string' || !options[key].trim()) {
        throw new RulesetError(500, `规则集服务配置无效：缺少 ${key}`)
      }
    }
    this.bundledDir = path.resolve(options.bundledDir)
    this.runtimeDir = path.resolve(options.runtimeDir)
    this.stateFile = path.resolve(options.stateFile)

    this.coreBin = options.coreBin
    this.logFn = typeof options.log === 'function' ? options.log : null
    this.onUpdated = typeof options.onUpdated === 'function' ? options.onUpdated : null
    this.now = typeof options.now === 'function' ? options.now : () => new Date()
    this.fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : null

    this.checkIntervalMs = numberOption(options.checkIntervalMs, DEFAULT_CHECK_INTERVAL_MS, 1)
    this.timeoutMs = numberOption(options.timeoutMs, DEFAULT_TIMEOUT_MS, 1)
    this.decompileTimeoutMs = numberOption(options.decompileTimeoutMs, DEFAULT_DECOMPILE_TIMEOUT_MS, 1)
    this.minBytes = numberOption(options.minBytes, DEFAULT_MIN_BYTES, 4)
    this.maxBytes = numberOption(options.maxBytes, DEFAULT_MAX_BYTES, 4)
    this.concurrency = integerOption(options.concurrency, DEFAULT_CONCURRENCY, 1, 16)
    this.sourceTemplates = normalizeSourceTemplates(options.sourceTemplates)

    // 内存状态（与 stateFile 对应）。
    this.settings = defaultSettings()
    this.lastUpdate = null
    this.lastResult = null
    this.scheduleAnchor = null
    this.updatedTags = {}
    this.updatedAt = {}

    this.updating = false
    this.job = null

    this._initialized = false
    this._disposed = false
    this._timer = null
    this._checking = false
    this._activeJob = null
    this._initPromise = null
    this._writeChain = Promise.resolve()
  }

  // ───────────────────────────── lifecycle ─────────────────────────────

  async init() {
    if (this._initialized) {
      this._disposed = false
      this._startTimer()
      return this.getStatus()
    }
    if (!this._initPromise) {
      this._initPromise = this._doInit().catch((err) => {
        this._initPromise = null
        throw err
      })
    }
    await this._initPromise
    return this.getStatus()
  }

  async _doInit() {
    await fsp.mkdir(this.runtimeDir, { recursive: true })

    // 把 bundled 中 runtime 缺失的 .srs 复制过去；已存在的 runtime 文件（可能是用户更新版本）绝不覆盖。
    const bundledFiles = this._readDir(this.bundledDir)
    for (const item of bundledFiles) {
      const dst = path.join(this.runtimeDir, item.file)
      try {
        await fsp.copyFile(item.fullPath, dst, fs.constants.COPYFILE_EXCL)
        try {
          await fsp.chmod(dst, 0o600)
        } catch {
          /* Windows 等平台忽略 chmod 失败 */
        }
      } catch (err) {
        if (err && err.code === 'EEXIST') continue
        throw err
      }
    }

    const loaded = await this._readStateFile()
    this.settings = loaded.settings
    this.lastUpdate = loaded.lastUpdate
    this.lastResult = loaded.lastResult
    this.scheduleAnchor = loaded.scheduleAnchor
    this.updatedTags = loaded.updatedTags
    this.updatedAt = loaded.updatedAt

    let anchorChanged = false
    if (!this.scheduleAnchor) {
      this.scheduleAnchor = this._nowIso()
      anchorChanged = true
    }

    this._initialized = true
    this._disposed = false
    this._startTimer()

    if (anchorChanged) {
      try {
        await this._persist()
      } catch (err) {
        // 首次锚点写盘失败不阻断服务（后续 saveSettings/更新仍会重试写盘）。
        this._log(`写入规则集状态失败：${err && err.message ? err.message : err}`)
      }
    }
  }

  dispose() {
    this._disposed = true
    if (this._timer) {
      clearInterval(this._timer)
      this._timer = null
    }
  }

  _startTimer() {
    if (this._timer || this._disposed) return
    this._timer = setInterval(() => {
      if (this._disposed || !this._initialized) return
      this.checkAutoUpdate().catch((err) => {
        this._log(`自动更新检查失败：${err && err.message ? err.message : err}`)
      })
    }, this.checkIntervalMs)
    if (this._timer && typeof this._timer.unref === 'function') this._timer.unref()
  }

  /** 测试钩子：等待当前后台任务（含 onUpdated 回调）彻底结束。 */
  async _waitForIdle() {
    const pending = this._activeJob
    if (pending) {
      try {
        await pending
      } catch {
        /* _runJob 已自行兜底，这里只防测试钩子被拒绝 */
      }
    }
    let guard = 0
    while (this.updating && guard < 1000) {
      await delay(10)
      guard += 1
    }
    return this.getStatus()
  }

  // ───────────────────────────── state / helpers ─────────────────────────────

  _log(message) {
    if (!this.logFn) return
    try {
      this.logFn(message)
    } catch {
      /* 日志回调异常不影响服务 */
    }
  }

  _nowDate() {
    const value = this.now()
    return value instanceof Date ? value : new Date(value)
  }

  _nowIso() {
    return this._nowDate().toISOString()
  }

  _ensureReady() {
    if (!this._initialized) throw new RulesetError(503, '规则集服务尚未初始化')
    if (this._disposed) throw new RulesetError(503, '规则集服务已关闭')
  }

  _freshState() {
    return {
      settings: defaultSettings(),
      lastUpdate: null,
      lastResult: null,
      scheduleAnchor: null,
      updatedTags: {},
      updatedAt: {},
    }
  }

  async _readStateFile() {
    let raw
    try {
      raw = await fsp.readFile(this.stateFile, 'utf8')
    } catch (err) {
      if (err && err.code !== 'ENOENT') this._log(`读取规则集状态失败：${err.message}`)
      return this._freshState()
    }
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch {
      this._log('规则集状态文件损坏，已忽略并重建默认状态')
      return this._freshState()
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      this._log('规则集状态文件格式无效，已忽略')
      return this._freshState()
    }
    const updatedTags = normalizeTagMap(parsed.updatedTags)
    const updatedAt = { ...updatedTags, ...normalizeTagMap(parsed.updatedAt) }
    for (const [tag, iso] of Object.entries(updatedAt)) {
      if (!updatedTags[tag]) updatedTags[tag] = iso
    }
    return {
      settings: normalizeSettings(parsed.settings),
      lastUpdate: validIso(parsed.lastUpdate),
      lastResult: normalizeLastResult(parsed.lastResult),
      scheduleAnchor: validIso(parsed.scheduleAnchor),
      updatedTags,
      updatedAt,
    }
  }

  _statePayload() {
    return {
      version: 1,
      settings: cloneSettings(this.settings),
      lastUpdate: this.lastUpdate,
      lastResult: this.lastResult
        ? { ...this.lastResult, failed: this.lastResult.failed.map((item) => ({ ...item })) }
        : null,
      scheduleAnchor: this.scheduleAnchor,
      updatedTags: { ...this.updatedTags },
      updatedAt: { ...this.updatedAt },
    }
  }

  /** 串行化原子写 stateFile（tmp + rename，0600）；快照在调用时生成。 */
  _persist() {
    const payload = `${JSON.stringify(this._statePayload(), null, 2)}\n`
    const run = this._writeChain.then(() => this._writeStateAtomic(payload))
    this._writeChain = run.catch(() => {})
    return run
  }

  async _writeStateAtomic(payload) {
    const dir = path.dirname(this.stateFile)
    await fsp.mkdir(dir, { recursive: true })
    const tmp = path.join(dir, `${STATE_TMP_PREFIX}${process.pid}-${crypto.randomBytes(6).toString('hex')}.tmp`)
    let handle = null
    try {
      handle = await fsp.open(tmp, 'wx', 0o600)
      await handle.writeFile(payload, 'utf8')
      try {
        await handle.sync()
      } catch {
        /* 某些文件系统不支持 fsync，忽略 */
      }
      await handle.close()
      handle = null
      try {
        await fsp.chmod(tmp, 0o600)
      } catch {
        /* ignore */
      }
      try {
        await fsp.rename(tmp, this.stateFile)
      } catch (err) {
        if (process.platform === 'win32' && (err.code === 'EPERM' || err.code === 'EEXIST' || err.code === 'EACCES')) {
          await fsp.rm(this.stateFile, { force: true })
          await fsp.rename(tmp, this.stateFile)
        } else {
          throw err
        }
      }
      try {
        await fsp.chmod(this.stateFile, 0o600)
      } catch {
        /* ignore */
      }
    } catch (err) {
      if (handle) {
        try {
          await handle.close()
        } catch {
          /* ignore */
        }
      }
      await fsp.rm(tmp, { force: true }).catch(() => {})
      throw err
    }
  }

  // ───────────────────────────── catalog / status ─────────────────────────────

  _readDir(dir) {
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch (err) {
      if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return []
      throw err
    }
    const out = []
    for (const entry of entries) {
      if (!entry.isFile()) continue
      const match = FILE_RE.exec(entry.name)
      if (!match) continue
      const tag = match[1]
      // 与 _isSafeTag 对齐：忽略含 ".." 或尾随 "." 的非常规文件名，杜绝任何路径歧义。
      if (!TAG_RE.test(tag) || tag.includes('..') || tag.endsWith('.')) continue
      try {
        const stat = fs.statSync(path.join(dir, entry.name))
        if (!stat.isFile()) continue
        out.push({ tag, file: entry.name, fullPath: path.join(dir, entry.name), size: stat.size, mtimeMs: stat.mtimeMs })
      } catch (err) {
        if (err && err.code === 'ENOENT') continue
        throw err
      }
    }
    return out
  }

  _scanFiles() {
    const bundled = new Map()
    for (const item of this._readDir(this.bundledDir)) bundled.set(item.tag, item)
    const runtime = new Map()
    for (const item of this._readDir(this.runtimeDir)) runtime.set(item.tag, item)

    const tags = new Set([...bundled.keys(), ...runtime.keys()])
    const rows = []
    for (const tag of tags) {
      const bundledItem = bundled.get(tag)
      const runtimeItem = runtime.get(tag)
      const category = tag.startsWith('geoip-') ? 'geoip' : tag.startsWith('geosite-') ? 'geosite' : 'local'
      const updatable = (category === 'geosite' || category === 'geoip') && !LOCAL_ONLY_TAGS.includes(tag)
      const size = runtimeItem ? runtimeItem.size : bundledItem.size
      let source
      if (runtimeItem) {
        const sameAsBundled = !!bundledItem && runtimeItem.size === bundledItem.size && !this.updatedTags[tag]
        source = sameAsBundled ? 'bundled' : 'downloaded'
      } else {
        source = 'bundled'
      }
      let updatedAt = null
      if (runtimeItem) {
        try {
          updatedAt = new Date(runtimeItem.mtimeMs).toISOString()
        } catch {
          updatedAt = null
        }
      }
      const view = { tag, file: `${tag}.srs`, category, updatable, size, updatedAt, source }
      if (bundledItem) view.bundledSize = bundledItem.size
      if (!updatable) {
        view.note = category === 'local' ? LOCAL_NOTE : LOCAL_ONLY_NOTE
      }
      rows.push(view)
    }
    rows.sort((a, b) => {
      const categoryDiff = CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category]
      if (categoryDiff !== 0) return categoryDiff
      return a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0
    })
    return rows
  }

  _nextUpdateDate() {
    const days = Number(this.settings.autoUpdateDays)
    if (!(days > 0)) return null
    const baseRaw = this.lastUpdate || this.scheduleAnchor
    if (!baseRaw) return null
    const baseMs = Date.parse(baseRaw)
    if (!Number.isFinite(baseMs)) return null
    return new Date(baseMs + days * DAY_MS)
  }

  getStatus() {
    const files = this._scanFiles()
    let updatable = 0
    for (const item of files) {
      if (item.updatable) updatable += 1
    }
    const next = this._nextUpdateDate()
    return {
      settings: cloneSettings(this.settings),
      updating: !!this.updating,
      job: this.job ? { ...this.job } : null,
      lastUpdate: this.lastUpdate || null,
      lastResult: this.lastResult
        ? { ...this.lastResult, failed: this.lastResult.failed.map((item) => ({ ...item })) }
        : null,
      scheduleAnchor: this.scheduleAnchor || null,
      nextUpdateAt: next ? next.toISOString() : null,
      files,
      total: files.length,
      updatable,
    }
  }

  // ───────────────────────────── settings ─────────────────────────────

  async saveSettings(patch) {
    this._ensureReady()
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new RulesetError(400, '规则集设置参数无效')
    }
    const next = cloneSettings(this.settings)

    if (hasOwn(patch, 'autoUpdateDays')) {
      if (!ALLOWED_AUTO_UPDATE_DAYS.includes(patch.autoUpdateDays)) {
        throw new RulesetError(400, '自动更新周期无效')
      }
      next.autoUpdateDays = patch.autoUpdateDays
    }
    if (hasOwn(patch, 'source')) {
      if (!ALLOWED_SOURCES.includes(patch.source)) {
        throw new RulesetError(400, '更新源无效')
      }
      next.source = patch.source
    }
    for (const key of ['geositeBaseUrl', 'geoipBaseUrl']) {
      if (!hasOwn(patch, key)) continue
      const raw = patch[key]
      if (raw === null || raw === undefined) {
        next[key] = ''
        continue
      }
      if (typeof raw !== 'string') throw new RulesetError(400, '规则集地址无效')
      const trimmed = raw.trim()
      if (trimmed.length > MAX_SETTING_LENGTH) throw new RulesetError(400, '规则集地址过长（最多 500 字符）')
      if (trimmed) {
        const normalized = normalizeBaseUrl(trimmed)
        if (normalized === null) throw new RulesetError(400, '规则集地址无效，需为 http:// 或 https:// URL')
        next[key] = normalized
      } else {
        next[key] = ''
      }
    }
    if (next.source === 'custom' && !next.geositeBaseUrl && !next.geoipBaseUrl) {
      throw new RulesetError(400, '自定义更新源至少需要填写一个规则集地址')
    }

    const prevSettings = this.settings
    const prevAnchor = this.scheduleAnchor
    const daysChanged = prevSettings.autoUpdateDays !== next.autoUpdateDays
    this.settings = next
    // 改变周期且尚无 lastUpdate（含从 0 打开）时重新从现在起算；已有 lastUpdate 则继续按它推算。
    if (daysChanged && !this.lastUpdate) {
      this.scheduleAnchor = this._nowIso()
    }

    try {
      await this._persist()
    } catch (err) {
      // 落盘失败回滚内存，避免界面显示与磁盘不一致。
      this.settings = prevSettings
      this.scheduleAnchor = prevAnchor
      this._log(`保存规则集设置失败：${err && err.message ? err.message : err}`)
      throw new RulesetError(500, '保存规则集设置失败')
    }
    return this.getStatus()
  }

  // ───────────────────────────── update entry points ─────────────────────────────

  async updateAll() {
    this._ensureReady()
    if (this.updating) throw new RulesetError(409, '规则集正在更新中，请稍候')
    const tags = this._scanFiles()
      .filter((item) => item.updatable)
      .map((item) => item.tag)
    this._beginJob({ kind: 'all', tags })
    return this.getStatus()
  }

  async updateOne(tag) {
    this._ensureReady()
    if (this.updating) throw new RulesetError(409, '规则集正在更新中，请稍候')
    const entry = typeof tag === 'string' && tag ? this._scanFiles().find((item) => item.tag === tag) : null
    if (!entry) throw new RulesetError(404, '规则集不存在')
    if (!entry.updatable) throw new RulesetError(400, '该规则集为本地内置规则，不参与在线更新')
    this._beginJob({ kind: 'one', tags: [tag], tag })
    return this.getStatus()
  }

  async checkAutoUpdate() {
    if (!this._initialized) throw new RulesetError(503, '规则集服务尚未初始化')
    if (this._disposed) return { started: false, reason: 'disposed' }
    if (this._checking) return { started: false, reason: 'checking' }
    this._checking = true
    try {
      const next = this._nextUpdateDate()
      const nextIso = next ? next.toISOString() : null
      if (this.updating) return { started: false, reason: 'updating', nextUpdateAt: nextIso }
      if (!(this.settings.autoUpdateDays > 0)) return { started: false, reason: 'disabled', nextUpdateAt: null }
      if (!next) return { started: false, reason: 'no-anchor', nextUpdateAt: null }
      if (this._nowDate().getTime() >= next.getTime()) {
        await this.updateAll()
        return { started: true, kind: 'all' }
      }
      return { started: false, nextUpdateAt: nextIso }
    } finally {
      this._checking = false
    }
  }

  _beginJob({ kind, tags, tag }) {
    const startedAt = this._nowIso()
    const job = { kind, done: 0, total: kind === 'one' ? 1 : tags.length, startedAt }
    if (kind === 'one') {
      job.tag = tag
      job.currentTag = tag
    }
    this.job = job
    this.updating = true
    const run = this._runJob({ kind, tags, tag, job })
    this._activeJob = run
    run.catch((err) => {
      this._log(`规则集更新任务异常：${err && err.message ? err.message : err}`)
    })
    return job
  }

  async _runJob({ kind, tags, tag, job }) {
    const order = new Map(tags.map((item, index) => [item, index]))
    const failed = []
    const updated = []
    let success = 0

    try {
      if (kind === 'one') {
        const result = await this._processTag(tag, job)
        if (result.ok) {
          success = 1
          updated.push(tag)
        } else {
          failed.push({ tag, error: result.error })
        }
        job.done = 1
        job.currentTag = tag
      } else {
        let cursor = 0
        const workerCount = Math.max(1, Math.min(this.concurrency, tags.length || 1))
        const worker = async () => {
          for (;;) {
            if (this._disposed) return
            const index = cursor
            cursor += 1
            if (index >= tags.length) return
            const current = tags[index]
            const result = await this._processTag(current, job)
            if (result.ok) {
              success += 1
              updated.push(current)
            } else {
              failed.push({ tag: current, error: result.error })
            }
            job.done += 1
            job.currentTag = current
          }
        }
        await Promise.all(Array.from({ length: workerCount }, () => worker()))
        const byOrder = (a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0)
        updated.sort(byOrder)
        failed.sort((a, b) => byOrder(a.tag, b.tag))
      }
    } catch (err) {
      // 理论上 _processTag 已吞掉全部单文件异常；这里兜底，避免 updating 卡死或未处理拒绝。
      this._log(`规则集更新任务异常：${err && err.message ? err.message : err}`)
      const seen = new Set([...updated, ...failed.map((item) => item.tag)])
      for (const current of tags) {
        if (!seen.has(current)) failed.push({ tag: current, error: '规则集更新任务异常' })
      }
      const byOrder = (a, b) => (order.get(a.tag) ?? 0) - (order.get(b.tag) ?? 0)
      failed.sort(byOrder)
    }

    try {
      const finishedAt = this._nowIso()
      job.finishedAt = finishedAt
      const total = kind === 'one' ? 1 : tags.length
      const failedCopy = failed.map((item) => ({ ...item }))
      const updatedCopy = [...updated]
      const result = { kind, at: finishedAt, success, total, failed: failedCopy }

      if (!this._disposed) {
        this.lastUpdate = finishedAt
        this.lastResult = result
        try {
          await this._persist()
        } catch (err) {
          this._log(`保存规则集状态失败：${err && err.message ? err.message : err}`)
        }
        // 状态落盘后才撤下 updating，轮询方看到 updating=false 时 state/lastResult 已一致。
        this.updating = false
        // 若在落盘/收尾期间被 dispose，则不再回调 onUpdated。
        if (this.onUpdated && !this._disposed) {
          const info = {
            kind,
            success,
            failed: failed.map((item) => ({ ...item })),
            updated: updatedCopy,
            total,
            at: finishedAt,
          }
          if (kind === 'one') info.tag = tag
          try {
            await this.onUpdated(info)
          } catch (err) {
            this._log(`规则集更新回调异常：${err && err.message ? err.message : err}`)
          }
        }
      } else {
        // dispose 后不再写状态、不再回调 onUpdated。
        this.updating = false
      }
    } catch (err) {
      this._log(`规则集更新收尾异常：${err && err.message ? err.message : err}`)
      this.updating = false
    }
  }

  // ───────────────────────────── download pipeline ─────────────────────────────

  _resolveCoreBin() {
    try {
      const value = typeof this.coreBin === 'function' ? this.coreBin() : this.coreBin
      if (typeof value === 'string' && value.trim()) return value.trim()
    } catch (err) {
      this._log(`获取 sing-box 校验程序失败：${err && err.message ? err.message : err}`)
    }
    return ''
  }

  _templateUrl(name, tag, category) {
    const override = this.sourceTemplates[name]
    let template = null
    if (typeof override === 'function') {
      const produced = override(tag, category)
      if (typeof produced === 'string' && produced) return produced
    } else if (typeof override === 'string') {
      template = override
    } else if (override && typeof override === 'object') {
      template = override[category] || null
    }
    if (!template) template = DEFAULT_SOURCE_TEMPLATES[name][category]
    return String(template).split('{tag}').join(tag).split('<tag>').join(tag)
  }

  _candidateUrls(tag, category) {
    const source = this.settings.source
    if (source === 'custom') {
      const base = category === 'geoip' ? this.settings.geoipBaseUrl : this.settings.geositeBaseUrl
      if (typeof base === 'string' && base.trim()) return [buildCustomUrl(base, tag)]
      // 对应类别未填自定义 base → 回退 raw GitHub；不回落 jsDelivr/gh-proxy。
      return [this._templateUrl('github', tag, category)]
    }
    if (AUTO_SOURCE_ORDER.includes(source)) return [this._templateUrl(source, tag, category)]
    return AUTO_SOURCE_ORDER.map((name) => this._templateUrl(name, tag, category))
  }

  async _downloadCandidate(url) {
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, this.timeoutMs)
    if (timer && typeof timer.unref === 'function') timer.unref()

    try {
      const fetchFn = this.fetchImpl || globalThis.fetch
      if (typeof fetchFn !== 'function') throw new UpdateError('当前环境不支持网络请求')

      let res
      try {
        res = await fetchFn(url, {
          signal: controller.signal,
          headers: { 'User-Agent': 'PBox-Desktop/1.0', Accept: '*/*' },
        })
      } catch (err) {
        if (timedOut || isAbortError(err)) throw new UpdateError('下载超时')
        const code = (err && err.code) || (err && err.cause && err.cause.code)
        throw new UpdateError(code ? `下载失败：网络错误（${code}）` : '下载失败：网络错误')
      }

      const status = Number(res && res.status)
      const ok = res && typeof res.ok === 'boolean' ? res.ok : status >= 200 && status < 300
      if (!ok) {
        try {
          await res?.body?.cancel?.()
        } catch {
          /* ignore */
        }
        throw new UpdateError(`下载失败：HTTP ${Number.isFinite(status) && status ? status : '无响应'}`)
      }

      let buf
      try {
        buf = await readResponseBody(res, this.maxBytes)
      } catch (err) {
        if (timedOut || isAbortError(err)) throw new UpdateError('下载超时')
        if (err instanceof UpdateError) throw err
        throw new UpdateError('下载失败：读取响应失败')
      }
      if (!buf || buf.length === 0) throw new UpdateError('下载内容为空')
      if (buf.length > this.maxBytes) throw new UpdateError('下载内容过大，超过大小上限')
      if (buf.length < this.minBytes) throw new UpdateError('下载内容不是有效的 SRS 规则集')
      if (!buf.subarray(0, SRS_MAGIC.length).equals(SRS_MAGIC)) {
        throw new UpdateError('下载内容不是有效的 SRS 规则集')
      }
      return buf
    } finally {
      clearTimeout(timer)
    }
  }

  async _processTag(tag, job) {
    if (job) job.currentTag = tag
    try {
      const at = await this._downloadAndReplace(tag)
      this.updatedTags[tag] = at
      this.updatedAt[tag] = at
      return { ok: true }
    } catch (err) {
      const error = this._errorMessage(err)
      this._log(`规则集 ${tag} 更新失败：${error}`)
      return { ok: false, error }
    }
  }

  _errorMessage(err) {
    if (err instanceof UpdateError || err instanceof RulesetError) return err.message
    const code = err && (err.code || (err.cause && err.cause.code))
    return `规则集更新失败${code ? `（${code}）` : ''}`
  }

  async _downloadAndReplace(tag) {
    const category = tag.startsWith('geoip-') ? 'geoip' : 'geosite'
    const urls = this._candidateUrls(tag, category)
    let lastError = null
    for (const url of urls) {
      try {
        const buf = await this._downloadCandidate(url)
        await this._commit(tag, buf)
        return this._nowIso()
      } catch (err) {
        lastError = err instanceof UpdateError ? err : new UpdateError(this._errorMessage(err))
        let host = ''
        try {
          host = new URL(url).host
        } catch {
          /* ignore */
        }
        this._log(`规则集 ${tag} 下载失败${host ? `（${host}）` : ''}：${lastError.message}，尝试下一个下载源`)
      }
    }
    throw lastError || new UpdateError('没有可用的下载源')
  }

  /**
   * 校验通过后落盘：写 runtimeDir/.tmp-<tag>-<rand>（0600）→ 可选 decompile 校验
   * （输出到 os.tmpdir 的临时 json）→ rename 原子替换 <tag>.srs。任何失败都清理临时文件且不覆盖旧文件。
   */
  async _commit(tag, buf) {
    if (!this._isSafeTag(tag)) throw new UpdateError('规则集标签无效')
    const finalPath = path.join(this.runtimeDir, `${tag}.srs`)
    if (path.dirname(finalPath) !== this.runtimeDir) throw new UpdateError('规则集标签无效')
    const tmpPath = path.join(this.runtimeDir, `${RUNTIME_TMP_PREFIX}${tag}-${crypto.randomBytes(8).toString('hex')}`)

    try {
      await fsp.writeFile(tmpPath, buf, { mode: 0o600, flag: 'wx' })
      try {
        await fsp.chmod(tmpPath, 0o600)
      } catch {
        /* ignore */
      }
      await this._verifyWithCore(tmpPath)
      try {
        await fsp.rename(tmpPath, finalPath)
      } catch (err) {
        if (process.platform === 'win32' && (err.code === 'EPERM' || err.code === 'EEXIST' || err.code === 'EACCES')) {
          await fsp.rm(finalPath, { force: true })
          await fsp.rename(tmpPath, finalPath)
        } else {
          throw err
        }
      }
      try {
        await fsp.chmod(finalPath, 0o600)
      } catch {
        /* ignore */
      }
    } catch (err) {
      if (err instanceof UpdateError) throw err
      this._log(`保存规则集 ${tag} 失败：${err && err.message ? err.message : err}`)
      throw new UpdateError('保存规则集失败')
    } finally {
      // rename 成功后 tmpPath 已不存在；失败时清理残留。
      await fsp.rm(tmpPath, { force: true }).catch(() => {})
    }
  }

  _isSafeTag(tag) {
    return (
      typeof tag === 'string' &&
      tag.length > 0 &&
      tag.length <= 200 &&
      TAG_RE.test(tag) &&
      !tag.includes('..') &&
      path.basename(tag) === tag &&
      !tag.includes('/') &&
      !tag.includes('\\')
    )
  }

  /** 可选 sing-box decompile 校验：exit 0 才放行；超时/失败/组件缺失一律拒绝该文件。 */
  async _verifyWithCore(tmpPath) {
    const core = this._resolveCoreBin()
    if (!core) return
    const outPath = path.join(
      os.tmpdir(),
      `pbox-ruleset-verify-${process.pid}-${crypto.randomBytes(8).toString('hex')}.json`,
    )
    try {
      try {
        await execFileAsync(core, ['rule-set', 'decompile', tmpPath, '-o', outPath], {
          timeout: this.decompileTimeoutMs,
          killSignal: 'SIGKILL',
          windowsHide: true,
          maxBuffer: 4 * 1024 * 1024,
        })
      } catch (err) {
        const detail = err && err.stderr ? String(err.stderr).slice(0, 300).trim() : ''
        this._log(`规则集 sing-box 校验失败（${core}）：${detail || (err && err.message) || err}`)
        if (err && (err.killed || err.signal === 'SIGKILL' || err.code === 'ETIMEDOUT')) {
          throw new UpdateError('规则集校验超时')
        }
        if (err && err.code === 'ENOENT') throw new UpdateError('规则集校验组件不可用')
        throw new UpdateError('下载内容未通过 sing-box 校验')
      }
    } finally {
      await fsp.rm(outPath, { force: true }).catch(() => {})
    }
  }

}

module.exports = { RulesetService, RulesetError }
