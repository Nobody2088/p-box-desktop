import { Icon } from '../art'
import { cn } from '../lib/format'

export interface SegmentOption<T extends string> {
  value: T
  label: string
}

interface SegmentedProps<T extends string> {
  options: SegmentOption<T>[]
  value: T | string
  onChange: (value: T) => void
  ariaLabel: string
  disabled?: boolean
  className?: string
  title?: string
}

/** The soft pill segmented control from the 晴川 / 星航 concepts. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  disabled,
  className,
  title,
}: SegmentedProps<T>) {
  return (
    <div className={cn('segments', 'no-drag', className)} role="group" aria-label={ariaLabel} title={title}>
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            className={active ? 'current' : ''}
            aria-pressed={active}
            disabled={disabled}
            onClick={() => {
              if (!active) onChange(opt.value)
            }}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

interface SwitchControlProps {
  checked: boolean
  onChange: () => void
  label: string
  disabled?: boolean
  title?: string
}

/** Accessible switch matching `.switch` in the supplied concept stylesheet. */
export function SwitchControl({ checked, onChange, label, disabled, title }: SwitchControlProps) {
  return (
    <button
      type="button"
      className={cn('switch', 'no-drag')}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={title || label}
      disabled={disabled}
      onClick={onChange}
    >
      <i />
    </button>
  )
}

interface EntryProps {
  icon: string
  title: string
  children: React.ReactNode
  className?: string
}

/** Icon + label + control row used in the 晴川 overview and settings cards. */
export function SettingRow({ icon, title, children, className }: EntryProps) {
  return (
    <div className={cn('entry', className)}>
      <Icon name={icon} size={19} />
      <span>{title}</span>
      {children}
    </div>
  )
}
