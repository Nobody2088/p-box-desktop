import { Icon } from '../art'
import { useI18n } from '../i18n'
import { cn } from '../lib/format'
import { usePbox } from '../lib/usePbox'

export function Toast() {
  const { toast } = usePbox()
  const { t } = useI18n('shell')
  const icon = toast?.kind === 'error' ? 'circle-help' : toast?.kind === 'success' ? 'circle-check' : 'activity'
  // Render from the original source so a toast already on screen follows a language switch.
  const title = toast ? (toast.source ? t(toast.source.title, toast.source.titleVars) : toast.title) : ''
  const message = toast
    ? (toast.source?.message !== undefined
        ? t(toast.source.message, toast.source.messageVars)
        : toast.message)
    : undefined
  return (
    <div
      id="toast"
      className={cn(toast && 'visible', toast && `toast-${toast.kind}`)}
      role="status"
      aria-live="polite"
    >
      {toast && (
        <>
          <Icon name={icon} size={16} />
          <span>
            <b>{title}</b>
            {message && <em>{message}</em>}
          </span>
        </>
      )}
    </div>
  )
}
