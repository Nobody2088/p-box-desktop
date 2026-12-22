import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from '../../art'
import { localizeBackendText, translate, useT } from '../../i18n'
import { cn } from '../../lib/format'
import type {
  ToolsMeta,
  ToolsPingType,
  ToolsSite,
  ToolsSiteCategory,
  ToolsSiteGroup,
  ToolsCommonPort,
} from '../../lib/types'

/* ───────────────────────────── defaults & normalisation ───────────────────────────── */

/** The 3 read-only built-in groups (custom groups are appended after these). */
export const BUILTIN_SITE_GROUPS: readonly ToolsSiteGroup[] = Object.freeze([
  { id: 'international', label: '国际站点', hint: '常用海外服务与网站', icon: 'globe-2', custom: false },
  { id: 'ai', label: 'AI 服务', hint: 'AI 接口与对话服务', icon: 'brain', custom: false },
  { id: 'china', label: '国内站点', hint: '国内常用站点与云服务', icon: 'home', custom: false },
])

export const SITE_CATEGORY_ORDER: ToolsSiteCategory[] = ['international', 'ai', 'china']

export const SITE_CATEGORY_META: Record<ToolsSiteCategory, { label: string; icon: string; hint: string }> = {
  international: { label: '国际站点', icon: 'globe-2', hint: '常用海外服务与网站' },
  ai: { label: 'AI 服务', icon: 'brain', hint: 'AI 接口与对话服务' },
  china: { label: '国内站点', icon: 'home', hint: '国内常用站点与云服务' },
}

/** Fallback icon for custom groups when the engine does not send one. */
export const SITE_GROUP_FALLBACK_ICON = 'globe-2'

/**
 * Icons that exist in `src/art.tsx` and are safe to offer in the group editor.
 * (The backend accepts any of the 109 icons from art.tsx; this is the curated
 * picker subset. Do NOT offer names that are not in art.tsx — they'd render as
 * the fallback circle / be rejected by the backend.)
 */
export const SITE_GROUP_ICONS: readonly string[] = Object.freeze([
  'globe-2',
  'globe',
  'brain',
  'bot',
  'home',
  'house',
  'star',
  'zap',
  'server',
  'shield',
  'shield-check',
  'cpu',
  'cloud',
  'gamepad-2',
  'book-open',
  'audio-lines',
  'radio',
  'radio-tower',
  'wifi',
  'terminal',
  'compass',
  'map-pin',
  'monitor',
  'layers',
  'key',
  'gauge',
  'network',
  'folder',
  'tags',
  'radar',
  'orbit',
  'laptop',
  'hard-drive',
  'dns',
  'signal',
  'users',
  'circle-dot',
  'activity',
  'link-2',
  'grid-2x2',
  'layout-grid',
])

const BUILTIN_SITE_IDS: ReadonlySet<string> = new Set([
  'google',
  'youtube',
  'github',
  'twitter',
  'facebook',
  'instagram',
  'telegram',
  'discord',
  'netflix',
  'spotify',
  'chatgpt',
  'claude',
  'gemini',
  'perplexity',
  'coze',
  'baidu',
  'taobao',
  'jd',
  'bilibili',
  'weibo',
  'zhihu',
  'douyin',
  'qq',
  'wechat',
])

const SITE_LOGO_PATTERN = /^(builtin:[A-Za-z0-9_-]{1,64}|data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+)$/
const SITE_LOGO_MAX_LENGTH = 300_000

