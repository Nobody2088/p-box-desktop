import type {
  CoreStatus,
  ElectronBootstrap,
  LicenseInfo,
  NodeItem,
  ProxyEntry,
  ProxyLogEntry,
  ProxySettings,
  ProxyStatus,
  RuleItem,
  RuntimeInfo,
  SystemInfo,
  SystemProxyState,
  TrafficHistoryResponse,
  TrafficNodeUsageResponse,
  TrafficStatsResponse,
  TrafficSummaryResponse,
} from './types'
import { getLocale, localizeBackendText } from '../i18n'

const isEnglishUi = () => getLocale() === 'en'
const geoLang = () => (isEnglishUi() ? 'en' : 'zh-CN')

export class ApiError extends Error {
  status?: number
  detail?: unknown
  constructor(message: string, status?: number, detail?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
  }
}

export class BootFailure extends Error {
  engine?: RuntimeInfo['engine']
  logTail: string[]
  constructor(message: string, engine?: RuntimeInfo['engine'], logTail: string[] = []) {
    super(message)
    this.name = 'BootFailure'
    this.engine = engine
    this.logTail = logTail
  }
}

let runtime: RuntimeInfo | null = null
const runtimeListeners = new Set<(rt: RuntimeInfo) => void>()

export function getRuntime(): RuntimeInfo | null {
  return runtime
}

export function setRuntime(next: RuntimeInfo | null): void {
  runtime = next
  if (next) runtimeListeners.forEach((fn) => fn(next))
}

export function subscribeRuntime(fn: (rt: RuntimeInfo) => void): () => void {
  runtimeListeners.add(fn)
  return () => runtimeListeners.delete(fn)
}

function normalizeBootstrap(b: ElectronBootstrap): RuntimeInfo {
  if (!b.apiBase || !b.token) {
    throw new BootFailure(
      b.engine?.error || (isEnglishUi() ? 'The local P-BOX engine is not ready yet. Check the diagnostic log.' : '本机 P-BOX 引擎尚未就绪，请查看诊断日志。'),
      b.engine,
      b.engine?.logTail || [],
    )
  }
  return {
    mode: 'desktop',
    platform: b.platform,
    firstLaunch: b.firstLaunch,
    apiBase: b.apiBase.replace(/\/$/, ''),
    token: b.token,
    version: b.version || '0.0.2',
    isDev: b.isDev,
    consoleAvailable: b.consoleAvailable !== false,
    engine: b.engine,
  }
}

/**
 * Resolve where the PBox API lives. In Electron this waits for the main process
 * to boot the loopback engine and logs in; in plain Vite development it uses the
 * same-origin proxy already configured in vite.config.ts.
 */
export async function initRuntime(): Promise<RuntimeInfo> {
  if (runtime) return runtime
  if (typeof window !== 'undefined' && window.pbox?.bootstrap) {
    let b: ElectronBootstrap
    try {
      b = await window.pbox.bootstrap()
    } catch (err) {
      throw new BootFailure(err instanceof Error ? err.message : String(err))
    }
    const rt = normalizeBootstrap(b)
    if (b.restoredPrefs) (await import('./prefs')).setPrefs(b.restoredPrefs)
    setRuntime(rt)
    return rt
  }

  const platform =
    typeof navigator !== 'undefined' && /win/i.test(navigator.platform || navigator.userAgent)
      ? 'win32'
      : 'darwin'
  const rt: RuntimeInfo = {
    mode: 'web',
    platform,
    apiBase: '',
    token: localStorage.getItem('pbox-dev-token') || '',
    version: 'dev',
    consoleAvailable: true,
  }
  setRuntime(rt)
  return rt
}

export async function restartDesktopEngine(): Promise<RuntimeInfo | null> {
  if (!window.pbox?.restartEngine) return null
  const result = await window.pbox.restartEngine()
  if (result?.ok !== false && result?.apiBase && result?.token) {
    const rt: RuntimeInfo = {
      ...(runtime as RuntimeInfo),
      mode: 'desktop',
      apiBase: result.apiBase.replace(/\/$/, ''),
      token: result.token,
      engine: result.engine,
    }
    setRuntime(rt)
    return rt
  }
  throw new BootFailure(result?.error || (isEnglishUi() ? 'Engine restart failed' : '引擎重启失败'), result?.engine)
}

