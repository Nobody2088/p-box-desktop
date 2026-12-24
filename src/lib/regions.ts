import countries from 'flag-icons/country.json'
import { getLocale } from '../i18n'
import type { Locale, NodeItem } from './types'

export type RegionCode = string
type KnownRegionCode = 'JP' | 'SG' | 'HK' | 'US' | 'KR' | 'DE' | 'GB' | 'AU' | 'TW' | 'CA' | 'FR' | 'NL' | 'TR' | 'IN'
const countryCodes = new Set(countries.filter(c => c.iso || c.code === 'xk').map(c => c.code.toUpperCase()))
const displayNames = {
  en: new Intl.DisplayNames('en', { type: 'region' }),
  zh: new Intl.DisplayNames('zh-CN', { type: 'region' }),
}

function countryOnly(code: RegionCode, lang: Locale): RegionMeta {
  return { ...unknownRegion(lang), code, country: displayNames[lang].of(code) || code }
}

export interface RegionMeta {
  code: RegionCode
  country: string
  city: string
  /** Longitude / latitude used by the night-globe route drawing. */
  lon: number
  lat: number
}

interface RegionCopy {
  country: string
  city: string
}

const COORDS: Record<KnownRegionCode, { lon: number; lat: number }> = {
  JP: { lon: 139.7, lat: 35.7 },
  SG: { lon: 103.8, lat: 1.35 },
  HK: { lon: 114.2, lat: 22.3 },
  US: { lon: -118.2, lat: 34.05 },
  KR: { lon: 127.0, lat: 37.57 },
  DE: { lon: 8.68, lat: 50.11 },
  GB: { lon: -0.13, lat: 51.5 },
  AU: { lon: 151.2, lat: -33.87 },
  TW: { lon: 121.56, lat: 25.04 },
  CA: { lon: -123.12, lat: 49.28 },
  FR: { lon: 2.35, lat: 48.86 },
  NL: { lon: 4.9, lat: 52.37 },
  TR: { lon: 28.98, lat: 41.01 },
  IN: { lon: 72.87, lat: 19.07 },
}

/** Localised country / city copy for each known region. */
const COPY: Record<Locale, Record<KnownRegionCode, RegionCopy>> = {
  zh: {
    JP: { country: '日本', city: '东京' },
    SG: { country: '新加坡', city: '新加坡' },
    HK: { country: '中国香港', city: '中国香港' },
    US: { country: '美国', city: '洛杉矶' },
    KR: { country: '韩国', city: '首尔' },
    DE: { country: '德国', city: '法兰克福' },
    GB: { country: '英国', city: '伦敦' },
    AU: { country: '澳大利亚', city: '悉尼' },
    TW: { country: '中国台湾', city: '台北' },
    CA: { country: '加拿大', city: '温哥华' },
    FR: { country: '法国', city: '巴黎' },
    NL: { country: '荷兰', city: '阿姆斯特丹' },
    TR: { country: '土耳其', city: '伊斯坦布尔' },
    IN: { country: '印度', city: '孟买' },
  },
  en: {
    JP: { country: 'Japan', city: 'Tokyo' },
    SG: { country: 'Singapore', city: 'Singapore' },
    HK: { country: 'Hong Kong, China', city: 'Hong Kong, China' },
    US: { country: 'United States', city: 'Los Angeles' },
    KR: { country: 'South Korea', city: 'Seoul' },
    DE: { country: 'Germany', city: 'Frankfurt' },
    GB: { country: 'United Kingdom', city: 'London' },
    AU: { country: 'Australia', city: 'Sydney' },
    TW: { country: 'Taiwan, China', city: 'Taipei' },
    CA: { country: 'Canada', city: 'Vancouver' },
    FR: { country: 'France', city: 'Paris' },
    NL: { country: 'Netherlands', city: 'Amsterdam' },
    TR: { country: 'Turkey', city: 'Istanbul' },
    IN: { country: 'India', city: 'Mumbai' },
  },
}

function copyFor(code: KnownRegionCode, lang: Locale): RegionCopy {
  return COPY[lang][code]
}

function buildRegions(lang: Locale): Record<KnownRegionCode, RegionMeta> {
  const out = {} as Record<KnownRegionCode, RegionMeta>
  for (const code of Object.keys(COORDS) as KnownRegionCode[]) {
    const copy = copyFor(code, lang)
    out[code] = { code, country: copy.country, city: copy.city, ...COORDS[code] }
  }
  return out
}

/** Chinese region catalogue kept for backwards compatibility; use `regionMeta(code, lang)` for locale-aware data. */
export const REGIONS: Record<KnownRegionCode, RegionMeta> = buildRegions('zh')