const BASE_SITES: Omit<ToolsSite, 'logo'>[] = [
  { id: 'google', name: 'Google', domain: 'www.google.com', port: 443, category: 'international' },
  { id: 'youtube', name: 'YouTube', domain: 'www.youtube.com', port: 443, category: 'international' },
  { id: 'github', name: 'GitHub', domain: 'github.com', port: 443, category: 'international' },
  { id: 'twitter', name: 'X (Twitter)', domain: 'x.com', port: 443, category: 'international' },
  { id: 'facebook', name: 'Facebook', domain: 'www.facebook.com', port: 443, category: 'international' },
  { id: 'instagram', name: 'Instagram', domain: 'www.instagram.com', port: 443, category: 'international' },
  { id: 'telegram', name: 'Telegram', domain: 'web.telegram.org', port: 443, category: 'international' },
  { id: 'discord', name: 'Discord', domain: 'discord.com', port: 443, category: 'international' },
  { id: 'netflix', name: 'Netflix', domain: 'www.netflix.com', port: 443, category: 'international' },
  { id: 'spotify', name: 'Spotify', domain: 'www.spotify.com', port: 443, category: 'international' },
  { id: 'chatgpt', name: 'ChatGPT', domain: 'chat.openai.com', port: 443, category: 'ai' },
  { id: 'claude', name: 'Claude', domain: 'claude.ai', port: 443, category: 'ai' },
  { id: 'gemini', name: 'Gemini', domain: 'gemini.google.com', port: 443, category: 'ai' },
  { id: 'perplexity', name: 'Perplexity', domain: 'www.perplexity.ai', port: 443, category: 'ai' },
  { id: 'coze', name: 'Coze', domain: 'www.coze.com', port: 443, category: 'ai' },
  { id: 'baidu', name: '百度', domain: 'www.baidu.com', port: 443, category: 'china' },
  { id: 'taobao', name: '淘宝', domain: 'www.taobao.com', port: 443, category: 'china' },
  { id: 'jd', name: '京东', domain: 'www.jd.com', port: 443, category: 'china' },
  { id: 'bilibili', name: '哔哩哔哩', domain: 'www.bilibili.com', port: 443, category: 'china' },
  { id: 'weibo', name: '微博', domain: 'weibo.com', port: 443, category: 'china' },
  { id: 'zhihu', name: '知乎', domain: 'www.zhihu.com', port: 443, category: 'china' },
  { id: 'douyin', name: '抖音', domain: 'www.douyin.com', port: 443, category: 'china' },
  { id: 'qq', name: '腾讯QQ', domain: 'www.qq.com', port: 443, category: 'china' },
  { id: 'wechat', name: '微信', domain: 'weixin.qq.com', port: 443, category: 'china' },
]

const BUILTIN_SITES: ToolsSite[] = BASE_SITES.map((site) => ({
  ...site,
  logo: `builtin:${site.id}`,
  custom: false,
}))

export const FALLBACK_SITE_GROUPS: ToolsSiteGroup[] = BUILTIN_SITE_GROUPS.map((group) => ({ ...group }))

export const FALLBACK_META: ToolsMeta = {
  ping_types: ['tcp', 'icmp', 'http'],
  common_ports: [
    { port: 20, service: 'FTP-Data' },
    { port: 21, service: 'FTP' },
    { port: 22, service: 'SSH' },
    { port: 23, service: 'Telnet' },
    { port: 25, service: 'SMTP' },
    { port: 53, service: 'DNS' },
    { port: 80, service: 'HTTP' },
    { port: 110, service: 'POP3' },
    { port: 143, service: 'IMAP' },
    { port: 443, service: 'HTTPS' },
    { port: 445, service: 'SMB' },
    { port: 465, service: 'SMTPS' },
    { port: 587, service: 'SMTP' },
    { port: 993, service: 'IMAPS' },
    { port: 995, service: 'POP3S' },
    { port: 1433, service: 'MSSQL' },
    { port: 1521, service: 'Oracle' },
    { port: 3306, service: 'MySQL' },
    { port: 3389, service: 'RDP' },
    { port: 5432, service: 'PostgreSQL' },
    { port: 5900, service: 'VNC' },
    { port: 6379, service: 'Redis' },
    { port: 8080, service: 'HTTP-Proxy' },
    { port: 8443, service: 'HTTPS-Alt' },
    { port: 9090, service: 'WebAdmin' },
    { port: 27017, service: 'MongoDB' },
    { port: 50070, service: 'Hadoop' },
  ],
  sites: BUILTIN_SITES.map((site) => ({ ...site })),
  site_groups: FALLBACK_SITE_GROUPS.map((group) => ({ ...group })),
  default_speed_url: 'https://speed.cloudflare.com/__down?bytes=10000000',
  default_ping_host: 'www.baidu.com',
}

const PING_TYPES: ToolsPingType[] = ['tcp', 'icmp', 'http']

function isSiteCategory(value: unknown): value is ToolsSiteCategory {
  return typeof value === 'string' && value.trim().length > 0
}

function normalizeSiteLogo(value: unknown, siteId: string, builtin: boolean): string {
  if (typeof value === 'string') {
    const logo = value.trim()
    if (!logo) return builtin ? `builtin:${siteId}` : ''
    if (logo.length <= SITE_LOGO_MAX_LENGTH && SITE_LOGO_PATTERN.test(logo)) return logo
  }
  // Old mocks / older engines omit `logo`: map the 24 built-in ids to their
  // official brand icon; custom sites without a logo stay empty (monogram).
  return builtin ? `builtin:${siteId}` : ''
}

