export type SkinCode = 'a' | 'b' | 'c'
export type OsLook = 'mac' | 'win'
export type RouteId = 'overview' | 'nodes' | 'rules' | 'traffic' | 'logs' | 'tools' | 'settings' | 'advanced'

export interface SkinMeta {
  code: SkinCode
  name: string
  latin: string
  tagline: string
  accent: string
  index: number
}

export const SKINS: SkinMeta[] = [
  { code: 'a', name: '晴川', latin: 'QINGCHUAN', tagline: '枫林与雪景 · 随连接切换季节', accent: '#2962E8', index: 0 },
  { code: 'b', name: '星航', latin: 'XINGHANG', tagline: '夜间地球 · 航线与节点列表', accent: '#9985ff', index: 1 },
  { code: 'c', name: '深潜', latin: 'DEEP DIVE', tagline: '深海微光 · 流量律动', accent: '#72e8e0', index: 2 },
]

export type ProxyMode = 'rule' | 'global' | 'direct'
export type TransparentMode = 'off' | 'tun' | 'tproxy' | 'redirect'
export type CoreType = 'singbox'

export interface ProxyStatus {
  healthRevision?: number
  egress?: EgressSummary
  selectedNode?: string
  running: boolean
  stopping?: boolean
  starting?: boolean
  transition?: 'connecting' | 'disconnecting' | 'restarting'
  coreType: CoreType
  coreVersion?: string
  mode: ProxyMode | string
  mixedPort: number
  socksPort: number
  socksPortEnabled?: boolean
  httpPort?: number
  httpPortEnabled?: boolean
  allowLan?: boolean
  tunEnabled?: boolean
  transparentMode: TransparentMode | string
  uptime: number
  platform?: string
  arch?: string
  devMode?: boolean
  supportedModes?: string[]
  tunUnavailableReason?:string
  startTime?: string
  configPath?: string
  apiAddress?: string
}

export interface CoreInfo {
  name: string
  version: string
  installed: boolean
  path?: string
}

export interface CoreStatus {
  currentCore: CoreType | string
  cores: Record<string, CoreInfo>
}

export interface NodeItem {
  countryCode?: string | null
  id: string
  name: string
  type: string
  server: string
  serverPort: number
  subscriptionId?: string
  source?: string
  isManual?: boolean
  enabled: boolean
  delay: number
  lastTest?: number
  delayFailure?: 'dns' | 'ipv6' | 'reality' | 'tls' | 'timeout' | 'connection' | 'config' | 'core'
  displayName?: string
  localOverride?: boolean
  protocolNodeName?: string
  nodeGroup?: string
  /** Last measured download throughput in Mbps (temporary speed test). */
  downloadFailed?: boolean
  downloadSpeed?: number
  downloadSpeedAt?: string
  downloadDurationMs?: number
  downloadBytes?: number
  urlDelay?: number
}

export interface NodeAddressGeo {
  /** Country name returned by the GeoIP service, already in the UI language. */
  country: string
  /** ISO 3166-1 alpha-2 code used for localized country labels. */
  countryCode: string
  /** City name only; the overview joins it with the country as 国家-城市. */
  city: string
}

export interface NodeAddressResult {
  entryIps: string[]
  targetIps: string[]
  candidate: boolean
  targetCandidate: boolean
  hops: number
  exit: string | null
  error: 'timeout' | 'failed' | null
  reason?: NonNullable<NodeItem['delayFailure']> | 'provider' | 'rate' | 'path_tls' | 'path_timeout' | 'path_reality' | 'path_dns' | 'path_connection'
  entryGeo: NodeAddressGeo | null
  targetGeo: NodeAddressGeo | null
  exitGeo: NodeAddressGeo | null
}

export interface NodeSpeedProgress {
  id: string
  mbps?: number
  delay?: number
}

