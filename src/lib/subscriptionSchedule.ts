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
