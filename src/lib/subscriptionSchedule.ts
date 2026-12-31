export const PRESET_HOURS = [6, 12, 24] as const
export type ScheduleDraft = {
  mode: string
  amount: string
  unit: 'hours' | 'days'
}

export function scheduleDraft(hours = 6): ScheduleDraft {
  const preset = hours === 0 || PRESET_HOURS.some(value => value === hours)
  const days = hours > 24 && hours % 24 === 0
  return {
    mode: preset ? String(hours) : 'custom',
    amount: String(days ? hours / 24 : hours || 6),
    unit: days ? 'days' : 'hours',
  }
}

export function scheduleHours({ mode, amount, unit }: ScheduleDraft): number | null {
  if (mode !== 'custom') return mode === '0' ? 0 : PRESET_HOURS.find(n => String(n) === mode) ?? null
  if (!/^[0-9]+$/.test(amount)) return null
  const hours = Number(amount) * (unit === 'days' ? 24 : 1)
  return hours > 0 && hours <= 87600 ? hours : null
}

// Subscription URLs can contain credentials in the userinfo, path or query.
export function subscriptionHost(url: string) {
  try { return new URL(url).host || '…' } catch { return '…' }
}

export function hideSubscriptionUrls(text: string) {
  return text.replace(/https?:\/\/[^\s"'<>]+/gi, subscriptionHost)
}

export function isSingBoxSubscription(value: string): boolean {
  if (!/^https?:\/\/\S+$/i.test(value)) return false
  try { return new URL(value).searchParams.get('format')?.toLowerCase() === 'singbox' }
  catch { return false }
}

// A bare HTTP(S) URL is ambiguous. Only explicit user:password@host:port
// proxies bypass confirmation. URL.port strips :80 / :443, so inspect the
// authority too. Never treat subscription paths, tokens or JSON as a node.
export function needsSubscriptionConfirmation(value: string): boolean {
  if (!/^https?:\/\/\S+$/i.test(value)) return false
  try {
    const url = new URL(value)
    const authority = value.slice(value.indexOf('://') + 3).split(/[/?#]/, 1)[0]
    const explicitProxy = url.username && url.password &&
      /@(?:\[[^\]]+\]|[^@:]+):[0-9]+$/.test(authority) &&
      url.pathname === '/' && !value.includes('\\') &&
      [...url.searchParams.keys()].every(key => ['sni', 'peer', 'fp', 'alpn', 'ech'].includes(key))
    return !explicitProxy
  } catch {
    return false
  }
}

/** Local choices only. Match by ID, never by an ambiguous display name. */
export function mieruFrontChoices(nodes: import('./types').NodeItem[], subscriptionId: string, current = '') {
  const members = nodes.filter(n => n.subscriptionId === subscriptionId)
  const hasMieru = members.some(n => n.type.toLowerCase() === 'mieru')
  const options = members.filter(n => n.enabled && n.type.toLowerCase() === 'vless' && n.id)
  const selected = options.find(n => n.id === current)
  return { options, selected, hasMieru, invalid: !!current && (!selected || !hasMieru) }
}

/** A disabled record stays in management only, even while old rows are still in flight. */
export function subscriptionSources(nodes: import('./types').NodeItem[], subscriptions: import('./types').SubscriptionView[]) {
  const sources = new Map<string, typeof nodes>([['manual', []]])
  const disabled = new Set<string>()
  for (const sub of subscriptions) {
    if (sub.enabled === false) disabled.add(sub.id)
    else sources.set('sub:' + sub.id, [])
  }
  const visible = disabled.size
    ? nodes.filter(node => !node.subscriptionId || !disabled.has(node.subscriptionId))
    : nodes
  for (const node of visible) {
    const key = nodeSourceId(node)
    if (!sources.has(key)) sources.set(key, [])
    sources.get(key)!.push(node)
  }
  return { sources, nodes: visible }
}

/** Stable source key shared by the source tabs and the grouped node list. */
export function nodeSourceId(node: { subscriptionId?: string }) {
  return node.subscriptionId ? 'sub:' + node.subscriptionId : 'manual'
}

/**
 * Split an already filtered and sorted node list into its source groups while
 * preserving the list order inside each group. `order` keeps the same group
 * order as the source tabs; any unexpected key is appended in first-seen order.
 */
export function groupNodesBySource<T extends { subscriptionId?: string }>(
  nodes: readonly T[],
  order: readonly string[] = [],
): { id: string; nodes: T[] }[] {
  const grouped = new Map<string, T[]>()
  for (const node of nodes) {
    const id = nodeSourceId(node)
    const members = grouped.get(id)
    if (members) members.push(node)
    else grouped.set(id, [node])
  }
  const result: { id: string; nodes: T[] }[] = []
  const used = new Set<string>()
  for (const id of order) {
    const members = grouped.get(id)
    if (!members || used.has(id)) continue
    result.push({ id, nodes: members })
    used.add(id)
  }
  for (const [id, members] of grouped) {
    if (!used.has(id)) result.push({ id, nodes: members })
  }
  return result
}
