import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent as ReactClipboardEvent,
  type FormEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../../art'
import { api } from '../../lib/api'
import { cn } from '../../lib/format'
import { translate, useI18n, type TFunction } from '../../i18n'
import type {
  ToolsMeta,
  ToolsSite,
  ToolsSiteCatalog,
  ToolsSiteCheckItem,
  ToolsSiteGroup,
} from '../../lib/types'
import { TechStage, type TechStageTone } from './TechStage'
import { BUILTIN_LOGOS, resolveSiteLogo } from './siteLogos'
import { ToolsError, ToolsIdle, ToolsLoading, ToolsSpinner, errorText, formatStamp, normalizeSiteGroups } from './shared'
import '../../styles/tools-tech.css'
import '../../styles/tools-tech-sitecheck.css'
import '../../styles/i18n-tools-sitecheck.css'

const I18N_DOMAIN = 'tools-sitecheck'

/* ════════════════════════════════════════════════════════════════════════
   站点连通 —— 全球节点轨道 · 官方 logo · 自定义分组 / 站点 / logo 管理
   ════════════════════════════════════════════════════════════════════════ */

type SiteCheckType = 'tcp' | 'icmp'
type SiteStatus = 'idle' | 'checking' | 'success' | 'timeout' | 'error'
type ManagerPending = 'group' | 'site' | 'delete' | 'reset' | null

interface SiteCheckState {
  status: SiteStatus
  latency?: number
  error?: string
}

const IDLE_SITE: SiteCheckState = { status: 'idle' }

const SITE_TYPE_OPTIONS: { value: SiteCheckType; label: string; hint: string; short: string; icon: string }[] = [
  { value: 'tcp', label: 'TCPing', hint: 'TCP 端口连通检测', short: 'TCP', icon: 'cable' },
  { value: 'icmp', label: 'Ping (ICMP)', hint: 'ICMP Echo 延迟检测', short: 'ICMP', icon: 'activity' },
]

/** Icons used by the group icon picker. Every key exists in `src/art.tsx`. */
const GROUP_ICON_OPTIONS: { key: string; label: string }[] = [
  { key: 'globe-2', label: '全球' },
  { key: 'brain', label: 'AI' },
  { key: 'home', label: '家庭' },
  { key: 'server', label: '服务器' },
  { key: 'cloud', label: '云服务' },
  { key: 'shield-check', label: '安全' },
  { key: 'cpu', label: '算力' },
  { key: 'gamepad-2', label: '游戏' },
  { key: 'book-open', label: '阅读' },
  { key: 'audio-lines', label: '音频' },
  { key: 'star', label: '收藏' },
  { key: 'zap', label: '极速' },
  { key: 'network', label: '网络' },
  { key: 'compass', label: '探索' },
]

const ORBIT_RINGS = [88, 72, 56]
const ORBIT_COLORS = ['#5ed6ff', '#b79cff', '#5df0c0', '#ffd166', '#ff9fd0', '#8fa9ff']
const ORBIT_RADIUS = 98
const ORBIT_CIRCUMFERENCE = 2 * Math.PI * ORBIT_RADIUS
const RATE_RADIUS = 46
const RATE_CIRCUMFERENCE = 2 * Math.PI * RATE_RADIUS

const LOGO_FILE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'image/x-icon', 'image/vnd.microsoft.icon'])
const LOGO_FILE_MAX_BYTES = 3 * 1024 * 1024
const LOGO_MAX_DATA_URL = 120 * 1024
const LOGO_UPLOAD_ACCEPT = 'image/png,image/jpeg,image/webp,image/svg+xml,image/x-icon'

const IPV4_RE = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/
const HOST_LABEL_RE = /^[a-z0-9\u00a1-\uffff]([a-z0-9\u00a1-\uffff-]{0,61}[a-z0-9\u00a1-\uffff])?$/i

/* ───────────────────────────── small helpers ───────────────────────────── */

function normalizeSiteResult(item: ToolsSiteCheckItem): SiteCheckState {
  const status: SiteStatus = item.status === 'success' ? 'success' : item.status === 'timeout' ? 'timeout' : 'error'
  return {
    status,
    latency: typeof item.latency === 'number' ? item.latency : undefined,
    error: item.error,
  }
}

function siteStatusText(state: SiteCheckState, t: TFunction): string {
  switch (state.status) {
    case 'checking':
      return t('检测中…')
    case 'success': {
      if (typeof state.latency === 'number' && Number.isFinite(state.latency) && state.latency >= 0) {
        return `${Math.round(state.latency)} ms`
      }
      return t('成功')
    }
    case 'timeout':
      return t('超时')
    case 'error':
      return t('错误')
    default:
      return t('未检测')
  }
}

/** Read the clock portion (HH:mm:ss) from the shared `formatStamp` output. */
function formatClock(value: string | null): string {
  if (!value) return '—'
  const stamp = formatStamp(value)
  const match = stamp.match(/(\d{2}:\d{2}:\d{2})$/)
  return match ? match[1] : '—'
}

function formatShortDay(value: string | null, t: TFunction): string {
  if (!value) return t('尚未检测')
  const stamp = formatStamp(value)
  const match = stamp.match(/^\d{4}-(\d{2})-(\d{2})/)
  return match ? `${match[1]}-${match[2]}` : t('尚未检测')
}

/** Built-in catalog names/hints come from the engine in Chinese; custom ones are user data. */
function localizedSiteName(site: Pick<ToolsSite, 'name' | 'custom'>, t: TFunction): string {
  return site.custom ? site.name : t(site.name)
}

function localizedGroupLabel(group: Pick<ToolsSiteGroup, 'label' | 'custom'>, t: TFunction): string {
  return group.custom ? group.label : t(group.label)
}

function localizedGroupHint(group: Pick<ToolsSiteGroup, 'hint' | 'custom'>, t: TFunction): string {
  return group.custom ? group.hint : t(group.hint)
}

/** Unit suffix only, e.g. zh `3 站` → `站`; en `3 sites` → `sites` (or `site` for 1). */
function countSuffix(t: TFunction, template: string, count: number): string {
  return t(template, { n: count }).replace(String(count), '').trim()
}

function deriveCatalog(meta: ToolsMeta): ToolsSiteCatalog {
  const sites: ToolsSite[] = Array.isArray(meta?.sites) ? meta.sites.map((site) => ({ ...site })) : []
  const groups = normalizeSiteGroups((meta as Partial<ToolsMeta> | null | undefined)?.site_groups, sites).map((group) => ({ ...group }))
  return { groups, sites }
}

function groupIcon(group: ToolsSiteGroup): string {
  return group.icon && group.icon.trim() ? group.icon : 'globe-2'
}

function monogramOf(name: string | undefined): string {
  const text = (name || '').trim()
  if (!text) return '?'
  return Array.from(text)[0].toUpperCase()
}

function monogramTone(name: string | undefined): number {
  let hash = 0
  for (const ch of name || '?') hash = (hash * 31 + (ch.codePointAt(0) || 0)) >>> 0
  return hash % 6
}

