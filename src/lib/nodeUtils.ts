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

export function delayFailureText(reason?: NodeItem['delayFailure']) {
  const labels = {dns: 'DNS 无可用地址', ipv6: 'IPv6 无可用路由', reality: 'REALITY 验证失败', tls: 'TLS 握手失败', timeout: '连接超时', connection: '连接失败', config: '测速配置无效', core: '测速核心启动失败'}
  return translate('nodes', reason && labels[reason] || '测速失败')
}

/** Compact labels for the narrow tray quick panel; the full reason stays in the tooltip. */
export function delayFailureShortText(reason?: NodeItem['delayFailure']) {
  const labels = {dns: 'DNS 不可用', ipv6: '无 IPv6 路由', reality: 'REALITY 失败', tls: 'TLS 失败', timeout: '连接超时', connection: '连接失败', config: '配置无效', core: '核心启动失败'}
  return translate('nodes', reason && labels[reason] || '测速失败')
}

export function latencyText(
  value: number | null,
  opts: { testing?: boolean; placeholder?: string; failure?: NodeItem['delayFailure'] } = {},
): string {
  if (opts.testing) return translate('overview', '测速中…')
  if (value === null) return translate('overview', opts.placeholder ?? '未测速')
  if (value <= 0) return delayFailureText(opts.failure)
  return `${value} ms`
}

export function isAmberLatency(value: number | null): boolean {
  return value !== null && value > 110
}

// Share-link aliases and sing-box outbound types share one display name.
// This does not declare import support for every recognized label.
const PROTOCOLS = [
  ['VLESS', 'vless'],
  ['VMess', 'vmess'],
  ['Trojan', 'trojan'],
  ['Shadowsocks', 'shadowsocks', 'ss'],
  ['ShadowsocksR', 'shadowsocksr', 'ssr'],
  ['Hysteria 1', 'hysteria', 'hysteria1', 'hy'],
  ['Hysteria2', 'hysteria2', 'hy2'],
  ['TUIC', 'tuic'],
  ['AnyTLS', 'anytls'],
  ['SOCKS5', 'socks', 'socks5'],
  ['HTTP', 'http', 'https', 'http2', 'http-proxy', 'https-proxy'],
  ['SSH', 'ssh'],
  ['ShadowTLS', 'shadowtls', 'shadow-tls'],
  ['Juicity', 'juicity'],
  ['Mieru', 'mieru', 'mierus'],
  ['QuantumVeil', 'quantumveil', 'qv'],
  ['StarPass', 'starpass'],
  ['Snell', 'snell'],
  ['Naive', 'naive', 'naive+https', 'naive+http'],
  ['WireGuard', 'wireguard', 'wg'],
] as const

const byProtocol = new Map<string, readonly string[]>()
for (const protocol of PROTOCOLS) {
  for (const alias of protocol.slice(1)) byProtocol.set(alias, protocol)
}

export function protocolLabel(node: Pick<NodeItem, 'type'>): string {
  return byProtocol.get(node.type?.toLowerCase())?.[0] ?? (node.type || 'PROXY').toUpperCase()
}

export function protocolSearch(node: Pick<NodeItem, 'type'>): string {
  return byProtocol.get(node.type?.toLowerCase())?.join(' ') || node.type
}

export function importIssues(errors?: string[]): string[] {
  if (!Array.isArray(errors)) return []
  const issues = errors.filter((s): s is string => typeof s === 'string' && !!s.trim())
    .map(s => s.trim().replace(/[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi, '…'))
  return [...new Set(issues)]
}