/**
 * Resolve the display group list: always the 3 built-in groups first, then
 * custom groups (from `site_groups` or derived from site categories). Makes
 * old mocks without `site_groups` work and tolerates unknown categories.
 */
export function normalizeSiteGroups(raw: unknown, sites: ToolsSite[] = []): ToolsSiteGroup[] {
  const rawGroups = Array.isArray(raw) ? raw : []
  const overrides = new Map<string, { label?: string; hint?: string; icon?: string; custom?: boolean }>()
  for (const item of rawGroups) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const id = typeof rec.id === 'string' ? rec.id.trim() : ''
    if (!id || overrides.has(id)) continue
    overrides.set(id, {
      label: typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim() : undefined,
      hint: typeof rec.hint === 'string' ? rec.hint.trim() : undefined,
      icon: typeof rec.icon === 'string' && rec.icon.trim() ? rec.icon.trim() : undefined,
      custom: typeof rec.custom === 'boolean' ? rec.custom : undefined,
    })
  }

  const groups: ToolsSiteGroup[] = []
  const seen = new Set<string>()
  const push = (group: ToolsSiteGroup) => {
    if (seen.has(group.id)) return
    seen.add(group.id)
    groups.push(group)
  }

  for (const def of BUILTIN_SITE_GROUPS) {
    const override = overrides.get(def.id)
    const group: ToolsSiteGroup = {
      id: def.id,
      label: override?.label || def.label,
      hint: override?.hint !== undefined ? override.hint : def.hint,
      icon: override?.icon || def.icon,
    }
    // Keep an explicit `custom: false` from the engine (or the fallback default);
    // custom groups are always marked `custom: true`.
    if (override && typeof override.custom === 'boolean') group.custom = override.custom
    else if (typeof def.custom === 'boolean') group.custom = def.custom
    push(group)
  }
  for (const [id, override] of overrides) {
    if (seen.has(id)) continue
    push({
      id,
      label: override.label || id,
      hint: override.hint || '',
      icon: override.icon || SITE_GROUP_FALLBACK_ICON,
      custom: true,
    })
  }
  for (const site of sites) {
    if (seen.has(site.category)) continue
    push({
      id: site.category,
      label: site.category,
      hint: '',
      icon: SITE_GROUP_FALLBACK_ICON,
      custom: true,
    })
  }
  return groups
}

/** Fill in whatever fields the loopback engine did not send. */
export function normalizeToolsMeta(raw: Partial<ToolsMeta> | null | undefined): ToolsMeta {
  const source = raw && typeof raw === 'object' ? raw : {}

  const pingTypes = Array.isArray(source.ping_types)
    ? source.ping_types.filter((item): item is ToolsPingType => PING_TYPES.includes(item as ToolsPingType))
    : []
  const ports: ToolsCommonPort[] = Array.isArray(source.common_ports)
    ? source.common_ports
        .filter(
          (item): item is ToolsCommonPort =>
            !!item && Number.isFinite(Number(item.port)) && Number(item.port) >= 1 && Number(item.port) <= 65535,
        )
        .map((item) => ({ port: Number(item.port), service: String(item.service || '') }))
    : []
  const sites: ToolsSite[] = Array.isArray(source.sites)
    ? source.sites
        .filter(
          (item): item is ToolsSite =>
            !!item &&
            typeof item.id === 'string' &&
            item.id.trim().length > 0 &&
            typeof item.name === 'string' &&
            typeof item.domain === 'string' &&
            isSiteCategory(item.category),
        )
        .map((item) => {
          const builtin = BUILTIN_SITE_IDS.has(item.id)
          const customFlag = typeof item.custom === 'boolean' ? item.custom : undefined
          const site: ToolsSite = {
            id: item.id,
            name: item.name,
            domain: item.domain,
            port: Number.isFinite(Number(item.port)) ? Number(item.port) : 443,
            category: item.category,
            logo: normalizeSiteLogo(item.logo, item.id, builtin && customFlag !== true),
          }
          // Preserve the engine's `custom` flag (false for built-ins, true for
          // user sites). Old mocks that omit it stay undefined → falsy.
          if (customFlag !== undefined) site.custom = customFlag
          return site
        })
    : FALLBACK_META.sites.map((site) => ({ ...site }))

  const siteGroups = normalizeSiteGroups(source.site_groups, sites)

  return {
    ping_types: pingTypes.length ? pingTypes : FALLBACK_META.ping_types,
    common_ports: ports.length ? ports : FALLBACK_META.common_ports,
    sites,
    site_groups: siteGroups,
    default_speed_url:
      typeof source.default_speed_url === 'string' && source.default_speed_url.trim()
        ? source.default_speed_url
        : FALLBACK_META.default_speed_url,
    default_ping_host:
      typeof source.default_ping_host === 'string' && source.default_ping_host.trim()
        ? source.default_ping_host
        : FALLBACK_META.default_ping_host,
  }
}