/** Result of POST /api/desktop/nodes/:id/speedtest (download throughput, Mbps). */
export interface NodeDownloadSpeedResult {
  delay: number
  nodeId: string
  nodeName: string
  downloadMbps: number
  downloadBytes: number
  durationMs: number
  url: string
  testedAt: string
}

export interface ProxyEntry {
  name: string
  type: string
  now?: string
  all?: string[]
  history?: { delay?: number; time?: string }[]
  udp?: boolean
  alive?: boolean
}

export interface RuleExtra {
  disabled?: boolean
  hitCount?: number
  missCount?: number
  hitAt?: string
  missAt?: string
}

export interface RuleItem {
  index?: number
  type: string
  payload: string
  proxy: string
  size?: number
  extra?: RuleExtra
  _pbox_id?: string
}

export interface SystemProxyState {
  pending?:boolean
  enabled: boolean
  host: string
  port: number
}

export interface ProxyConfig {
  mixedPort: number
  socksPort: number
  mode: string
  tunEnabled?: boolean
  transparentMode?: TransparentMode | string
  autoStart?: boolean
  autoStartDelay?: number
  allowLan?: boolean
  [key: string]: unknown
}

export interface RouteStats {
  totalHits?: number
  matchedHits?: number
  unmatchedHits?: number
  unmatchedPercent?: number
  directHits?: number
  proxyHits?: number
  directPercent?: number
  proxyPercent?: number
  recentUnmatched?: { host: string; ip?: string; count: number; routedTo: string }[]
  topRules?: { ruleTag: string; hitCount: number; outbound: string }[]
  lastUpdated?: number
}

export interface TrafficRecord {
  id?: number
  coreType?: string
  date: string
  upload: number
  download: number
  directUpload?: number
  directDownload?: number
  proxyUpload?: number
  proxyDownload?: number
}

export interface TrafficHistoryResponse {
  coreType?: string
  startDate: string
  endDate: string
  records: TrafficRecord[]
}

export interface TrafficSummary {
  totalUpload: number
  totalDownload: number
  totalDirectUpload?: number
  totalDirectDownload?: number
  totalProxyUpload?: number
  totalProxyDownload?: number
}

export interface TrafficSummaryResponse {
  coreType?: string
  startDate: string
  endDate: string
  summary: TrafficSummary
}

export interface TrafficStatsResponse {
  totalUpload: number
  totalDownload: number
  totalTraffic: number
  totalRecords: number
  startDate?: string
  endDate?: string
  coreStats?: Record<string, { upload: number; download: number; records: number }>
}

export interface TrafficNodeUsageDay {
  date: string
  upload: number
  download: number
  total: number
}

export interface TrafficNodeUsageItem {
  key: string
  nodeId?: string | null
  name: string
  kind: 'node' | 'direct' | 'unattributed'
  upload: number
  download: number
  total: number
  days: TrafficNodeUsageDay[]
}

export interface TrafficNodeUsageResponse {
  startDate: string
  endDate: string
  coreType?: string
  totalUpload: number
  totalDownload: number
  attributedUpload?: number
  attributedDownload?: number
  legacyDays: string[]
  items: TrafficNodeUsageItem[]
}

export interface SystemInfo {
  name: string
  version: string
  platform: string
  buildTime?: string
  supports_reboot?: boolean
}

export interface LicenseInfo {
  valid: boolean
  plan: string
  features?: string[]
  expiresAt?: number
  key?: string
}

export interface BackendLogEntry {
  time: string
  level: string
  message: string
}

export interface ProxyLogEntry {
  type?: string
  payload?: string
  /** backend raw line */
  line?: string
  time?: string
}

export interface ConnectionItem {
  id: string
  metadata?: {
    network?: string
    type?: string
    host?: string
    destinationIP?: string
    destinationPort?: string | number
    sourceIP?: string
    sourcePort?: string | number
    process?: string
    processPath?: string
    inboundName?: string
    sniffer?: string
  }
  upload?: number
  download?: number
  start?: string
  chains?: string[]
  rule?: string
  rulePayload?: string
}

