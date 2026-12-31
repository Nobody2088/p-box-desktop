import { useEffect, useState } from 'react'
import { Icon } from '../art'
import { usePbox } from '../lib/usePbox'
import { useI18n } from '../i18n'
import { api } from '../lib/api'
import type { NodeAddressGeo, NodeItem } from '../lib/types'
import { Modal } from './Modal'
import './node-address.css'

type Result = Awaited<ReturnType<typeof api.nodeAddress>>
const literal = (s: string) => s.includes(':') || /^\d+(\.\d+){3}$/.test(s)
const countryNames = {
  zh: new Intl.DisplayNames(['zh-CN'], { type: 'region' }),
  en: new Intl.DisplayNames(['en'], { type: 'region' }),
}
const shortCountry: Record<'zh' | 'en', Record<string, string>> = {
  zh: { HK: '中国香港', MO: '中国澳门', AE: '阿联酋' },
  en: { HK: 'Hong Kong', MO: 'Macau', AE: 'UAE' },
}

function countryLabel(geo: NodeAddressGeo, lang: 'zh' | 'en') {
  const code = geo.countryCode?.toUpperCase() || ''
  if (shortCountry[lang][code]) return shortCountry[lang][code]
  if (/^[A-Z]{2}$/.test(code)) {
    try {
      const name = countryNames[lang].of(code)
      if (name) return name
    } catch { /* fall back to the service's country text */ }
  }
  return geo.country || code
}

function placeLabel(geo: NodeAddressGeo | null | undefined, lang: 'zh' | 'en') {
  if (!geo) return ''
  const country = countryLabel(geo, lang)
  const city = geo.city?.trim() || ''
  if (country && city) return `${country}-${city}`
  return city || country
}

function useAddress(node: NodeItem | null, current: boolean, enabled: boolean, route = '', lang = 'zh') {
  const [generation, setGeneration] = useState(0)
  const [result, setResult] = useState<{ key: string; data?: Result; status?: number }>()
  const id = node?.id
  const key = JSON.stringify([id, node?.name, node?.server, node?.serverPort, current, enabled, route, generation, lang])
  useEffect(() => {
    setResult(undefined)
    if (!id || !enabled) return
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => {
      void api.nodeAddress(id, current, ctrl.signal, lang).then(data => {
        if (!ctrl.signal.aborted) setResult({key, data})
      }).catch(error => {
        if (!ctrl.signal.aborted) setResult({key, status: error?.status})
      })
    }, current ? 450 : 40)
    return () => { clearTimeout(timer); ctrl.abort() }
  }, [key, id, current, enabled])
  const done = result?.key === key
  return { data: done ? result?.data : undefined, statusCode: done ? result?.status : undefined,
    loading: !!id && enabled && !done, refresh: () => setGeneration(g => g + 1) }
}

