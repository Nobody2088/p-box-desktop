import { Flag, Icon } from '../art'
import { cn } from '../lib/format'
import type { RegionCode } from '../lib/regions'

const FLAG_CODES = new Set(['JP', 'SG', 'HK', 'US', 'KR', 'DE', 'GB', 'AU'])

/** SVG flag for the eight airports drawn by the supplied concepts; globe fallback otherwise. */
export function RegionFlag({ code, className }: { code: RegionCode; className?: string }) {
  if (FLAG_CODES.has(code)) {
    return (
      <span className={cn('region-flag', className)} aria-hidden="true">
        <Flag code={code as never} />
      </span>
    )
  }
  return (
    <span className={cn('region-flag', 'region-flag-generic', className)} aria-hidden="true">
      <Icon name="globe" size={15} />
    </span>
  )
}
