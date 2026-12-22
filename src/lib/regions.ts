import type { NodeItem } from './types'

export type RegionCode = 'JP' | 'SG' | 'HK' | 'US' | 'KR' | 'DE' | 'GB' | 'AU' | 'TW' | 'CA' | 'FR' | 'NL' | 'TR' | 'IN' | 'UNKNOWN'

export interface RegionMeta {
  code: RegionCode
  country: string
  city: string
  /** Longitude / latitude used by the night-globe route drawing. */
  lon: number
  lat: number
}

export const REGIONS: Record<Exclude<RegionCode, 'UNKNOWN'>, RegionMeta> = {
  JP: { code: 'JP', country: '日本', city: '东京', lon: 139.7, lat: 35.7 },
  SG: { code: 'SG', country: '新加坡', city: '新加坡', lon: 103.8, lat: 1.35 },
  HK: { code: 'HK', country: '中国香港', city: '中国香港', lon: 114.2, lat: 22.3 },
  US: { code: 'US', country: '美国', city: '洛杉矶', lon: -118.2, lat: 34.05 },
  KR: { code: 'KR', country: '韩国', city: '首尔', lon: 127.0, lat: 37.57 },
  DE: { code: 'DE', country: '德国', city: '法兰克福', lon: 8.68, lat: 50.11 },
  GB: { code: 'GB', country: '英国', city: '伦敦', lon: -0.13, lat: 51.5 },
  AU: { code: 'AU', country: '澳大利亚', city: '悉尼', lon: 151.2, lat: -33.87 },
  TW: { code: 'TW', country: '中国台湾', city: '台北', lon: 121.56, lat: 25.04 },
  CA: { code: 'CA', country: '加拿大', city: '温哥华', lon: -123.12, lat: 49.28 },
  FR: { code: 'FR', country: '法国', city: '巴黎', lon: 2.35, lat: 48.86 },
  NL: { code: 'NL', country: '荷兰', city: '阿姆斯特丹', lon: 4.9, lat: 52.37 },
  TR: { code: 'TR', country: '土耳其', city: '伊斯坦布尔', lon: 28.98, lat: 41.01 },
  IN: { code: 'IN', country: '印度', city: '孟买', lon: 72.87, lat: 19.07 },
}

const UNKNOWN_REGION: RegionMeta = {
  code: 'UNKNOWN',
  country: '代理节点',
  city: '',
  lon: Number.NaN,
  lat: Number.NaN,
}

const MATCHERS: Array<[Exclude<RegionCode, 'UNKNOWN'>, RegExp]> = [
  ['HK', /(?:^|[^A-Z])(?:HK|HKG)(?:[^A-Z]|$)|香港|Hong\s*Kong/i],
  ['SG', /(?:^|[^A-Z])(?:SG|SGP)(?:[^A-Z]|$)|新加坡|Singapore/i],
  ['JP', /(?:^|[^A-Z])(?:JP|JPN)(?:[^A-Z]|$)|日本|东京|Tokyo|Osaka|大阪/i],
  ['US', /(?:^|[^A-Z])(?:US|USA)(?:[^A-Z]|$)|美国|洛杉矶|硅谷|纽约|西雅图|Los\s*Angeles|San\s*Jose|Seattle|New\s*York/i],
  ['KR', /(?:^|[^A-Z])(?:KR|KOR)(?:[^A-Z]|$)|韩国|首尔|Korea|Seoul/i],
  ['DE', /(?:^|[^A-Z])(?:DE|DEU)(?:[^A-Z]|$)|德国|法兰克福|Frankfurt|Germany/i],
  ['GB', /(?:^|[^A-Z])(?:GB|UK|GBR)(?:[^A-Z]|$)|英国|伦敦|London|Britain/i],
  ['AU', /(?:^|[^A-Z])(?:AU|AUS)(?:[^A-Z]|$)|澳大利亚|澳洲|悉尼|Sydney|Australia/i],
  ['TW', /(?:^|[^A-Z])(?:TW|TWN)(?:[^A-Z]|$)|台湾|台北|Taiwan|Taipei/i],
  ['CA', /(?:^|[^A-Z])(?:CA|CAN)(?:[^A-Z]|$)|加拿大|温哥华|多伦多|Canada|Vancouver|Toronto/i],
  ['FR', /(?:^|[^A-Z])(?:FR|FRA)(?:[^A-Z]|$)|法国|巴黎|France|Paris/i],
  ['NL', /(?:^|[^A-Z])(?:NL|NLD)(?:[^A-Z]|$)|荷兰|阿姆斯特丹|Netherlands|Amsterdam/i],
  ['TR', /(?:^|[^A-Z])(?:TR|TUR)(?:[^A-Z]|$)|土耳其|伊斯坦布尔|Turkey|Istanbul/i],
  ['IN', /(?:^|[^A-Z])(?:IN|IND)(?:[^A-Z]|$)|印度|孟买|India|Mumbai/i],
]

