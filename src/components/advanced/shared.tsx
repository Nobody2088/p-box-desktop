import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from '../../art'
import { ActionButton } from '../Page'
import { Modal } from '../Modal'
import { cn } from '../../lib/format'
import { useI18n, type TFunction } from '../../i18n'

export type Notify = (kind: 'success' | 'error' | 'info', title: string, message?: string) => void

/**
 * Human-readable source message for the ApiError / Error / string shapes thrown
 * by the local engine. The returned text is still untranslated (backend zh
 * messages and the Chinese fallback) — render it through `t(errorText(err))`
 * so it follows the active language (and updates instantly when it changes).
 */
export function errorText(err: unknown): string {
  if (err instanceof Error && err.message) return err.message
  if (typeof err === 'string' && err.trim()) return err.trim()
  return '未知错误，请稍后重试'
}

/** Strip trailing sentence punctuation before embedding an error in a sentence template. */
export function trimErrorPunctuation(text: string): string {
  return text.replace(/[。．.!！?？\s]+$/u, '')
}

/**
 * Engine errors for this page that wrap a dynamic inner message, e.g.
 * `本机核心 DNS 查询失败：<detail>`. The inner detail is translated too.
 */
const DYNAMIC_ERROR_PREFIXES: Record<string, string> = {
  '本机核心 DNS 查询失败': '本机核心 DNS 查询失败：{message}',
  'DNS 查询失败': 'DNS 查询失败：{message}',
  '读取活动连接失败': '读取活动连接失败：{message}',
  '断开连接失败': '断开连接失败：{message}',
  '断开全部连接失败': '断开全部连接失败：{message}',
  '系统 DNS 查询失败': '系统 DNS 查询失败：{message}',
  'DNS 配置无效': 'DNS 配置无效：{message}',
}
const DYNAMIC_ERROR_RE =
  /^(本机核心 DNS 查询失败|DNS 查询失败|系统 DNS 查询失败|读取活动连接失败|断开连接失败|断开全部连接失败|DNS 配置无效)[：:]\s*(.+)$/

/** Translate an engine / API error message (including wrapped dynamic details) at render time. */
export function translateAdvancedError(t: TFunction, raw: string | null | undefined): string {
  const text = raw || '未知错误，请稍后重试'
  const match = DYNAMIC_ERROR_RE.exec(text)
  if (match) {
    return t(DYNAMIC_ERROR_PREFIXES[match[1]], { message: t(match[2]) })
  }
  return t(text)
}

/** Translate a caught error / stored raw error message for display. */
export function translateError(t: TFunction, err: unknown): string {
  return translateAdvancedError(t, errorText(err))
}

/** Translate a stored raw error and trim trailing punctuation so it can be embedded in a sentence. */
export function errorClause(t: TFunction, raw: string | null | undefined): string {
  return trimErrorPunctuation(translateAdvancedError(t, raw))
}

/** Copy text to the clipboard, with a legacy fallback for sandboxed webviews. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fall through to the legacy path below.
  }
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.top = '-1000px'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(area)
    return ok
  } catch {
    return false
  }
}

/* ───────────────────────────── copy button ───────────────────────────── */

export function CopyButton({
  text,
  label,
  notify,
  disabled,
  className,
}: {
  text: string
  label: string
  notify: Notify
  disabled?: boolean
  className?: string
}) {
  const { t } = useI18n('advanced')
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | null>(null)
  const labelText = t(label)

  useEffect(() => {
    return () => {
      if (timer.current) window.clearTimeout(timer.current)
    }
  }, [])

  const copy = async () => {
    if (disabled || !text) return
    const ok = await copyText(text)
    if (!ok) {
      notify('error', t('复制失败'), t('当前系统不允许访问剪贴板'))
      return
    }
    setCopied(true)
    const preview = text.length > 140 ? `${text.slice(0, 140)}…` : text
    notify('success', t('已复制{label}', { label: labelText }), preview)
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopied(false), 1800)
  }

  return (
    <button
      type="button"
      className={cn('pb-adv-copy no-drag', copied && 'is-copied', className)}
      onClick={() => void copy()}
      disabled={disabled || !text}
      aria-label={copied ? t('{label}已复制', { label: labelText }) : t('复制{label}', { label: labelText })}
      title={copied ? t('已复制') : t('复制{label}', { label: labelText })}
    >
      <Icon name={copied ? 'check' : 'copy'} size={14} />
    </button>
  )
}

/* ───────────────────────────── field wrapper ───────────────────────────── */

export function Field({
  id,
  label,
  hint,
  error,
  className,
  children,
}: {
  id: string
  label: ReactNode
  hint?: ReactNode
  error?: string | null
  className?: string
  children: ReactNode
}) {
  return (
    <div className={cn('pb-adv-field', error && 'has-error', className)}>
      <label className="pb-adv-field-label" htmlFor={id}>
        <span>{label}</span>
        {hint && <em>{hint}</em>}
      </label>
      {children}
      {error && (
        <span className="pb-adv-field-error" id={`${id}-error`} role="alert">
          <Icon name="circle-alert" size={12} />
          {error}
        </span>
      )}
    </div>
  )
}

