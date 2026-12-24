/**
 * Shared types, constants and small primitives for the routing page
 * (分流规则). Kept dependency-free so the editor / tabs stay easy to reason
 * about and every skin inherits colours from the global CSS variables.
 */
import type { ReactNode } from 'react'
import { Icon } from '../../art'
import { translate } from '../../i18n'
import type {
  NodeItem,
  RouteGroupCategory,
  RouteGroupRule,
  RouteGroupView,
  RouteRuleType,
  RulesetFileView,
  RulesetSettings,
  RulesetSourceId,
} from '../../lib/types'

/** Localise a routing-editor source string at call time (never at module load). */
const tr = (source: string, vars?: Record<string, string | number>): string =>
  translate('rules-editor', source, vars)

export type RulesTab = 'groups' | 'rulesets' | 'custom'

export const RULE_TYPES: { value: RouteRuleType; label: string; hint: string }[] = [
  { value: 'domain_suffix', label: '域名后缀', hint: 'example.com' },
  { value: 'domain', label: '完整域名', hint: 'api.example.com' },
  { value: 'domain_keyword', label: '域名关键词', hint: 'google' },
  { value: 'domain_regex', label: '域名正则', hint: String.raw`^api[0-9]{1,3}\.example\.com$` },
  { value: 'process_name', label: '进程名', hint: 'Firefox 或 firefox.exe' },
  { value: 'process_path', label: '进程路径', hint: '/Applications/Firefox.app/Contents/MacOS/firefox' },
  { value: 'ip_cidr', label: 'IP 网段', hint: '10.0.0.0/8' },
]

export const RULE_TYPE_LABEL: Record<string, string> = Object.fromEntries(
  RULE_TYPES.map((t) => [t.value, t.label]),
)

export const GROUP_CATEGORIES: { value: RouteGroupCategory; label: string; short: string; icon: string; desc: string }[] = [
  { value: 'proxy', label: '代理分组', short: '代理', icon: 'route', desc: '匹配流量按绑定的节点转发；不选节点则跟随主代理。' },
  { value: 'direct', label: '直连分组', short: '直连', icon: 'arrow-up-right', desc: '匹配流量直接从本机发出，不经过任何代理节点。' },
  { value: 'block', label: '拦截分组', short: '拦截', icon: 'shield', desc: '匹配流量直接丢弃 / 拒绝，不建立连接。' },
]

export const CATEGORY_LABEL: Record<string, string> = {
  proxy: '代理',
  direct: '直连',
  block: '拦截',
}

export const GROUP_ICONS: { name: string; label: string }[] = [
  { name: 'route', label: '路由' },
  { name: 'shield-check', label: '安全' },
  { name: 'brain', label: '智能' },
  { name: 'search', label: '搜索' },
  { name: 'laptop', label: '设备' },
  { name: 'play', label: '影音' },
  { name: 'users', label: '社交' },
  { name: 'gamepad-2', label: '游戏' },
  { name: 'layout-grid', label: '应用' },
  { name: 'globe', label: '全球' },
  { name: 'cloud', label: '云端' },
  { name: 'download', label: '下载' },
  { name: 'home', label: '家居' },
  { name: 'zap', label: '加速' },
  { name: 'folder', label: '分类' },
  { name: 'apple', label: 'Apple' },
]

export const URLTEST_INTERVALS = ['1m', '3m', '5m', '10m'] as const
export const LB_STRATEGIES: { value: string; label: string }[] = [
  { value: 'round-robin', label: '轮询 round-robin' },
  { value: 'random', label: '随机 random' },
  { value: 'hash', label: '哈希 hash' },
  { value: 'concurrent', label: '并发 concurrent' },
  { value: 'least-load', label: '最少负载 least-load' },
  { value: 'bandwidth', label: '带宽 bandwidth' },
]
export const LB_STRATEGY_LABEL: Record<string, string> = Object.fromEntries(
  LB_STRATEGIES.map((s) => [s.value, s.label.split(' ')[0]]),
)
export const DEFAULT_TEST_URL = 'https://www.gstatic.com/generate_204'
export const DEFAULT_TEST_INTERVAL = '3m'
export const DEFAULT_TOLERANCE = 50
export const DEFAULT_LB_STRATEGY = 'round-robin'

export const AUTO_UPDATE_OPTIONS: { value: number; label: string }[] = [
  { value: 0, label: '关闭自动更新' },
  { value: 1, label: '每天检查' },
  { value: 2, label: '每 2 天检查' },
  { value: 3, label: '每 3 天检查' },
  { value: 5, label: '每 5 天检查' },
  { value: 7, label: '每 7 天检查' },
]

