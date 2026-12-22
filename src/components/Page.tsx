import type { ReactNode } from 'react'
import { cn } from '../lib/format'
import { Icon } from '../art'

export function PageHeader({
  eyebrow,
  title,
  description,
  icon,
  actions,
}: {
  eyebrow?: string
  title: string
  description?: string
  icon?: string
  actions?: ReactNode
}) {
  return (
    <div className="pb-page-head">
      <div className="pb-page-title-wrap">
        {icon && (
          <span className="pb-page-icon" aria-hidden="true">
            <Icon name={icon} size={22} />
          </span>
        )}
        <div>
          {eyebrow && <div className="pb-eyebrow">{eyebrow}</div>}
          <h1>{title}</h1>
          {description && <p>{description}</p>}
        </div>
      </div>
      {actions && <div className="pb-page-actions no-drag">{actions}</div>}
    </div>
  )
}

export function Section({
  title,
  description,
  icon,
  actions,
  children,
  className,
}: {
  title?: string
  description?: string
  icon?: string
  actions?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={cn('pb-card', className)}>
      {(title || actions) && (
        <div className="pb-card-head">
          <div className="pb-card-title">
            {icon && <Icon name={icon} size={17} />}
            <div>
              {title && <h3>{title}</h3>}
              {description && <p>{description}</p>}
            </div>
          </div>
          {actions && <div className="pb-card-actions no-drag">{actions}</div>}
        </div>
      )}
      <div className="pb-card-body">{children}</div>
    </section>
  )
}

export function EmptyBlock({
  icon = 'globe',
  title,
  description,
  action,
}: {
  icon?: string
  title: string
  description?: string
  action?: ReactNode
}) {
  return (
    <div className="pb-empty">
      <span className="pb-empty-icon">
        <Icon name={icon} size={26} />
      </span>
      <strong>{title}</strong>
      {description && <p>{description}</p>}
      {action && <div className="pb-empty-action no-drag">{action}</div>}
    </div>
  )
}

export function Badge({
  children,
  tone = 'neutral',
  dot = false,
}: {
  children: ReactNode
  tone?: 'neutral' | 'accent' | 'good' | 'warn' | 'bad'
  dot?: boolean
}) {
  return (
    <span className={cn('pb-badge', `pb-badge-${tone}`)}>
      {dot && <i aria-hidden="true" />}
      {children}
    </span>
  )
}

export function MiniStat({
  label,
  value,
  hint,
  icon,
  tone,
}: {
  label: string
  value: ReactNode
  hint?: string
  icon?: string
  tone?: 'accent' | 'good' | 'warn'
}) {
  return (
    <div className={cn('pb-stat', tone && `pb-stat-${tone}`)}>
      {icon && (
        <span className="pb-stat-icon">
          <Icon name={icon} size={17} />
        </span>
      )}
      <div>
        <small>{label}</small>
        <strong>{value}</strong>
        {hint && <span>{hint}</span>}
      </div>
    </div>
  )
}

export function ActionButton({
  icon,
  children,
  onClick,
  variant = 'ghost',
  disabled,
  title,
}: {
  icon?: string
  children?: ReactNode
  onClick: () => void
  variant?: 'primary' | 'ghost' | 'soft' | 'danger'
  disabled?: boolean
  title?: string
}) {
  return (
    <button
      type="button"
      className={cn('pb-btn', `pb-btn-${variant}`, 'no-drag')}
      onClick={onClick}
      disabled={disabled}
      title={title}
    >
      {icon && <Icon name={icon} size={15} />}
      {children}
    </button>
  )
}
