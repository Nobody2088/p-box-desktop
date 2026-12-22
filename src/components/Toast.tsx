import { Icon } from '../art'
import { cn } from '../lib/format'
import { usePbox } from '../lib/usePbox'

export function Toast() {
  const { toast } = usePbox()
  const icon = toast?.kind === 'error' ? 'circle-help' : toast?.kind === 'success' ? 'circle-check' : 'activity'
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
            <b>{toast.title}</b>
            {toast.message && <em>{toast.message}</em>}
          </span>
        </>
      )}
    </div>
  )
}
