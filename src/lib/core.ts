import type { CoreInfo, CoreStatus } from './types'

/** Full display name used in titles, status copy and about panels. */
export const PBOX_CORE_NAME = 'P-BOX 魔改 sing-box'
/** Compact non-interactive indicator used by the three skin overviews. */
export const PBOX_CORE_CHIP = 'sing-box · P-BOX 魔改'
/** Read-only value shown in the desktop settings core row. */
export const PBOX_CORE_SETTING_VALUE = 'sing-box（P-BOX 魔改核心）'
/** Source attribution for the bundled, PBox-modified core. */
export const PBOX_CORE_SOURCE = 'P-BOX Core · Nobody2088/p-box-core'

/**
 * The desktop engine exposes exactly one `singbox` entry. Keep the lookup
 * tolerant of legacy key spellings while treating sing-box as the only core.
 */
export function findSingboxCore(core: CoreStatus | null | undefined): CoreInfo | null {
  const map = core?.cores
  if (!map) return null
  if (map.singbox) return map.singbox
  if (map['sing-box']) return map['sing-box']
  if (map['sing_box']) return map['sing_box']
  return (
    Object.values(map).find((info) => {
      const name = `${info?.name || ''} ${info?.path || ''}`.toLowerCase()
      return name.includes('sing')
    }) || null
  )
}

/** Version of the bundled sing-box core with an optional status fallback. */
export function singboxCoreVersion(core: CoreStatus | null | undefined, fallback?: string): string {
  const version = findSingboxCore(core)?.version
  if (version) return version
  return fallback || '—'
}