const UNKNOWN_COPY: Record<Locale, string> = { zh: '代理节点', en: 'Proxy node' }

function unknownRegion(lang: Locale): RegionMeta {
  return {
    code: 'UNKNOWN',
    country: UNKNOWN_COPY[lang],
    city: '',
    lon: Number.NaN,
    lat: Number.NaN,
  }
}

const MATCHERS: Array<[KnownRegionCode, RegExp]> = [
  ['HK', /(?:^|[^A-Z])(?:HK|HKG)(?:[^A-Z]|$)|香港|Hong[\s-]*Kong/i],
  ['SG', /(?:^|[^A-Z])(?:SG|SGP)(?:[^A-Z]|$)|新加坡|Singapore/i],
  ['JP', /(?:^|[^A-Z])(?:JP|JPN)(?:[^A-Z]|$)|日本|东京|Tokyo|Osaka|大阪|Japan/i],
  ['US', /(?:^|[^A-Z])(?:US|USA)(?:[^A-Z]|$)|美国|洛杉矶|硅谷|纽约|西雅图|Los[\s-]*Angeles|San[\s-]*Jose|Seattle|New[\s-]*York|United[\s-]*States|California|San[\s-]*Francisco/i],
  ['KR', /(?:^|[^A-Z])(?:KR|KOR)(?:[^A-Z]|$)|韩国|首尔|Korea|Seoul/i],
  ['DE', /(?:^|[^A-Z])(?:DE|DEU)(?:[^A-Z]|$)|德国|法兰克福|Frankfurt|Germany/i],
  ['GB', /(?:^|[^A-Z])(?:GB|UK|GBR)(?:[^A-Z]|$)|英国|伦敦|London|Britain|United[\s-]*Kingdom/i],
  ['AU', /(?:^|[^A-Z])(?:AU|AUS)(?:[^A-Z]|$)|澳大利亚|澳洲|悉尼|Sydney|Australia/i],
  ['TW', /(?:^|[^A-Z])(?:TW|TWN)(?:[^A-Z]|$)|台湾|台北|Taiwan|Taipei/i],
  ['CA', /(?:^|[^A-Z])(?:CA|CAN)(?:[^A-Z]|$)|加拿大|温哥华|多伦多|Canada|Vancouver|Toronto/i],
  ['FR', /(?:^|[^A-Z])(?:FR|FRA)(?:[^A-Z]|$)|法国|巴黎|France|Paris/i],
  ['NL', /(?:^|[^A-Z])(?:NL|NLD)(?:[^A-Z]|$)|荷兰|阿姆斯特丹|Netherlands|Amsterdam/i],
  ['TR', /(?:^|[^A-Z])(?:TR|TUR)(?:[^A-Z]|$)|土耳其|伊斯坦布尔|Turkey|Istanbul/i],
  ['IN', /(?:^|[^A-Z])(?:IN|IND)(?:[^A-Z]|$)|印度|孟买|India|Mumbai/i],
]

/** Infer an airport/region from a node name. Never invents a location when nothing matches. */
export function detectRegion(name: string): RegionCode | null {
  const probe = String(name || '')
  const emoji = probe.match(/\p{Regional_Indicator}{2}/u)?.[0]
  if (emoji) {
    const code = [...emoji].map(c => String.fromCharCode(c.codePointAt(0)! - 0x1f1e6 + 65)).join('')
    if (countryCodes.has(code)) return code
  }
  if (/(?:^|[^A-Z])(?:AE|UAE|ARE|DXB)(?:[^A-Z]|$)|阿联酋|阿拉伯联合酋长国|迪拜|阿布扎比|United Arab Emirates|Dubai|Abu Dhabi/i.test(probe)) return 'AE'
  for (const [code, re] of MATCHERS) {
    if (re.test(probe)) return code
  }
  for (const token of probe.split(/[^A-Za-z]+/)) {
    if (countryCodes.has(token)) return token
  }
  return null
}

function resolveLang(lang?: Locale): Locale {
  if (lang === 'en' || lang === 'zh') return lang
  try {
    return getLocale()
  } catch {
    return 'zh'
  }
}

export function regionMeta(code: RegionCode, lang?: Locale): RegionMeta {
  const l = resolveLang(lang)
  if (code === 'UNKNOWN') return unknownRegion(l)
  if (!countryCodes.has(code)) return unknownRegion(l)
  if (!Object.hasOwn(COORDS, code)) return countryOnly(code, l)
  const known = code as KnownRegionCode
  return { code, ...COPY[l][known], ...COORDS[known] }
}

