import { Icon } from '../art'
import { cn } from '../lib/format'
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
      className={cn('power', 'no-drag', working && 'is-working', className)}
      onClick={() => void togglePower()}
      disabled={!status || !!busy || working || testingAll}
      aria-label={label}
      aria-busy={working}
      title={label}
    >
      <Icon name="power" size={iconSize} />
      <span className={showLabel ? undefined : "sr-only"}>{label}</span>
      {working && <span className="power-ring" aria-hidden="true" />}
    </button>
  )
}