function useAddressLabels() {
  const {lang} = useI18n('nodes')
  const { notify } = usePbox()
  const tr = (zh: string, en: string) => lang === 'en' ? en : zh
  const copy = async (ip: string) => {
    try {
      await navigator.clipboard.writeText(ip)
      notify('success', tr('IP 已复制', 'IP copied'))
    } catch { notify('error', tr('复制失败，请检查剪贴板权限', 'Copy failed. Check clipboard access.')) }
  }
  function failure(data?: Result, statusCode?: number) {
    if (statusCode === 408 || data?.error === 'timeout') return tr('检测超时', 'Timed out')
    if (statusCode === 429) return tr('检测繁忙，请重试', 'Busy, retry')
    if (statusCode === 409) return tr('节点已切换或不可用', 'Node changed or offline')
    if (statusCode === 0) return tr('引擎未响应', 'Engine unavailable')
    switch (data?.reason) {
      case 'config': return tr('节点配置无效', 'Invalid node config')
      case 'core': return tr('探测核心启动失败', 'Probe failed to start')
      case 'provider': return tr('查询服务不可用', 'IP service unavailable')
      case 'rate': return tr('查询服务限流，稍后重试', 'Rate limited, retry later')
      case 'path_tls': return tr('节点 TLS 握手超时', 'Node TLS handshake timeout')
      case 'path_timeout': return tr('节点连接超时', 'Node connection timeout')
      case 'path_reality': return tr('节点验证失败', 'Node verification failed')
      case 'path_dns': return tr('节点域名解析失败', 'Node lookup failed')
      case 'path_connection': return tr('无法连接该节点', 'Cannot connect to node')
      case 'dns': return tr('域名解析失败', 'DNS failed')
      case 'ipv6': return tr('IPv6 不可用', 'IPv6 unavailable')
      case 'tls': return tr('TLS 握手失败', 'TLS failed')
      case 'reality': return tr('REALITY 验证失败', 'REALITY failed')
      case 'connection': return tr('节点连接失败', 'Connection failed')
      default: return tr('检测失败', 'Unavailable')
    }
  }
  return { tr, copy, entry: tr('入口 IP', 'Entry IP'), exit: tr('落地 IP', 'Exit IP'),
    wait: tr('检测中…', 'Checking…'), failed: tr('检测失败', 'Unavailable'),
    failure, refreshLabel: tr('重新检测 IP', 'Refresh IPs'),
    locating: tr('定位中…', 'Locating…'), unknownLocation: tr('位置未知', 'Location unknown'),
    entryGeoHint: tr('地理位置来自首个入口候选 IP', 'Location of the first entry candidate IP'),
    targetGeoHint: tr('地理位置来自首个目标节点候选 IP', 'Location of the first target-node candidate IP'),
    exitGeoHint: tr('地理位置来自实测落地 IP', 'Location of the measured exit IP'),
    geoUnknownHint: tr('未获取到该 IP 的地理位置，可重新检测', 'No location was returned for this IP. Try refreshing.'),
    formatPlace: (geo: NodeAddressGeo | null | undefined) => placeLabel(geo, lang), lang,
    candidate: tr('域名解析候选，实际拨号可能不同', 'DNS candidates, not confirmed dial addresses'),
    detail: tr('落地 IP 经该节点查询 ipwho.is，失败时依次尝试 ipify、IPinfo 和 ipapi.co，成功即停。备用结果使用离线国家或地区数据。入口位置由本机查询 ipwho.is。', 'Exit IP is measured through this node using ipwho.is, then ipify, IPinfo and ipapi.co only as needed. Backup locations use offline country data. Entry locations are checked directly with ipwho.is.') }
}

export function HomeAddress() {
  const {currentNode, status, isConnected, nodes, transition} = usePbox()
  const { tr, copy, entry, exit, wait, failure, refreshLabel, candidate, detail, lang, locating,
    unknownLocation, entryGeoHint, exitGeoHint, geoUnknownHint, formatPlace } = useAddressLabels()
  const policy = status?.egress
  const balanced = policy?.follow && !['single', 'failover'].includes(policy.strategy)
  const direct = status?.mode === 'direct'
  const enabled = !!currentNode && isConnected && !transition && !direct && !balanced
  const { data, statusCode, loading, refresh } = useAddress(currentNode, true, enabled, JSON.stringify([status?.startTime, status?.mode, policy]), lang)
  const idle = balanced ? tr('多出口', 'Multiple') : !nodes.length ? '—' : direct ? tr('直连模式', 'Direct') :
    transition ? tr('等待连接状态', 'Pending') : !isConnected ? tr('未连接', 'Offline') : !currentNode ? tr('等待节点', 'Pending') : ''
  const entryIps = data?.entryIps ?? (currentNode && !balanced && !policy?.follow && currentNode.type !== 'mieru' && literal(currentNode.server) ? [currentNode.server] : [])
  const entryHint = data?.candidate ? candidate + '\n' : ''
  const showGeo = enabled || !!data
  const renderGeo = (geo: NodeAddressGeo | null | undefined, hasIp: boolean, hint: string) => {
    if (!showGeo) return null
    const text = formatPlace(geo)
    if (text) return <span className="pb-ip-geo" title={`${text}\n${hint}`}>
      <Icon name="map-pin" size={11}/><bdi>{text}</bdi></span>
    if (loading) return <span className="pb-ip-geo is-pending"><Icon name="map-pin" size={11}/>{locating}</span>
    if (hasIp) return <span className="pb-ip-geo is-unknown" title={`${unknownLocation}\n${geoUnknownHint}`}>
      <Icon name="map-pin" size={11}/>{unknownLocation}</span>
    return <span className="pb-ip-geo is-empty" aria-hidden="true" />
  }
  const renderIp = (ips: string[], hint: string, missing: string) => ips.length
    ? <button type="button" className="pb-ip-value" title={hint + ips.join('\n') + '\n' + tr('点击复制首个地址', 'Click to copy the first IP')}
        onClick={() => void copy(ips[0])}><bdi>{ips[0]}</bdi>{ips.length > 1 && <small>+{ips.length - 1}</small>}</button>
    : <span>{loading ? wait : missing}</span>
  return <div className="pb-ip-strip no-drag" aria-live="polite">
    <div><small>{data?.hops ? tr('首跳 IP','First hop') : entry}{data?.candidate ? tr('（候选）', ' · DNS') : ''}</small>
      {renderIp(entryIps, entryHint + (data?.hops ? tr('前置节点 · 目标 ', 'Front · Target ') + data.targetIps.join(', ') + '\n' : ''), idle || '—')}
      {renderGeo(data?.entryGeo, entryIps.length > 0, entryGeoHint)}</div>
    <div><small title={detail}>{exit}{data?.exit ? tr('（实测）',' · Probe') : ''}</small>
      {renderIp(data?.exit ? [data.exit] : [], detail + '\n', idle || failure(data, statusCode))}
      {renderGeo(data?.exitGeo, !!data?.exit, exitGeoHint)}</div>
    <button type="button" className="pb-ip-refresh" title={refreshLabel + ' · ' + detail} aria-label={refreshLabel}
      disabled={!enabled || loading} onClick={refresh}><Icon name="refresh-cw" size={14}/></button>
  </div>
}