export interface NodeLabel {
  code: RegionCode
  region: RegionMeta
  /** e.g. 日本 · 东京 01 / Japan · Tokyo 01 */
  label: string
  /** e.g. 日本 · 东京 / 美国 · 纽约 */
  place: string
  number: number
}

interface CityNames {
  zh: string
  en: string
}

const CITY_OVERRIDES: Array<[KnownRegionCode, RegExp, CityNames, number, number]> = [
  ['US', /纽约|New[\s-]*York/i, { zh: '纽约', en: 'New York' }, -74.01, 40.71],
  ['US', /西雅图|Seattle/i, { zh: '西雅图', en: 'Seattle' }, -122.33, 47.61],
  ['US', /硅谷|圣何塞|San[\s-]*Jose/i, { zh: '圣何塞', en: 'San Jose' }, -121.89, 37.34],
  ['CA', /多伦多|Toronto/i, { zh: '多伦多', en: 'Toronto' }, -79.38, 43.65],
  ['JP', /大阪|Osaka/i, { zh: '大阪', en: 'Osaka' }, 135.5, 34.69],
]

function locationFor(name: string, code: RegionCode, lang: Locale): RegionMeta {
  if (code === 'UNKNOWN') return unknownRegion(lang)
  const standard = regionMeta(code, lang)
  const hit = CITY_OVERRIDES.find(([c, re]) => code === c && re.test(name))
  if (!hit) return standard
  return { ...standard, city: hit[2][lang], lon: hit[3], lat: hit[4] }
}

function placeFor(code: RegionCode, region: RegionMeta): string {
  if (!region.city || code === 'UNKNOWN') return region.country
  if (code === 'HK' || region.country === region.city) return region.country
  return `${region.country} · ${region.city}`
}

/**
 * Build human-friendly labels for the nodes, numbering them per region. Several
 * PBox nodes are named `CF-SG-VLESS-xxxx`; those become 新加坡 01 / Singapore 01, …
 * Pass `lang` explicitly when the caller needs to react to language switches.
 */
export function buildNodeLabels(nodes: NodeItem[], lang?: Locale): Record<string, NodeLabel> {
  const l = resolveLang(lang)
  const counts = new Map<RegionCode, number>()
  const sorted = [...nodes].sort((a, b) => a.name.localeCompare(b.name, l === 'en' ? 'en' : 'zh-CN'))
  const out: Record<string, NodeLabel> = {}
  for (const node of sorted) {
    const named = detectRegion(node.name)
    const code = node.countryCode && countryCodes.has(node.countryCode) ? node.countryCode : named ?? 'UNKNOWN'
    const number = (counts.get(code) || 0) + 1
    counts.set(code, number)
    // An IP assignment identifies a country only. Do not infer a city from a conflicting name.
    const region = code !== 'UNKNOWN' && named !== code ? countryOnly(code, l) : locationFor(node.name, code, l)
    const place = placeFor(code, region)
    const label = code === 'UNKNOWN' ? `${node.name}` : `${place} ${String(number).padStart(2, '0')}`
    out[node.id] = { code, region, label, place, number }
  }
  return out
}

/** Short label for a raw proxy name (used when /api/nodes is unavailable). */
export function labelForProxyName(name: string, lang?: Locale): NodeLabel {
  const l = resolveLang(lang)
  const code = detectRegion(name) ?? 'UNKNOWN'
  const region = locationFor(name, code, l)
  const place = placeFor(code, region)
  return {
    code,
    region,
    label: code === 'UNKNOWN' ? name : place,
    place,
    number: 1,
  }
}

// Unknown labels must never place a synthetic marker.
export function nodeDestination(label?: NodeLabel | null): RegionMeta | undefined {
  return label && Number.isFinite(label.region.lon) && Number.isFinite(label.region.lat) ? label.region : undefined
}

/**
 * English names for cities returned by the public origin lookup (ipwho.is is
 * queried in zh-CN by the Electron bridge). Unknown names pass through.
 */