export const RULESET_SOURCES: { value: RulesetSourceId; label: string; hint: string }[] = [
  { value: 'auto', label: '自动（智能回退）', hint: '优先可用镜像，失败时自动回退官方源。' },
  { value: 'jsdelivr', label: 'jsDelivr CDN', hint: '通过 jsDelivr 加速下载。' },
  { value: 'ghproxy', label: 'gh-proxy 镜像', hint: '通过 gh-proxy 镜像下载。' },
  { value: 'github', label: 'GitHub 直连', hint: '直接从 GitHub 官方仓库下载。' },
  { value: 'custom', label: '自定义源', hint: '使用下方填写的下载源前缀。' },
]

export const GEOSITE_BASE_PLACEHOLDER = 'https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set'
export const GEOIP_BASE_PLACEHOLDER = 'https://raw.githubusercontent.com/SagerNet/sing-geoip/rule-set'

export const EMPTY_RULESET_SETTINGS: RulesetSettings = {
  autoUpdateDays: 0,
  source: 'auto',
  geositeBaseUrl: '',
  geoipBaseUrl: '',
}

/* ───────────────────────────── pure helpers ───────────────────────────── */

export function categoryOf(group: Pick<RouteGroupView, 'category' | 'target'>): RouteGroupCategory {
  if (group.category === 'direct' || group.category === 'block' || group.category === 'proxy') return group.category
  if (group.target === 'direct') return 'direct'
  if (group.target === 'reject') return 'block'
  return 'proxy'
}

/** Node names bound by a proxy group; `proxy-main` is the internal default marker. */
export function boundNodeNames(group: Pick<RouteGroupView, 'outbounds'>): string[] {
  const list = Array.isArray(group.outbounds) ? group.outbounds : []
  const out: string[] = []
  for (const raw of list) {
    const name = typeof raw === 'string' ? raw.trim() : ''
    if (!name || name === 'proxy-main') continue
    if (!out.includes(name)) out.push(name)
  }
  return out
}

export type BindingMode = 'main' | 'manual' | 'failover' | 'urltest' | 'loadbalance' | 'direct' | 'block'

export function bindingMode(group: RouteGroupView): BindingMode {
  const cat = categoryOf(group)
  if (cat === 'direct') return 'direct'
  if (cat === 'block') return 'block'
  const names = boundNodeNames(group)
  if (names.length === 0) return 'main'
  if (names.length === 1) return 'manual'
  if (group.loadBalanceEnabled) return 'loadbalance'
  if ((group.testUrl || '').trim()) return 'urltest'
  return 'failover'
}

export const MODE_LABEL: Record<BindingMode, string> = {
  main: '主代理',
  manual: '指定节点',
  failover: '故障转移',
  urltest: '自动测速',
  loadbalance: '负载均衡',
  direct: '直连',
  block: '拦截',
}

export function modeStrategyLabel(strategy?: string): string {
  return tr(LB_STRATEGY_LABEL[strategy || ''] || strategy || '轮询')
}

export function groupSearchText(group: RouteGroupView): string {
  const catLabel = CATEGORY_LABEL[categoryOf(group)] || ''
  const catEn = tr(catLabel)
  const nameEn = tr(group.name || '')
  const descEn = tr(group.description || '')
  const parts: string[] = [
    group.name || '', nameEn,
    group.description || '', descEn,
    group.category || '',
    catLabel, catEn,
    group.tag || '',
    ...(group.srs || []),
    ...(group.srs || []).map((s) => friendlyRulesetName(s)),
    ...boundNodeNames(group),
    ...(group.rules || []).flatMap((r) => {
      const label = RULE_TYPE_LABEL[r.type] || r.type
      return [label, tr(label), r.value]
    }),
  ]
  return parts.join(' ').toLowerCase()
}

export function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value.trim())
    return (u.protocol === 'http:' || u.protocol === 'https:') && !!u.hostname
  } catch {
    return false
  }
}

