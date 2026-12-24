/**
 * Backend-originated dynamic message localisation (owned by i18n-backend-dict).
 *
 * The Electron engine returns Chinese error messages and a few data strings.
 * `src/lib/api.ts` and UI error renderers pass those strings through
 * `localizeBackendText()`; `translate()` also falls back to this module when a
 * domain dictionary has no exact key.
 *
 * `lookup` resolves exact English entries (en/api.ts, en/common.ts, …).
 * Exact matches are tried first; then the anchored regex templates below cover
 * messages built from values at runtime (ids, names, counts, HTTP statuses).
 * Rules are deliberately anchored / tied to fixed prefixes so ordinary English
 * or user data can never be rewritten accidentally.
 *
 * Pure TypeScript, no Node / React / DOM dependencies.
 */
export type BackendLookup = (text: string) => string | undefined

type Rule = {
  re: RegExp
  en: (m: RegExpExecArray, tr: (value: string) => string) => string
}

const HAN = /[\u3400-\u9fff\uf900-\ufaff]/
const MAX_DEPTH = 4

const isHan = (value: string): boolean => HAN.test(value)

/** Converts a full-width-colon tail (`：…`) into `: …` and localises it. */
function colonTail(tail: string, tr: (value: string) => string): string {
  const raw = String(tail ?? '')
  if (!raw) return ''
  if (raw.startsWith('：')) return `: ${tr(raw.slice(1))}`
  return raw
}

/** Handles `（…）` and/or `：…` tails produced by optional detail suffixes. */
function detailTail(tail: string, tr: (value: string) => string): string {
  let rest = String(tail ?? '')
  let out = ''
  const paren = /^（([^）]*)）/.exec(rest)
  if (paren) {
    out += ` (${tr(paren[1])})`
    rest = rest.slice(paren[0].length)
  }
  if (rest.startsWith('：')) {
    out += `: ${tr(rest.slice(1))}`
    rest = ''
  }
  if (rest) out += ` ${tr(rest)}`
  return out
}

/** Normalises lists such as `1.1.1.1（Cloudflare）、8.8.8.8（Google）`. */
function dnsList(list: string, tr: (value: string) => string): string {
  return list
    .replace(/（([^）]*)）/g, (_all, isp: string) => ` (${tr(isp)})`)
    .replace(/、/g, ', ')
    .trim()
}