export interface ConnectionsMessage {
  downloadTotal?: number
  uploadTotal?: number
  connections?: ConnectionItem[]
  error?: string
}

export interface ActivityEntry {
  id: number
  at: number
  kind: 'connect' | 'disconnect' | 'node' | 'mode' | 'settings' | 'info' | 'error'
  text: string
}

export interface RuntimeInfo {
  firstLaunch?: boolean
  mode: 'desktop' | 'web'
  platform: string
  apiBase: string
  token: string
  version: string
  isDev?: boolean
  consoleAvailable?: boolean
  engine?: {
    status?: string
    port?: number
    pid?: number
    dataDir?: string
    logs?: string
    error?: string
    logTail?: string[]
    restarts?: number
  }
}

export interface ElectronBootstrap {
  restoredPrefs?: Partial<PboxPreferences>
  firstLaunch?: boolean
  mode: 'desktop'
  platform: string
  apiBase: string | null
  token: string | null
  version: string
  userDataDir?: string
  consoleAvailable?: boolean
  isDev?: boolean
  engine?: RuntimeInfo['engine']
}

export interface ProxySettings {
  mixedPortEnabled?: boolean
  mixedPort?: number
  socksPortEnabled?: boolean
  socksPort?: number
  httpPortEnabled?: boolean
  httpPort?: number
  allowLan?: boolean
  bindAddress?: string
  autoStart?: boolean
  autoStartDelay?: number
  mode?: string
  logLevel?: string
  ipv6?: boolean
  unifiedDelay?: boolean
  tcpConcurrent?: boolean
  delayTestUrl?: string
  delayTestTimeout?: number
  regionMode?: string
  [key: string]: unknown
}

export type Locale = 'zh' | 'en'

export interface PboxPreferences {
  sidebar: Record<SkinCode, boolean>
  version: 1
  skin: SkinCode
  /** Interface language (zh = 简体中文, en = English); persisted with prefs. */
  language: Locale
  /** Derived from the running OS at runtime (never user-selectable). */
  os: OsLook
  reduceMotion: boolean
  autoConnect: boolean
  /** Whether the user wants the operating system's proxy pointed at PBox while connected. */
  systemProxy: boolean
  /** Whether the user wants TUN mode instead of the system proxy. */
  tun: boolean
  favorites: string[]
  /** Bumped when the user has seen the first-run note. */
  onboarded: boolean
  /** Optional override for latency/health probe URL. */
  delayTestUrl: string
  delayTestUrlVersion?: 2
  /** Last node chosen in the desktop skin, so it still shows while disconnected. */
  lastNode?: string
}


// ── standalone desktop engine (native settings / nodes / routing) ──────────

export interface DesktopSettings {
  mixedPort: number
  /** Optional local HTTP proxy inbound (defaults: disabled, port 7892). */
  httpPortEnabled?: boolean
  httpPort?: number
  /** Optional local SOCKS5 proxy inbound (defaults: disabled, port 7891). */
  socksPortEnabled?: boolean
  socksPort?: number
  allowLan: boolean
  tun: boolean
  autoStart: boolean
  testUrl: string
  mode: ProxyMode | string
  coreType: CoreType | string
  selectedNode?: string
  logLevel?: 'debug' | 'info' | 'warn' | 'error' | string
  tunStack?: 'gvisor' | 'system' | 'mixed' | string
}

export interface DesktopPaths {
  dataDir: string
  configPath?: string
  logsDir: string
  rulesDir: string
  coresDir: string
}

export interface DesktopSettingsResponse {
  settings: DesktopSettings
  status: ProxyStatus
  core: CoreStatus
  paths: DesktopPaths
  platform: string
  version: string
}

export type RouteGroupCategory = 'proxy' | 'direct' | 'block'
export type RouteRuleType = 'domain' | 'domain_suffix' | 'domain_keyword' | 'domain_regex' | 'process_name' | 'process_path' | 'ip_cidr'

