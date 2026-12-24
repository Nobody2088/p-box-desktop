import countries from 'flag-icons/country.json'
import { getLocale } from '../i18n'
import type { Locale, NodeItem } from './types'

export type RegionCode = string
export interface RegionMeta {
  code: RegionCode
  country: string
  city: string
  lon: number
  lat: number
}

export interface NodeLabel {
  /** The user's actual name, including markup, emoji, punctuation and numbers. */
  label: string
  code: RegionCode
  region: RegionMeta
  source: 'flag' | 'name' | 'ip' | 'unknown'
  conflict: boolean
  /** Independent metadata for subtitles, hover text and search, never a node alias. */
  detail: string
}

function resolveLang(lang?: Locale): Locale {
  if (lang === 'en' || lang === 'zh') return lang
  try {
    return getLocale()
  } catch {
    return 'zh'
  }
}

const displayNames = {
  en: new Intl.DisplayNames('en', { type: 'region' }),
  zh: new Intl.DisplayNames('zh-CN', { type: 'region' }),
}
const codes = new Set<string>()
const names = new Map<string, string>()
function normal(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[\s_-]+/gu, ' ')
}
for (const country of countries) {
  if (!country.iso && country.code !== 'xk') continue
  const code = country.code.toUpperCase()
  codes.add(code)
  for (const name of [country.name, displayNames.zh.of(code), displayNames.en.of(code)]) {
    if (name && name !== code) names.set(normal(name), code)
  }
}
for (const [name, code] of Object.entries({
  香港: 'HK', 中国香港: 'HK', 澳門: 'MO', 澳门: 'MO', 中国澳门: 'MO', 台湾: 'TW', 臺灣: 'TW', 台灣: 'TW', 中国台湾: 'TW',
  阿联酋: 'AE', 阿聯酋: 'AE', 美國: 'US', 美利坚合众国: 'US', 英國: 'GB', 德國: 'DE', 韓國: 'KR', 澳洲: 'AU',
  'Hong Kong': 'HK', 'Hongkong': 'HK', 'Macao': 'MO', 'Macau': 'MO', 'United States of America': 'US',
  'Great Britain': 'GB', 'Korea': 'KR', 'Russia': 'RU', 'Vietnam': 'VN', 'Türkiye': 'TR',
})) names.set(normal(name), code)

// Prefer whole place names over substrings, e.g. South Sudan before Sudan and 中国香港 before 中国.
const byLength = [...names.keys()].sort((a, b) => b.length - a.length)
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const namePattern = new RegExp(byLength.map(name => {
  const word = escaped(name)
  return /\p{Script=Han}/u.test(name) ? word : `(?<!\\p{L})${word}(?!\\p{L})`
}).join('|'), 'u')

// Keep coordinates only for cities explicitly identified by a name. A country
// or an IP assignment cannot establish a city or the egress of a proxy chain.
type City = [string, string, string, number, number]
const cities: City[] = [
  ['AE', '迪拜', 'Dubai', 55.27, 25.2], ['AE', '阿布扎比', 'Abu Dhabi', 54.38, 24.45],
  ['US', '洛杉矶', 'Los Angeles', -118.2, 34.05], ['US', '纽约', 'New York', -74.01, 40.71],
  ['US', '西雅图', 'Seattle', -122.33, 47.61], ['US', '圣何塞', 'San Jose', -121.89, 37.34],
  ['US', '旧金山', 'San Francisco', -122.42, 37.77], ['JP', '东京', 'Tokyo', 139.7, 35.7],
  ['JP', '大阪', 'Osaka', 135.5, 34.69], ['KR', '首尔', 'Seoul', 126.98, 37.57],
  ['DE', '法兰克福', 'Frankfurt', 8.68, 50.11], ['GB', '伦敦', 'London', -0.13, 51.5],
  ['AU', '悉尼', 'Sydney', 151.2, -33.87], ['TW', '台北', 'Taipei', 121.56, 25.04],
  ['CA', '温哥华', 'Vancouver', -123.12, 49.28], ['CA', '多伦多', 'Toronto', -79.38, 43.65],
  ['FR', '巴黎', 'Paris', 2.35, 48.86], ['NL', '阿姆斯特丹', 'Amsterdam', 4.9, 52.37],
  ['TR', '伊斯坦布尔', 'Istanbul', 28.98, 41.01], ['IN', '孟买', 'Mumbai', 72.87, 19.07],
]
const cityPatterns = cities.map(([, zh, en]) => new RegExp(`${zh}|(?<!\\p{L})${normal(en)}(?!\\p{L})`, 'u'))
const abbreviations = new Map(Object.entries({
  UK: 'GB', USA: 'US', UAE: 'AE', DXB: 'AE', HKG: 'HK', SGP: 'SG', JPN: 'JP', KOR: 'KR',
  DEU: 'DE', GBR: 'GB', AUS: 'AU', TWN: 'TW', FRA: 'FR', NLD: 'NL', TUR: 'TR', IND: 'IN',
}))
// These ISO codes also occur as English words and transport / CDN labels.
const ambiguous = new Set('AM AS AT BE BY CAN CF DO ID IN IS IT ME MY NO ON SO SS TO TV WS'.split(' '))