function clampText(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, Math.max(0, max - 1))}…` : value
}

/** Extract a host (+ optional explicit port) from anything the user pasted. */
function normalizeDomainInput(raw: string): { domain: string; port?: number } {
  let value = String(raw || '').trim()
  if (!value) return { domain: '' }
  let maybePort: number | undefined
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    try {
      const url = new URL(value)
      const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
      if (url.port) {
        const parsed = Number(url.port)
        if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) maybePort = parsed
      }
      return { domain: host, ...(maybePort !== undefined ? { port: maybePort } : {}) }
    } catch {
      value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    }
  }
  value = value.replace(/^\/\//, '')
  value = value.split(/[/?#]/)[0] || ''
  if (value.includes('@')) value = value.split('@').pop() || ''
  const hostPort = value.match(/^([^:]+):(\d{1,5})$/)
  if (hostPort) {
    value = hostPort[1]
    const parsed = Number(hostPort[2])
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) maybePort = parsed
  }
  return { domain: value.replace(/\.$/, '').toLowerCase(), ...(maybePort !== undefined ? { port: maybePort } : {}) }
}

function isValidDomain(host: string): boolean {
  if (!host || host.length > 253) return false
  if (IPV4_RE.test(host)) return true
  if (host === 'localhost') return true
  if (host.startsWith('.') || host.endsWith('.') || host.includes('..')) return false
  const labels = host.split('.')
  if (labels.length < 2) return false
  if (!labels.every((label) => HOST_LABEL_RE.test(label))) return false
  if (/^\d+$/.test(labels[labels.length - 1])) return false
  return true
}

function isValidPort(raw: string): number | null {
  const text = raw.trim()
  if (!/^\d{1,5}$/.test(text)) return null
  const value = Number(text)
  if (!Number.isInteger(value) || value < 1 || value > 65535) return null
  return value
}

/** Read an image file, centre-fit it on a transparent 96×96 canvas and return a compact PNG data URL. */
function buildLogoDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const fail = (message: string) => reject(new Error(translate(I18N_DOMAIN, message)))
    const mime = (file.type || '').toLowerCase()
    const filename = file.name || ''
    const extensionOk = /\.(png|jpe?g|webp|svg|ico)$/i.test(filename)
    if (!mime.startsWith('image/') || (!LOGO_FILE_TYPES.has(mime) && !extensionOk)) {
      fail('仅支持 PNG、JPG、WebP、SVG 或 ICO 图片文件。')
      return
    }
    if (file.size > LOGO_FILE_MAX_BYTES) {
      fail('图片文件过大（最大 3 MB），请压缩或更换图片。')
      return
    }
    const reader = new FileReader()
    reader.onerror = () => fail('读取图片失败，请重试或更换图片。')
    reader.onload = () => {
      const source = String(reader.result || '')
      if (!source.startsWith('data:image/')) {
        fail('该文件不是有效的图片，请重新选择。')
        return
      }
      const image = new Image()
      image.onerror = () => fail('无法解析该图片文件，请确认图片未损坏。')
      image.onload = () => {
        try {
          const size = 96
          const canvas = document.createElement('canvas')
          canvas.width = size
          canvas.height = size
          const context = canvas.getContext('2d')
          if (!context) {
            fail('当前环境无法处理图片，请稍后重试。')
            return
          }
          context.clearRect(0, 0, size, size)
          const width = image.naturalWidth || image.width
          const height = image.naturalHeight || image.height
          if (!width || !height) {
            fail('无法读取图片尺寸，请更换图片。')
            return
          }
          const scale = Math.min(size / width, size / height)
          const drawWidth = Math.max(1, Math.round(width * scale))
          const drawHeight = Math.max(1, Math.round(height * scale))
          const dx = Math.round((size - drawWidth) / 2)
          const dy = Math.round((size - drawHeight) / 2)
          context.imageSmoothingEnabled = true
          context.imageSmoothingQuality = 'high'
          context.drawImage(image, dx, dy, drawWidth, drawHeight)
          const dataUrl = canvas.toDataURL('image/png')
          if (!dataUrl.startsWith('data:image/png;base64,')) {
            fail('图片处理失败，请更换图片后重试。')
            return
          }
          if (dataUrl.length > LOGO_MAX_DATA_URL) {
            fail('图片处理后仍超过 120 KB，请换一张更简单的图片。')
            return
          }
          resolve(dataUrl)
        } catch {
          fail('图片处理失败，请更换图片后重试。')
        }
      }
      image.src = source
    }
    reader.readAsDataURL(file)
  })
}

function logoModeLabel(logo: string, t: TFunction): string {
  if (logo.startsWith('data:image/')) return t('自定义上传图片')
  if (logo.startsWith('builtin:')) {
    const key = logo.slice('builtin:'.length)
    const found = BUILTIN_LOGOS.find((item) => item.key === key)
    return found ? t('官方 logo · {name}', { name: t(found.label) }) : t('官方内置 logo')
  }
  return t('自动首字徽标')
}

/* ───────────────────────────── logo ───────────────────────────── */

function SiteLogo({ site, size = 40 }: { site: Pick<ToolsSite, 'id' | 'name' | 'logo' | 'custom'>; size?: number }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const src = resolveSiteLogo(site)
  const usable = src && failedSrc !== src ? src : null
  const tone = monogramTone(site.name)
  return (
    <span
      className={cn('pb-sc-logo', !usable && 'is-mono', !usable && `is-tone-${tone}`)}
      style={{ width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.42)) }}
      aria-hidden="true"
    >
      {usable ? (
        <img src={usable} alt="" draggable={false} decoding="async" onError={() => setFailedSrc(src || null)} />
      ) : (
        <b>{monogramOf(site.name)}</b>
      )}
    </span>
  )
}

/* ───────────────────────────── orbit instrument ───────────────────────────── */

interface OrbitArc {
  id: string
  color: string
  length: number
  circumference: number
  offset: number
}

function OrbitInstrument({
  groups,
  sites,
  checks,
  rate,
  children,
  running,
}: {
  groups: ToolsSiteGroup[]
  sites: ToolsSite[]
  checks: Record<string, SiteCheckState>
  rate: number
  children: ReactNode
  running: boolean
}) {
  const total = sites.length
  const arcs = useMemo<OrbitArc[]>(() => {
    if (!total) return []
    let cursor = 0
    const list: OrbitArc[] = []
    groups.forEach((group, index) => {
      const count = sites.filter((site) => site.category === group.id).length
      if (!count) return
      const fraction = count / total
      const rawLength = ORBIT_CIRCUMFERENCE * fraction
      const length = Math.max(1, rawLength - Math.min(7, rawLength * 0.22))
      list.push({
        id: group.id,
        color: ORBIT_COLORS[index % ORBIT_COLORS.length],
        length,
        circumference: ORBIT_CIRCUMFERENCE,
        offset: ORBIT_CIRCUMFERENCE * cursor,
      })
      cursor += fraction
    })
    return list
  }, [groups, sites, total])

  const dots = useMemo(
    () =>
      sites.map((site, index) => {
        const ring = ORBIT_RINGS[index % ORBIT_RINGS.length]
        const radians = ((-90 + index * 137.508) * Math.PI) / 180
        return {
          id: site.id,
          cx: 120 + ring * Math.cos(radians),
          cy: 120 + ring * Math.sin(radians),
          status: checks[site.id]?.status || 'idle',
        }
      }),
    [sites, checks],
  )

  const ticks = useMemo(
    () =>
      Array.from({ length: 48 }, (_, index) => {
        const radians = ((index * 7.5) * Math.PI) / 180
        const inner = index % 4 === 0 ? 102.5 : 105.5
        return {
          x1: 120 + inner * Math.cos(radians),
          y1: 120 + inner * Math.sin(radians),
          x2: 120 + 109.5 * Math.cos(radians),
          y2: 120 + 109.5 * Math.sin(radians),
        }
      }),
    [],
  )

  const rateLength = (RATE_CIRCUMFERENCE * Math.max(0, Math.min(100, rate))) / 100

  return (
    <div
      className={cn('pb-sc-orbit', running && 'is-running')}
      role="group"
      aria-label={running ? translate(I18N_DOMAIN, '全球节点轨道，正在扫描') : translate(I18N_DOMAIN, '全球节点轨道')}
    >
      <span className="pb-sc-orbit-sweep" aria-hidden="true" />
      <span className="pb-sc-orbit-glow" aria-hidden="true" />
      <svg viewBox="0 0 240 240" aria-hidden="true" focusable="false">
        <g className="pb-sc-orbit-ticks">
          {ticks.map((tick, index) => (
            <line key={index} x1={tick.x1} y1={tick.y1} x2={tick.x2} y2={tick.y2} />
          ))}
        </g>
        <circle cx="120" cy="120" r="109" className="pb-sc-orbit-frame" />
        {ORBIT_RINGS.map((ring, index) => (
          <circle
            key={ring}
            cx="120"
            cy="120"
            r={ring}
            className={cn('pb-sc-orbit-ring', index === 0 && 'is-outer')}
            strokeDasharray={index === 1 ? '2 5' : undefined}
          />
        ))}
        <g transform="rotate(-90 120 120)">
          {arcs.map((arc) => (
            <circle
              key={arc.id}
              cx="120"
              cy="120"
              r={ORBIT_RADIUS}
              fill="none"
              stroke={arc.color}
              strokeWidth="3"
              strokeLinecap="round"
              strokeOpacity="0.72"
              strokeDasharray={`${arc.length} ${Math.max(0.01, arc.circumference - arc.length)}`}
              strokeDashoffset={-arc.offset}
              className="pb-sc-orbit-arc"
            />
          ))}
          <circle
            cx="120"
            cy="120"
            r={RATE_RADIUS}
            fill="none"
            className="pb-sc-orbit-rate-track"
            strokeWidth="4"
          />
          <circle
            cx="120"
            cy="120"
            r={RATE_RADIUS}
            fill="none"
            className="pb-sc-orbit-rate-value"
            strokeWidth="4"
            strokeLinecap="round"
            strokeDasharray={`${Math.max(0.01, rateLength)} ${RATE_CIRCUMFERENCE}`}
            strokeDashoffset="0"
          />
        </g>
        <g className="pb-sc-orbit-nodes">
          {dots.map((dot) => (
            <g key={dot.id} className={cn('pb-sc-node', `is-${dot.status}`)}>
              {dot.status !== 'idle' && <circle cx={dot.cx} cy={dot.cy} r="7.5" className="pb-sc-node-halo" />}
              <circle cx={dot.cx} cy={dot.cy} r="3.1" className="pb-sc-node-dot" />
            </g>
          ))}
        </g>
      </svg>
      {children}
    </div>
  )
}

/* ════════════════════════════════════════════════════════════════════════
   SiteCheckTab
   ════════════════════════════════════════════════════════════════════════ */

export function SiteCheckTab({ meta, metaLoading }: { meta: ToolsMeta; metaLoading: boolean }) {
  const { t } = useI18n('tools-sitecheck')
  const trError = useCallback((err: unknown, fallback: string) => t(errorText(err, fallback)), [t])
  const [catalog, setCatalog] = useState<ToolsSiteCatalog>(() => deriveCatalog(meta))
  const [type, setType] = useState<SiteCheckType>('tcp')
  const [checks, setChecks] = useState<Record<string, SiteCheckState>>({})
  const [running, setRunning] = useState<'all' | string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [lastChecked, setLastChecked] = useState<string | null>(null)

  const sites = catalog.sites
  const groups = catalog.groups
  const busy = running !== null
  const typeMeta = SITE_TYPE_OPTIONS.find((item) => item.value === type) || SITE_TYPE_OPTIONS[0]
  const typeHint = t(typeMeta.hint)

  /* ── manager state ── */
  const [managerOpen, setManagerOpen] = useState(false)
  const [groupForm, setGroupForm] = useState<{ mode: 'create' | 'edit'; id?: string; name: string; hint: string; icon: string } | null>(null)
  const [siteForm, setSiteForm] = useState<{
    mode: 'create' | 'edit'
    id?: string
    name: string
    domain: string
    port: string
    groupId: string
    logo: string
  } | null>(null)
  const [groupError, setGroupError] = useState<string | null>(null)
  const [siteError, setSiteError] = useState<string | null>(null)
  const [managerError, setManagerError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<{ kind: 'site' | 'group' | 'reset'; id?: string; label?: string } | null>(null)
  const [pending, setPending] = useState<ManagerPending>(null)
  const [preferredGroupId, setPreferredGroupId] = useState<string | null>(null)

  const manageBtnRef = useRef<HTMLButtonElement | null>(null)
  const closeBtnRef = useRef<HTMLButtonElement | null>(null)
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const metaRef = useRef(meta)

  /* ── keep the derived catalog in sync with the parent meta (initial + reloads) ── */
  useEffect(() => {
    if (metaRef.current === meta) return
    metaRef.current = meta
    setCatalog(deriveCatalog(meta))
  }, [meta])

  /* ── prune check state when sites disappear / the catalog is replaced ── */
  useEffect(() => {
    setChecks((prev) => {
      const ids = new Set(sites.map((site) => site.id))
      const keys = Object.keys(prev)
      if (!keys.some((id) => !ids.has(id))) return prev
      const next: Record<string, SiteCheckState> = {}
      for (const id of keys) if (ids.has(id)) next[id] = prev[id]
      return next
    })
  }, [sites])

  /* ── counts ── */
  const counts = useMemo(() => {
    const result = { success: 0, timeout: 0, error: 0, checking: 0, idle: 0 }
    for (const site of sites) {
      const state = checks[site.id]
      result[state?.status || 'idle'] += 1
    }
    return result
  }, [checks, sites])

  const completed = counts.success + counts.timeout + counts.error
  const pendingSites = counts.idle + counts.checking
  const successRate = completed > 0 ? Math.round((counts.success / completed) * 100) : 0
  const progressPct = sites.length > 0 ? Math.round((completed / sites.length) * 100) : 0

  const tone: TechStageTone = busy
    ? 'amber'
    : counts.error > 0
      ? 'red'
      : counts.timeout > 0
        ? 'mixed'
        : counts.success > 0 && counts.success === sites.length && sites.length > 0
          ? 'green'
          : 'cyan'

  const allGood = counts.success > 0 && counts.success === sites.length && sites.length > 0
  const statePill = busy
    ? { label: t('检测运行中'), className: 'is-warn' }
    : counts.error > 0
      ? { label: t('存在异常'), className: 'is-bad' }
      : counts.timeout > 0
        ? { label: t('部分超时'), className: 'is-warn' }
        : allGood
          ? { label: t('全部连通'), className: 'is-good' }
          : counts.success > 0
            ? { label: t('部分已检'), className: 'is-quiet' }
            : { label: t('待命'), className: 'is-quiet' }

  const headline = busy
    ? running === 'all'
      ? t('全量扫描中 · 正在探测全部站点')
      : t('单点探测中 · 正在检测目标站点')
    : counts.error > 0
      ? t('发现 {n} 个异常站点', { n: counts.error })
      : counts.timeout > 0
        ? t('{n} 个站点响应超时', { n: counts.timeout })
        : allGood
          ? t('全部站点连通正常')
          : counts.success > 0
            ? t('已完成 {done} / {total} 个站点检测', { done: completed, total: sites.length })
            : t('待命 · 尚未发起检测')

  const subline = busy
    ? t('正在从本机直连探测目标，轨道节点与读数会随结果实时更新。')
    : counts.error > 0
      ? t('失败节点已用红色标记；可点击单个站点重试，或切换到另一种探测方式。')
      : counts.timeout > 0
        ? t('部分站点在限定时间内没有响应；可点击超时站点单独重试。')
        : allGood
          ? t('全部 {n} 个站点响应正常，整体成功率 {rate}%。', { n: sites.length, rate: successRate })
          : counts.success > 0
            ? t('已完成部分站点检测；继续一键检测或点击任意站点单独探测。')
            : t('当前使用 {type} · {hint}；选择站点或一键开始扫描。', { type: typeMeta.label, hint: typeHint })

  const customGroupCount = groups.filter((group) => group.custom).length
  const officialGroupCount = groups.length - customGroupCount
  const customSiteCount = sites.filter((site) => site.custom).length
  const officialSiteCount = sites.length - customSiteCount

  const pendingRef = useRef(pending)
  useEffect(() => {
    pendingRef.current = pending
  }, [pending])

  /* ── checks ── */
  const changeType = (next: SiteCheckType) => {
    if (busy || next === type) return
    setType(next)
    setChecks({})
    setError(null)
    setLastChecked(null)
  }

  const checkOne = async (site: ToolsSite) => {
    if (busy) return
    setRunning(site.id)
    setError(null)
    setChecks((prev) => ({ ...prev, [site.id]: { status: 'checking' } }))
    try {
      const data = await api.toolsSiteCheck({ checkType: type, siteId: site.id })
      const results = Array.isArray(data?.results) ? data.results : []
      const item = results.find((entry) => entry.site_id === site.id) || results[0]
      setChecks((prev) => {
        if (!prev[site.id] && sites.every((entry) => entry.id !== site.id)) return prev
        return {
          ...prev,
          [site.id]: item
            ? normalizeSiteResult(item)
            : { status: 'error', latency: -1, error: t('未返回该站点的检测结果') },
        }
      })
      setLastChecked(data?.checked_at || new Date().toISOString())
    } catch (err) {
      const message = trError(err, '站点检测失败，请稍后重试。')
      setError(message)
      setChecks((prev) => ({ ...prev, [site.id]: { status: 'error', latency: -1, error: message } }))
    } finally {
      setRunning(null)
    }
  }

  const checkAll = async () => {
    if (busy || sites.length === 0) return
    const ids = sites.map((site) => site.id)
    setRunning('all')
    setError(null)
    setChecks((prev) => {
      const next = { ...prev }
      for (const id of ids) next[id] = { status: 'checking' }
      return next
    })
    try {
      const data = await api.toolsSiteCheck({ checkType: type })
      const results = Array.isArray(data?.results) ? data.results : []
      const byId = new Map(results.map((item) => [item.site_id, item]))
      setChecks((prev) => {
        const next = { ...prev }
        for (const id of ids) {
          const item = byId.get(id)
          next[id] = item
            ? normalizeSiteResult(item)
            : { status: 'error', latency: -1, error: t('未返回该站点的检测结果') }
        }
        return next
      })
      setLastChecked(data?.checked_at || new Date().toISOString())
    } catch (err) {
      const message = trError(err, '站点检测失败，请稍后重试。')
      setError(message)
      setChecks((prev) => {
        const next = { ...prev }
        for (const id of ids) next[id] = { status: 'error', latency: -1, error: message }
        return next
      })
    } finally {
      setRunning(null)
    }
  }

  const startProps = {
    disabled: busy || metaLoading || sites.length === 0,
    'aria-busy': busy,
    onClick: () => void checkAll(),
  }
  const startLabel = busy ? t('检测中…') : t('一键检测')

  /* ── catalog mutation helpers ── */
  const applyCatalog = useCallback((response: ToolsSiteCatalog | null | undefined, changedSiteId?: string) => {
    if (!response || !Array.isArray(response.groups) || !Array.isArray(response.sites)) return false
    const nextSites = response.sites.map((site) => ({ ...site }))
    const nextGroups = response.groups.map((group) => ({ ...group }))
    setCatalog({ groups: nextGroups, sites: nextSites })
    setChecks((prev) => {
      const ids = new Set(nextSites.map((site) => site.id))
      const next: Record<string, SiteCheckState> = {}
      let changed = false
      for (const [id, state] of Object.entries(prev)) {
        if (!ids.has(id) || id === changedSiteId) {
          changed = true
          continue
        }
        next[id] = state
      }
      return changed ? next : prev
    })
    return true
  }, [])

  const focusSoon = (elementId: string) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const element = document.getElementById(elementId) as HTMLElement | null
        if (!element) return
        element.focus({ preventScroll: true })
        element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      })
    })
  }

  const resetManagerTransient = useCallback(() => {
    setGroupForm(null)
    setSiteForm(null)
    setGroupError(null)
    setSiteError(null)
    setManagerError(null)
    setConfirm(null)
    setNotice(null)
    setPreferredGroupId(null)
  }, [])

  const closeManager = useCallback(() => {
    if (pendingRef.current) return
    setManagerOpen(false)
    resetManagerTransient()
    requestAnimationFrame(() => manageBtnRef.current?.focus())
  }, [resetManagerTransient])

  const openManager = (options?: { preferredGroup?: string; editGroupId?: string }) => {
    if (busy || metaLoading) return
    resetManagerTransient()
    if (options?.preferredGroup) {
      const wanted = options.preferredGroup
      const resolved = groups.some((group) => group.id === wanted) ? wanted : groups[0]?.id || ''
      setPreferredGroupId(wanted)
      setSiteForm({ mode: 'create', name: '', domain: '', port: '443', groupId: resolved, logo: '' })
    }
    if (options?.editGroupId) {
      const target = catalog.groups.find((group) => group.id === options.editGroupId && group.custom)
      if (target) {
        setGroupForm({ mode: 'edit', id: target.id, name: target.label, hint: target.hint || '', icon: groupIcon(target) })
      }
    }
    setManagerOpen(true)
    const focusTarget = options?.editGroupId ? 'pb-tools-site-group-name' : options?.preferredGroup ? 'pb-tools-site-meta-name' : 'pb-tools-site-manager-close'
    focusSoon(focusTarget)
  }

  /* ── modal lifecycle: scroll lock, escape + focus trap, notice timeout ── */
  useEffect(() => {
    if (!managerOpen) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [managerOpen])

  useEffect(() => {
    if (!managerOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        if (pendingRef.current) return
        if (confirm) {
          setConfirm(null)
          requestAnimationFrame(() => dialogRef.current?.focus())
          return
        }
        if (groupForm) {
          setGroupForm(null)
          setGroupError(null)
          focusSoon('pb-tools-site-add-group')
          return
        }
        if (siteForm) {
          setSiteForm(null)
          setSiteError(null)
          focusSoon('pb-tools-site-add')
          return
        }
        closeManager()
        return
      }
      if (event.key === 'Tab') {
        const root = dialogRef.current
        if (!root) return
        const focusables = Array.from(
          root.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((element) => element.getClientRects().length > 0)
        if (!focusables.length) {
          event.preventDefault()
          root.focus()
          return
        }
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        const active = document.activeElement
        if (event.shiftKey && (active === first || !root.contains(active))) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && (active === last || !root.contains(active))) {
          event.preventDefault()
          first.focus()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [managerOpen, confirm, groupForm, siteForm, closeManager])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 4500)
    return () => window.clearTimeout(timer)
  }, [notice])

  /* Auto-normalise a pasted / typed URL after a short pause (https://host/path → host). */
  const domainDraft = siteForm?.domain
  useEffect(() => {
    if (!domainDraft || !/^[a-z][a-z0-9+.-]*:\/\//i.test(domainDraft.trim())) return
    const normalized = normalizeDomainInput(domainDraft)
    if (!normalized.domain || !isValidDomain(normalized.domain)) return
    const timer = window.setTimeout(() => {
      setSiteForm((form) => {
        if (!form || form.domain !== domainDraft) return form
        const nextPort = normalized.port !== undefined ? String(normalized.port) : form.port
        if (normalized.domain === form.domain && nextPort === form.port) return form
        return { ...form, domain: normalized.domain, port: nextPort }
      })
    }, 450)
    return () => window.clearTimeout(timer)
  }, [domainDraft])

  /* Focus the primary input as soon as a form mounts (before paint, so keyboard users are not lost). */
  const groupFormKey = groupForm ? `${groupForm.mode}:${groupForm.id || ''}` : ''
  const siteFormKey = siteForm ? `${siteForm.mode}:${siteForm.id || ''}` : ''
  useLayoutEffect(() => {
    if (!managerOpen) return
    if (groupFormKey) {
      const input = document.getElementById('pb-tools-site-group-name') as HTMLInputElement | null
      if (input && document.activeElement !== input) input.focus({ preventScroll: true })
      return
    }
    if (siteFormKey) {
      const input = document.getElementById('pb-tools-site-meta-name') as HTMLInputElement | null
      if (input && document.activeElement !== input) input.focus({ preventScroll: true })
    }
  }, [managerOpen, groupFormKey, siteFormKey])

  /* ── form open/close ── */
  const openGroupCreate = () => {
    if (pending) return
    setConfirm(null)
    setManagerError(null)
    setNotice(null)
    setGroupError(null)
    setSiteError(null)
    setSiteForm(null)
    setGroupForm({ mode: 'create', name: '', hint: '', icon: 'globe-2' })
    focusSoon('pb-tools-site-group-name')
  }

  const openGroupEdit = (group: ToolsSiteGroup) => {
    if (pending || !group.custom) return
    setConfirm(null)
    setManagerError(null)
    setNotice(null)
    setGroupError(null)
    setSiteError(null)
    setSiteForm(null)
    setGroupForm({ mode: 'edit', id: group.id, name: group.label, hint: group.hint || '', icon: groupIcon(group) })
    focusSoon('pb-tools-site-group-name')
  }

  const closeGroupForm = () => {
    setGroupForm(null)
    setGroupError(null)
    focusSoon('pb-tools-site-add-group')
  }

  const openSiteCreate = (groupId?: string) => {
    if (pending) return
    const wanted = groupId || preferredGroupId || ''
    const resolved = groups.some((group) => group.id === wanted) ? wanted : groups[0]?.id || ''
    setConfirm(null)
    setManagerError(null)
    setNotice(null)
    setGroupError(null)
    setSiteError(null)
    setGroupForm(null)
    setSiteForm({ mode: 'create', name: '', domain: '', port: '443', groupId: resolved, logo: '' })
    focusSoon('pb-tools-site-meta-name')
  }

  const openSiteEdit = (site: ToolsSite) => {
    if (pending || !site.custom) return
    setConfirm(null)
    setManagerError(null)
    setNotice(null)
    setGroupError(null)
    setSiteError(null)
    setGroupForm(null)
    setSiteForm({
      mode: 'edit',
      id: site.id,
      name: site.name,
      domain: site.domain,
      port: String(site.port || 443),
      groupId: site.category,
      logo: site.logo || '',
    })
    focusSoon('pb-tools-site-meta-name')
  }

  const closeSiteForm = () => {
    setSiteForm(null)
    setSiteError(null)
    focusSoon('pb-tools-site-add')
  }

  /* ── group CRUD ── */
  const submitGroup = async (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault()
    if (!groupForm || pending) return
    const name = groupForm.name.trim().replace(/\s+/g, ' ')
    const hint = groupForm.hint.trim()
    const icon = groupForm.icon || 'globe-2'
    if (!name) {
      setGroupError(t('请输入分组名称。'))
      return
    }
    if (Array.from(name).length > 24) {
      setGroupError(t('分组名称不能超过 24 个字符。'))
      return
    }
    if (Array.from(hint).length > 60) {
      setGroupError(t('分组说明不能超过 60 个字符。'))
      return
    }
    const duplicate = groups.some(
      (group) =>
        group.id !== groupForm.id &&
        (group.label.trim().toLowerCase() === name.toLowerCase() ||
          localizedGroupLabel(group, t).trim().toLowerCase() === name.toLowerCase()),
    )
    if (duplicate) {
      setGroupError(t('已存在同名分组「{name}」，请换一个名称。', { name }))
      return
    }
    setGroupError(null)
    setManagerError(null)
    setPending('group')
    try {
      const payload = { name, hint, icon }
      const response =
        groupForm.mode === 'create'
          ? await api.toolsSiteGroupCreate(payload)
          : await api.toolsSiteGroupUpdate(groupForm.id || '', payload)
      if (!applyCatalog(response)) {
        setGroupError(t('保存分组失败：返回数据格式不正确。'))
        return
      }
      if (groupForm.mode === 'create') {
        const created = response.groups.find((group) => group.custom && group.label === name) || response.groups[response.groups.length - 1]
        if (created) setPreferredGroupId(created.id)
        setNotice(t('已创建分组「{name}」', { name }))
      } else {
        setNotice(t('已保存分组「{name}」', { name }))
      }
      setGroupForm(null)
      focusSoon('pb-tools-site-add-group')
    } catch (err) {
      setGroupError(trError(err, '保存分组失败，请稍后重试。'))
    } finally {
      setPending(null)
    }
  }

  /* ── site CRUD ── */
  const handleDomainPaste = (event: ReactClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData?.getData('text') || ''
    const trimmed = text.trim()
    if (!trimmed) return
    const looksLikeUrl = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) || /[/?#@]/.test(trimmed) || /:\d{1,5}$/.test(trimmed)
    if (!looksLikeUrl) return
    const normalized = normalizeDomainInput(trimmed)
    if (!normalized.domain) return
    event.preventDefault()
    setSiteError(null)
    setSiteForm((form) =>
      form
        ? {
            ...form,
            domain: normalized.domain,
            port: normalized.port !== undefined ? String(normalized.port) : form.port,
          }
        : form,
    )
  }

  const handleDomainBlur = () => {
    setSiteForm((form) => {
      if (!form) return form
      const raw = form.domain.trim()
      if (!raw) return form
      const normalized = normalizeDomainInput(raw)
      if (!normalized.domain) return form
      const nextPort = normalized.port !== undefined ? String(normalized.port) : form.port
      if (normalized.domain === form.domain && nextPort === form.port) return form
      return { ...form, domain: normalized.domain, port: nextPort }
    })
  }

  const handleLogoFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const file = input.files && input.files[0]
    input.value = ''
    if (!file) return
    setSiteError(null)
    try {
      const dataUrl = await buildLogoDataUrl(file)
      setSiteForm((form) => (form ? { ...form, logo: dataUrl } : form))
    } catch (err) {
      setSiteError(trError(err, '图片处理失败，请更换图片后重试。'))
    }
  }

  const submitSite = async (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault()
    if (!siteForm || pending) return
    const name = siteForm.name.trim().replace(/\s+/g, ' ')
    if (!name) {
      setSiteError(t('请输入站点名称。'))
      return
    }
    if (Array.from(name).length > 30) {
      setSiteError(t('站点名称不能超过 30 个字符。'))
      return
    }
    const normalized = normalizeDomainInput(siteForm.domain)
    const domain = normalized.domain
    if (!domain) {
      setSiteError(t('请输入站点域名，例如 example.com。'))
      return
    }
    if (!isValidDomain(domain)) {
      setSiteError(t('站点域名格式不正确，请输入如 example.com 的域名或 IPv4 地址。'))
      return
    }
    const port = isValidPort(siteForm.port || '443')
    if (port === null) {
      setSiteError(t('端口需为 1–65535 之间的整数。'))
      return
    }
    if (!groups.some((group) => group.id === siteForm.groupId)) {
      setSiteError(t('请选择所属分组。'))
      return
    }
    // Backend enforces globally unique, case-insensitive site names (built-in + custom).
    const duplicate = sites.some(
      (site) =>
        site.id !== siteForm.id &&
        (site.name.trim().toLowerCase() === name.toLowerCase() ||
          localizedSiteName(site, t).trim().toLowerCase() === name.toLowerCase()),
    )
    if (duplicate) {
      setSiteError(t('已存在同名站点「{name}」，请换一个名称。', { name }))
      return
    }
    const logo = siteForm.logo || ''
    if (logo.length > 300_000) {
      setSiteError(t('Logo 数据过大，请更换更小的图片。'))
      return
    }
    setSiteError(null)
    setManagerError(null)
    setPending('site')
    try {
      const payload = { name, domain, port, groupId: siteForm.groupId, logo }
      const response =
        siteForm.mode === 'create'
          ? await api.toolsSiteCreate(payload)
          : await api.toolsSiteUpdate(siteForm.id || '', payload)
      if (!applyCatalog(response, siteForm.id)) {
        setSiteError(t('保存站点失败：返回数据格式不正确。'))
        return
      }
      setNotice(siteForm.mode === 'create' ? t('已添加站点「{name}」', { name }) : t('已保存站点「{name}」', { name }))
      setSiteForm(null)
      focusSoon('pb-tools-site-add')
    } catch (err) {
      setSiteError(trError(err, '保存站点失败，请稍后重试。'))
    } finally {
      setPending(null)
    }
  }

  /* ── delete / reset ── */
  const requestDeleteSite = (site: ToolsSite) => {
    if (pending || !site.custom) return
    setManagerError(null)
    setNotice(null)
    setConfirm({ kind: 'site', id: site.id, label: site.name })
    focusSoon('pb-tools-site-confirm-cancel')
  }

  const requestDeleteGroup = (group: ToolsSiteGroup) => {
    if (pending || !group.custom) return
    setManagerError(null)
    setNotice(null)
    setConfirm({ kind: 'group', id: group.id, label: group.label })
    focusSoon('pb-tools-site-confirm-cancel')
  }

  const requestReset = () => {
    if (pending) return
    setManagerError(null)
    setNotice(null)
    setConfirm({ kind: 'reset' })
    focusSoon('pb-tools-site-reset-cancel')
  }

  const cancelConfirm = () => {
    if (pending) return
    setConfirm(null)
    requestAnimationFrame(() => dialogRef.current?.focus())
  }

  const confirmReset = async () => {
    if (pending) return
    setPending('reset')
    setManagerError(null)
    try {
      const response = await api.toolsSitesReset()
      if (!applyCatalog(response)) {
        setManagerError(t('恢复默认站点失败：返回数据格式不正确。'))
        setConfirm(null)
        return
      }
      setChecks({})
      setLastChecked(null)
      setError(null)
      setConfirm(null)
      setGroupForm(null)
      setSiteForm(null)
      setGroupError(null)
      setSiteError(null)
      setPreferredGroupId(null)
      setNotice(t('已恢复默认站点与分组，自定义内容已全部清除'))
      focusSoon('pb-tools-site-add-group')
    } catch (err) {
      setConfirm(null)
      setManagerError(trError(err, '恢复默认站点失败，请稍后重试。'))
    } finally {
      setPending(null)
    }
  }

  const confirmDelete = async () => {
    if (!confirm || confirm.kind === 'reset' || pending) return
    const current = confirm
    setPending('delete')
    setManagerError(null)
    try {
      if (current.kind === 'site' && current.id) {
        const response = await api.toolsSiteDelete(current.id)
        if (!applyCatalog(response, current.id)) {
          setManagerError(t('删除站点失败：返回数据格式不正确。'))
          setConfirm(null)
          return
        }
        if (siteForm?.id === current.id) setSiteForm(null)
        setConfirm(null)
        setNotice(t('已删除站点「{name}」', { name: current.label || '' }))
      } else if (current.kind === 'group' && current.id) {
        const response = await api.toolsSiteGroupDelete(current.id)
        if (!applyCatalog(response)) {
          setManagerError(t('删除分组失败：返回数据格式不正确。'))
          setConfirm(null)
          return
        }
        if (groupForm?.id === current.id) setGroupForm(null)
        if (siteForm && (siteForm.groupId === current.id || (siteForm.mode === 'edit' && !response.sites.some((site) => site.id === siteForm.id)))) {
          setSiteForm(null)
          setSiteError(null)
        }
        if (preferredGroupId === current.id) setPreferredGroupId(null)
        setConfirm(null)
        const removed = typeof response.removedSites === 'number' ? response.removedSites : 0
        setNotice(
          removed > 0
            ? t('已删除分组「{name}」，同时移除 {n} 个自定义站点', { name: current.label || '', n: removed })
            : t('已删除分组「{name}」', { name: current.label || '' }),
        )
      } else {
        setConfirm(null)
      }
      focusSoon('pb-tools-site-add-group')
    } catch (err) {
      setConfirm(null)
      setManagerError(trError(err, '删除失败，请稍后重试。'))
    } finally {
      setPending(null)
    }
  }

  /* ── derived manager details ── */
  const confirmGroup = confirm?.kind === 'group' ? groups.find((group) => group.id === confirm.id) : undefined
  const confirmGroupSites = confirmGroup ? sites.filter((site) => site.category === confirmGroup.id).length : 0
  const confirmSite = confirm?.kind === 'site' ? sites.find((site) => site.id === confirm.id) : undefined
  const groupIconChoices = useMemo(() => {
    const current = groupForm?.icon
    if (!current || GROUP_ICON_OPTIONS.some((option) => option.key === current)) return GROUP_ICON_OPTIONS
    return [...GROUP_ICON_OPTIONS, { key: current, label: current }]
  }, [groupForm?.icon])

  const confirmTitle =
    confirm?.kind === 'reset'
      ? t('恢复默认站点与分组？')
      : confirm?.kind === 'group'
        ? t('删除分组「{name}」？', { name: confirm.label || '' })
        : t('删除站点「{name}」？', { name: confirm?.label || '' })
  const confirmText =
    confirm?.kind === 'reset'
      ? t('将清除全部自定义分组与自定义站点，内置 24 个官方站点与 3 个内置分组会恢复默认；此操作不可恢复。')
      : confirm?.kind === 'group'
        ? confirmGroupSites > 0
          ? t('分组内的 {n} 个自定义站点会一并删除，且不可恢复。内置分组与官方站点不受影响。', { n: confirmGroupSites })
          : t('该分组内没有站点；删除后不可恢复，内置分组与官方站点不受影响。')
        : t('该自定义站点将从列表与后续检测中移除；此操作不可恢复，内置站点不受影响。')

  const officialSiteRow = (site: ToolsSite) => (
    <li key={site.id} className="pb-sc-site-row" data-site-row-id={site.id}>
      <span className="pb-sc-site-row-logo">
        <SiteLogo site={site} size={30} />
      </span>
      <span className="pb-sc-site-row-main">
        <strong>{localizedSiteName(site, t)}</strong>
        <small>
          {site.domain}
          {site.port !== 443 ? `:${site.port}` : ''}
        </small>
      </span>
      <span className="pb-sc-tag is-official">{t('官方')}</span>
    </li>
  )

  /* ───────────────────────────── render ───────────────────────────── */

  return (
    <div className="pb-tools-tab pb-tools-tab-sitecheck pb-sc-tab">
      <TechStage
        icon="globe-2"
        kicker="SITE CONNECTIVITY · GLOBAL NODE ORBIT"
        title={t('站点连通')}
        description={t('从本机直连探测常用国际、AI 与国内站点；全球节点轨道实时呈现每一次扫描，默认站点全部使用官方 logo，也支持自建分组、站点与图标。')}
        tone={tone}
        badges={
          <>
            <span className={cn('pb-tools-stage-pill', statePill.className)}>
              <i aria-hidden="true" />
              {statePill.label}
            </span>
            <span className="pb-tools-stage-pill is-quiet">
              <Icon name="laptop" size={11} /> {t('本机直连')}
            </span>
          </>
        }
      >
        <div className="pb-sc-instrument">
          <OrbitInstrument groups={groups} sites={sites} checks={checks} rate={successRate} running={busy}>
            <button
              id="pb-tools-sitecheck-orbit-start"
              type="button"
              className="pb-sc-orbit-core"
              {...startProps}
              aria-label={startLabel}
              title={`${startLabel} · ${typeMeta.short}`}
            >
              {busy ? <ToolsSpinner small /> : completed > 0 ? (
                <strong>{successRate}%</strong>
              ) : <Icon name="zap" size={19} />}
              <span>{startLabel}</span>
            </button>
          </OrbitInstrument>
          <div className="pb-sc-instrument-copy">
            <span className="pb-tools-stage-kicker-label">
              <i aria-hidden="true" />
              ORBITAL TELEMETRY · {typeMeta.short} / {sites.length} TARGETS
            </span>
            <strong className="pb-sc-headline">{headline}</strong>
            <p className="pb-sc-subline">{subline}</p>
            <div className="pb-sc-legend" aria-label={t('站点状态图例')}>
              <span className="pb-sc-legend-item is-success">
                <i aria-hidden="true" />
                {t('成功')} <b>{counts.success}</b>
              </span>
              <span className="pb-sc-legend-item is-timeout">
                <i aria-hidden="true" />
                {t('超时')} <b>{counts.timeout}</b>
              </span>
              <span className="pb-sc-legend-item is-error">
                <i aria-hidden="true" />
                {t('错误')} <b>{counts.error}</b>
              </span>
              <span className="pb-sc-legend-item is-idle">
                <i aria-hidden="true" />
                {t('待检')} <b>{pendingSites}</b>
              </span>
              <span className="pb-sc-legend-item is-checking">
                <i aria-hidden="true" />
                {t('检测中')} <b>{counts.checking}</b>
              </span>
            </div>
          </div>
        </div>

        <div className="pb-sc-stage-side">
          <div className="pb-tools-stage-metrics pb-sc-metrics">
            <div className="pb-tools-stage-metric pb-sc-metric">
              <small>
                <Icon name="radar" size={11} /> {t('已检站点')}
              </small>
              <strong>
                {completed}
                <em>{t('/ {n} 站', { n: sites.length })}</em>
              </strong>
              <span>
                {pendingSites > 0
                  ? `${t('{n} 个待检测', { n: pendingSites })}${counts.checking ? ` · ${t('{n} 检测中', { n: counts.checking })}` : ''}`
                  : t('全部站点已出结果')}
              </span>
            </div>
            <div className="pb-tools-stage-metric pb-sc-metric is-success">
              <small>
                <Icon name="circle-check" size={11} /> {t('成功')}
              </small>
              <strong className="is-accent">
                {counts.success}
                <em>{countSuffix(t, '{n} 站', counts.success)}</em>
              </strong>
              <span>{t('成功率 {rate}', { rate: completed > 0 ? `${successRate}%` : '—' })}</span>
            </div>
            <div className="pb-tools-stage-metric pb-sc-metric is-timeout">
              <small>
                <Icon name="clock-3" size={11} /> {t('超时')}
              </small>
              <strong>
                {counts.timeout}
                <em>{countSuffix(t, '{n} 站', counts.timeout)}</em>
              </strong>
              <span>{t('限定时间内无响应')}</span>
            </div>
            <div className="pb-tools-stage-metric pb-sc-metric is-error">
              <small>
                <Icon name="circle-alert" size={11} /> {t('错误')}
              </small>
              <strong>
                {counts.error}
                <em>{countSuffix(t, '{n} 站', counts.error)}</em>
              </strong>
              <span>{t('握手 / 解析失败')}</span>
            </div>
            <div className="pb-tools-stage-metric pb-sc-metric">
              <small>
                <Icon name="layers" size={11} /> {t('分组')}
              </small>
              <strong>
                {groups.length}
                <em>{countSuffix(t, '{n} 组', groups.length)}</em>
              </strong>
              <span>{t('{official} 官方 · {custom} 自定义', { official: officialGroupCount, custom: customGroupCount })}</span>
            </div>
            <div className="pb-tools-stage-metric pb-sc-metric is-clock">
              <small>
                <Icon name="clock-3" size={11} /> {t('最近检测')}
              </small>
              <strong>{formatClock(lastChecked)}</strong>
              <span>{formatShortDay(lastChecked, t)}</span>
            </div>
          </div>
          <div className="pb-sc-progress">
            <div className={cn('pb-tools-stage-bar', busy && 'is-indeterminate')} role="progressbar" aria-label={t('检测进度')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={busy ? undefined : progressPct}>
              <i style={{ width: `${progressPct}%` }} />
            </div>
            <div className="pb-sc-progress-meta">
              <span>
                <b>{typeMeta.short}</b> ·{' '}
                {busy
                  ? running === 'all'
                    ? t('全量扫描中')
                    : t('单站探测中')
                  : completed > 0
                    ? t('已完成 {done} / {total}', { done: completed, total: sites.length })
                    : t('等待发起检测')}
              </span>
              <span>{progressPct}%</span>
            </div>
          </div>
        </div>
      </TechStage>

      {/* ── light control console ── */}
      <section className="pb-card pb-tools-tech-panel pb-sc-console" aria-labelledby="pb-sc-console-title">
        <div className="pb-sc-console-head">
          <div className="pb-sc-console-title">
            <span className="pb-sc-console-mark" aria-hidden="true">
              <Icon name="sliders-horizontal" size={17} />
            </span>
            <div>
              <span className="pb-tools-tech-eyebrow">
                <i aria-hidden="true" />
                PROBE CONSOLE
              </span>
              <h3 id="pb-sc-console-title">{t('检测控制台')}</h3>
              <p className="pb-sc-console-sub">
                {t('{type} 检测 · 共 {n} 个站点 · {status}', {
                  type: typeMeta.label,
                  n: sites.length,
                  status: lastChecked ? t('最近检测 {time}', { time: formatStamp(lastChecked) }) : t('尚未检测'),
                })}
              </p>
            </div>
          </div>
          <div className="pb-tools-site-summary pb-sc-summary" role="status" aria-live="polite" data-site-summary>
            <span className="pb-sc-summary-chip is-success">
              <i aria-hidden="true" />
              {t('成功')} <b>{counts.success}</b>
            </span>
            <span className="pb-sc-summary-chip is-timeout">
              <i aria-hidden="true" />
              {t('超时')} <b>{counts.timeout}</b>
            </span>
            <span className="pb-sc-summary-chip is-error">
              <i aria-hidden="true" />
              {t('错误')} <b>{counts.error}</b>
            </span>
            <span className="pb-tools-site-summary-text">
              {t('成功 {ok} · 超时 {timeout} · 错误 {error}', {
                ok: counts.success,
                timeout: counts.timeout,
                error: counts.error,
              })}
            </span>
          </div>
        </div>

        <div className="pb-sc-console-controls">
          <div className="pb-sc-method">
            <span className="pb-tools-label" id="pb-tools-sitecheck-type-label">
              {t('检测方式')}
            </span>
            <div className="pb-tools-seg pb-sc-seg" role="group" aria-labelledby="pb-tools-sitecheck-type-label">
              {SITE_TYPE_OPTIONS.map((item) => (
                <button
                  key={item.value}
                  id={`pb-tools-sitecheck-type-${item.value}`}
                  type="button"
                  className={cn('pb-tools-seg-btn pb-sc-seg-btn', type === item.value && 'is-active')}
                  aria-pressed={type === item.value}
                  disabled={busy || metaLoading}
                  onClick={() => changeType(item.value)}
                >
                  <Icon name={item.icon} size={14} />
                  {t(item.label)}
                </button>
              ))}
            </div>
            <small className="pb-tools-field-hint pb-sc-method-hint">
              {type === 'tcp'
                ? t('TCPing 直接探测目标端口是否可达，更接近真实访问场景；切换到 ICMP 会清空当前结果。')
                : t('ICMP Ping 通过 Echo 往返估算延迟，部分网络或系统可能屏蔽 ICMP；切换到 TCPing 会清空当前结果。')}
            </small>
          </div>

          <div className="pb-sc-console-actions">
            <button
              id="pb-tools-sitecheck-manage"
              ref={manageBtnRef}
              type="button"
              className="pb-btn pb-btn-ghost pb-sc-btn pb-sc-manage-btn"
              disabled={busy || metaLoading}
              aria-haspopup="dialog"
              aria-expanded={managerOpen}
              title={busy ? t('检测进行中，暂不可管理站点') : metaLoading ? t('站点清单加载中…') : t('管理自定义分组、站点与 logo')}
              onClick={() => openManager()}
            >
              <Icon name="sliders-horizontal" size={15} />
              <span>{t('管理站点')}</span>
              <span className="pb-sc-manage-count">{sites.length}</span>
            </button>
            <button
              id="pb-tools-sitecheck-start"
              type="button"
              className="pb-btn pb-btn-primary pb-tools-btn pb-sc-btn pb-sc-start-btn"
              {...startProps}
            >
              {busy ? <ToolsSpinner small /> : <Icon name="zap" size={15} />}
              {startLabel}
            </button>
          </div>
        </div>

        <div className="pb-sc-console-foot">
          <span className="pb-sc-foot-note">
            <Icon name="info" size={13} />
            {t('检测从本机网络直连发起，不经过当前代理节点；点击任意站点可单独检测，结果仅保留在当前页面。')}
          </span>
          <span className={cn('pb-sc-foot-state', busy && 'is-busy')}>
            <i aria-hidden="true" />
            {busy ? t('检测运行中 · 站点管理已锁定') : t('空闲 · 可管理站点')}
          </span>
        </div>

        {error && <ToolsError message={error} />}
      </section>

      {/* ── groups ── */}
      {metaLoading && sites.length === 0 ? (
        <section className="pb-card pb-tools-tech-panel pb-sc-empty-card">
          <ToolsLoading text={t('正在加载站点清单…')} hint={t('正在从本机引擎读取站点与分组配置。')} />
        </section>
      ) : sites.length === 0 ? (
        <section className="pb-card pb-tools-tech-panel pb-sc-empty-card">
          <ToolsIdle
            icon="globe-2"
            title={t('暂无可检测站点')}
            text={t('本机引擎没有返回站点清单。可点「管理站点」添加自定义站点，或稍后重试。')}
            className="pb-tools-result-idle"
          />
        </section>
      ) : (
        <div className="pb-tools-site-groups pb-sc-groups" aria-label={t('站点分组列表')}>
          {groups.map((group, groupIndex) => {
            const groupSites = sites.filter((site) => site.category === group.id)
            const groupCounts = { success: 0, timeout: 0, error: 0, checking: 0, idle: 0 }
            for (const site of groupSites) {
              const state = checks[site.id]
              groupCounts[state?.status || 'idle'] += 1
            }
            const isCustomGroup = group.custom === true
            const groupName = localizedGroupLabel(group, t)
            const groupHintText = localizedGroupHint(group, t)
            return (
              <section
                key={group.id}
                className="pb-card pb-tools-tech-panel pb-tools-site-group pb-sc-group-card"
                data-category={group.id}
                aria-label={t('{name}分组', { name: groupName })}
              >
                <div className="pb-tools-site-group-head pb-sc-group-head">
                  <div className="pb-sc-group-id">
                    <span className="pb-sc-group-icon" aria-hidden="true">
                      <Icon name={groupIcon(group)} size={18} />
                    </span>
                    <div className="pb-sc-group-copy">
                      <div className="pb-sc-group-eyebrow-row">
                        <span className="pb-tools-tech-eyebrow">
                          <i aria-hidden="true" />
                          SITE GROUP {String(groupIndex + 1).padStart(2, '0')}
                        </span>
                        <span className={cn('pb-sc-tag', isCustomGroup ? 'is-custom' : 'is-official')}>
                          {isCustomGroup ? t('自定义分组') : t('内置 · 官方')}
                        </span>
                      </div>
                      <div className="pb-sc-group-title-row">
                        <h4>{groupName}</h4>
                        <span className="pb-tools-site-group-total" data-category-count={groupSites.length}>
                          {t('{n} 个站点', { n: groupSites.length })}
                        </span>
                        {groupHintText ? <span className="pb-tools-site-group-hint">{groupHintText}</span> : null}
                      </div>
                    </div>
                  </div>
                  <div className="pb-sc-group-side">
                    <div className="pb-tools-site-group-stats pb-sc-group-stats" aria-label={t('{name}检测统计', { name: groupName })}>
                      <span className="is-success">
                        <i aria-hidden="true" />
                        {t('成功 {n}', { n: groupCounts.success })}
                      </span>
                      <span className="is-timeout">
                        <i aria-hidden="true" />
                        {t('超时 {n}', { n: groupCounts.timeout })}
                      </span>
                      <span className="is-error">
                        <i aria-hidden="true" />
                        {t('错误 {n}', { n: groupCounts.error })}
                      </span>
                    </div>
                    <div className="pb-sc-group-actions">
                      <button
                        type="button"
                        className="pb-sc-group-btn"
                        aria-label={t('向分组 {name} 添加站点', { name: groupName })}
                        title={t('向分组 {name} 添加站点', { name: groupName })}
                        disabled={busy || metaLoading}
                        onClick={() => openManager({ preferredGroup: group.id })}
                      >
                        <Icon name="plus" size={14} />
                        <span>{t('添加站点')}</span>
                      </button>
                      {isCustomGroup && (
                        <button
                          type="button"
                          className="pb-sc-group-btn"
                          aria-label={t('管理分组 {name}', { name: groupName })}
                          title={t('在站点管理中编辑分组 {name}', { name: groupName })}
                          disabled={busy || metaLoading}
                          onClick={() => openManager({ editGroupId: group.id })}
                        >
                          <Icon name="edit-3" size={14} />
                          <span>{t('管理')}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {groupSites.length > 0 ? (
                  <div className="pb-tools-site-grid pb-sc-site-grid">
                    {groupSites.map((site) => {
                      const state = checks[site.id] || IDLE_SITE
                      const isChecking = state.status === 'checking'
                      const statusText = siteStatusText(state, t)
                      const isCustomSite = site.custom === true
                      const siteName = localizedSiteName(site, t)
                      const portSuffix = site.port !== 443 ? `:${site.port}` : ''
                      return (
                        <button
                          key={site.id}
                          type="button"
                          className={cn('pb-tools-site-item pb-sc-site', `is-${state.status}`, isCustomSite && 'is-custom-site')}
                          data-site-id={site.id}
                          data-status={state.status}
                          data-latency={state.latency !== undefined ? state.latency : undefined}
                          data-logo={site.logo || ''}
                          aria-label={t('检测站点 {name}', { name: siteName })}
                          aria-busy={isChecking || undefined}
                          disabled={busy || metaLoading}
                          onClick={() => void checkOne(site)}
                          title={t('检测 {name}（{target}）', { name: siteName, target: `${site.domain}${portSuffix}` })}
                        >
                          <span className="pb-sc-site-top">
                            <span className="pb-sc-site-logo">
                              <SiteLogo site={site} size={40} />
                            </span>
                            <span className="pb-tools-site-item-main pb-sc-site-id">
                              <span className="pb-tools-site-item-name">{siteName}</span>
                              <span className="pb-tools-site-item-domain">
                                {site.domain}
                                {portSuffix}
                              </span>
                            </span>
                          </span>
                          {state.status === 'error' && state.error ? (
                            <span className="pb-tools-site-item-error pb-sc-site-error">
                              <Icon name="circle-alert" size={12} aria-hidden="true" />
                              <span>{t(state.error)}</span>
                            </span>
                          ) : null}
                          <span className="pb-sc-site-foot">
                            <span className="pb-sc-site-meta">
                              <span className={cn('pb-sc-site-kind', isCustomSite ? 'is-custom' : 'is-official')}>
                                {isCustomSite ? t('自定义') : t('官方')}
                              </span>
                              <span className="pb-sc-site-target">
                                {typeMeta.short} · {site.port}
                              </span>
                            </span>
                            <span className={cn('pb-tools-site-status', `is-${state.status}`)}>
                              {isChecking ? (
                                <ToolsSpinner small />
                              ) : state.status !== 'idle' ? (
                                <span className="pb-tools-site-status-dot" aria-hidden="true" />
                              ) : null}
                              <span>{statusText}</span>
                            </span>
                          </span>
                        </button>
                      )
                    })}
                  </div>
                ) : (
                  <div className="pb-sc-group-empty">
                    <span className="pb-sc-group-empty-icon" aria-hidden="true">
                      <Icon name="layers" size={17} />
                    </span>
                    <div>
                      <strong>{t('这个分组还没有站点')}</strong>
                      <small>{t('添加自定义站点后，会立即出现在这里并参与一键检测。')}</small>
                    </div>
                    <button
                      type="button"
                      className="pb-btn pb-btn-soft pb-sc-btn-sm"
                      aria-label={t('为分组 {name} 添加首个站点', { name: groupName })}
                      disabled={busy || metaLoading}
                      onClick={() => openManager({ preferredGroup: group.id })}
                    >
                      <Icon name="plus" size={14} /> {t('添加站点')}
                    </button>
                  </div>
                )}
              </section>
            )
          })}
        </div>
      )}

      {/* ── site / group manager ── */}
      {managerOpen &&
        createPortal(
          <div
            className="pb-sc-modal-backdrop"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) closeManager()
            }}
          >
            <div
              id="pb-tools-site-manager"
              ref={dialogRef}
              className="pb-sc-manager"
              role="dialog"
              aria-modal="true"
              aria-labelledby="pb-tools-site-manager-title"
              aria-describedby="pb-tools-site-manager-desc"
              tabIndex={-1}
            >
              <div className="pb-sc-manager-head">
                <div className="pb-sc-manager-title">
                  <span className="pb-sc-manager-mark" aria-hidden="true">
                    <Icon name="sliders-horizontal" size={20} />
                  </span>
                  <div>
                    <span className="pb-tools-tech-eyebrow">
                      <i aria-hidden="true" />
                      SITE CATALOG MANAGER
                    </span>
                    <h3 id="pb-tools-site-manager-title">{t('站点与分组管理')}</h3>
                    <p id="pb-tools-site-manager-desc">
                      {t('官方分组与站点只读；自定义分组、站点与 logo 仅保存在本机，保存后立即同步到检测列表。')}
                    </p>
                  </div>
                </div>
                <div className="pb-sc-manager-head-side">
                  <div className="pb-sc-manager-chips" aria-label={t('站点目录概况')}>
                    <span className="pb-sc-chip">
                      <Icon name="shield-check" size={12} /> {t('官方 {n} 站', { n: officialSiteCount })}
                    </span>
                    <span className="pb-sc-chip is-custom">
                      <Icon name="star" size={12} /> {t('自定义 {n} 站', { n: customSiteCount })} · {t('{n} 组', { n: customGroupCount })}
                    </span>
                  </div>
                  <button
                    type="button"
                    id="pb-tools-site-manager-close"
                    ref={closeBtnRef}
                    className="pb-sc-close-btn"
                    aria-label={t('关闭站点管理')}
                    disabled={pending !== null}
                    onClick={closeManager}
                  >
                    <Icon name="x" size={16} />
                    <span>{t('关闭')}</span>
                  </button>
                </div>
              </div>

              {(managerError || notice) && (
                <div className="pb-sc-manager-banners">
                  {managerError && (
                    <div className="pb-sc-manager-alert" role="alert">
                      <Icon name="circle-alert" size={15} />
                      <span>{managerError}</span>
                    </div>
                  )}
                  {notice && (
                    <div className="pb-sc-manager-notice" role="status" aria-live="polite">
                      <Icon name="circle-check" size={14} />
                      <span>{notice}</span>
                    </div>
                  )}
                </div>
              )}

              <div className="pb-sc-manager-body">
                {/* ── groups pane ── */}
                <div className="pb-sc-pane pb-sc-pane-groups" role="region" aria-label={t('分组管理')}>
                  <div className="pb-sc-pane-head">
                    <div>
                      <span className="pb-tools-tech-eyebrow">
                        <i aria-hidden="true" />
                        GROUPS
                      </span>
                      <h4>
                        {t('分组管理')} <span className="pb-sc-pane-count">{groups.length}</span>
                      </h4>
                    </div>
                    <button
                      type="button"
                      id="pb-tools-site-add-group"
                      className="pb-btn pb-btn-soft pb-sc-btn-sm"
                      disabled={pending !== null}
                      onClick={openGroupCreate}
                    >
                      <Icon name="plus" size={14} /> {t('新增分组')}
                    </button>
                  </div>

                  {groupForm && (
                    <form
                      className="pb-sc-form pb-sc-group-form"
                      onSubmit={submitGroup}
                      noValidate
                      aria-label={groupForm.mode === 'create' ? t('新增分组表单') : t('编辑分组表单')}
                    >
                      <div className="pb-sc-form-head">
                        <strong>
                          <Icon name={groupForm.mode === 'create' ? 'plus' : 'edit-3'} size={14} />
                          {groupForm.mode === 'create' ? t('新增分组') : t('编辑分组')}
                        </strong>
                        <small>
                          {groupForm.mode === 'create'
                            ? t('保存后立即出现在站点列表与页面分组卡片')
                            : t('内置分组不可编辑；此处仅修改自定义分组')}
                        </small>
                      </div>
                      <label className="pb-sc-field" htmlFor="pb-tools-site-group-name">
                        <span className="pb-sc-field-label">
                          {t('分组名称')} <em>{t('必填 · 1–24 字')}</em>
                        </span>
                        <input
                          id="pb-tools-site-group-name"
                          name="group-name"
                          type="text"
                          className="pb-sc-input"
                          value={groupForm.name}
                          maxLength={24}
                          placeholder={t('例如：影音娱乐')}
                          autoComplete="off"
                          spellCheck={false}
                          aria-invalid={groupError ? true : undefined}
                          onChange={(event) => {
                            const value = event.target.value
                            setGroupForm((form) => (form ? { ...form, name: value } : form))
                            if (groupError) setGroupError(null)
                          }}
                        />
                      </label>
                      <label className="pb-sc-field" htmlFor="pb-tools-site-group-hint">
                        <span className="pb-sc-field-label">
                          {t('分组说明')} <em>{t('可选 · 最多 60 字')}</em>
                        </span>
                        <input
                          id="pb-tools-site-group-hint"
                          name="group-hint"
                          type="text"
                          className="pb-sc-input"
                          value={groupForm.hint}
                          maxLength={60}
                          placeholder={t('一句话说明这个分组')}
                          autoComplete="off"
                          onChange={(event) => {
                            const value = event.target.value
                            setGroupForm((form) => (form ? { ...form, hint: value } : form))
                            if (groupError) setGroupError(null)
                          }}
                        />
                      </label>
                      <div className="pb-sc-field">
                        <span className="pb-sc-field-label">
                          {t('分组图标')} <em>{t('从内置图标中选择')}</em>
                        </span>
                        <div className="pb-sc-icon-pick" role="group" aria-label={t('分组图标')}>
                          {groupIconChoices.map((option) => {
                            const active = groupForm.icon === option.key
                            return (
                              <button
                                key={option.key}
                                type="button"
                                className={cn('pb-sc-icon-opt', active && 'is-active')}
                                aria-pressed={active}
                                aria-label={t('选择分组图标 {name}', { name: t(option.label) })}
                                title={t(option.label)}
                                data-group-icon={option.key}
                                onClick={() => setGroupForm((form) => (form ? { ...form, icon: option.key } : form))}
                              >
                                <Icon name={option.key} size={16} />
                              </button>
                            )
                          })}
                        </div>
                      </div>
                      {groupError && (
                        <p className="pb-sc-form-error" role="alert" id="pb-tools-site-group-error">
                          <Icon name="circle-alert" size={13} />
                          <span>{groupError}</span>
                        </p>
                      )}
                      <div className="pb-sc-form-actions">
                        <button
                          type="button"
                          id="pb-tools-site-group-cancel"
                          className="pb-btn pb-btn-ghost pb-sc-btn-sm"
                          disabled={pending !== null}
                          onClick={closeGroupForm}
                        >
                          {t('取消')}
                        </button>
                        <button type="submit" id="pb-tools-site-group-save" className="pb-btn pb-btn-primary pb-sc-btn-sm" disabled={pending !== null}>
                          {pending === 'group' ? t('保存中…') : groupForm.mode === 'create' ? t('保存分组') : t('保存修改')}
                        </button>
                      </div>
                    </form>
                  )}

                  <ul className="pb-sc-group-list">
                    {groups.map((group) => {
                      const count = sites.filter((site) => site.category === group.id).length
                      const isCustomGroup = group.custom === true
                      const groupName = localizedGroupLabel(group, t)
                      const groupHintText = localizedGroupHint(group, t)
                      return (
                        <li
                          key={group.id}
                          className={cn('pb-sc-group-row', isCustomGroup && 'is-custom')}
                          data-group-row-id={group.id}
                          data-custom-group-id={isCustomGroup ? group.id : undefined}
                        >
                          <span className="pb-sc-group-row-icon" aria-hidden="true">
                            <Icon name={groupIcon(group)} size={16} />
                          </span>
                          <span className="pb-sc-group-row-main">
                            <span className="pb-sc-group-row-title">
                              <strong>{groupName}</strong>
                              <span className={cn('pb-sc-tag', isCustomGroup ? 'is-custom' : 'is-official')}>
                                {isCustomGroup ? t('自定义') : t('内置 · 官方')}
                              </span>
                            </span>
                            <small>{groupHintText || (isCustomGroup ? t('未填写说明') : t('官方只读分组'))}</small>
                          </span>
                          <span className="pb-sc-group-row-count" title={t('{n} 个站点', { n: count })}>
                            {t('{n} 站', { n: count })}
                          </span>
                          {isCustomGroup && (
                            <span className="pb-sc-row-actions">
                              <button
                                type="button"
                                className="pb-sc-row-btn"
                                aria-label={t('编辑分组 {name}', { name: groupName })}
                                title={t('编辑分组 {name}', { name: groupName })}
                                disabled={pending !== null}
                                onClick={() => openGroupEdit(group)}
                              >
                                <Icon name="edit-3" size={14} />
                              </button>
                              <button
                                type="button"
                                className="pb-sc-row-btn is-danger"
                                aria-label={t('删除分组 {name}', { name: groupName })}
                                title={t('删除分组 {name}', { name: groupName })}
                                disabled={pending !== null}
                                onClick={() => requestDeleteGroup(group)}
                              >
                                <Icon name="trash-2" size={14} />
                              </button>
                            </span>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                  <p className="pb-sc-pane-note">
                    <Icon name="info" size={13} />
                    {t('新建分组会立即出现在站点列表与页面分组卡片中；内置分组不可修改或删除，自定义分组最多可建 24 个。')}
                  </p>
                </div>

                {/* ── sites pane ── */}
                <section className="pb-sc-pane pb-sc-pane-sites" aria-label={t('站点管理')}>
                  <div className="pb-sc-pane-head">
                    <div>
                      <span className="pb-tools-tech-eyebrow">
                        <i aria-hidden="true" />
                        SITES
                      </span>
                      <h4>
                        {t('站点管理')} <span className="pb-sc-pane-count">{sites.length}</span>
                      </h4>
                    </div>
                    <button
                      type="button"
                      id="pb-tools-site-add"
                      className="pb-btn pb-btn-primary pb-sc-btn-sm"
                      disabled={pending !== null || groups.length === 0}
                      onClick={() => openSiteCreate()}
                    >
                      <Icon name="plus" size={14} /> {t('新增站点')}
                    </button>
                  </div>

                  {siteForm && (
                    <form
                      className="pb-sc-form pb-sc-site-form"
                      onSubmit={submitSite}
                      noValidate
                      aria-label={siteForm.mode === 'create' ? t('新增站点表单') : t('编辑站点表单')}
                    >
                      <div className="pb-sc-form-head">
                        <strong>
                          <Icon name={siteForm.mode === 'create' ? 'plus' : 'edit-3'} size={14} />
                          {siteForm.mode === 'create' ? t('新增站点') : t('编辑自定义站点')}
                        </strong>
                        <small>{t('支持粘贴完整 URL 自动规范化；Logo 三选一，未选择时使用名称首字徽标。')}</small>
                      </div>

                      <div className="pb-sc-form-grid">
                        <label className="pb-sc-field" htmlFor="pb-tools-site-meta-name">
                          <span className="pb-sc-field-label">
                            {t('站点名称')} <em>{t('必填 · 1–30 字')}</em>
                          </span>
                          <input
                            id="pb-tools-site-meta-name"
                            name="site-name"
                            type="text"
                            className="pb-sc-input"
                            value={siteForm.name}
                            maxLength={30}
                            placeholder={t('例如：我的博客')}
                            autoComplete="off"
                            spellCheck={false}
                            aria-invalid={siteError ? true : undefined}
                            onChange={(event) => {
                              const value = event.target.value
                              setSiteForm((form) => (form ? { ...form, name: value } : form))
                              if (siteError) setSiteError(null)
                            }}
                          />
                        </label>
                        <label className="pb-sc-field" htmlFor="pb-tools-site-meta-group">
                          <span className="pb-sc-field-label">
                            {t('所属分组')} <em>{t('必填')}</em>
                          </span>
                          <select
                            id="pb-tools-site-meta-group"
                            name="site-group"
                            className="pb-sc-input pb-sc-select"
                            value={siteForm.groupId}
                            onChange={(event) => {
                              const value = event.target.value
                              setSiteForm((form) => (form ? { ...form, groupId: value } : form))
                              if (siteError) setSiteError(null)
                            }}
                          >
                            {groups.map((group) => (
                              <option key={group.id} value={group.id}>
                                {localizedGroupLabel(group, t)}
                                {group.custom ? t('（自定义）') : ''}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="pb-sc-field pb-sc-field-domain" htmlFor="pb-tools-site-meta-domain">
                          <span className="pb-sc-field-label">
                            {t('域名 / IP')} <em>{t('支持粘贴 URL 自动规范化')}</em>
                          </span>
                          <input
                            id="pb-tools-site-meta-domain"
                            name="site-domain"
                            type="text"
                            className="pb-sc-input"
                            value={siteForm.domain}
                            placeholder={t('https://example.com/path 或 example.com')}
                            autoComplete="off"
                            autoCapitalize="off"
                            spellCheck={false}
                            aria-invalid={siteError ? true : undefined}
                            onChange={(event) => {
                              const value = event.target.value
                              setSiteForm((form) => (form ? { ...form, domain: value } : form))
                              if (siteError) setSiteError(null)
                            }}
                            onPaste={handleDomainPaste}
                            onBlur={handleDomainBlur}
                          />
                        </label>
                        <label className="pb-sc-field pb-sc-field-port" htmlFor="pb-tools-site-meta-port">
                          <span className="pb-sc-field-label">
                            {t('端口')} <em>{t('默认 443 · 1–65535')}</em>
                          </span>
                          <input
                            id="pb-tools-site-meta-port"
                            name="site-port"
                            type="text"
                            inputMode="numeric"
                            className="pb-sc-input"
                            value={siteForm.port}
                            placeholder="443"
                            maxLength={5}
                            autoComplete="off"
                            aria-invalid={siteError ? true : undefined}
                            onChange={(event) => {
                              const value = event.target.value.replace(/[^\d]/g, '')
                              setSiteForm((form) => (form ? { ...form, port: value } : form))
                              if (siteError) setSiteError(null)
                            }}
                          />
                        </label>
                      </div>

                      <div className="pb-sc-logo-field">
                        <div className="pb-sc-logo-head">
                          <div>
                            <span className="pb-sc-field-label">{t('站点 Logo')}</span>
                            <small>
                              {t('三选一：上传图片、选择官方内置 logo，或使用名称首字徽标。上传图片会自动居中缩放为 96×96 透明 PNG。')}
                            </small>
                          </div>
                          <div className="pb-sc-logo-preview">
                            <span className="pb-sc-logo-preview-mark">
                              <SiteLogo
                                site={{ id: siteForm.id || 'preview', name: siteForm.name || t('新'), logo: siteForm.logo, custom: true }}
                                size={48}
                              />
                            </span>
                            <span>
                              <small>{t('实时预览 · 48px')}</small>
                              <b>{logoModeLabel(siteForm.logo, t)}</b>
                            </span>
                          </div>
                        </div>

                        <div className="pb-sc-logo-options">
                          <div className={cn('pb-sc-logo-panel', siteForm.logo.startsWith('data:image/') && 'is-selected')}>
                            <div className="pb-sc-logo-panel-title">
                              <span className="pb-sc-logo-step">A</span> {t('上传图片')}
                              <em>PNG / JPG / WebP / SVG / ICO · ≤ 3 MB</em>
                            </div>
                            <div className="pb-sc-logo-actions">
                              <label className="pb-sc-upload" htmlFor="pb-tools-site-logo-upload">
                                <Icon name="upload" size={15} />
                                <span>{t('选择图片文件')}</span>
                                <input
                                  id="pb-tools-site-logo-upload"
                                  type="file"
                                  accept={LOGO_UPLOAD_ACCEPT}
                                  onChange={(event) => void handleLogoFile(event)}
                                />
                              </label>
                              {siteForm.logo.startsWith('data:image/') && (
                                <button
                                  type="button"
                                  id="pb-tools-site-logo-remove"
                                  className="pb-sc-text-btn"
                                  onClick={() => {
                                    setSiteForm((form) => (form ? { ...form, logo: '' } : form))
                                    setSiteError(null)
                                  }}
                                >
                                  <Icon name="trash-2" size={13} /> {t('移除图片')}
                                </button>
                              )}
                            </div>
                            <small className="pb-sc-field-hint">{t('仅接受图片文件；坏文件、超限或处理后超过 120 KB 会在此处提示。')}</small>
                          </div>

                          <div className={cn('pb-sc-logo-panel', !siteForm.logo && 'is-selected')}>
                            <div className="pb-sc-logo-panel-title">
                              <span className="pb-sc-logo-step">B</span> {t('自动首字徽标')}
                              <em>{t('取名称首字，配色随名称变化')}</em>
                            </div>
                            <button
                              type="button"
                              id="pb-tools-site-logo-auto"
                              className={cn('pb-sc-logo-auto', !siteForm.logo && 'is-active')}
                              aria-pressed={!siteForm.logo}
                              onClick={() => {
                                setSiteForm((form) => (form ? { ...form, logo: '' } : form))
                                setSiteError(null)
                              }}
                            >
                              <span className="pb-sc-logo-auto-mark">
                                <SiteLogo site={{ id: 'auto', name: siteForm.name || t('新'), logo: '', custom: true }} size={34} />
                              </span>
                              <span className="pb-sc-logo-auto-copy">
                                <strong>{t('使用名称首字')}</strong>
                                <small>{!siteForm.logo ? t('当前已选中') : t('点击切换为自动徽标')}</small>
                              </span>
                              <Icon name={!siteForm.logo ? 'circle-check' : 'circle'} size={16} />
                            </button>
                          </div>
                        </div>

                        <div className={cn('pb-sc-logo-builtin', siteForm.logo.startsWith('builtin:') && 'is-selected')}>
                          <div className="pb-sc-logo-panel-title">
                            <span className="pb-sc-logo-step">C</span> {t('官方内置 Logo')}
                            <em>{t('{n} 个可选 · 离线资源 · 点击选中', { n: BUILTIN_LOGOS.length })}</em>
                            {siteForm.logo.startsWith('builtin:') && (
                              <span className="pb-sc-logo-picked">{t('已选：{name}', { name: logoModeLabel(siteForm.logo, t) })}</span>
                            )}
                          </div>
                          <div className="pb-sc-builtin-grid" role="group" aria-label={t('官方内置 logo')}>
                            {BUILTIN_LOGOS.map((logo) => {
                              const active = siteForm.logo === `builtin:${logo.key}`
                              return (
                                <button
                                  key={logo.key}
                                  id={`pb-tools-site-logo-builtin-${logo.key}`}
                                  type="button"
                                  className={cn('pb-sc-builtin-opt', active && 'is-active')}
                                  aria-pressed={active}
                                  aria-label={t('选择官方 logo {name}', { name: t(logo.label) })}
                                  title={t(logo.label)}
                                  onClick={() => {
                                    setSiteForm((form) => (form ? { ...form, logo: `builtin:${logo.key}` } : form))
                                    setSiteError(null)
                                  }}
                                >
                                  <img src={logo.src} alt="" draggable={false} loading="lazy" />
                                  {active && (
                                    <span className="pb-sc-builtin-check" aria-hidden="true">
                                      <Icon name="check" size={10} />
                                    </span>
                                  )}
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      </div>

                      {siteError && (
                        <p className="pb-sc-form-error" role="alert" id="pb-tools-site-meta-error">
                          <Icon name="circle-alert" size={13} />
                          <span>{siteError}</span>
                        </p>
                      )}
                      <div className="pb-sc-form-actions">
                        <button
                          type="button"
                          id="pb-tools-site-meta-cancel"
                          className="pb-btn pb-btn-ghost pb-sc-btn-sm"
                          disabled={pending !== null}
                          onClick={closeSiteForm}
                        >
                          {t('取消')}
                        </button>
                        <button type="submit" id="pb-tools-site-meta-save" className="pb-btn pb-btn-primary pb-sc-btn-sm" disabled={pending !== null}>
                          {pending === 'site' ? t('保存中…') : siteForm.mode === 'create' ? t('保存站点') : t('保存修改')}
                        </button>
                      </div>
                    </form>
                  )}

                  <div className="pb-sc-site-list">
                    {groups.map((group) => {
                      const groupSites = sites.filter((site) => site.category === group.id)
                      const isCustomGroup = group.custom === true
                      const groupName = localizedGroupLabel(group, t)
                      return (
                        <div key={group.id} className="pb-sc-site-section" data-site-section={group.id}>
                          <div className="pb-sc-site-section-head">
                            <span className="pb-sc-site-section-title">
                              <Icon name={groupIcon(group)} size={13} />
                              {groupName}
                              {isCustomGroup && <span className="pb-sc-tag is-custom">{t('自定义分组')}</span>}
                            </span>
                            <em>{t('{n} 个站点', { n: groupSites.length })}</em>
                          </div>
                          {groupSites.length > 0 ? (
                            <ul className="pb-sc-site-rows">
                              {groupSites.map((site) => {
                                const isCustomSite = site.custom === true
                                if (!isCustomSite) return officialSiteRow(site)
                                return (
                                  <li key={site.id} className="pb-sc-site-row is-custom" data-site-row-id={site.id} data-custom-site-id={site.id}>
                                    <span className="pb-sc-site-row-logo">
                                      <SiteLogo site={site} size={30} />
                                    </span>
                                    <span className="pb-sc-site-row-main">
                                      <strong>{localizedSiteName(site, t)}</strong>
                                      <small>
                                        {site.domain}
                                        {site.port !== 443 ? `:${site.port}` : ''}
                                      </small>
                                    </span>
                                    <span className="pb-sc-tag is-custom">{t('自定义')}</span>
                                    <span className="pb-sc-row-actions">
                                      <button
                                        type="button"
                                        className="pb-sc-row-btn"
                                        aria-label={t('编辑站点 {name}', { name: localizedSiteName(site, t) })}
                                        title={t('编辑站点 {name}', { name: localizedSiteName(site, t) })}
                                        disabled={pending !== null}
                                        onClick={() => openSiteEdit(site)}
                                      >
                                        <Icon name="edit-3" size={14} />
                                      </button>
                                      <button
                                        type="button"
                                        className="pb-sc-row-btn is-danger"
                                        aria-label={t('删除站点 {name}', { name: localizedSiteName(site, t) })}
                                        title={t('删除站点 {name}', { name: localizedSiteName(site, t) })}
                                        disabled={pending !== null}
                                        onClick={() => requestDeleteSite(site)}
                                      >
                                        <Icon name="trash-2" size={14} />
                                      </button>
                                    </span>
                                  </li>
                                )
                              })}
                            </ul>
                          ) : (
                            <div className="pb-sc-site-empty">
                              <Icon name="layers" size={14} />
                              {t('这个分组还没有站点，点击右上角「新增站点」把它加入「{name}」。', { name: groupName })}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </section>
              </div>

              <div className="pb-sc-manager-foot">
                <p className="pb-sc-manager-foot-note">
                  <Icon name="shield-check" size={14} />
                  {t('官方分组与站点只读；自定义内容仅保存在本机，保存后立即同步到页面与后续检测。')}
                </p>
                <div className="pb-sc-manager-foot-actions">
                  <span className="pb-sc-manager-foot-hint">{t('Esc 关闭 · 检测进行中不可编辑')}</span>
                  <button
                    type="button"
                    id="pb-tools-site-reset"
                    className="pb-btn pb-btn-ghost pb-sc-btn pb-sc-reset-btn"
                    disabled={pending !== null}
                    onClick={requestReset}
                  >
                    <Icon name="rotate-ccw" size={14} />
                    {t('恢复默认站点')}
                  </button>
                </div>
              </div>

              {confirm && (
                <div className="pb-sc-confirm-layer">
                  <div
                    className="pb-sc-confirm"
                    role="alertdialog"
                    aria-modal="true"
                    aria-labelledby="pb-sc-confirm-title"
                    aria-describedby="pb-sc-confirm-text"
                  >
                    <span className={cn('pb-sc-confirm-icon', confirm.kind === 'reset' && 'is-reset')} aria-hidden="true">
                      <Icon name={confirm.kind === 'reset' ? 'rotate-ccw' : 'trash-2'} size={20} />
                    </span>
                    <h4 id="pb-sc-confirm-title">{confirmTitle}</h4>
                    <p id="pb-sc-confirm-text">{confirmText}</p>
                    {confirm.kind === 'group' && (
                      <p className="pb-sc-confirm-note">
                        <Icon name="circle-alert" size={13} /> {t('仅能删除自定义分组；组内站点会一并级联删除，且无法恢复。')}
                      </p>
                    )}
                    {confirm.kind === 'site' && confirmSite && (
                      <div className="pb-sc-confirm-target">
                        <SiteLogo site={confirmSite} size={28} />
                        <span>
                          <strong>{localizedSiteName(confirmSite, t)}</strong>
                          <small>
                            {confirmSite.domain}
                            {confirmSite.port !== 443 ? `:${confirmSite.port}` : ''} · {groupLabelOf(groups, confirmSite.category, t)}
                          </small>
                        </span>
                      </div>
                    )}
                    <div className="pb-sc-confirm-actions">
                      <button
                        type="button"
                        id={confirm.kind === 'reset' ? 'pb-tools-site-reset-cancel' : 'pb-tools-site-confirm-cancel'}
                        className="pb-btn pb-btn-ghost pb-sc-btn"
                        disabled={pending !== null}
                        onClick={cancelConfirm}
                      >
                        {t('取消')}
                      </button>
                      <button
                        type="button"
                        id={confirm.kind === 'reset' ? 'pb-tools-site-reset-confirm' : 'pb-tools-site-confirm-delete'}
                        className="pb-btn pb-sc-btn pb-sc-danger-btn"
                        disabled={pending !== null}
                        onClick={() => void (confirm.kind === 'reset' ? confirmReset() : confirmDelete())}
                      >
                        {pending === 'delete' || pending === 'reset' ? (
                          <>
                            <ToolsSpinner small /> {t('处理中…')}
                          </>
                        ) : confirm.kind === 'reset' ? (
                          t('确认恢复默认')
                        ) : (
                          t('确认删除')
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}

function groupLabelOf(groups: ToolsSiteGroup[], id: string, t: TFunction): string {
  const group = groups.find((entry) => entry.id === id)
  return group ? localizedGroupLabel(group, t) : id
}