/** Ports shown when the engine returns an empty `common_ports` list. */
export const DEFAULT_COMMON_PORTS = FALLBACK_META.common_ports.map((item) => item.port).join(',')

/* ───────────────────────────── formatting helpers ───────────────────────────── */

export function errorText(err: unknown, fallback = '操作失败，请稍后重试。'): string {
  if (err && typeof err === 'object' && 'message' in err) {
    const message = (err as { message?: unknown }).message
    if (typeof message === 'string' && message.trim()) return localizeBackendText(message)
  }
  if (typeof err === 'string' && err.trim()) return localizeBackendText(err)
  return translate('tools-guide', fallback)
}

export function formatMs(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—'
  return `${Number(value).toFixed(digits)} ms`
}

export function formatElapsed(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(Number(ms))) return '—'
  const value = Math.max(0, Number(ms))
  if (value >= 1000) return `${(value / 1000).toFixed(2)} s`
  return `${Math.round(value)} ms`
}

/** Decimal data size (1 MB = 1,000,000 B), matching bandwidth-style speed tests. */
export function formatDataSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(Number(bytes))) return '—'
  const value = Math.max(0, Number(bytes))
  if (value < 1000) return `${Math.round(value)} B`
  if (value < 1_000_000) return `${(value / 1000).toFixed(1)} KB`
  if (value < 1_000_000_000) return `${(value / 1_000_000).toFixed(2)} MB`
  return `${(value / 1_000_000_000).toFixed(2)} GB`
}

export function formatStamp(value: string | number | Date | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—'
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return typeof value === 'string' ? value : '—'
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}:${pad(date.getSeconds())}`
}

/** Best-effort certificate date formatter; keeps the raw value as a fallback. */
export function formatCertDate(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}`
}

export function toNumber(value: string, fallback: number): number {
  if (value.trim() === '') return fallback
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

export function validPort(value: string): number | null {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1 || n > 65535) return null
  return n
}

export function joinPorts(ports: number[]): string {
  return Array.from(new Set(ports)).join(',')
}

export function parsePortsInput(raw: string): { ports: number[]; error: string | null } {
  const text = raw.trim()
  if (!text) return { ports: [], error: translate('tools-guide', '请输入要扫描的端口，例如 80,443 或 1-1024。') }
  const ports: number[] = []
  const tokens = text.split(/[,\s，、;；]+/).filter(Boolean)
  if (!tokens.length) return { ports: [], error: translate('tools-guide', '请输入要扫描的端口，例如 80,443 或 1-1024。') }
  for (const token of tokens) {
    const range = token.match(/^(\d+)\s*[-~—–]\s*(\d+)$/)
    if (range) {
      const start = Number(range[1])
      const end = Number(range[2])
      if (
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < 1 ||
        end > 65535 ||
        start > end
      ) {
        return {
          ports: [],
          error: translate('tools-guide', '端口范围无效：{token}，请输入 1–65535 之间的端口。', { token }),
        }
      }
      if (end - start > 4096) {
        return {
          ports: [],
          error: translate('tools-guide', '端口范围过大：{token}，请缩小范围（建议不超过 4096 个端口）。', { token }),
        }
      }
      for (let p = start; p <= end; p += 1) ports.push(p)
      continue
    }
    if (!/^\d+$/.test(token)) {
      return {
        ports: [],
        error: translate('tools-guide', '端口格式无效：{token}，请输入数字端口或 80-90 形式的范围。', { token }),
      }
    }
    const port = Number(token)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return {
        ports: [],
        error: translate('tools-guide', '端口超出范围：{token}，请输入 1–65535 之间的端口。', { token }),
      }
    }
    ports.push(port)
  }
  const unique = Array.from(new Set(ports))
  if (unique.length > 4096) {
    return { ports: [], error: translate('tools-guide', '端口数量过多，请控制在 4096 个以内。') }
  }
  return { ports: unique, error: null }
}

/* ───────────────────────────── clipboard ───────────────────────────── */

