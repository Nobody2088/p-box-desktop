import type { ReactNode } from 'react'
import { Icon } from '../../art'
import { cn } from '../../lib/format'

export type TechStageTone = 'cyan' | 'amber' | 'violet' | 'green' | 'red' | 'mixed'

interface TechStageProps {
  icon: string
  kicker?: ReactNode
  title: ReactNode
  description?: ReactNode
  badges?: ReactNode
  tone?: TechStageTone
  className?: string
  /** Hero body: left copy/instrument + right visual / metrics. */
  children?: ReactNode
  /** Large editorial hero (guide tab) */
  display?: boolean
  id?: string
}

/**
 * Shared dark NOC-style hero stage for every Network Tools tab.
 * Mirrors the Speedtest stage materials (deep navy gradient, 46px grid, neon accents).
 */
export function TechStage({
  icon,
  kicker = 'LOCAL NETWORK TOOLKIT',
  title,
  description,
  badges,
  tone = 'cyan',
  className,
  children,
  display = false,
  id,
}: TechStageProps) {
  return (
    <section
      id={id}
      className={cn('pb-tools-stage', display && 'is-display', className)}
      data-tone={tone === 'cyan' ? undefined : tone}
    >
      <div className="pb-tools-stage-decor" aria-hidden="true">
        <span className="pb-tools-stage-grid" />
        <span className="pb-tools-stage-glow is-a" />
        <span className="pb-tools-stage-glow is-b" />
        <span className="pb-tools-stage-orbit" />
        <span className="pb-tools-stage-orbit is-inner" />
        <span className="pb-tools-stage-orbit is-local" />
      </div>
      <div className="pb-tools-stage-head">
        <div className="pb-tools-stage-brand">
          <span className="pb-tools-stage-mark" aria-hidden="true">
            <Icon name={icon} size={19} />
          </span>
          <div className="pb-tools-stage-copy">
            <span className="pb-tools-stage-kicker">
              <i aria-hidden="true" />
              {kicker}
            </span>
            <h2>{title}</h2>
            {description ? <p>{description}</p> : null}
          </div>
        </div>
        {badges ? <div className="pb-tools-stage-badges">{badges}</div> : null}
      </div>
      {children != null ? <div className="pb-tools-stage-body">{children}</div> : null}
    </section>
  )
}