const CITY_EN: Record<string, string> = {
  北京: 'Beijing', 上海: 'Shanghai', 广州: 'Guangzhou', 深圳: 'Shenzhen', 杭州: 'Hangzhou',
  成都: 'Chengdu', 重庆: 'Chongqing', 天津: 'Tianjin', 南京: 'Nanjing', 苏州: 'Suzhou',
  武汉: 'Wuhan', 西安: "Xi'an", 长沙: 'Changsha', 郑州: 'Zhengzhou', 青岛: 'Qingdao',
  厦门: 'Xiamen', 福州: 'Fuzhou', 济南: 'Jinan', 合肥: 'Hefei', 昆明: 'Kunming',
  大连: 'Dalian', 沈阳: 'Shenyang', 哈尔滨: 'Harbin', 长春: 'Changchun', 石家庄: 'Shijiazhuang',
  太原: 'Taiyuan', 南昌: 'Nanchang', 南宁: 'Nanning', 贵阳: 'Guiyang', 海口: 'Haikou',
  兰州: 'Lanzhou', 银川: 'Yinchuan', 西宁: 'Xining', 乌鲁木齐: 'Urumqi', 呼和浩特: 'Hohhot',
  拉萨: 'Lhasa', 宁波: 'Ningbo', 无锡: 'Wuxi', 佛山: 'Foshan', 东莞: 'Dongguan',
  珠海: 'Zhuhai', 中山: 'Zhongshan', 惠州: 'Huizhou', 温州: 'Wenzhou', 泉州: 'Quanzhou',
  烟台: 'Yantai', 潍坊: 'Weifang', 徐州: 'Xuzhou', 常州: 'Changzhou', 南通: 'Nantong',
  嘉兴: 'Jiaxing', 金华: 'Jinhua', 绍兴: 'Shaoxing', 台州: 'Taizhou', 保定: 'Baoding',
  唐山: 'Tangshan', 廊坊: 'Langfang', 香港: 'Hong Kong', 澳门: 'Macau', 台北: 'Taipei',
  高雄: 'Kaohsiung', 台中: 'Taichung', 东京: 'Tokyo', 大阪: 'Osaka', 京都: 'Kyoto',
  名古屋: 'Nagoya', 札幌: 'Sapporo', 福冈: 'Fukuoka', 新加坡: 'Singapore', 首尔: 'Seoul',
  釜山: 'Busan', 曼谷: 'Bangkok', 吉隆坡: 'Kuala Lumpur', 雅加达: 'Jakarta', 马尼拉: 'Manila',
  河内: 'Hanoi', 胡志明市: 'Ho Chi Minh City', 新德里: 'New Delhi', 孟买: 'Mumbai',
  班加罗尔: 'Bengaluru', 迪拜: 'Dubai', 伊斯坦布尔: 'Istanbul', 莫斯科: 'Moscow',
  伦敦: 'London', 巴黎: 'Paris', 法兰克福: 'Frankfurt', 阿姆斯特丹: 'Amsterdam',
  柏林: 'Berlin', 慕尼黑: 'Munich', 马德里: 'Madrid', 巴塞罗那: 'Barcelona', 罗马: 'Rome',
  米兰: 'Milan', 苏黎世: 'Zurich', 日内瓦: 'Geneva', 维也纳: 'Vienna', 斯德哥尔摩: 'Stockholm',
  奥斯陆: 'Oslo', 哥本哈根: 'Copenhagen', 赫尔辛基: 'Helsinki', 华沙: 'Warsaw', 布拉格: 'Prague',
  布鲁塞尔: 'Brussels', 都柏林: 'Dublin', 里斯本: 'Lisbon', 雅典: 'Athens',
  洛杉矶: 'Los Angeles', 纽约: 'New York', 旧金山: 'San Francisco', 圣何塞: 'San Jose',
  西雅图: 'Seattle', 芝加哥: 'Chicago', 达拉斯: 'Dallas', 休斯敦: 'Houston', 迈阿密: 'Miami',
  波士顿: 'Boston', 华盛顿: 'Washington', 亚特兰大: 'Atlanta', 拉斯维加斯: 'Las Vegas',
  多伦多: 'Toronto', 温哥华: 'Vancouver', 蒙特利尔: 'Montreal', 悉尼: 'Sydney',
  墨尔本: 'Melbourne', 布里斯班: 'Brisbane', 珀斯: 'Perth', 奥克兰: 'Auckland',
  惠灵顿: 'Wellington', 圣保罗: 'São Paulo', 里约热内卢: 'Rio de Janeiro',
  布宜诺斯艾利斯: 'Buenos Aires', 墨西哥城: 'Mexico City', 开罗: 'Cairo',
  约翰内斯堡: 'Johannesburg', 内罗毕: 'Nairobi', 拉各斯: 'Lagos',
}

export function localizeCityName(city: string, lang?: Locale): string {
  const l = resolveLang(lang)
  const raw = String(city ?? '').trim()
  if (l !== 'en' || !raw) return raw
  if (CITY_EN[raw]) return CITY_EN[raw]
  const stripped = raw.replace(/市$/, '')
  if (CITY_EN[stripped]) return CITY_EN[stripped]
  return raw
}
