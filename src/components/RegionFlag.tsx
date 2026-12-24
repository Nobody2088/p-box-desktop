import { Icon } from '../art'
import { cn } from '../lib/format'
import type { RegionCode } from '../lib/regions'

// Bundle local SVG files so flags also work on systems without emoji flags.
const icons = import.meta.glob<string>('./*.svg', {
  base: '/node_modules/flag-icons/flags/4x3',
  eager: true,
  query: '?url&no-inline',
  import: 'default',
})

export function RegionFlag({ code, className }: { code: RegionCode; className?: string }) {
  const src = icons[`./${code.toLowerCase()}.svg`]
  if (src) {
    return (
      <span className={cn('region-flag', className)} aria-hidden="true">
        <img className="flag" src={src} alt="" width={28} height={21} />
      </span>
    )
  }
  return (
    <span className={cn('region-flag', 'region-flag-generic', className)} aria-hidden="true">
      <Icon name="globe" size={15} />
    </span>
  )
}
