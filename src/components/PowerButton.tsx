import { Icon } from '../art'
import { cn, isDisconnectAction } from '../lib/format'
import { usePbox } from '../lib/usePbox'

interface PowerButtonProps {
  iconSize?: number
  className?: string
  showLabel?: boolean
}

/** The single primary action: connect / disconnect the real local PBox core. */
export function PowerButton({ iconSize = 31, showLabel, className }: PowerButtonProps) {
  const { powerLabel: label, busy, transition, togglePower, status, testingAll } = usePbox()
  const working = !!transition

  return (
    <button
      type="button"
      className={cn('power', 'no-drag', working && 'is-working', isDisconnectAction(status?.running, transition) && 'is-disconnect', className)}
      onClick={() => void togglePower()}
      disabled={!status || !!busy || working || testingAll}
      aria-label={label}
      aria-busy={working}
      title={label}
    >
      <Icon name={working ? 'refresh-cw' : 'power'} size={iconSize} />
      {showLabel && <span>{label}</span>}
    </button>
  )
}