export function targetLabel(
  target: string,
  groups: Pick<RouteGroupView, 'name' | 'tag' | 'id'>[],
  nodes: Pick<NodeItem, 'id' | 'name' | 'displayName'>[],
  withKind = false,
): string {
  if (target === 'proxy') return tr('主代理')
  if (target === 'direct') return tr('直连')
  if (target === 'reject' || target === 'block') return tr('拦截')
  const byTag = groups.find((g) => g.tag && g.tag === target)
  if (byTag) return withKind ? tr('{name} · 分组', { name: tr(byTag.name) }) : tr(byTag.name)
  const byId = groups.find((g) => g.id === target)
  if (byId) return withKind ? tr('{name} · 分组', { name: tr(byId.name) }) : tr(byId.name)
  const nodeById = nodes.find((n) => n.id === target)
  if (nodeById) return withKind ? tr('{name} · 节点', { name: (nodeById.displayName ?? nodeById.name) }) : (nodeById.displayName ?? nodeById.name)
  const nodeByName = nodes.find((n) => n.name === target)
  if (nodeByName) return withKind ? tr('{name} · 节点', { name: (nodeByName.displayName ?? nodeByName.name) }) : (nodeByName.displayName ?? nodeByName.name)
  return target
}

export function targetIsGroup(target: string, groups: Pick<RouteGroupView, 'tag' | 'id'>[]): boolean {
  return groups.some((g) => (g.tag && g.tag === target) || g.id === target)
}

/* ───────────────────────────── ruleset helpers ───────────────────────────── */

const RULESET_NAME_MAP: Record<string, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  github: 'GitHub',
  google: 'Google',
  'google-cn': 'Google 中国',
  youtube: 'YouTube',
  twitter: 'X / Twitter',
  'x-twitter': 'X / Twitter',
  telegram: 'Telegram',
  microsoft: 'Microsoft',
  'microsoft-cn': 'Microsoft 中国',
  apple: 'Apple',
  'apple-cn': 'Apple 中国',
  amazon: 'Amazon',
  netflix: 'Netflix',
  disney: 'Disney',
  spotify: 'Spotify',
  steam: 'Steam',
  tiktok: 'TikTok',
  instagram: 'Instagram',
  whatsapp: 'WhatsApp',
  cloudflare: 'Cloudflare',
  paypal: 'PayPal',
  meta: 'Meta',
  cn: '中国大陆',
  private: '私有地址',
  bt: 'BT 下载',
  local: '本地规则',
  'category-ads-all': '广告拦截',
  'category-ads': '广告拦截',
  'category-games': '游戏平台',
  'category-game-platforms': '游戏平台',
  'category-scholar-!cn': '海外学术',
  'category-entertainment': '影音娱乐',
  'category-ecommerce': '电商购物',
  'category-social-media-!cn': '海外社交媒体',
  'category-social-media-cn': '国内社交媒体',
  'category-communication': '即时通讯',
  'category-porn': '成人内容',
  'category-dev': '开发者服务',
  'category-finance': '金融服务',
  'category-gov-cn': '政府机构',
  'category-media-cn': '国内媒体',
  'category-netdisk': '网盘服务',
  'category-network-storage': '网盘服务',
  'category-ai-!cn': '海外 AI 服务',
  'category-ai-cn': '国内 AI 服务',
  'geolocation-!cn': '海外站点',
  'geolocation-cn': '国内站点',
}

/** Human-friendly name for a ruleset tag, e.g. geosite-openai → OpenAI. */
export function friendlyRulesetName(tag: string): string {
  const raw = tag.replace(/^(geosite|geoip)-/i, '')
  const mapped = RULESET_NAME_MAP[raw]
  if (mapped) return tr(mapped)
  const pretty = raw
    .split('-')
    .filter(Boolean)
    .map((part) => {
      if (part.startsWith('!')) return part
      return part.charAt(0).toUpperCase() + part.slice(1)
    })
    .join(' ')
  return tr(pretty)
}

export function rulesetKindLabel(category: string): string {
  if (category === 'geosite') return tr('域名')
  if (category === 'geoip') return 'IP'
  return tr('本地')
}