/** Per-group extra rule (matches before/alongside the group's rule sets). */
export interface RouteGroupRule {
  id?: string
  type: RouteRuleType
  value: string
}

/**
 * Routing group (分流分组). Proxy groups bind zero or more nodes by name:
 * - `outbounds: []` → default main proxy (`proxy-main`)
 * - one bound node → traffic goes to that node
 * - multiple bound nodes → failover (default), urltest (`testUrl` set) or loadbalance
 * Direct groups always use `direct`; block groups reject matching traffic.
 */
export interface RouteGroupView {
  id: string
  name: string
  description: string
  icon?: string
  enabled: boolean
  /** Legacy/derived target kept for compatibility: proxy | direct | reject | node id. */
  target: string
  /** Primary rule-set count (srs.length). */
  ruleCount: number
  srs: string[]
  category: RouteGroupCategory
  tag?: string
  order?: number
  /** True for user-created groups (false/undefined for built-in presets). */
  custom?: boolean
  /** Extra per-group rules. */
  rules?: RouteGroupRule[]
  /** Bound node names or 'proxy-main'. Empty = main proxy. */
  outbounds?: string[]
  testUrl?: string
  interval?: string
  tolerance?: number
  loadBalanceEnabled?: boolean
  loadBalanceStrategy?: string
  /** Derived effective outbound mode for display. */
  mode?: 'manual' | 'failover' | 'urltest' | 'loadbalance' | 'direct' | 'block'
}

export interface RouteGroupInput {
  name?: string
  description?: string
  icon?: string
  enabled?: boolean
  category?: RouteGroupCategory
  srs?: string[]
  rules?: { type: RouteRuleType; value: string }[]
  outbounds?: string[]
  testUrl?: string
  interval?: string
  tolerance?: number
  loadBalanceEnabled?: boolean
  loadBalanceStrategy?: string
  /** Legacy target (still accepted by the API). */
  target?: string
}

export interface RouteGroupCreateInput extends RouteGroupInput {
  name: string
  category: RouteGroupCategory
}

export interface CustomRuleView {
  id: string
  type: RouteRuleType
  value: string
  target: string
  enabled: boolean
}

export interface RouteGroupsResponse {
  groups: RouteGroupView[]
  customRules: CustomRuleView[]
  /** Relaxed built-in groups can target reject; default is false. */
  rejectEnabledIds?: string[]
}

// ── Rule-set updater (规则集更新) ─────────────────────────────────────────────

export type RulesetSourceId = 'auto' | 'jsdelivr' | 'ghproxy' | 'github' | 'custom'

export interface RulesetSettings {
  /** 0 = automatic update disabled; otherwise 1/2/3/5/7 days. */
  autoUpdateDays: number
  source: RulesetSourceId
  geositeBaseUrl?: string
  geoipBaseUrl?: string
}

export interface RulesetFileView {
  tag: string
  file: string
  category: 'geosite' | 'geoip' | 'local'
  updatable: boolean
  size: number
  updatedAt: string | null
  bundledSize?: number
  source?: 'bundled' | 'downloaded'
  note?: string
}

export interface RulesetFailure {
  tag: string
  error: string
}

export interface RulesetLastResult {
  kind: 'all' | 'one'
  at: string
  success: number
  total: number
  failed: RulesetFailure[]
}

export interface RulesetJob {
  kind: 'all' | 'one'
  tag?: string
  done: number
  total: number
  currentTag?: string
  startedAt: string
  finishedAt?: string
}

export interface RulesetStatus {
  settings: RulesetSettings
  updating: boolean
  job: RulesetJob | null
  lastUpdate: string | null
  lastResult: RulesetLastResult | null
  scheduleAnchor?: string | null
  nextUpdateAt: string | null
  files: RulesetFileView[]
  total: number
  updatable: number
}