export async function copyText(text: string): Promise<boolean> {
  if (!text) return false
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* fall through to the legacy path */
  }
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.top = '-9999px'
    area.style.left = '-9999px'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.focus()
    area.select()
    area.setSelectionRange(0, area.value.length)
    const ok = document.execCommand('copy')
    document.body.removeChild(area)
    return ok
  } catch {
    return false
  }
}

export function CopyButton({
  text,
  id,
  label = '复制',
  className,
  disabled,
}: {
  text: string
  id?: string
  label?: string
  className?: string
  disabled?: boolean
}) {
  const t = useT('tools-guide')
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const timer = useRef<number | null>(null)
  const stateLabel = state === 'copied' ? t('已复制') : state === 'failed' ? t('复制失败') : t(label)

  useEffect(() => {
    setState('idle')
  }, [text])

  useEffect(() => {
    return () => {
      if (timer.current) window.clearTimeout(timer.current)
    }
  }, [])

  const onCopy = async () => {
    if (!text || disabled) return
    const ok = await copyText(text)
    setState(ok ? 'copied' : 'failed')
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setState('idle'), ok ? 1800 : 2600)
  }

  return (
    <button
      id={id}
      type="button"
      className={cn(
        'pb-tools-copy-btn',
        state === 'copied' && 'is-copied',
        state === 'failed' && 'is-failed',
        className,
      )}
      onClick={() => void onCopy()}
      disabled={disabled || !text}
      aria-label={stateLabel}
      data-copy-state={state}
    >
      <Icon name={state === 'copied' ? 'check' : state === 'failed' ? 'circle-alert' : 'copy'} size={14} />
      <span aria-live="polite">{stateLabel}</span>
    </button>
  )
}

/* ───────────────────────────── small UI atoms ───────────────────────────── */

export function ToolsSpinner({ small = false }: { small?: boolean }) {
  return <span className={cn('pb-tools-spinner', small && 'is-small')} aria-hidden="true" />
}

export function ToolsError({
  message,
  hint,
  className,
  id,
}: {
  message: string
  hint?: ReactNode
  className?: string
  id?: string
}) {
  return (
    <div id={id} className={cn('pb-tools-alert', className)} role="alert">
      <Icon name="circle-alert" size={16} />
      <div className="pb-tools-alert-body">
        <span>{message}</span>
        {hint && <small className="pb-tools-alert-hint">{hint}</small>}
      </div>
    </div>
  )
}

export function ToolsNote({
  children,
  icon = 'info',
  tone = 'info',
  className,
}: {
  children: ReactNode
  icon?: string
  tone?: 'info' | 'warn' | 'plain'
  className?: string
}) {
  return (
    <div className={cn('pb-tools-note', tone === 'warn' && 'is-warn', tone === 'plain' && 'is-plain', className)}>
      <Icon name={icon} size={14} />
      <div className="pb-tools-note-body">{children}</div>
    </div>
  )
}

export function ToolsLoading({
  text,
  hint,
  className,
}: {
  text: string
  hint?: string
  className?: string
}) {
  return (
    <div className={cn('pb-tools-loading', className)} role="status" aria-live="polite">
      <ToolsSpinner />
      <div>
        <strong>{text}</strong>
        {hint && <small>{hint}</small>}
      </div>
    </div>
  )
}

export function ToolsIdle({
  icon = 'radar',
  title,
  text,
  className,
}: {
  icon?: string
  title: string
  text?: string
  className?: string
}) {
  return (
    <div className={cn('pb-tools-idle', className)}>
      <span className="pb-tools-idle-icon" aria-hidden="true">
        <Icon name={icon} size={20} />
      </span>
      <div>
        <strong>{title}</strong>
        {text && <small>{text}</small>}
      </div>
    </div>
  )
}

export function ToolsField({
  htmlFor,
  label,
  hint,
  aside,
  children,
  className,
}: {
  htmlFor?: string
  label: ReactNode
  hint?: ReactNode
  aside?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <div className={cn('pb-tools-field', className)}>
      <div className="pb-tools-field-head">
        {htmlFor ? (
          <label className="pb-tools-label" htmlFor={htmlFor}>
            {label}
          </label>
        ) : (
          <span className="pb-tools-label">{label}</span>
        )}
        {aside && <span className="pb-tools-label-aside">{aside}</span>}
      </div>
      {children}
      {hint && <small className="pb-tools-field-hint">{hint}</small>}
    </div>
  )
}

export function ToolsKv({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="pb-tools-kv">
      <small>{label}</small>
      <span>{children}</span>
    </div>
  )
}