export function formatBytes(bytes: number | undefined | null): string {
  const n = typeof bytes === 'number' && Number.isFinite(bytes) ? Math.max(0, bytes) : 0
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(n >= 10 * 1024 * 1024 ? 0 : 1)} MB`
  if (n >= 1024) return `${Math.round(n / 1024)} KB`
  return `${Math.round(n)} B`
}

export function parseIsoDate(value?: string | null): Date | null {
  if (!value) return null
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return null
  return d
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** Local time, full: 2026-12-22 13:40 */
export function fmtDateTime(value?: string | null, fallback = '—'): string {
  const d = parseIsoDate(value)
  if (!d) return fallback
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** Local time, compact for row metadata: 12-22 13:40 */
export function fmtShortTime(value?: string | null, fallback = '—'): string {
  const d = parseIsoDate(value)
  if (!d) return fallback
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

export function normalizeSettings(s?: Partial<RulesetSettings> | null): RulesetSettings {
  return {
    autoUpdateDays: Number(s?.autoUpdateDays) || 0,
    source: (s?.source || 'auto') as RulesetSourceId,
    geositeBaseUrl: s?.geositeBaseUrl || '',
    geoipBaseUrl: s?.geoipBaseUrl || '',
  }
}

export function sameSettings(a?: RulesetSettings | null, b?: RulesetSettings | null): boolean {
  if (!a || !b) return false
  return (
    a.autoUpdateDays === b.autoUpdateDays &&
    a.source === b.source &&
    (a.geositeBaseUrl || '') === (b.geositeBaseUrl || '') &&
    (a.geoipBaseUrl || '') === (b.geoipBaseUrl || '')
  )
}

export function rulesetUsage(groups: RouteGroupView[]): Map<string, string[]> {
  const map = new Map<string, string[]>()
  for (const group of groups) {
    for (const tag of group.srs || []) {
      const list = map.get(tag) || []
      if (!list.includes(group.name)) list.push(group.name)
      map.set(tag, list)
    }
  }
  return map
}

export function fileStateLabel(file: RulesetFileView): string {
  return file.updatable ? tr('可更新') : tr('本地内置')
}

/* ───────────────────────────── UI primitives ───────────────────────────── */

interface BtnProps {
  id?: string
  children?: ReactNode
  icon?: string
  iconSize?: number
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void
  variant?: 'primary' | 'ghost' | 'soft' | 'danger' | 'plain'
  disabled?: boolean
  title?: string
  ariaLabel?: string
  ariaPressed?: boolean
  ariaExpanded?: boolean
  ariaControls?: string
  className?: string
  dataAction?: string
  type?: 'button' | 'submit'
}

/** Page-local button that accepts ids and aria hooks (ActionButton does not). */
export function Btn({
  id,
  children,
  icon,
  iconSize = 15,
  onClick,
  variant = 'ghost',
  disabled,
  title,
  ariaLabel,
  ariaPressed,
  ariaExpanded,
  ariaControls,
  className,
  dataAction,
  type = 'button',
}: BtnProps) {
  const cls = ['pb-btn', `pb-btn-${variant === 'plain' ? 'ghost' : variant}`, 'no-drag', className || '']
    .filter(Boolean)
    .join(' ')
  return (
    <button
      id={id}
      type={type}
      className={cls}
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      aria-pressed={ariaPressed}
      aria-expanded={ariaExpanded}
      aria-controls={ariaControls}
      data-action={dataAction}
    >
      {icon && <Icon name={icon} size={iconSize} />}
      {children}
    </button>
  )
}

interface ToggleProps {
  id?: string
  checked: boolean
  onChange: () => void
  label: string
  disabled?: boolean
  title?: string
  className?: string
}

/** Accessible switch using the shared `.switch` skin while allowing an id. */
export function Toggle({ id, checked, onChange, label, disabled, title, className }: ToggleProps) {
  return (
    <button
      id={id}
      type="button"
      className={`switch no-drag pb-tgl${className ? ` ${className}` : ''}`}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={title || label}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation()
        onChange()
      }}
    >
      <i />
    </button>
  )
}

export function Spinner({ size = 14 }: { size?: number }) {
  return (
    <span
      className="pb-rules-spin"
      aria-hidden="true"
      style={{ width: size, height: size }}
    />
  )
}

export function TinyDot({ tone = 'main' }: { tone?: 'main' | 'good' | 'warn' | 'bad' }) {
  return <i className={`pb-rules-dot pb-rules-dot-${tone}`} aria-hidden="true" />
}

/** Two-step "please confirm" copy helper for delete dialogs. */
export function groupDeleteCopy(group: RouteGroupView): { title: string; body: string } {
  return {
    title: tr('删除分组「{name}」？', { name: tr(group.name) }),
    body: tr(
      '删除后该分组及其规则集绑定、组内规则将从分流列表移除；如果核心已连接，保存会自动重载。内置预设可在「恢复默认」中找回。',
    ),
  }
}

export function sortRulesetFiles(files: RulesetFileView[]): RulesetFileView[] {
  return [...files].sort((a, b) => {
    if (a.updatable !== b.updatable) return a.updatable ? -1 : 1
    return a.tag.localeCompare(b.tag)
  })
}

export type { RouteGroupRule }