export interface SubscriptionView {
  mieruFrontId?: string
  frontNeedsSetup?: boolean
  autoUpdateHours?: number
  nextUpdateAt?: string | null
  id: string
  name: string
  url: string
  enabled: boolean
  createdAt?: string
  updatedAt?: string
  nodeCount: number
  lastError?: string | null
}

export interface NodeAddInput {
  link?: string
  name?: string
  type?: string
  server?: string
  serverPort?: number
  config?: Record<string, unknown>
}

export interface SubscriptionInput {
  autoUpdateHours?: number
  name?: string
  url: string
}

export interface NodeMutationResponse {
  nodes: NodeItem[]
  added?: number
  skipped?: number
  errors?: string[]
  node?: NodeItem
  subscriptions?: SubscriptionView[]
  subscription?: SubscriptionView
}

/** Batch delete selected nodes, or all nodes of one subscription group. */
export interface NodeDeleteBatchInput {
  ids?: string[]
  /** Delete every node whose subscriptionId matches; optionally also remove the subscription record. */
  subscriptionId?: string
  deleteSubscription?: boolean
}

export interface NodeDeleteBatchResponse {
  nodes: NodeItem[]
  subscriptions: SubscriptionView[]
  deleted: number
  deletedIds: string[]
  subscriptionDeleted?: boolean
}


// ── DNS configuration & diagnostics ─────────────────────────────────────────

export type DnsProtocol = 'https' | 'tls' | 'quic' | 'udp' | 'tcp'

export interface DnsConfig {
  enabled: boolean
  final: 'proxy' | 'direct' | string
  proxyInDirect?:boolean
  proxyProtocol: DnsProtocol | string
  proxyServer: string
  proxyPort: number
  proxyServer2: string
  proxyServer3: string
  directProtocol: DnsProtocol | string
  directServer: string
  directPort: number
  directServer2: string
  directServer3: string
  enableIPv6: boolean
  enableFakeIP: boolean
  fakeipInet4Range: string
  fakeipInet6Range: string
  enableDNSHijack: boolean
  enableDNSListen: boolean
  dnsListenAddress: string
  dnsListenPort: number
  disableCache: boolean
  cacheCapacity: number
}

export interface DnsQueryResult {
  name: string
  type: string
  elapsedMs: number
  source: 'core' | 'system' | string
  answers: string[]
  raw?: unknown
  error?: string
}

// ── core management ─────────────────────────────────────────────────────────

export interface CoreStateView {
  name: string
  installed: boolean
  version: string
  bundledVersion: string
  latestVersion: string
  hasUpdate: boolean
  custom: boolean
  path: string
  bundledPath: string
}

export interface CoreManageInfo {
  currentCore: CoreType
  platform: { os: string; arch: string; label?: string }
  variant: 'pbox' | string
  modified: boolean
  displayName: string
  source: string
  cores: { singbox: CoreStateView }
  state?: CoreStatus
}

// ── active connections monitor ──────────────────────────────────────────────

export interface ConnectionSnapshot {
  id: string
  host: string
  destinationIP: string
  destinationPort: number
  network: string
  type: string
  sourceIP: string
  sourcePort: number
  process: string
  upload: number
  download: number
  start: string
  rule: string
  chains: string[]
  sniffHost?: string
}

export interface ConnectionsResponse {
  connected: boolean
  connections: ConnectionSnapshot[]
  uploadTotal: number
  downloadTotal: number
  memory?: number
  updatedAt: number
}

// ── network toolkit (desktop network tools page) ─────────────────────────────

export type ToolsPingType = 'icmp' | 'tcp' | 'http'
/** Site/group id; the 3 built-in values remain `international` / `ai` / `china`. */
export type ToolsSiteCategory = string

export interface ToolsLocation {
  ip: string
  country: string
  province: string
  city: string
  district: string
  isp: string
  /** Human-readable country / region / city. */
  location: string
  is_china_ip: boolean
  /** True when resolved through the running PBox mixed port rather than directly. */
  via_proxy?: boolean
}

