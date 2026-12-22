import { Icon } from '../art'
import { cn } from '../lib/format'
import { Modal } from './Modal'

export interface ChoiceOption {
  value: string
  label: string
  description?: string
  icon?: string
}

interface ChoiceModalProps {
  title: string
  subtitle?: string
  options: ChoiceOption[]
  value?: string
  onSelect: (value: string) => void
  onClose: () => void
  busy?: boolean
}

/** Bottom-sheet-like chooser used by the Shengbo footer and Xinghang console pill. */
export function ChoiceModal({ title, subtitle, options, value, onSelect, onClose, busy }: ChoiceModalProps) {
  return (
    <Modal title={title} subtitle={subtitle} onClose={onClose} size="sm">
      <div className="choice-list" role="listbox" aria-label={title}>
        {options.map((opt) => {
          const active = opt.value === value
          return (
            <button
              key={opt.value}
              type="button"
              role="option"
              aria-selected={active}
              className={cn('choice-row', active && 'active')}
              disabled={busy}
              onClick={() => {
                onClose()
                if (!active) onSelect(opt.value)
              }}
            >
              {opt.icon && (
                <span className="choice-icon">
                  <Icon name={opt.icon} size={19} />
                </span>
              )}
              <span className="choice-text">
                <strong>{opt.label}</strong>
                {opt.description && <small>{opt.description}</small>}
              </span>
              {active && <Icon name="check" size={17} />}
            </button>
          )
        })}
      </div>
    </Modal>
  )
}