export function NodeAddressModal({ id, onClose }: { id: string; onClose: () => void }) {
  const {nodes} = usePbox()
  const node = nodes.find(n => n.id === id && n.enabled !== false) ?? null
  const { tr, copy, entry, exit, wait, failed, failure, refreshLabel, candidate, detail, lang, unknownLocation,
    entryGeoHint, targetGeoHint, exitGeoHint, geoUnknownHint, formatPlace } = useAddressLabels()
  const { data, statusCode, loading, refresh } = useAddress(node, false, !!node, '', lang)
  function row(label: string, ips: string[] = [], resolved = false, empty = failed,
    geo?: NodeAddressGeo | null, geoHint = '') {
    return <div className="pb-ip-row">
      <div><Icon name="globe" size={16}/><strong>{label}</strong>{resolved && <small>{tr('解析候选', 'DNS candidates')}</small>}</div>
      {ips.length ? ips.map((ip, index) => <div className="pb-ip-address-row" key={ip}>
        <button type="button" className="pb-ip-copy" onClick={() => void copy(ip)}
          title={tr('复制 IP', 'Copy IP')}><bdi>{ip}</bdi><Icon name="copy" size={14}/></button>
        {index === 0 && <span className={formatPlace(geo) ? 'pb-ip-geo' : 'pb-ip-geo is-unknown'}
          title={formatPlace(geo) ? formatPlace(geo) + '\n' + geoHint : `${unknownLocation}\n${geoUnknownHint}`}>
          <Icon name="map-pin" size={12}/><bdi>{formatPlace(geo) || unknownLocation}</bdi></span>}
      </div>) : <span>{loading ? wait : empty}</span>}
    </div>
  }
  return <Modal size="sm" title={tr('节点 IP', 'Node IPs')} subtitle={node?.displayName || node?.name} onClose={onClose}
    footer={<button type="button" className="pb-btn" disabled={!node || loading} onClick={refresh}><Icon name="refresh-cw" size={14}/>{refreshLabel}</button>}>
    <div className="pb-ip-details" aria-live="polite">
      {!node ? tr('节点不可用或已移除', 'Node unavailable or removed') : <>
        {row(data?.hops ? tr('入口 IP · 前置首跳', 'Entry IP · First hop') : entry, data?.entryIps, data?.candidate, failed, data?.entryGeo, entryGeoHint)}
        {!!data?.hops && row(tr('目标节点 IP', 'Target node IP'), data.targetIps, data.targetCandidate, failed, data?.targetGeo, targetGeoHint)}
        {row(exit, data?.exit ? [data.exit] : [], false, failure(data, statusCode), data?.exitGeo, exitGeoHint)}
        <p>{(data?.candidate || data?.targetCandidate) && <>{candidate}{tr('。','.')}<br/></>}{detail} {tr('不改变当前连接，不使用直连回退。','Your active connection stays unchanged. No direct fallback.')}</p>
      </>}
    </div>
  </Modal>
}