export interface ToolsPingProbe {
  seq: number
  status: 'success' | 'timeout' | 'error'
  /** Milliseconds; null when failed. */
  time: number | null
  ip?: string
  ttl?: number
  error?: string
}

export interface ToolsPingStats {
  sent: number
  received: number
  lost: number
  min: number | null
  max: number | null
  avg: number | null
  loss_rate: number
}

export interface ToolsPingResult {
  host: string
  type: ToolsPingType
  port: number
  resolved_ip?: string
  probes: ToolsPingProbe[]
  stats: ToolsPingStats
  elapsed_ms?: number
}

export interface ToolsCommonPort {
  port: number
  service: string
}

/** A site-check group (the 3 built-in groups + user-created groups). */
export interface ToolsSiteGroup {
  id: string
  label: string
  hint: string
  icon: string
  /** True for user-created groups; built-in groups are read-only. */
  custom?: boolean
}

export interface ToolsSite {
  id: string
  name: string
  domain: string
  port: number
  /** Group id (`ToolsSiteGroup.id`). */
  category: string
  /** '' | 'builtin:<key>' | 'data:image/(png|jpeg|webp);base64,...' */
  logo?: string
  /** True for user-created sites; the 24 built-in sites are read-only. */
  custom?: boolean
}

export interface ToolsMeta {
  ping_types: ToolsPingType[]
  common_ports: ToolsCommonPort[]
  sites: ToolsSite[]
  /** Every group (3 built-in + custom), in display order. */
  site_groups: ToolsSiteGroup[]
  default_speed_url: string
  default_ping_host: string
}

/** Shared response shape of the site-catalog CRUD endpoints. */
export interface ToolsSiteCatalog {
  groups: ToolsSiteGroup[]
  sites: ToolsSite[]
  /** Present on site create/update. */
  site?: ToolsSite
  /** Number of custom sites removed (group cascade / reset / site delete). */
  removedSites?: number
}

export interface ToolsSiteGroupCreateInput {
  name: string
  hint?: string
  icon?: string
}

export interface ToolsSiteGroupUpdateInput {
  name?: string
  hint?: string
  icon?: string
}

export interface ToolsSiteCreateInput {
  name: string
  domain: string
  port?: number
  groupId: string
  logo?: string
}

export interface ToolsSiteUpdateInput {
  name?: string
  domain?: string
  port?: number
  groupId?: string
  logo?: string
}

export interface ToolsPortScanRow {
  port: number
  status: 'open' | 'closed' | 'filtered'
  service: string
  time?: number
  error?: string
}

export interface ToolsPortScanResult {
  hosts: Record<string, ToolsPortScanRow[]>
  stats: { scanned: number; open: number; closed: number; filtered: number }
  host_count: number
  port_count: number
  elapsed_ms: number
}

export interface ToolsSiteCheckItem {
  site_id: string
  status: 'success' | 'timeout' | 'error'
  /** Milliseconds; -1 when failed. */
  latency: number
  error?: string
}

export interface ToolsSiteCheckResult {
  check_type: 'tcp' | 'icmp'
  results: ToolsSiteCheckItem[]
  checked_at: string
}

export interface ToolsDnsLeakServer {
  ip: string
  country: string
  isp: string
  is_china: boolean
}

export interface ToolsDnsLeakResult {
  test_id: string
  client_ip: string
  servers: ToolsDnsLeakServer[]
  leaked: boolean | null
  service_conclusion?: string
  conclusion: string
  details: string
  matched_rule?: string
  dns_server?: string
  dns_server_type?: string
  tested_at: string
}

export type ToolsSpeedTestMode = 'proxy' | 'direct'
export type ToolsSpeedTestSourceId = 'cloudflare' | 'ookla' | 'fastcom'
export type ToolsSpeedTestStatus = 'idle' | 'running' | 'complete' | 'error' | 'cancelled'
export type ToolsSpeedTestPhase = 'idle' | 'ping' | 'download' | 'upload' | 'complete' | 'error' | 'cancelled'

