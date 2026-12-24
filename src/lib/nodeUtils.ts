import type { NodeItem, ProxyEntry } from './types'
import { translate } from '../i18n'

export interface LatencyInput {
  node?: NodeItem
  name: string
  proxies: Record<string, ProxyEntry>
  nodes: NodeItem[]
  delays: Record<string, number>
}

/**
 * Best-known latency for a node name.
 * `null` means "never measured", `0` means "probe timed out / unavailable".
 */
export function resolveLatency(input: LatencyInput): number | null {
  const { name, proxies, nodes, delays } = input
  const node = input.node ?? nodes.find((n) => n.name === name)
  if (node?.lastTest) return node.delay
  if (Object.prototype.hasOwnProperty.call(delays, name)) {
    return delays[name]
  }
  const entry = proxies[name]
  const history = entry?.history
  if (Array.isArray(history) && history.length > 0) {
    const last = history[history.length - 1]
    if (last && typeof last.delay === 'number') return last.delay
  }
  if (node) {
    if (typeof node.urlDelay === 'number' && node.urlDelay > 0) return node.urlDelay
    if (typeof node.delay === 'number' && node.delay > 0) return node.delay
    if (node.lastTest && node.lastTest > 0) return 0
    if (typeof node.urlDelay === 'number' && node.urlDelay === 0) return 0
  }
  return null
}

export function latencyText(
  value: number | null,
  opts: { testing?: boolean; placeholder?: string } = {},
): string {
  if (opts.testing) return translate('overview', '测速中…')
  if (value === null) return translate('overview', opts.placeholder ?? '未测速')
  if (value <= 0) return translate('overview', '超时')
  return `${value} ms`
}

export function isAmberLatency(value: number | null): boolean {
  return value !== null && value > 110
}

export function protocolLabel(node: NodeItem): string {
  const t = (node.type || '').toLowerCase()
  const map: Record<string, string> = {
    vless: 'VLESS',
    vmess: 'VMess',
    trojan: 'Trojan',
    shadowsocks: 'Shadowsocks',
    ss: 'Shadowsocks',
    hysteria2: 'Hysteria2',
    hysteria: 'Hysteria',
    tuic: 'TUIC',
    wireguard: 'WireGuard',
    socks: 'SOCKS5',
    http: 'HTTP',
    anytls: 'AnyTLS',
    naive: 'Naive',
  }
  return map[t] || (node.type || 'PROXY').toUpperCase()
}
