import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../../art'
import { useT } from '../../i18n'

interface ConfirmDialogProps {
  title: string
  description?: ReactNode
  detail?: ReactNode
  tone?: 'danger' | 'primary'
  confirmLabel: string
  busyLabel?: string
  cancelLabel?: string
  confirmId: string
  cancelId: string
  busy?: boolean
  error?: string
  onConfirm: () => void
  onCancel: () => void
}

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'

/** Small accessible confirmation dialog used for group delete / reset-defaults. */
export function ConfirmDialog({
  title,
  description,
  detail,
  tone = 'danger',
  confirmLabel,
  busyLabel,
  cancelLabel,
  confirmId,
  cancelId,
  busy = false,
  error,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const t = useT('rules-editor')
  const panelRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const descId = useId()
  const onCancelRef = useRef(onCancel)
  const busyRef = useRef(busy)
  onCancelRef.current = onCancel
  busyRef.current = busy

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    cancelRef.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        if (!busyRef.current) onCancelRef.current()
        return
      }
      if (event.key !== 'Tab' || !panelRef.current) return
      const nodes = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null,
      )
      if (!nodes.length) return
      const first = nodes[0]
      const last = nodes[nodes.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      if (previous && previous.isConnected) previous.focus?.()
    }
  }, [])

  return createPortal(
    <div
      className="pb-confirm-layer"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel()
      }}
    >
      <div
        ref={panelRef}
        className={`pb-confirm-card pb-confirm-${tone}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
      >
        <span className={`pb-confirm-icon pb-confirm-icon-${tone}`} aria-hidden="true">
          <Icon name={tone === 'danger' ? 'circle-alert' : 'info'} size={20} />
        </span>
        <div className="pb-confirm-content">
          <h3 id={titleId}>{title}</h3>
          {description && (
            <p id={descId} className="pb-confirm-desc">
              {description}
            </p>
          )}
          {detail && <div className="pb-confirm-detail">{detail}</div>}
          {error && (
            <div className="pb-confirm-error" role="alert">
              <Icon name="circle-alert" size={14} />
              <span>{t(error)}</span>
            </div>
          )}
        </div>
        <div className="pb-confirm-actions">
          <button
            ref={cancelRef}
            id={cancelId}
            type="button"
            className="pb-btn pb-btn-ghost no-drag"
            disabled={busy}
            onClick={onCancel}
          >
            {t(cancelLabel || '取消')}
          </button>
          <button
            id={confirmId}
            type="button"
            className={`pb-btn no-drag ${tone === 'danger' ? 'pb-btn-danger-solid' : 'pb-btn-primary'}`}
            disabled={busy}
            onClick={onConfirm}
          >
            {busy && <span className="pb-rules-spin pb-rules-spin-ink" aria-hidden="true" />}
            {t(busy ? busyLabel || confirmLabel : confirmLabel)}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