export function hasDesktopBridge(): boolean {
  return typeof window !== 'undefined' && !!window.pbox
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!/^https?:\/\//i.test(url)) return
  if (window.pbox?.openExternal) {
    await window.pbox.openExternal(url)
    return
  }
  window.open(url, '_blank', 'noopener,noreferrer')
}

function buildUrl(path: string): string {
  const base = runtime?.apiBase || ''
  if (/^https?:\/\//i.test(path)) return path
  return `${base}${path.startsWith('/') ? path : `/${path}`}`
}

interface RequestOptions {
  method?: string
  body?: unknown
  timeoutMs?: number
  signal?: AbortSignal
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const url = buildUrl(path)
  const controller = new AbortController()
  const timeoutMs = options.timeoutMs ?? 30_000
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  const onAbort = () => controller.abort()
  if (options.signal?.aborted) controller.abort()
  else if (options.signal) options.signal.addEventListener('abort', onAbort, { once: true })

  const headers: Record<string, string> = { Accept: 'application/json' }
  const token = runtime?.token
  if (token) headers.Authorization = `Bearer ${token}`
  let body: BodyInit | undefined
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(options.body)
  }

  try {
    let response: Response
    try {
      response = await fetch(url, {
        method: options.method || 'GET',
        headers,
        body,
        credentials: 'include',
        signal: controller.signal,
      })
    } catch (err) {
      if (controller.signal.aborted) throw new ApiError(isEnglishUi() ? 'Request timed out. Please try again later.' : '请求超时，请稍后重试', 408)
      throw new ApiError(isEnglishUi() ? 'Unable to reach the local P-BOX engine. Check Diagnostics in Settings.' : '无法连接 P-BOX 本机引擎，请在设置中查看诊断信息。', 0, err)
    }

    const text = await response.text()
    let payload: unknown = null
    if (text) {
      try {
        payload = JSON.parse(text)
      } catch {
        payload = text
      }
    }

    const rec = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null
    if (!response.ok) {
      const rawMessage =
        (rec && (typeof rec.error === 'string' ? rec.error : typeof rec.message === 'string' ? rec.message : '')) ||
        (typeof payload === 'string' && payload.slice(0, 180)) ||
        (isEnglishUi() ? `Request failed (HTTP ${response.status})` : `请求失败（HTTP ${response.status}）`)
      const message = localizeBackendText(rawMessage)
      throw new ApiError(message, response.status, payload)
    }
    if (rec && 'code' in rec && rec.code !== 0) {
      throw new ApiError(
        localizeBackendText(
          (typeof rec.message === 'string' && rec.message) ||
            (typeof rec.error === 'string' && rec.error) ||
            (isEnglishUi() ? 'P-BOX returned an error' : 'P-BOX 返回错误'),
        ),
        200,
        payload,
      )
    }
    if (rec && 'code' in rec && rec.code === 0) {
      return (('data' in rec ? rec.data : rec) ?? ({} as T)) as T
    }
    return payload as T
  } finally {
    window.clearTimeout(timer)
    if (options.signal) options.signal.removeEventListener('abort', onAbort)
  }
}

const get = <T>(path: string, opts?: RequestOptions) => request<T>(path, { ...opts, method: 'GET' })
const post = <T>(path: string, body?: unknown, opts?: RequestOptions) =>
  request<T>(path, { ...opts, method: 'POST', body })
const put = <T>(path: string, body?: unknown, opts?: RequestOptions) =>
  request<T>(path, { ...opts, method: 'PUT', body })
const patch = <T>(path: string, body?: unknown, opts?: RequestOptions) =>
  request<T>(path, { ...opts, method: 'PATCH', body })