const RULES: Rule[] = [
  {
    re: /^([A-Z0-9]+) 节点未通过核心校验$/,
    en: m => `The core rejected the ${m[1]} configuration.`,
  },
  {
    re: /^Error invoking remote method ['"]pbox:[a-z-]+['"]: (?:Error: )?(.+)$/s,
    en: (m, tr) => tr(m[1]),
  },
  {
    re: /^(核心已回滚|应用已回滚|无法验证本地更新，使用内置版本)，(核心已回滚|应用已回滚|无法验证本地更新，使用内置版本)$/,
    en: (m, tr) => [tr(m[1]),tr(m[2])].join('; '),
  },
  // ── joined backup / update notices ───────────────────────────────────────
  {
    re: /^(核心已回滚|应用已回滚)，无法验证本地更新，使用内置版本$/,
    en: (m, tr) => `${tr(m[1])}; could not verify the local update, using the built-in version`,
  },
  {
    re: /^节点 (\d+) 个，订阅 (\d+) 个，规则 (\d+) 条。仅恢复可信来源。重启后自动连接、系统代理、TUN 和局域网共享保持关闭。保留上一份以供回滚。$/,
    en: (m) =>
      `Nodes: ${m[1]} · Subscriptions: ${m[2]} · Rules: ${m[3]}. Restore only from a trusted source. Auto-connect, system proxy, TUN, and LAN sharing stay off after restart. The previous data is kept for rollback.`,
  },

  // ── port-conflict labels (config/generate.cjs, engine.cjs) ───────────────
  {
    re: /^端口冲突：(.+?)与(.+?)不能相同（(\d+)）$/,
    en: (m, tr) => `${tr(m[1])} and ${tr(m[2])} cannot use the same port (${m[3]})`,
  },
  {
    re: /^(.+?)与(.+?)不能相同（(\d+)）$/,
    en: (m, tr) => `${tr(m[1])} and ${tr(m[2])} cannot use the same port (${m[3]})`,
  },

  // ── core lifecycle ───────────────────────────────────────────────────────
  {
    re: /^找不到 (.+?) 核心文件：(.+)$/,
    en: (m, tr) => `Cannot find ${tr(m[1])} core file: ${m[2]}`,
  },
  {
    re: /^找不到 (.+?) 核心：(.+)$/,
    en: (m, tr) => `Cannot find ${tr(m[1])} core: ${m[2]}`,
  },
  {
    re: /^(.+?) 配置校验失败(?:：(.+))?$/,
    en: (m, tr) => `${tr(m[1])} config validation failed${m[2] ? `: ${tr(m[2])}` : ''}`,
  },
  {
    re: /^无法启动 (P-BOX 魔改 sing-box)：(.+)$/,
    en: (m, tr) => `Failed to start ${tr(m[1])}: ${tr(m[2])}`,
  },
  {
    re: /^代理核心启动超时（25 秒）(.*)$/,
    en: (m, tr) => `Proxy core startup timed out (25 s)${colonTail(m[1], tr)}`,
  },
  {
    re: /^TUN 模式启动失败：(.+)$/,
    en: (m, tr) => `TUN mode failed to start: ${tr(m[1])}`,
  },
  {
    re: /^核心拒绝切换节点：(.+)$/,
    en: (m, tr) => `Core rejected the node switch: ${tr(m[1])}`,
  },
  {
    re: /^配置失败且回滚未完成：(.+)$/,
    en: (m, tr) => `Configuration failed and rollback did not complete: ${tr(m[1])}`,
  },
  {
    re: /^配置失败且恢复核心失败：(.+)$/,
    en: (m, tr) => `Configuration failed and restoring the core failed: ${tr(m[1])}`,
  },

  // ── node add / import / subscription ─────────────────────────────────────
  {
    re: /^找不到节点：(.+)$/,
    en: (m, tr) => `Node not found: ${tr(m[1])}`,
  },
  {
    re: /^无法解析分享链接：(.+)$/,
    en: (m, tr) => `Failed to parse the share link: ${tr(m[1])}`,
  },
  {
    re: /^请填写(.+)$/,
    en: (m, tr) => `Please enter ${tr(m[1])}`,
  },
  {
    re: /^无法添加节点：(.+)$/,
    en: (m, tr) => `Failed to add node: ${tr(m[1])}`,
  },
  {
    re: /^无法解析节点链接：(.+)$/,
    en: (m, tr) => `Failed to parse node link: ${tr(m[1])}`,
  },
  {
    re: /^订阅服务器返回 HTTP (\d+)$/,
    en: (m) => `Subscription server returned HTTP ${m[1]}`,
  },
  {
    re: /^获取订阅失败：(.+)$/,
    en: (m, tr) => `Failed to fetch subscription: ${tr(m[1])}`,
  },
  {
    re: /^无法解析订阅内容：(.+)$/,
    en: (m, tr) => `Failed to parse subscription content: ${tr(m[1])}`,
  },

  // ── download speed test (engine.cjs) ─────────────────────────────────────
  {
    re: /^测速配置校验失败(.*)$/,
    en: (m, tr) => `Speed test config validation failed${detailTail(m[1], tr)}`,
  },
  {
    re: /^临时测速核心启动失败(.*)$/,
    en: (m, tr) => `Temporary speed test core failed to start${detailTail(m[1], tr)}`,
  },
  {
    re: /^下载测速失败：(.+)$/,
    en: (m, tr) => `Download speed test failed: ${tr(m[1])}`,
  },
  {
    re: /^测速地址返回 HTTP (\d+)$/,
    en: (m) => `Speed test URL returned HTTP ${m[1]}`,
  },
  {
    re: /^代理 CONNECT 返回 HTTP (\d+)$/,
    en: (m) => `Proxy CONNECT returned HTTP ${m[1]}`,
  },
  {
    re: /^下载超时（(\d+) 秒）$/,
    en: (m) => `Download timed out (${m[1]} s)`,
  },
  {
    re: /^连接超时（(\d+) 秒）$/,
    en: (m) => `Connection timed out (${m[1]} s)`,
  },
  {
    // describeNetError(): `连接被重置（ECONNRESET）` etc. (code in parentheses)
    re: /^(连接被拒绝|连接被重置|连接超时|主机不可达|网络不可达|域名解析失败|域名解析超时|连接已断开|TLS 协议错误|TLS 证书校验失败|TLS 自签名证书校验失败|TLS 证书链校验失败|TLS 协议版本不匹配|HTTP 响应格式异常)（([A-Z0-9_]+)）$/,
    en: (m, tr) => `${tr(m[1])} (${m[2]})`,
  },
  {
    // per-server Ookla attempt details: `1.2.3.4：连接被拒绝（ECONNREFUSED）`
    re: /^([A-Za-z0-9_.:\[\]-]+)：(.+)$/,
    en: (m, tr) => `${m[1]}: ${tr(m[2])}`,
  },

  // ── speedtest.cjs (multi-source engine) ──────────────────────────────────
  {
    re: /^代理连接目标失败（CONNECT HTTP (.+?)）$/,
    en: (m, tr) => `Proxy failed to reach the target (CONNECT HTTP ${tr(m[1])})`,
  },
  {
    re: /^TLS 握手失败：(.+)$/,
    en: (m, tr) => `TLS handshake failed: ${tr(m[1])}`,
  },
  {
    re: /^TLS 连接失败：(.+)$/,
    en: (m, tr) => `TLS connection failed: ${tr(m[1])}`,
  },
  {
    re: /^WebSocket 连接错误：(.+)$/,
    en: (m, tr) => `WebSocket connection error: ${tr(m[1])}`,
  },
  {
    re: /^WebSocket 连接已关闭：(.+)$/,
    en: (m, tr) => `WebSocket connection closed: ${tr(m[1])}`,
  },
  {
    re: /^WebSocket 连接失败：(.+)$/,
    en: (m, tr) => `WebSocket connection failed: ${tr(m[1])}`,
  },
  {
    re: /^WebSocket 握手失败（HTTP (.+?)）$/,
    en: (m, tr) => `WebSocket handshake failed (HTTP ${tr(m[1])})`,
  },
  {
    re: /^WebSocket 握手失败：(.+)$/,
    en: (m, tr) => `WebSocket handshake failed: ${tr(m[1])}`,
  },
  {
    re: /^不支持的 WebSocket 帧类型（(.+?)）$/,
    en: (m) => `Unsupported WebSocket frame type (${m[1]})`,
  },
  {
    re: /^不支持的测速来源：(.+)$/,
    en: (m) => `Unsupported speed test source: ${m[1]}`,
  },
  {
    re: /^线程数需为 (\d+)–(\d+) 的整数$/,
    en: (m) => `Threads must be an integer between ${m[1]} and ${m[2]}`,
  },
  {
    re: /^测速时长需在 (.+?)–(\d+) 秒之间$/,
    en: (m) => `Test duration must be between ${m[1]} and ${m[2]} seconds`,
  },
  {
    re: /^测速已取消：(.+)$/,
    en: (m, tr) => `Speed test cancelled: ${tr(m[1])}`,
  },
  {
    re: /^测速失败：(.+)$/,
    en: (m, tr) => `Speed test failed: ${tr(m[1])}`,
  },
  {
    re: /^延迟测试失败：无法连接测速服务器（(.+)）$/,
    en: (m, tr) => `Latency test failed: could not connect to the speed test server (${tr(m[1])})`,
  },
  {
    re: /^延迟测试失败：测速服务器无响应(.*)$/,
    en: (m, tr) => `Latency test failed: no response from the speed test server${detailTail(m[1], tr)}`,
  },
  {
    re: /^延迟测试失败：Fast\.com 测速目标无响应(.*)$/,
    en: (m, tr) => `Latency test failed: no response from Fast.com test targets${detailTail(m[1], tr)}`,
  },
  {
    re: /^延迟测试失败：无法连接 Ookla 测速服务器（(.+)）$/,
    en: (m, tr) => `Latency test failed: could not connect to the Ookla speed test server (${tr(m[1])})`,
  },
  {
    re: /^Fast\.com 测速服务器请求失败：(.+)$/,
    en: (m, tr) => `Fast.com server request failed: ${tr(m[1])}`,
  },
  {
    re: /^Fast\.com 测速接口返回异常状态码（HTTP (\d+)）$/,
    en: (m) => `Fast.com API returned an unexpected status (HTTP ${m[1]})`,
  },
  {
    re: /^代理获取服务器列表失败（(.+?)），已回退直连获取列表；测速流量仍按所选模式进行$/,
    en: (m, tr) =>
      `Failed to fetch the server list via the proxy (${tr(m[1])}); fell back to a direct fetch. Speed test traffic still uses the selected mode.`,
  },
  {
    re: /^代理获取失败：(.+?)；直连回退也失败：(.+)$/,
    en: (m, tr) => `Proxy fetch failed: ${tr(m[1])}; direct fallback also failed: ${tr(m[2])}`,
  },
  {
    re: /^获取 Ookla 测速服务器失败：(.+)$/,
    en: (m, tr) => `Failed to fetch Ookla speed test servers: ${tr(m[1])}`,
  },
  {
    re: /^HI 握手失败：(.+)$/,
    en: (m, tr) => `HI handshake failed: ${tr(m[1])}`,
  },
  {
    re: /^直连获取失败：(.+)$/,
    en: (m, tr) => `Direct fetch failed: ${tr(m[1])}`,
  },

  // ── routing groups / rules (engine.cjs) ──────────────────────────────────
  {
    re: /^每个分组最多选择 (\d+) 个规则集$/,
    en: (m) => `A group can include at most ${m[1]} rule sets`,
  },
  {
    re: /^规则集名称无效：(.+)$/,
    en: (m, tr) => `Invalid rule set name: ${tr(m[1])}`,
  },
  {
    re: /^规则集不存在：(.+)$/,
    en: (m, tr) => `Rule set not found: ${tr(m[1])}`,
  },
  {
    re: /^每个分组最多添加 (\d+) 条组内规则$/,
    en: (m) => `A group can have at most ${m[1]} inline rules`,
  },
  {
    re: /^每个分组最多绑定 (\d+) 个节点$/,
    en: (m) => `A group can bind at most ${m[1]} nodes`,
  },
  {
    re: /^分组名称不能超过 (\d+) 个字符$/,
    en: (m) => `Group name cannot exceed ${m[1]} characters`,
  },
  {
    re: /^分组说明不能超过 (\d+) 个字符$/,
    en: (m) => `Group description cannot exceed ${m[1]} characters`,
  },
  {
    re: /^分组描述不能超过 (\d+) 个字符$/,
    en: (m) => `Group description cannot exceed ${m[1]} characters`,
  },
  {
    re: /^站点名称不能超过 (\d+) 个字符$/,
    en: (m) => `Site name cannot exceed ${m[1]} characters`,
  },
  {
    re: /^站点域名过长（最多 (\d+) 个字符）$/,
    en: (m) => `Site domain is too long (max ${m[1]} characters)`,
  },
  {
    re: /^站点域名格式无效：(.+)$/,
    en: (m) => `Invalid site domain: ${m[1]}`,
  },
  {
    re: /^IPv4 地址格式无效：(.+)$/,
    en: (m) => `Invalid IPv4 address: ${m[1]}`,
  },
  {
    re: /^Logo 数据过大（最多 (\d+) 个字符）$/,
    en: (m) => `Logo data is too large (max ${m[1]} characters)`,
  },
  {
    re: /^内置 Logo 无效：(.+)$/,
    en: (m) => `Invalid built-in logo: ${m[1]}`,
  },
  {
    re: /^所属分组不存在：(.+)$/,
    en: (m) => `Group not found: ${m[1]}`,
  },
  {
    re: /^分组图标无效：(.+)$/,
    en: (m) => `Invalid group icon: ${m[1]}`,
  },
  {
    re: /^保存站点配置失败：(.+)$/,
    en: (m, tr) => `Failed to save site catalog: ${tr(m[1])}`,
  },
  {
    re: /^分组名称已存在：(.+)$/,
    en: (m) => `Group name already exists: ${m[1]}`,
  },
  {
    re: /^分组不存在：(.+)$/,
    en: (m) => `Group not found: ${m[1]}`,
  },
  {
    re: /^站点名称已存在：(.+)$/,
    en: (m) => `Site name already exists: ${m[1]}`,
  },
  {
    re: /^站点不存在：(.+)$/,
    en: (m) => `Site not found: ${m[1]}`,
  },

  // ── DNS field validation ─────────────────────────────────────────────────
  {
    re: /^(\w+) 必须是布尔值$/,
    en: (m) => `${m[1]} must be a boolean`,
  },
  {
    re: /^(\w+) 必须是字符串$/,
    en: (m) => `${m[1]} must be a string`,
  },
  {
    re: /^(\w+) 不能为空$/,
    en: (m) => `${m[1]} cannot be empty`,
  },
  {
    re: /^(\w+) 过长$/,
    en: (m) => `${m[1]} is too long`,
  },
  {
    re: /^(\w+) 含有无效字符$/,
    en: (m) => `${m[1]} contains invalid characters`,
  },
  {
    re: /^(\w+) 必须是 1–65535 的整数$/,
    en: (m) => `${m[1]} must be an integer between 1 and 65535`,
  },
  {
    re: /^DNS 配置无效：(.+)$/,
    en: (m, tr) => `Invalid DNS configuration: ${tr(m[1])}`,
  },
  {
    re: /^本机核心 DNS 查询失败：(.+)$/,
    en: (m, tr) => `Local core DNS query failed: ${tr(m[1])}`,
  },
  {
    re: /^核心返回 HTTP (\d+)$/,
    en: (m) => `Core returned HTTP ${m[1]}`,
  },
  {
    re: /^系统解析暂不支持 (\w+) 类型$/,
    en: (m) => `System resolution does not support ${m[1]} queries yet`,
  },
  {
    re: /^系统 DNS 查询失败：(.+)$/,
    en: (m, tr) => `System DNS query failed: ${tr(m[1])}`,
  },
  {
    re: /^读取活动连接失败：(.+)$/,
    en: (m, tr) => `Failed to load active connections: ${tr(m[1])}`,
  },
  {
    re: /^断开连接失败：(.+)$/,
    en: (m, tr) => `Failed to close connection: ${tr(m[1])}`,
  },
  {
    re: /^断开全部连接失败：(.+)$/,
    en: (m, tr) => `Failed to close all connections: ${tr(m[1])}`,
  },
  {
    re: /^代理测速失败：(.+)$/,
    en: (m, tr) => `Proxy speed test failed: ${tr(m[1])}`,
  },
  {
    re: /^未找到接口 (\w+) (\/\S*)$/,
    en: (m) => `API endpoint not found: ${m[1]} ${m[2]}`,
  },

  // ── rule-set updater ─────────────────────────────────────────────────────
  {
    re: /^规则集服务配置无效：缺少 (.+)$/,
    en: (m) => `Invalid rule set service configuration: missing ${m[1]}`,
  },
  {
    re: /^下载失败：HTTP (.+)$/,
    en: (m, tr) => `Download failed: HTTP ${tr(m[1])}`,
  },
  {
    re: /^下载失败：网络错误（(.+?)）$/,
    en: (m) => `Download failed: network error (${m[1]})`,
  },
  {
    re: /^规则集 (.+?) 更新失败：(.+)$/,
    en: (m, tr) => `Rule set ${m[1]} failed to update: ${tr(m[2])}`,
  },
  {
    re: /^规则集更新失败（(.+?)）$/,
    en: (m) => `Rule set update failed (${m[1]})`,
  },

  // ── updates.cjs ──────────────────────────────────────────────────────────
  {
    re: /^GitHub 暂不可用，HTTP (\d+)$/,
    en: (m) => `GitHub is temporarily unavailable (HTTP ${m[1]})`,
  },
  {
    re: /^可升级至 (.+)$/,
    en: (m) => `Update available: ${m[1]}`,
  },
  {
    re: /^升级至 (.+)？$/,
    en: (m) => `Upgrade to ${m[1]}?`,
  },
  {
    re: /^(应用层|核心)回滚至上一版本？$/,
    en: (m, tr) => `Roll back ${tr(m[1])} to the previous version?`,
  },
  {
    re: /^(应用层|核心)升级至 (.+)？$/,
    en: (m, tr) => `Upgrade ${tr(m[1])} to ${m[2]}?`,
  },

  // ── network-tools.cjs ────────────────────────────────────────────────────
  {
    re: /^([^ ]+)必须是 (\d+)-(\d+) 之间的整数$/,
    en: (m, tr) => `${tr(m[1])} must be an integer between ${m[2]} and ${m[3]}`,
  },
  {
    re: /^([^ ]+)必须在 (\d+)-(\d+) 秒之间$/,
    en: (m, tr) => `${tr(m[1])} must be between ${m[2]} and ${m[3]} seconds`,
  },
  {
    re: /^Ping 命令执行失败：(.+)$/,
    en: (m, tr) => `Failed to run ping: ${tr(m[1])}`,
  },
  {
    re: /^证书检测失败：(.+)$/,
    en: (m, tr) => `Certificate check failed: ${tr(m[1])}`,
  },
  {
    re: /^([^：]+)：当前环境不支持 fetch$/,
    en: (m, tr) => `${tr(m[1])}: fetch is not supported in this environment`,
  },
  {
    re: /^([^：]+)：响应无效$/,
    en: (m, tr) => `${tr(m[1])}: invalid response`,
  },
  {
    re: /^([^：]+)：请求超时$/,
    en: (m, tr) => `${tr(m[1])}: request timed out`,
  },
  {
    re: /^([^：]+)：返回数据格式错误$/,
    en: (m, tr) => `${tr(m[1])}: invalid response format`,
  },
  {
    re: /^HTTP 错误$/,
    en: () => `HTTP error`,
  },
  {
    re: /^(IP 查询失败|DNS 泄漏检测失败)：(.+)$/,
    en: (m, tr) => `${tr(m[1])}: ${tr(m[2])}`,
  },
  {
    re: /^检测到 (\d+) 个中国 DNS 服务器，可能存在 DNS 泄漏$/,
    en: (m) => `Detected ${m[1]} China DNS server${m[1] === '1' ? '' : 's'}; DNS leakage is likely`,
  },
  {
    re: /^共检测到 (\d+) 个 DNS 服务器，其中 (\d+) 个位于中国：(.+)$/,
    en: (m, tr) =>
      `Detected ${m[1]} DNS server${m[1] === '1' ? '' : 's'}, ${m[2]} of them in China: ${dnsList(m[3], tr)}`,
  },
  {
    re: /^检测到 (\d+) 个境外 DNS 服务器：(.+)$/,
    en: (m, tr) => `Detected ${m[1]} overseas DNS server${m[1] === '1' ? '' : 's'}: ${dnsList(m[2], tr)}`,
  },
  {
    re: /^URL 编码失败：(.+)$/,
    en: (m, tr) => `URL encoding failed: ${tr(m[1])}`,
  },
  {
    re: /^URL 解码失败：(.+)$/,
    en: (m, tr) => `URL decoding failed: ${tr(m[1])}`,
  },
  {
    re: /^JWT 编码失败：(.+)$/,
    en: (m, tr) => `JWT encoding failed: ${tr(m[1])}`,
  },
  {
    re: /^不支持的加密操作：(.+)$/,
    en: (m, tr) => `Unsupported crypto operation: ${tr(m[1])}`,
  },

  // ── default generated names ──────────────────────────────────────────────
  {
    re: /^节点 (\d+)$/,
    en: (m) => `Node ${m[1]}`,
  },
]

const HINT_MARK = '；服务端提示：'

function applyRules(raw: string, lookup: BackendLookup, depth: number): string | undefined {
  const tr = (value: string): string => {
    const text = String(value ?? '')
    if (!text || !isHan(text)) return text
    const trimmed = text.trim()
    const exact = lookup(text) ?? (trimmed !== text ? lookup(trimmed) : undefined)
    if (exact !== undefined) return exact
    if (depth >= MAX_DEPTH) return text
    const nested = applyRules(trimmed !== text ? trimmed : text, lookup, depth + 1)
    return nested !== undefined ? nested : text
  }

  // DNS leak details may append a server-side hint to a translated sentence.
  const hintAt = raw.indexOf(HINT_MARK)
  if (hintAt > 0) {
    const base = raw.slice(0, hintAt)
    const translated = tr(base)
    if (translated !== base) return `${translated}; server hint: ${raw.slice(hintAt + HINT_MARK.length)}`
  }

  for (const rule of RULES) {
    const match = rule.re.exec(raw)
    if (match) return rule.en(match as RegExpExecArray, tr)
  }

  return undefined
}

export function applyBackendPatterns(text: string, lookup: BackendLookup): string | undefined {
  const raw = String(text ?? '')
  if (!raw) return undefined
  const exact = lookup(raw)
  if (exact !== undefined) return exact
  if (!isHan(raw)) return undefined
  return applyRules(raw, lookup, 0)
}