/** Infer an airport/region from a node name. Never invents a location when nothing matches. */
export function detectRegion(name: string): Exclude<RegionCode, 'UNKNOWN'> | null {
  const probe = String(name || '')
  for (const [code, re] of MATCHERS) {
    if (re.test(probe)) return code
  }
  return null
}

export function regionMeta(code: RegionCode): RegionMeta {
  if (code === 'UNKNOWN') return UNKNOWN_REGION
  return REGIONS[code] ?? UNKNOWN_REGION
}

export interface NodeLabel {
  code: RegionCode
  region: RegionMeta
  /** e.g. 日本 · 东京 01 / 新加坡 01 */
  label: string
  /** e.g. 日本 · 东京 / 新加坡 */
  place: string
  number: number
}

function locationFor(name:string,code:RegionCode):RegionMeta {
  const standard=regionMeta(code)
  const cities:Array<[RegionCode,RegExp,string,number,number]>=[
    ['US',/纽约|New\s*York/i,'纽约',-74.01,40.71],
    ['US',/西雅图|Seattle/i,'西雅图',-122.33,47.61],
    ['US',/硅谷|圣何塞|San\s*Jose/i,'圣何塞',-121.89,37.34],
    ['CA',/多伦多|Toronto/i,'多伦多',-79.38,43.65],
    ['JP',/大阪|Osaka/i,'大阪',135.5,34.69],
  ]
  const hit=cities.find(([c,re])=>code===c&&re.test(name))
  return hit?{...standard,city:hit[2],lon:hit[3],lat:hit[4]}:standard
}

/**
 * Build human-friendly labels for the nodes, numbering them per region. Several
 * PBox nodes are named `CF-SG-VLESS-xxxx`; those become 新加坡 01, 新加坡 02, …
 */
export function buildNodeLabels(nodes: NodeItem[]): Record<string, NodeLabel> {
  const counts = new Map<RegionCode, number>()
  const sorted = [...nodes].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  const out: Record<string, NodeLabel> = {}
  for (const node of sorted) {
    const code = detectRegion(node.name) ?? 'UNKNOWN'
    const number = (counts.get(code) || 0) + 1
    counts.set(code, number)
    const region = locationFor(node.name,code)
    const place = code === 'UNKNOWN' || code === 'HK' || region.country === region.city
      ? region.country
      : `${region.country} · ${region.city}`
    const label = code === 'UNKNOWN' ? `${node.name}` : `${place} ${String(number).padStart(2, '0')}`
    out[node.id] = { code, region, label, place, number }
  }
  return out
}

/** Short label for a raw proxy name (used when /api/nodes is unavailable). */
export function labelForProxyName(name: string): NodeLabel {
  const code = detectRegion(name) ?? 'UNKNOWN'
  const region = locationFor(name,code)
  const place = code === 'UNKNOWN' || code === 'HK' || region.country === region.city
    ? region.country
    : `${region.country} · ${region.city}`
  return {
    code,
    region,
    label: code === 'UNKNOWN' ? name : place,
    place,
    number: 1,
  }
}

// Unknown labels must never place a synthetic marker.
export function nodeDestination(label?: NodeLabel | null):RegionMeta | undefined {
  return label && label.code !== 'UNKNOWN' ? label.region : undefined
}