const del = <T>(path: string, opts?: RequestOptions) => request<T>(path, { ...opts, method: 'DELETE' })

export function wsUrl(path: string): string {
  let base = runtime?.apiBase || ''
  let url: URL
  if (base) {
    url = new URL(base)
  } else {
    url = new URL(window.location.href)
  }
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  const qIndex = path.indexOf('?')
  const pathname = qIndex >= 0 ? path.slice(0, qIndex) : path
  const search = qIndex >= 0 ? path.slice(qIndex + 1) : ''
  url.pathname = pathname.startsWith('/') ? pathname : `/${pathname}`
  url.search = search
  if (runtime?.token) url.searchParams.set('token', runtime.token)
  return url.toString()
}

export const api = {
  // ── meta & license ────────────────────────────────────────────────────────
  systemInfo: () => get<SystemInfo>('/api/system/info'),
  licenseStatus: () => get<{ success?: boolean; license?: LicenseInfo }>(
    '/api/license/status',
  ),
  authCheck: () => get<{ enabled: boolean; authenticated: boolean }>('/api/auth/check'),

  // ── proxy lifecycle ───────────────────────────────────────────────────────
  proxyStatus: () => get<ProxyStatus>('/api/proxy/status'),
  proxyStart: () => post<{ message?: string; status?: ProxyStatus }>('/api/proxy/start', undefined, { timeoutMs: 180_000 }),
  proxyStop: () => post<{ message?: string; status?: ProxyStatus }>('/api/proxy/stop', undefined, { timeoutMs: 70_000 }),
  proxyRestart: () => post<{ message?: string }>('/api/proxy/restart', undefined, { timeoutMs: 180_000 }),
  proxyLogs: (limit = 200) => get<string[]>(`/api/proxy/logs?limit=${limit}`),
  routeStats: () => get<import('./types').RouteStats>('/api/proxy/route-stats'),
  setMode: (mode: string) => put<unknown>('/api/proxy/mode', { mode },{timeoutMs:300_000}),
  setTransparentMode: (mode: string,restoreProxy=false) =>
    put<{ mode?: string; settings?: ProxySettings }>('/api/proxy/transparent', { mode,restoreProxy }, { timeoutMs: 220_000 }),
  proxyConfig: () => get<import('./types').ProxyConfig>('/api/proxy/config'),
  proxySettings: () => get<ProxySettings>('/api/proxy/settings'),
  userPreferences: () => get<Record<string, unknown>>('/api/proxy/user-preferences'),
  saveGroupSelection: (group_name: string, selected_node: string) =>
    put<unknown>('/api/proxy/group-selections', { group_name, selected_node }),

  // ── nodes & proxy groups ──────────────────────────────────────────────────
  nodes: () => get<NodeItem[]>('/api/nodes'),
  nodeCountry: (id: string) =>
    get<{ server: string; countryCode: string | null }>(`/api/desktop/nodes/${encodeURIComponent(id)}/country`),
  egress: () => get<import('./types').EgressPolicy>('/api/desktop/egress'),
  saveEgress: (v: import('./types').EgressPolicy) => put<import('./types').EgressPolicy>('/api/desktop/egress',v,{timeoutMs:300_000}),
  followEgress: () => post<{selectedNode:string}>('/api/desktop/egress/follow',{}),
  selectNode: (name: string) => put<{ selectedNode: string }>('/api/desktop/select-node', { name }),
  proxies: () => get<{ proxies: Record<string, ProxyEntry> }>('/api/proxy/proxies'),
  selectProxy: (group: string, name: string) =>
    put<unknown>(`/api/proxy/proxies/${encodeURIComponent(group)}`, { name }),
  testNodeDelays: (ids: string[], url: string, batchId: string) =>
    post<Array<{ id: string; delay: number; lastTest: number; delayFailure?: NodeItem['delayFailure'] }>>('/api/desktop/nodes/delays', { ids, url, batchId }, { timeoutMs: 180_000 }),
  cancelNodeTests: (batchId: string) =>
    post<{ cancelled: boolean }>('/api/desktop/nodes/cancel-tests', { batchId }),
  nodeSpeedProgress: () => get<Partial<import('./types').NodeSpeedProgress> & { items?: import('./types').NodeSpeedProgress[] }>('/api/desktop/nodes/speed-progress'),
  probeDelay: (name: string, url: string, timeout = 5000) =>
    get<{ delay?: number }>(
      `/api/proxy/proxies/${encodeURIComponent(name)}/delay?url=${encodeURIComponent(url)}&timeout=${timeout}`,
      { timeoutMs: timeout + 8000 },
    ),
  nodeTest: (id: string) => post<unknown>('/api/nodes/test', { id }, { timeoutMs: 20_000 }),

  // ── rules ─────────────────────────────────────────────────────────────────
  rules: () => get<{ rules: RuleItem[] }>('/api/proxy/rules'),
  toggleRule: (index: number, disabled: boolean) =>
    put<unknown>('/api/proxy/rules/toggle', { index, disabled }),

  // ── core ──────────────────────────────────────────────────────────────────
  coreStatus: () => get<CoreStatus>('/api/core/status'),

  // ── system proxy ──────────────────────────────────────────────────────────
  systemProxyStatus: () => get<SystemProxyState>('/api/system/proxy/status'),
  enableSystemProxy: (host: string, port: number) =>
    post<unknown>('/api/system/proxy/enable', { host, port }, { timeoutMs: 90_000 }),
  disableSystemProxy: () => post<unknown>('/api/system/proxy/disable', undefined, { timeoutMs: 90_000 }),

  // ── traffic ───────────────────────────────────────────────────────────────
  trafficHistory: (range: '7d' | '30d' | '90d' | '365d' = '7d') =>
    get<TrafficHistoryResponse>(`/api/traffic/history?range=${range}`),
  trafficSummary: (range: '7d' | '30d' | '90d' | '365d' = '7d') =>
    get<TrafficSummaryResponse>(`/api/traffic/summary?range=${range}`),
  trafficNodes: (range: '7d' | '30d' | '90d' | '365d' = '7d') =>
    get<TrafficNodeUsageResponse>(`/api/traffic/nodes?range=${range}`),
  trafficStats: () => get<TrafficStatsResponse>('/api/traffic/statistics'),
  trafficLive: () => get<{ up: number; down: number; connected: boolean }>('/api/traffic/live'),

  // ── standalone desktop engine: native node / subscription / routing data ──
  desktopSettings: () => get<import('./types').DesktopSettingsResponse>('/api/desktop/settings'),
  updateDesktopSettings: (patchData: Partial<import('./types').DesktopSettings>) =>
    patch<import('./types').DesktopSettingsResponse>('/api/desktop/settings', patchData, { timeoutMs: 60_000 }),
  addNode: (input: import('./types').NodeAddInput) =>
    post<import('./types').NodeMutationResponse>('/api/desktop/nodes', input, { timeoutMs: 60_000 }),
  importNodeLinks: (text: string) =>
    post<import('./types').NodeMutationResponse>('/api/desktop/nodes/import', { text }, { timeoutMs: 60_000 }),
  nodeAddress: (id: string, current: boolean, signal: AbortSignal, lang = 'zh') =>
    post<import('./types').NodeAddressResult>(
      '/api/desktop/nodes/address', {id, current, lang}, {signal, timeoutMs:20000}),
  nodeDetails: (id: string) =>
    post<{ name: string; revision: string; config: Record<string, unknown> }>(`/api/desktop/nodes/${encodeURIComponent(id)}/details`),
  shareNode: (id: string) =>
    post<{ link: string }>(`/api/desktop/nodes/${encodeURIComponent(id)}/share`),
  updateNode: (id: string, data: { enabled?: boolean; name?: string; config?: Record<string, unknown>; revision?: string }) =>
    patch<import('./types').NodeMutationResponse>(`/api/desktop/nodes/${encodeURIComponent(id)}`, data, { timeoutMs: 60_000 }),
  deleteNode: (id: string) =>
    del<import('./types').NodeMutationResponse>(`/api/desktop/nodes/${encodeURIComponent(id)}`, { timeoutMs: 60_000 }),
  deleteNodes: (input: import('./types').NodeDeleteBatchInput) =>
    post<import('./types').NodeDeleteBatchResponse>('/api/desktop/nodes/delete-batch', input, { timeoutMs: 60_000 }),
  testNodeDownloadSpeed: (id: string, options: { batchId: string; pingUrl: string; mixed?: boolean; url?: string; timeoutMs?: number }) =>
    post<import('./types').NodeDownloadSpeedResult>(
      `/api/desktop/nodes/${encodeURIComponent(id)}/speedtest`,
      options || {},
      { timeoutMs: 90_000 },
    ),
  subscriptions: () => get<{ subscriptions: import('./types').SubscriptionView[] }>('/api/desktop/subscriptions'),
  addSubscription: (input: import('./types').SubscriptionInput) =>
    post<import('./types').NodeMutationResponse>('/api/desktop/subscriptions', input, { timeoutMs: 45_000 }),
  updateSubscription: (id: string, input:
    | { autoUpdateHours: number; mieruFrontId?: never; enabled?: never }
    | { mieruFrontId: string; autoUpdateHours?: never; enabled?: never }
    | { enabled: boolean; autoUpdateHours?: never; mieruFrontId?: never }) =>
    put<{ subscriptions: import('./types').SubscriptionView[]; subscription: import('./types').SubscriptionView; frontNeedsSetup?: boolean }>(
      `/api/desktop/subscriptions/${encodeURIComponent(id)}`, input, { timeoutMs: 75_000 },
    ),
  refreshSubscription: (id: string) =>
    post<import('./types').NodeMutationResponse>(`/api/desktop/subscriptions/${encodeURIComponent(id)}/refresh`, undefined, { timeoutMs: 45_000 }),
  deleteSubscription: (id: string) =>
    del<import('./types').NodeMutationResponse>(`/api/desktop/subscriptions/${encodeURIComponent(id)}`, { timeoutMs: 60_000 }),
  routeGroups: () => get<import('./types').RouteGroupsResponse>('/api/desktop/route-groups'),
  createRouteGroup: (input: import('./types').RouteGroupCreateInput) =>
    post<import('./types').RouteGroupsResponse>('/api/desktop/route-groups', input, { timeoutMs: 75_000 }),
  updateRouteGroup: (id: string, data: import('./types').RouteGroupInput) =>
    patch<import('./types').RouteGroupsResponse>(`/api/desktop/route-groups/${encodeURIComponent(id)}`, data, { timeoutMs: 75_000 }),
  deleteRouteGroup: (id: string) =>
    del<import('./types').RouteGroupsResponse>(`/api/desktop/route-groups/${encodeURIComponent(id)}`, { timeoutMs: 75_000 }),
  reorderRouteGroups: (ids: string[]) =>
    post<import('./types').RouteGroupsResponse>('/api/desktop/route-groups/reorder', { ids }, { timeoutMs: 75_000 }),
  resetRouteGroups: () =>
    post<import('./types').RouteGroupsResponse>('/api/desktop/route-groups/reset', undefined, { timeoutMs: 75_000 }),
  addCustomRule: (input: { type: string; value: string; target: string }) =>
    post<import('./types').RouteGroupsResponse>('/api/desktop/custom-rules', input, { timeoutMs: 75_000 }),
  deleteCustomRule: (id: string) =>
    del<import('./types').RouteGroupsResponse>(`/api/desktop/custom-rules/${encodeURIComponent(id)}`, { timeoutMs: 75_000 }),
  toggleCustomRule: (id: string, enabled: boolean) =>
    patch<import('./types').RouteGroupsResponse>(`/api/desktop/custom-rules/${encodeURIComponent(id)}`, { enabled }, { timeoutMs: 75_000 }),

  // ── rule-set updater ──────────────────────────────────────────────────────
  rulesets: () => get<import('./types').RulesetStatus>('/api/desktop/rulesets'),
  updateRulesetSettings: (patchData: Partial<import('./types').RulesetSettings>) =>
    patch<import('./types').RulesetStatus>('/api/desktop/rulesets/settings', patchData, { timeoutMs: 30_000 }),
  updateAllRulesets: () =>
    post<import('./types').RulesetStatus>('/api/desktop/rulesets/update', undefined, { timeoutMs: 30_000 }),
  updateRuleset: (tag: string) =>
    post<import('./types').RulesetStatus>(`/api/desktop/rulesets/update/${encodeURIComponent(tag)}`, undefined, { timeoutMs: 30_000 }),

  // ── standalone desktop engine: DNS / core management / connections ────────
  dnsConfig: () => get<{ dns: import('./types').DnsConfig }>('/api/desktop/dns'),
  updateDnsConfig: (patchData: Partial<import('./types').DnsConfig>) =>
    patch<{ dns: import('./types').DnsConfig; status?: ProxyStatus }>('/api/desktop/dns', patchData, { timeoutMs: 70_000 }),
  resetDnsConfig: () =>
    post<{ dns: import('./types').DnsConfig; status?: ProxyStatus }>('/api/desktop/dns/reset', undefined, { timeoutMs: 70_000 }),
  dnsQuery: (name: string, type = 'A') =>
    get<import('./types').DnsQueryResult>(
      `/api/desktop/dns/query?name=${encodeURIComponent(name)}&type=${encodeURIComponent(type)}`,
      { timeoutMs: 15_000 },
    ),
  coreManage: () => get<import('./types').CoreManageInfo>('/api/desktop/core'),
  connections: () => get<import('./types').ConnectionsResponse>('/api/desktop/connections'),
  closeConnection: (id: string) =>
    del<{ ok: boolean }>(`/api/desktop/connections/${encodeURIComponent(id)}`),
  closeAllConnections: () => del<{ ok: boolean }>('/api/desktop/connections'),

  // ── network toolkit (IP / ping / port scan / site check / DNS leak / speed / cert / crypto) ──
  toolsMeta: () => get<import('./types').ToolsMeta>('/api/desktop/tools/meta', { timeoutMs: 15_000 }),
  toolsPing: (input: {
    host: string
    type?: import('./types').ToolsPingType
    count?: number
    timeout?: number
    interval?: number
    port?: number
  }) => post<import('./types').ToolsPingResult>('/api/desktop/tools/ping', input, { timeoutMs: 60_000 }),
  toolsPortScan: (input: { hosts: string; ports?: string; timeout?: number; scanType?: string }) =>
    post<import('./types').ToolsPortScanResult>('/api/desktop/tools/portscan', input, { timeoutMs: 70_000 }),
  toolsSiteCheck: (input: { checkType?: 'tcp' | 'icmp'; siteId?: string }) =>
    post<import('./types').ToolsSiteCheckResult>('/api/desktop/tools/sitecheck', input, { timeoutMs: 70_000 }),
  // Site catalog (custom groups / sites / logos). Every mutation returns the full
  // merged catalog plus `site` (site create/update) or `removedSites` (cascade/reset).
  toolsSiteGroupCreate: (input: import('./types').ToolsSiteGroupCreateInput) =>
    post<import('./types').ToolsSiteCatalog>('/api/desktop/tools/site-groups', input, { timeoutMs: 20_000 }),
  toolsSiteGroupUpdate: (id: string, input: import('./types').ToolsSiteGroupUpdateInput) =>
    patch<import('./types').ToolsSiteCatalog>(
      `/api/desktop/tools/site-groups/${encodeURIComponent(id)}`,
      input,
      { timeoutMs: 20_000 },
    ),
  toolsSiteGroupDelete: (id: string) =>
    del<import('./types').ToolsSiteCatalog>(`/api/desktop/tools/site-groups/${encodeURIComponent(id)}`, {
      timeoutMs: 20_000,
    }),
  toolsSiteCreate: (input: import('./types').ToolsSiteCreateInput) =>
    post<import('./types').ToolsSiteCatalog>('/api/desktop/tools/sites', input, { timeoutMs: 20_000 }),
  toolsSiteUpdate: (id: string, input: import('./types').ToolsSiteUpdateInput) =>
    patch<import('./types').ToolsSiteCatalog>(`/api/desktop/tools/sites/${encodeURIComponent(id)}`, input, {
      timeoutMs: 20_000,
    }),
  toolsSiteDelete: (id: string) =>
    del<import('./types').ToolsSiteCatalog>(`/api/desktop/tools/sites/${encodeURIComponent(id)}`, {
      timeoutMs: 20_000,
    }),
  toolsSitesReset: () =>
    post<import('./types').ToolsSiteCatalog>('/api/desktop/tools/sites/reset', undefined, { timeoutMs: 20_000 }),
  toolsMyIp: () =>
    get<import('./types').ToolsLocation>(`/api/desktop/tools/ip/myip?lang=${geoLang()}`, { timeoutMs: 30_000 }),
  toolsLookupIp: (ip: string) =>
    post<import('./types').ToolsLocation>('/api/desktop/tools/ip/lookup', { ip, lang: geoLang() }, { timeoutMs: 30_000 }),
  toolsDnsLeak: (signal?: AbortSignal) =>
    get<import('./types').ToolsDnsLeakResult>(`/api/desktop/tools/dnsleak?lang=${geoLang()}`, { timeoutMs: 50_000, signal }),
  toolsSpeedOptions: () =>
    get<import('./types').ToolsSpeedTestOptions>('/api/desktop/tools/speedtest/options', { timeoutMs: 15_000 }),
  toolsSpeedServers: (mode: import('./types').ToolsSpeedTestMode, force = false) =>
    get<import('./types').ToolsSpeedTestServers>(
      `/api/desktop/tools/speedtest/servers?mode=${encodeURIComponent(mode)}${force ? '&force=1' : ''}`,
      { timeoutMs: 30_000 },
    ),
  toolsSpeedStart: (input: import('./types').ToolsSpeedTestStartInput) =>
    post<import('./types').ToolsSpeedTestJob>('/api/desktop/tools/speedtest/start', input, { timeoutMs: 30_000 }),
  toolsSpeedStatus: (testId?: string) =>
    get<import('./types').ToolsSpeedTestJob>(
      `/api/desktop/tools/speedtest/status${testId ? `?testId=${encodeURIComponent(testId)}` : ''}`,
      { timeoutMs: 15_000 },
    ),
  toolsSpeedStop: (testId?: string) =>
    post<import('./types').ToolsSpeedTestJob>('/api/desktop/tools/speedtest/stop', { testId }, { timeoutMs: 15_000 }),
  toolsSpeedHistory: () =>
    get<import('./types').ToolsSpeedTestHistory>('/api/desktop/tools/speedtest/history', { timeoutMs: 15_000 }),
  toolsSpeedDeleteHistory: (id: string) =>
    del<import('./types').ToolsSpeedTestHistory>(
      `/api/desktop/tools/speedtest/history/${encodeURIComponent(id)}`,
      { timeoutMs: 15_000 },
    ),
  toolsSpeedClearHistory: () =>
    del<import('./types').ToolsSpeedTestHistory>('/api/desktop/tools/speedtest/history', { timeoutMs: 15_000 }),
  toolsCertCheck: (host: string, port?: number) =>
    post<import('./types').ToolsCertResult>('/api/desktop/tools/cert', { host, port }, { timeoutMs: 25_000 }),
  toolsCrypto: (action: string, body: Record<string, unknown>) =>
    post<import('./types').ToolsCryptoResponse>(
      `/api/desktop/tools/crypto/${action}`,
      body,
      { timeoutMs: 15_000 },
    ),
  toolsUuid: (count = 1) =>
    get<import('./types').ToolsCryptoResponse>(`/api/desktop/tools/crypto/uuid?count=${Math.max(1, Math.min(20, count))}`),
}

export type { ProxyLogEntry }