export interface ToolsSpeedTestSource {
  id: ToolsSpeedTestSourceId
  name: string
  description: string
  supports_upload: boolean
  supports_threads: boolean
  supports_server_select: boolean
  direct_supported: boolean
  recommended_threads: number
}

export interface ToolsSpeedTestOptions {
  sources: ToolsSpeedTestSource[]
  default_source: ToolsSpeedTestSourceId
  thread_options: number[]
  duration_options: number[]
  default_duration: number
  history_limit: number
}

export interface ToolsOoklaServer {
  id: string | number
  host: string
  name: string
  sponsor: string
  cc: string
  /** TCP/WS latency ms; -1 = unreachable, 0 = not measured. */
  latency: number
}

export interface ToolsSpeedTestServers {
  mode: ToolsSpeedTestMode
  servers: ToolsOoklaServer[]
  cached: boolean
  fetched_at: string
  /** Extra diagnostics from the engine (proxy fetch may fall back to direct). */
  fetched_via?: 'proxy' | 'direct' | string
  fallback?: boolean
  note?: string
}

export interface ToolsSpeedTestSample {
  /** Milliseconds since the test started. */
  t: number
  phase: 'download' | 'upload'
  mbps: number
}

export interface ToolsSpeedTestResult {
  id: string
  source: ToolsSpeedTestSourceId
  source_name: string
  mode: ToolsSpeedTestMode
  ping: number
  jitter: number
  download_mbps: number
  upload_mbps: number
  threads: number
  duration_sec: number
  download_bytes: number
  upload_bytes: number
  peak_download_mbps: number
  peak_upload_mbps: number
  server: string
  server_location: string
  timestamp: string
}

export interface ToolsSpeedTestJob {
  test_id: string
  status: ToolsSpeedTestStatus
  phase: ToolsSpeedTestPhase
  /** Progress within the current phase, 0-100. */
  progress: number
  /** Progress across ping → download → upload, 0-100. */
  overall_progress: number
  current_mbps: number
  latency_ms: number | null
  jitter_ms: number | null
  min_latency_ms: number | null
  max_latency_ms: number | null
  download_mbps: number
  upload_mbps: number
  peak_download_mbps: number
  peak_upload_mbps: number
  download_bytes: number
  upload_bytes: number
  mode: ToolsSpeedTestMode
  source: ToolsSpeedTestSourceId
  source_name: string
  threads: number
  duration_sec: number
  server: string
  server_location: string
  samples: ToolsSpeedTestSample[]
  elapsed_ms: number
  result: ToolsSpeedTestResult | null
  error: string | null
  started_at: string
  updated_at: string
}

export interface ToolsSpeedTestStartInput {
  mode?: ToolsSpeedTestMode
  source?: ToolsSpeedTestSourceId
  threads?: number
  duration?: number
  server_host?: string
}

export interface ToolsSpeedTestHistory {
  items: ToolsSpeedTestResult[]
}

export interface ToolsCertResult {
  host: string
  port: number
  subject: string
  issuer: string
  valid_from: string
  valid_to: string
  days_remaining: number
  serial: string
  san: string[]
  protocol?: string
  cipher?: string
  authorized: boolean
  error?: string
}

export interface ToolsCryptoResponse {
  success?: boolean
  result?: string
  data?: unknown
  error?: string
}

export interface EgressSummary {
  follow:boolean
  primary:string
  backups:string[]
  fronts:string[]
  strategy:string
}
export interface EgressPolicy extends EgressSummary {
  enabled:boolean
  frontEnabled:boolean
  groups:{id:string;fronts:string[]}[]
  failures:number
  timeout:number
  recovery:number
  interrupt:boolean
  active:boolean
  url:string
  interval:number
  concurrent:number
  window:number
}