function namedRegion(name: string) {
  const probe = normal(name)
  const city = cities[cityPatterns.findIndex(pattern => pattern.test(probe))]
  for (const [emoji] of name.matchAll(/\p{Regional_Indicator}{2}/gu)) {
    const code = [...emoji].map(c => String.fromCharCode(c.codePointAt(0)! - 0x1f1e6 + 65)).join('')
    if (codes.has(code)) return { code, source: 'flag' as const, city }
  }
  const full = namePattern.exec(probe)?.[0]
  const explicit = full && names.get(full)
  if (explicit || city) return { code: explicit || city[0], source: 'name' as const, city }
  // Codes must be standalone uppercase tokens, never fragments of free text.
  for (const match of name.matchAll(/(?<!\p{L})[A-Z]{2,3}(?!\p{L})/gu)) {
    const token = match[0]
    if (ambiguous.has(token) && name.trim() !== token && !new RegExp(`[【[(]${token}[】\\])]|${token}[-_ ]?\\d`).test(name)) continue
    const code = abbreviations.get(token) || token
    if (codes.has(code)) return { code, source: 'name' as const, city }
  }
  return undefined
}

export function detectRegion(name: string): RegionCode | null {
  return namedRegion(name)?.code ?? null
}

function countryName(code: string, lang: Locale) {
  if (lang === 'zh' && code === 'AE') return '阿联酋'
  return displayNames[lang].of(code) || code
}

function describe(name: string, ipCountry: string | null | undefined, lang: Locale): NodeLabel {
  const named = namedRegion(name)
  const ipCode = ipCountry && codes.has(ipCountry) ? ipCountry : undefined
  const code = named?.code ?? ipCode ?? 'UNKNOWN'
  const source = named?.source ?? (ipCode ? 'ip' : 'unknown')
  const conflict = !!(named && ipCode && named.code !== ipCode)
  const prefix = lang === 'zh'
    ? { flag: '名称旗帜', name: '名称', ip: '服务器 IP', unknown: '地区未知' }
    : { flag: 'Name flag', name: 'Name', ip: 'Server IP', unknown: 'Unknown region' }
  const country = code === 'UNKNOWN' ? '' : countryName(code, lang)
  const city = named?.city?.[0] === code ? named.city : undefined
  const region = {
    code, country,
    city: city ? city[lang === 'zh' ? 1 : 2] : '',
    lon: city?.[3] ?? Number.NaN,
    lat: city?.[4] ?? Number.NaN,
  }
  let detail = country ? `${prefix[source]} · ${country}` : prefix.unknown
  if (conflict && ipCode) detail += ` / ${prefix.ip} · ${countryName(ipCode, lang)}`
  return { label: name, code, region, source, conflict, detail }
}

export function buildNodeLabels(nodes: NodeItem[], lang?: Locale): Record<string, NodeLabel> {
  const locale = resolveLang(lang)
  return Object.fromEntries(nodes.map(node => [node.id, describe(node.displayName ?? node.name, node.countryCode, locale)]))
}

export function labelForProxyName(name: string, lang?: Locale): NodeLabel {
  return describe(name, undefined, resolveLang(lang))
}

export function nodeDestination(label?: NodeLabel | null): RegionMeta | undefined {
  return label?.region.city ? label.region : undefined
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