/** A styled native select used by the DNS / query / type pickers. */
export function AdvSelect({
  id,
  value,
  onChange,
  disabled,
  children,
  ariaLabel,
  invalid,
  describedBy,
  className,
}: {
  id?: string
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  children: ReactNode
  ariaLabel?: string
  invalid?: boolean
  describedBy?: string
  className?: string
}) {
  return (
    <select
      id={id}
      className={cn('pb-adv-select no-drag', className)}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
    >
      {children}
    </select>
  )
}

/* ───────────────────────────── banners & states ───────────────────────────── */

const BANNER_ICONS: Record<string, string> = {
  info: 'info',
  warn: 'circle-alert',
  error: 'circle-alert',
  success: 'circle-check',
}

export function AdvBanner({
  tone = 'info',
  icon,
  title,
  children,
  action,
  role,
  className,
}: {
  tone?: 'info' | 'warn' | 'error' | 'success'
  icon?: string
  title?: string
  children?: ReactNode
  action?: ReactNode
  role?: 'alert' | 'status'
  className?: string
}) {
  return (
    <div
      className={cn('pb-adv-banner', `pb-adv-banner-${tone}`, className)}
      role={role ?? (tone === 'error' ? 'alert' : undefined)}
    >
      <Icon name={icon || BANNER_ICONS[tone] || 'info'} size={16} />
      <div className="pb-adv-banner-body">
        {title && <strong>{title}</strong>}
        {children && <div className="pb-adv-banner-text">{children}</div>}
        {action && <div className="pb-adv-banner-action no-drag">{action}</div>}
      </div>
    </div>
  )
}

export function ErrorBanner({
  title,
  message,
  onRetry,
  retryDisabled,
  extra,
}: {
  title: string
  message?: string | null
  onRetry?: () => void
  retryDisabled?: boolean
  extra?: ReactNode
}) {
  const { t } = useI18n('advanced')
  return (
    <AdvBanner
      tone="error"
      title={title}
      action={
        onRetry ? (
          <ActionButton icon="refresh-cw" onClick={onRetry} disabled={retryDisabled}>
            {t('重试')}
          </ActionButton>
        ) : undefined
      }
    >
      {message && <p>{message}</p>}
      {extra}
    </AdvBanner>
  )
}

export function LoadingBlock({ label }: { label: string }) {
  return (
    <div className="pb-adv-loading" role="status" aria-live="polite">
      <span className="pb-adv-spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  )
}

export function StateCard({ children }: { children: ReactNode }) {
  return <div className="pb-card pb-adv-state-card">{children}</div>
}

/* ───────────────────────────── confirm dialog ───────────────────────────── */

export function ConfirmDialog({
  title,
  subtitle,
  children,
  confirmLabel,
  busy = false,
  danger = false,
  icon = 'check',
  onConfirm,
  onClose,
}: {
  title: string
  subtitle?: string
  children: ReactNode
  confirmLabel: string
  busy?: boolean
  danger?: boolean
  icon?: string
  onConfirm: () => void
  onClose: () => void
}) {
  const { t } = useI18n('advanced')
  return (
    <Modal
      title={title}
      subtitle={subtitle}
      size="sm"
      onClose={() => {
        if (!busy) onClose()
      }}
      footer={
        <div className="pb-adv-modal-actions">
          <button
            type="button"
            className="pb-btn pb-btn-ghost no-drag"
            onClick={onClose}
            disabled={busy}
          >
            {t('取消')}
          </button>
          <button
            type="button"
            className={cn('pb-btn no-drag', danger ? 'pb-btn-danger' : 'pb-btn-primary')}
            onClick={onConfirm}
            disabled={busy}
            aria-busy={busy || undefined}
          >
            {busy ? (
              <span className="pb-adv-spinner pb-adv-spinner-sm" aria-hidden="true" />
            ) : (
              <Icon name={icon} size={15} />
            )}
            {busy ? t('处理中…') : confirmLabel}
          </button>
        </div>
      }
    >
      <div className="pb-adv-confirm-body">{children}</div>
    </Modal>
  )
}

/* ───────────────────────────── misc formatting ───────────────────────────── */

/** Display a version with a leading `v` when it starts with a digit; em dash when empty. */
export function versionLabel(value?: string | null): string {
  const v = typeof value === 'string' ? value.trim() : ''
  if (!v) return '—'
  if (/^v/i.test(v)) return v
  if (/^\d/.test(v)) return `v${v}`
  return v
}

/** Normalize a version string for comparisons (`v1.2.3` / ` 1.2.3 ` → `1.2.3`). */
export function normalizeVersion(value?: string | null): string {
  return typeof value === 'string' ? value.trim().replace(/^v/i, '') : ''
}

export function splitList(value: string): string[] {
  return value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
}
