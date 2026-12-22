import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../../art'
import { ActionButton, Badge, Section } from '../Page'
import { Segmented, SwitchControl } from '../controls'
import { api } from '../../lib/api'
import { cn, formatClock } from '../../lib/format'
import type { DnsConfig, DnsProtocol, DnsQueryResult } from '../../lib/types'
import { usePbox } from '../../lib/usePbox'
import { useI18n, type TFunction } from '../../i18n'
import {
  AdvBanner,
  AdvSelect,
  ConfirmDialog,
  ErrorBanner,
  Field,
  LoadingBlock,
  StateCard,
  errorClause,
  errorText,
  translateAdvancedError,
} from './shared'

/* ───────────────────────────── constants ───────────────────────────── */

const PROTOCOL_OPTIONS: { value: DnsProtocol; label: string }[] = [
  { value: 'https', label: 'DoH' },
  { value: 'tls', label: 'DoT' },
  { value: 'quic', label: 'DoQ' },
  { value: 'udp', label: 'UDP' },
  { value: 'tcp', label: 'TCP' },
]

const PROTOCOL_VALUES: DnsProtocol[] = ['https', 'tls', 'quic', 'udp', 'tcp']

const DEFAULT_PORTS: Record<DnsProtocol, number> = {
  https: 443,
  tls: 853,
  quic: 853,
  udp: 53,
  tcp: 53,
}

const PROTOCOL_NOTES: Record<DnsProtocol, string> = {
  https: 'DNS over HTTPS：加密查询，最常见，默认 443 端口',
  tls: 'DNS over TLS：加密查询，默认 853 端口',
  quic: 'DNS over QUIC：基于 QUIC 的加密查询，默认 853 端口',
  udp: '明文 UDP DNS：延迟最低，默认 53 端口',
  tcp: '明文 TCP DNS：默认 53 端口，适合不支持 UDP 的网络',
}

const PROXY_SERVERS: { value: string; label: string }[] = [
  { value: '1.1.1.1', label: 'Cloudflare' },
  { value: '1.0.0.1', label: 'Cloudflare 备用' },
  { value: '8.8.8.8', label: 'Google' },
  { value: '8.8.4.4', label: 'Google 备用' },
  { value: '9.9.9.9', label: 'Quad9' },
  { value: '149.112.112.112', label: 'Quad9 备用' },
  { value: 'dns.google', label: 'Google 主机名（DoH / DoT）' },
  { value: 'cloudflare-dns.com', label: 'Cloudflare 主机名（DoH / DoT）' },
  { value: 'dns.quad9.net', label: 'Quad9 主机名（DoH / DoT）' },
  { value: '208.67.222.222', label: 'OpenDNS' },
]

const DIRECT_SERVERS: { value: string; label: string }[] = [
  { value: '223.5.5.5', label: '阿里 DNS' },
  { value: '223.6.6.6', label: '阿里 DNS 备用' },
  { value: '119.29.29.29', label: '腾讯 DNSPod' },
  { value: '119.28.28.28', label: '腾讯 DNSPod 备用' },
  { value: '114.114.114.114', label: '114 DNS' },
  { value: '114.114.115.115', label: '114 DNS 备用' },
  { value: '180.76.76.76', label: '百度 DNS' },
  { value: '1.12.12.12', label: '腾讯 DNSPod（DoH）' },
]

const LISTEN_ADDRESS_OPTIONS: { value: string; label: string }[] = [
  { value: '127.0.0.1', label: '127.0.0.1 · 仅本机' },
  { value: '0.0.0.0', label: '0.0.0.0 · 所有网卡（局域网可访问）' },
]

const QUERY_TYPES: { value: 'A' | 'AAAA' | 'CNAME' | 'TXT'; label: string }[] = [
  { value: 'A', label: 'A · IPv4 地址' },
  { value: 'AAAA', label: 'AAAA · IPv6 地址' },
  { value: 'CNAME', label: 'CNAME · 别名' },
  { value: 'TXT', label: 'TXT · 文本记录' },
]

const QUERY_NAME_RE = /^[A-Za-z0-9_]([A-Za-z0-9_.-]*[A-Za-z0-9_])?$/
const HOSTNAME_RE =
  /^[A-Za-z0-9_](?:[A-Za-z0-9_-]{0,61}[A-Za-z0-9_])?(?:\.[A-Za-z0-9_](?:[A-Za-z0-9_-]{0,61}[A-Za-z0-9_])?)*\.?$/

/* ───────────────────────────── form model ───────────────────────────── */

interface DnsForm {
  enabled: boolean
  proxyInDirect:boolean
  final: 'proxy' | 'direct'
  proxyProtocol: DnsProtocol
  proxyServer: string
  proxyPort: string
  proxyServer2: string
  proxyServer3: string
  directProtocol: DnsProtocol
  directServer: string
  directPort: string
  directServer2: string
  directServer3: string
  enableIPv6: boolean
  enableFakeIP: boolean
  fakeipInet4Range: string
  fakeipInet6Range: string
  enableDNSHijack: boolean
  enableDNSListen: boolean
  dnsListenAddress: string
  dnsListenPort: string
  disableCache: boolean
  cacheCapacity: string
}

type FormErrors = Partial<Record<keyof DnsForm, string>>

const DNS_KEYS: (keyof DnsConfig)[] = [
  'enabled',
  'final',
  'proxyInDirect',
  'proxyProtocol',
  'proxyServer',
  'proxyPort',
  'proxyServer2',
  'proxyServer3',
  'directProtocol',
  'directServer',
  'directPort',
  'directServer2',
  'directServer3',
  'enableIPv6',
  'enableFakeIP',
  'fakeipInet4Range',
  'fakeipInet6Range',
  'enableDNSHijack',
  'enableDNSListen',
  'dnsListenAddress',
  'dnsListenPort',
  'disableCache',
  'cacheCapacity',
]

function asProtocol(value: unknown, fallback: DnsProtocol): DnsProtocol {
  return typeof value === 'string' && (PROTOCOL_VALUES as string[]).includes(value)
    ? (value as DnsProtocol)
    : fallback
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function numberText(value: unknown, fallback: number): string {
  const n = Number(value)
  return Number.isFinite(n) ? String(n) : String(fallback)
}

function toForm(cfg: DnsConfig): DnsForm {
  return {
    enabled: cfg.enabled !== false,
    proxyInDirect:!!cfg.proxyInDirect,
    final: cfg.final === 'direct' ? 'direct' : 'proxy',
    proxyProtocol: asProtocol(cfg.proxyProtocol, 'https'),
    proxyServer: text(cfg.proxyServer, '1.1.1.1'),
    proxyPort: numberText(cfg.proxyPort, 443),
    proxyServer2: text(cfg.proxyServer2, '8.8.8.8'),
    proxyServer3: text(cfg.proxyServer3),
    directProtocol: asProtocol(cfg.directProtocol, 'https'),
    directServer: text(cfg.directServer, '223.5.5.5'),
    directPort: numberText(cfg.directPort, 443),
    directServer2: text(cfg.directServer2, '1.12.12.12'),
    directServer3: text(cfg.directServer3),
    enableIPv6: !!cfg.enableIPv6,
    enableFakeIP: !!cfg.enableFakeIP,
    fakeipInet4Range: text(cfg.fakeipInet4Range, '198.18.0.0/15'),
    fakeipInet6Range: text(cfg.fakeipInet6Range, 'fc00::/18'),
    enableDNSHijack: cfg.enableDNSHijack !== false,
    enableDNSListen: !!cfg.enableDNSListen,
    dnsListenAddress: text(cfg.dnsListenAddress, '127.0.0.1'),
    dnsListenPort: numberText(cfg.dnsListenPort, 5353),
    disableCache: !!cfg.disableCache,
    cacheCapacity: numberText(cfg.cacheCapacity, 4096),
  }
}

function toInt(raw: string, fallback = 0): number {
  const value = raw.trim()
  if (!/^\d+$/.test(value)) return fallback
  return Number(value)
}

/**
 * Build the config that would be saved. Fields hidden by their switch keep the
 * last persisted value, so a stale/hidden draft can never produce a bad payload.
 */
function buildConfig(form: DnsForm, base: DnsConfig): DnsConfig {
  return {
    enabled: form.enabled,
    final: form.final,
    proxyInDirect:form.proxyInDirect,
    proxyProtocol: form.proxyProtocol,
    proxyServer: form.proxyServer.trim(),
    proxyPort: toInt(form.proxyPort),
    proxyServer2: form.proxyServer2.trim(),
    proxyServer3: form.proxyServer3.trim(),
    directProtocol: form.directProtocol,
    directServer: form.directServer.trim(),
    directPort: toInt(form.directPort),
    directServer2: form.directServer2.trim(),
    directServer3: form.directServer3.trim(),
    enableIPv6: form.enableIPv6,
    enableFakeIP: form.enableFakeIP,
    fakeipInet4Range: form.enableFakeIP
      ? form.fakeipInet4Range.trim()
      : base.fakeipInet4Range || '198.18.0.0/15',
    fakeipInet6Range: form.enableFakeIP
      ? form.fakeipInet6Range.trim()
      : base.fakeipInet6Range || 'fc00::/18',
    enableDNSHijack: form.enableDNSHijack,
    enableDNSListen: form.enableDNSListen,
    dnsListenAddress: form.enableDNSListen
      ? form.dnsListenAddress.trim()
      : base.dnsListenAddress || '127.0.0.1',
    dnsListenPort: form.enableDNSListen ? toInt(form.dnsListenPort) : base.dnsListenPort || 5353,
    disableCache: form.disableCache,
    cacheCapacity: form.disableCache ? base.cacheCapacity || 4096 : toInt(form.cacheCapacity),
  }
}

function diffConfig(next: DnsConfig, prev: DnsConfig): Partial<DnsConfig> {
  const patch: Partial<DnsConfig> = {}
  for (const key of DNS_KEYS) {
    if (next[key] !== prev[key]) Object.assign(patch, { [key]: next[key] })
  }
  return patch
}

/* ───────────────────────────── validation ───────────────────────────── */

function isIpv4(value: string): boolean {
  const parts = value.split('.')
  return parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
}

function isIpv6(value: string): boolean {
  if (!value.includes(':') || !/^[0-9a-fA-F:.]+$/.test(value)) return false
  try {
    // URL parses IPv6 literals strictly, which is more reliable than a regex.
    new URL(`http://[${value}]/`)
    return true
  } catch {
    return false
  }
}

const PORT_MESSAGES: Record<'proxy' | 'direct' | 'listen', { required: string; range: string }> = {
  proxy: { required: '请输入代理 DNS 端口', range: '代理 DNS 端口需为 1–65535 的整数' },
  direct: { required: '请输入直连 DNS 端口', range: '直连 DNS 端口需为 1–65535 的整数' },
  listen: { required: '请输入 DNS 监听端口', range: 'DNS 监听端口需为 1–65535 的整数' },
}

interface ServerMessages {
  required: string
  tooLong: string
  invalid: string
}

const PROXY_SERVER_MESSAGES: ServerMessages = {
  required: '请输入代理 DNS 主服务器',
  tooLong: '代理 DNS 主服务器过长（最多 253 个字符）',
  invalid: '代理 DNS 主服务器需为域名或 IP，不含协议、端口与路径',
}

const DIRECT_SERVER_MESSAGES: ServerMessages = {
  required: '请输入直连 DNS 主服务器',
  tooLong: '直连 DNS 主服务器过长（最多 253 个字符）',
  invalid: '直连 DNS 主服务器需为域名或 IP，不含协议、端口与路径',
}

const BACKUP_SERVER_MESSAGES: ServerMessages = {
  required: '请输入备用 DNS 服务器',
  tooLong: '备用 DNS 服务器过长（最多 253 个字符）',
  invalid: '备用 DNS 服务器需为域名或 IP，不含协议、端口与路径',
}

function portError(raw: string, messages: { required: string; range: string }, t: TFunction): string | undefined {
  const value = raw.trim()
  if (!value) return t(messages.required)
  if (!/^\d+$/.test(value)) return t(messages.range)
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1 || n > 65535) return t(messages.range)
  return undefined
}

function serverError(raw: string, messages: ServerMessages, t: TFunction, required = true): string | undefined {
  const value = raw.trim()
  if (!value) return required ? t(messages.required) : undefined
  if (value.length > 253) return t(messages.tooLong)
  const bare = value.startsWith('[') && value.endsWith(']') ? value.slice(1, -1) : value
  const valid = isIpv4(bare) || isIpv6(bare) || HOSTNAME_RE.test(bare)
  if (!valid) return t(messages.invalid)
  return undefined
}

function cidrError(raw: string, family: 4 | 6, t: TFunction): string | undefined {
  const value = raw.trim()
  const label = family === 4 ? 'IPv4 地址段' : 'IPv6 地址段'
  const example = family === 4 ? '198.18.0.0/15' : 'fc00::/18'
  if (!value) return t('请输入 FakeIP {label}', { label: t(label) })
  const match = /^([^/\s]+)\/(\d{1,3})$/.exec(value)
  if (!match) return t('{label}需为 CIDR 格式，例如 {example}', { label: t(label), example })
  const address = match[1]
  const prefix = Number(match[2])
  const max = family === 4 ? 32 : 128
  const addressOk = family === 4 ? isIpv4(address) : isIpv6(address)
  if (!addressOk || prefix > max) return t('{label}需为 CIDR 格式，例如 {example}', { label: t(label), example })
  return undefined
}

function validateForm(form: DnsForm, t: TFunction): FormErrors {
  const errors: FormErrors = {}

  // Servers stay mandatory even when the master switch is off so a partial
  // draft can never be saved as an unusable config; backups remain optional.
  const proxyServer = serverError(form.proxyServer, PROXY_SERVER_MESSAGES, t)
  if (proxyServer) errors.proxyServer = proxyServer
  const directServer = serverError(form.directServer, DIRECT_SERVER_MESSAGES, t)
  if (directServer) errors.directServer = directServer
  for (const key of ['proxyServer2', 'proxyServer3', 'directServer2', 'directServer3'] as const) {
    const message = serverError(form[key], BACKUP_SERVER_MESSAGES, t, false)
    if (message) errors[key] = message
  }

  const proxyPort = portError(form.proxyPort, PORT_MESSAGES.proxy, t)
  if (proxyPort) errors.proxyPort = proxyPort
  const directPort = portError(form.directPort, PORT_MESSAGES.direct, t)
  if (directPort) errors.directPort = directPort

  if (form.enableFakeIP) {
    const v4 = cidrError(form.fakeipInet4Range, 4, t)
    if (v4) errors.fakeipInet4Range = v4
    const v6 = cidrError(form.fakeipInet6Range, 6, t)
    if (v6) errors.fakeipInet6Range = v6
  }

  if (form.enableDNSListen) {
    const address = form.dnsListenAddress.trim()
    if (!address) {
      errors.dnsListenAddress = t('请选择或填写 DNS 监听地址')
    } else if (!isIpv4(address) && !isIpv6(address) && !HOSTNAME_RE.test(address)) {
      errors.dnsListenAddress = t('监听地址需为有效的 IP 或主机名')
    }
    const listenPort = portError(form.dnsListenPort, PORT_MESSAGES.listen, t)
    if (listenPort) errors.dnsListenPort = listenPort
  }

  if (!form.disableCache) {
    const value = form.cacheCapacity.trim()
    if (!value) {
      errors.cacheCapacity = t('请输入 DNS 缓存条数')
    } else if (!/^\d+$/.test(value)) {
      errors.cacheCapacity = t('缓存条数需为 128–4096 的整数')
    } else {
      const n = Number(value)
      if (n < 128 || n > 4096) errors.cacheCapacity = t('缓存条数需为 128–4096 的整数')
    }
  }

  return errors
}

/* ───────────────────────────── component ───────────────────────────── */

export function DnsTab() {
  const { t } = useI18n('advanced')
  const { notify, refresh, tunOn } = usePbox()

  const [loaded, setLoaded] = useState<DnsConfig | null>(null)
  const [draft, setDraft] = useState<DnsForm | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [saving, setSaving] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const [resetOpen, setResetOpen] = useState(false)

  const [queryName, setQueryName] = useState('example.com')
  const [queryType, setQueryType] = useState<'A' | 'AAAA' | 'CNAME' | 'TXT'>('A')
  const [querying, setQuerying] = useState(false)
  const [queryResult, setQueryResult] = useState<DnsQueryResult | null>(null)
  const [queryError, setQueryError] = useState<string | null>(null)

  const aliveRef = useRef(true)
  const querySeqRef = useRef(0)
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      querySeqRef.current += 1
    }
  }, [])

  useEffect(() => {
    let alive = true
    setLoading(true)
    setLoadError(null)
    ;(async () => {
      try {
        const res = await api.dnsConfig()
        if (!alive) return
        if (!res || !res.dns || typeof res.dns !== 'object') {
          throw new Error('本机引擎未返回有效的 DNS 配置')
        }
        setLoaded(res.dns)
        setDraft(toForm(res.dns))
        setSaveError(null)
      } catch (err) {
        if (alive) setLoadError(errorText(err))
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [reloadToken])

  const nextConfig = useMemo(
    () => (draft && loaded ? buildConfig(draft, loaded) : null),
    [draft, loaded],
  )
  const patch = useMemo(
    () => (nextConfig && loaded ? diffConfig(nextConfig, loaded) : {}),
    [nextConfig, loaded],
  )
  const dirty = Object.keys(patch).length > 0
  const errors = useMemo(() => (draft ? validateForm(draft, t) : {}), [draft, t])
  const errorCount = Object.keys(errors).length
  const locked = saving || resetting

  const update = (partial: Partial<DnsForm>) => {
    setDraft((prev) => (prev ? { ...prev, ...partial } : prev))
  }

  const changeProtocol = (which: 'proxy' | 'direct', next: DnsProtocol) => {
    setDraft((prev) => {
      if (!prev) return prev
      if (which === 'proxy') {
        const wasDefault = Number(prev.proxyPort) === DEFAULT_PORTS[prev.proxyProtocol]
        return {
          ...prev,
          proxyProtocol: next,
          proxyPort: wasDefault ? String(DEFAULT_PORTS[next]) : prev.proxyPort,
        }
      }
      const wasDefault = Number(prev.directPort) === DEFAULT_PORTS[prev.directProtocol]
      return {
        ...prev,
        directProtocol: next,
        directPort: wasDefault ? String(DEFAULT_PORTS[next]) : prev.directPort,
      }
    })
  }

  const save = async () => {
    if (!draft || !loaded || !nextConfig || saving || resetting) return
    if (!dirty || errorCount > 0) return
    setSaving(true)
    setSaveError(null)
    try {
      const res = await api.updateDnsConfig(patch)
      if (!aliveRef.current) return
      const saved = res && res.dns && typeof res.dns === 'object' ? res.dns : nextConfig
      setLoaded(saved)
      setDraft(toForm(saved))
      setSavedAt(Date.now())
      setSaveError(null)
      notify('success', t('DNS 设置已保存'), t('已写入本机配置；连接中会自动重载核心'))
      void refresh().catch(() => undefined)
    } catch (err) {
      if (!aliveRef.current) return
      const message = errorText(err)
      setSaveError(message)
      notify('error', t('保存 DNS 设置失败'), translateAdvancedError(t, message))
    } finally {
      if (aliveRef.current) setSaving(false)
    }
  }

  const resetDefaults = async () => {
    if (resetting || saving) return
    setResetting(true)
    setSaveError(null)
    try {
      const res = await api.resetDnsConfig()
      if (!aliveRef.current) return
      if (!res || !res.dns || typeof res.dns !== 'object') {
        throw new Error('本机引擎未返回重置后的 DNS 配置')
      }
      setLoaded(res.dns)
      setDraft(toForm(res.dns))
      setSavedAt(Date.now())
      setResetOpen(false)
      notify('success', t('DNS 设置已恢复默认'), t('已重置本机 DNS 配置；连接中会自动重载核心'))
      void refresh().catch(() => undefined)
    } catch (err) {
      if (!aliveRef.current) return
      const message = errorText(err)
      setResetOpen(false)
      setSaveError(message)
      notify('error', t('恢复 DNS 默认设置失败'), translateAdvancedError(t, message))
    } finally {
      if (aliveRef.current) setResetting(false)
    }
  }

  const cleanQueryName = queryName.trim().replace(/\.$/, '')
  const queryNameError =
    queryName.trim() && !QUERY_NAME_RE.test(cleanQueryName)
      ? t('请输入有效域名，例如 example.com（支持字母、数字、连字符与下划线）')
      : null
  const canQuery = !!cleanQueryName && !queryNameError && !querying

  const runQuery = async () => {
    if (!canQuery) return
    const seq = querySeqRef.current + 1
    querySeqRef.current = seq
    setQuerying(true)
    setQueryError(null)
    try {
      const res = await api.dnsQuery(cleanQueryName, queryType)
      if (!aliveRef.current || seq !== querySeqRef.current) return
      setQueryResult(res)
    } catch (err) {
      if (!aliveRef.current || seq !== querySeqRef.current) return
      setQueryError(errorText(err))
    } finally {
      if (aliveRef.current && seq === querySeqRef.current) setQuerying(false)
    }
  }

  const clearQuery = () => {
    querySeqRef.current += 1
    setQuerying(false)
    setQueryResult(null)
    setQueryError(null)
  }

  if (loading && !draft) {
    return (
      <StateCard>
        <LoadingBlock label={t('正在读取本机 DNS 配置…')} />
      </StateCard>
    )
  }

  if (loadError && !draft) {
    return (
      <StateCard>
        <ErrorBanner
          title={t('无法读取本机 DNS 配置')}
          message={t('{error}。请确认本机引擎正在运行，然后重试。', {
            error: errorClause(t, loadError),
          })}
          onRetry={() => setReloadToken((value) => value + 1)}
          retryDisabled={loading}
        />
      </StateCard>
    )
  }

  if (!draft || !loaded || !nextConfig) {
    return (
      <StateCard>
        <ErrorBanner
          title={t('DNS 配置暂不可用')}
          message={t('本机引擎返回了空的 DNS 配置，请重试读取。')}
          onRetry={() => setReloadToken((value) => value + 1)}
        />
      </StateCard>
    )
  }

  const listenAddressOptions = LISTEN_ADDRESS_OPTIONS.some(
    (option) => option.value === draft.dnsListenAddress,
  )
    ? LISTEN_ADDRESS_OPTIONS
    : [
        {
          value: draft.dnsListenAddress,
          label: draft.dnsListenAddress
            ? t('当前地址 · {address}', { address: draft.dnsListenAddress })
            : t('请选择监听地址'),
        },
        ...LISTEN_ADDRESS_OPTIONS,
      ]

  const listenPortNumber = Number(draft.dnsListenPort)
  const listenPortNeedsAdmin =
    draft.enableDNSListen &&
    /^\d+$/.test(draft.dnsListenPort.trim()) &&
    listenPortNumber > 0 &&
    listenPortNumber < 1024
  const listenOnLan = draft.enableDNSListen && draft.dnsListenAddress.trim() === '0.0.0.0'

  const saveDisabled = !dirty || errorCount > 0 || saving || resetting
  const saveTitle = saving
    ? t('正在保存 DNS 设置…')
    : errorCount > 0
      ? t('请先修正标红的字段')
      : !dirty
        ? t('没有需要保存的修改')
        : t('保存并应用到本机核心')

  return (
    <div className="pb-adv-tab pb-adv-tab-dns">
      {loadError && (
        <ErrorBanner
          title={t('刷新 DNS 配置失败')}
          message={t('{error}。当前显示的是上次读取的配置。', {
            error: errorClause(t, loadError),
          })}
          onRetry={() => setReloadToken((value) => value + 1)}
          retryDisabled={loading}
        />
      )}

      <Section
        icon="dns"
        title={t('DNS 总开关')}
        description={t('控制本机核心是否使用下方自定义 DNS。关闭后保留设置，普通模式不启用此 DNS 模块，TUN 仍使用内置加密解析。')}
        actions={
          <Badge tone={draft.enabled ? 'accent' : 'neutral'} dot>
            {draft.enabled ? t('自定义 DNS 已启用') : t('使用核心默认 DNS')}
          </Badge>
        }
      >
        <div className="pb-adv-row">
          <div className="pb-adv-row-text">
            <strong>{t('启用自定义 DNS 配置')}</strong>
            <small>
              {t('开启后，代理 DNS 与直连 DNS 会写入核心配置；保存时若代理正在运行，核心会自动重载以应用新配置。')}
            </small>
          </div>
          <SwitchControl
            checked={draft.enabled}
            onChange={() => update({ enabled: !draft.enabled })}
            label={t('启用自定义 DNS 配置')}
            disabled={locked}
          />
        </div>
        <div className="pb-adv-note">
          <Icon name="info" size={14} />
          <span>
            <strong>{t('作用范围：')}</strong>
            {t('P-BOX 魔改 sing-box 的 DNS 用于核心自身的域名解析，以及 TUN 或本机 DNS 监听收到的查询。仅配置系统 HTTP 代理时，普通应用仍由操作系统解析域名；要让它们走这里的 DNS，请开启 TUN，或把应用的 DNS 指向下方的本机 DNS 监听地址。')}
          </span>
        </div>
        {!draft.enabled && (
          <AdvBanner tone="info" className="pb-adv-inline-banner">
            {t('自定义 DNS 当前已关闭。TUN 仍会劫持 DNS，使用内置 DoH 分流；若代理正在运行，核心会自动重载。')}
          </AdvBanner>
        )}
      </Section>

      <div className="pb-adv-grid-2">
        <Section
          icon="globe"
          title={t('代理 DNS（经代理查询）')}
          description={t('查询会经当前代理节点发出，适合解析被代理的境外域名，避免本地 DNS 污染。')}
        >
          <div className="pb-adv-protocol-row">
            <span className="pb-adv-mini-label">{t('传输协议')}</span>
            <Segmented
              options={PROTOCOL_OPTIONS}
              value={draft.proxyProtocol}
              onChange={(value) => changeProtocol('proxy', value)}
              ariaLabel={t('代理 DNS 协议')}
              disabled={locked}
            />
          </div>
          <p className="pb-adv-proto-note">{t(PROTOCOL_NOTES[draft.proxyProtocol])}</p>

          <div className="pb-adv-form-row">
            <Field
              id="pb-adv-proxy-server"
              label={t('主服务器')}
              error={errors.proxyServer}
              className="pb-adv-grow"
            >
              <input
                id="pb-adv-proxy-server"
                className="pb-adv-input no-drag"
                type="text"
                list="pb-adv-proxy-server-list"
                value={draft.proxyServer}
                onChange={(event) => update({ proxyServer: event.target.value })}
                placeholder={t('例如 1.1.1.1 或 dns.google')}
                autoComplete="off"
                spellCheck={false}
                disabled={locked}
                aria-invalid={!!errors.proxyServer || undefined}
                aria-describedby={errors.proxyServer ? 'pb-adv-proxy-server-error' : undefined}
              />
            </Field>
            <Field id="pb-adv-proxy-port" label={t('端口')} error={errors.proxyPort} className="pb-adv-port-field">
              <input
                id="pb-adv-proxy-port"
                className="pb-adv-input no-drag"
                type="number"
                min={1}
                max={65535}
                step={1}
                inputMode="numeric"
                value={draft.proxyPort}
                onChange={(event) => update({ proxyPort: event.target.value })}
                placeholder={String(DEFAULT_PORTS[draft.proxyProtocol])}
                disabled={locked}
                aria-invalid={!!errors.proxyPort || undefined}
                aria-describedby={errors.proxyPort ? 'pb-adv-proxy-port-error' : undefined}
              />
            </Field>
          </div>

          <div className="pb-adv-form-row">
            <Field id="pb-adv-proxy-server2" label={t('备用服务器 2')} hint={t('可选')} error={errors.proxyServer2}>
              <input
                id="pb-adv-proxy-server2"
                className="pb-adv-input no-drag"
                type="text"
                list="pb-adv-proxy-server-list"
                value={draft.proxyServer2}
                onChange={(event) => update({ proxyServer2: event.target.value })}
                placeholder={t('留空则不使用')}
                autoComplete="off"
                spellCheck={false}
                disabled={locked}
                aria-invalid={!!errors.proxyServer2 || undefined}
                aria-describedby={errors.proxyServer2 ? 'pb-adv-proxy-server2-error' : undefined}
              />
            </Field>
            <Field id="pb-adv-proxy-server3" label={t('备用服务器 3')} hint={t('可选')} error={errors.proxyServer3}>
              <input
                id="pb-adv-proxy-server3"
                className="pb-adv-input no-drag"
                type="text"
                list="pb-adv-proxy-server-list"
                value={draft.proxyServer3}
                onChange={(event) => update({ proxyServer3: event.target.value })}
                placeholder={t('留空则不使用')}
                autoComplete="off"
                spellCheck={false}
                disabled={locked}
                aria-invalid={!!errors.proxyServer3 || undefined}
                aria-describedby={errors.proxyServer3 ? 'pb-adv-proxy-server3-error' : undefined}
              />
            </Field>
          </div>
          <div className="pb-adv-note">
            <Icon name="info" size={14} />
            <span>
              {t('推荐 Cloudflare → Google，使用 DoH 443。主备共用协议和端口，失败时按顺序尝试同组备用。 DoH / DoT 可填写主机名（如')}{' '}
              <code>dns.google</code>
              {t('），UDP / TCP 请填写 IP。')}
            </span>
          </div>
        </Section>

        <Section
          icon="server"
          title={t('直连 DNS（不经代理）')}
          description={t('用于国内域名、私有域名和核心自身的直连解析；查询不经过代理节点，通常选择低延迟的本地公共 DNS。')}
        >
          <div className="pb-adv-protocol-row">
            <span className="pb-adv-mini-label">{t('传输协议')}</span>
            <Segmented
              options={PROTOCOL_OPTIONS}
              value={draft.directProtocol}
              onChange={(value) => changeProtocol('direct', value)}
              ariaLabel={t('直连 DNS 协议')}
              disabled={locked}
            />
          </div>
          <p className="pb-adv-proto-note">{t(PROTOCOL_NOTES[draft.directProtocol])}</p>

          <div className="pb-adv-form-row">
            <Field
              id="pb-adv-direct-server"
              label={t('主服务器')}
              error={errors.directServer}
              className="pb-adv-grow"
            >
              <input
                id="pb-adv-direct-server"
                className="pb-adv-input no-drag"
                type="text"
                list="pb-adv-direct-server-list"
                value={draft.directServer}
                onChange={(event) => update({ directServer: event.target.value })}
                placeholder={t('例如 223.5.5.5')}
                autoComplete="off"
                spellCheck={false}
                disabled={locked}
                aria-invalid={!!errors.directServer || undefined}
                aria-describedby={errors.directServer ? 'pb-adv-direct-server-error' : undefined}
              />
            </Field>
            <Field id="pb-adv-direct-port" label={t('端口')} error={errors.directPort} className="pb-adv-port-field">
              <input
                id="pb-adv-direct-port"
                className="pb-adv-input no-drag"
                type="number"
                min={1}
                max={65535}
                step={1}
                inputMode="numeric"
                value={draft.directPort}
                onChange={(event) => update({ directPort: event.target.value })}
                placeholder={String(DEFAULT_PORTS[draft.directProtocol])}
                disabled={locked}
                aria-invalid={!!errors.directPort || undefined}
                aria-describedby={errors.directPort ? 'pb-adv-direct-port-error' : undefined}
              />
            </Field>
          </div>

          <div className="pb-adv-form-row">
            <Field id="pb-adv-direct-server2" label={t('备用服务器 2')} hint={t('可选')} error={errors.directServer2}>
              <input
                id="pb-adv-direct-server2"
                className="pb-adv-input no-drag"
                type="text"
                list="pb-adv-direct-server-list"
                value={draft.directServer2}
                onChange={(event) => update({ directServer2: event.target.value })}
                placeholder={t('留空则不使用')}
                autoComplete="off"
                spellCheck={false}
                disabled={locked}
                aria-invalid={!!errors.directServer2 || undefined}
                aria-describedby={errors.directServer2 ? 'pb-adv-direct-server2-error' : undefined}
              />
            </Field>
            <Field id="pb-adv-direct-server3" label={t('备用服务器 3')} hint={t('可选')} error={errors.directServer3}>
              <input
                id="pb-adv-direct-server3"
                className="pb-adv-input no-drag"
                type="text"
                list="pb-adv-direct-server-list"
                value={draft.directServer3}
                onChange={(event) => update({ directServer3: event.target.value })}
                placeholder={t('留空则不使用')}
                autoComplete="off"
                spellCheck={false}
                disabled={locked}
                aria-invalid={!!errors.directServer3 || undefined}
                aria-describedby={errors.directServer3 ? 'pb-adv-direct-server3-error' : undefined}
              />
            </Field>
          </div>
          <div className="pb-adv-note">
            <Icon name="info" size={14} />
            <span>
              {t('推荐阿里 DNS → 腾讯 DNSPod，使用 DoH 443。国内、私有域名与节点地址优先直连解析。')}
            </span>
          </div>
        </Section>
      </div>

      <datalist id="pb-adv-proxy-server-list">
        {PROXY_SERVERS.map((server) => (
          <option key={server.value} value={server.value} label={t(server.label)} />
        ))}
      </datalist>
      <datalist id="pb-adv-direct-server-list">
        {DIRECT_SERVERS.map((server) => (
          <option key={server.value} value={server.value} label={t(server.label)} />
        ))}
      </datalist>

      <div className="pb-adv-grid-2">
        <Section
          icon="route"
          title={t('解析策略')}
          description={t('未命中规则或核心需要默认解析时使用的上游，以及是否允许 IPv6 查询。')}
        >
          <div className="pb-adv-row">
            <div className="pb-adv-row-text">
              <strong>{t('默认解析上游')}</strong>
              <small>
                {t('未命中规则的域名默认交给哪组 DNS。一般保持「代理 DNS」，让被代理域名经代理链路解析；需要强制本机解析时再改为「直连 DNS」。')}
              </small>
            </div>
            <Segmented
              options={[
                { value: 'proxy', label: t('代理 DNS') },
                { value: 'direct', label: t('直连 DNS') },
              ]}
              value={draft.final}
              onChange={(value) => update({ final: value })}
              ariaLabel={t('默认 DNS 上游')}
              disabled={locked}
            />
          </div>
          <div className="pb-adv-row">
            <div className="pb-adv-row-text">
              <strong>{t('直连模式仍使用代理 DNS')}</strong>
              <small>{t('默认直连模式仅查直连上游。明确开启后，未匹配的查询仍由代理 DNS 处理，需要可用节点。')}</small>
            </div>
            <SwitchControl label={t('直连模式仍使用代理 DNS')} checked={draft.final==='proxy'&&draft.proxyInDirect}
              disabled={locked||draft.final!=='proxy'} onChange={()=>update({proxyInDirect:!draft.proxyInDirect})}/>
          </div>
          <div className="pb-adv-row">
            <div className="pb-adv-row-text">
              <strong>{t('允许 AAAA / IPv6 DNS 查询')}</strong>
              <small>
                {t('开启后允许查询并返回 IPv6 地址（AAAA 记录）；若当前网络不支持 IPv6，开启可能导致解析变慢或失败，可按需关闭。')}
              </small>
            </div>
            <SwitchControl
              checked={draft.enableIPv6}
              onChange={() => update({ enableIPv6: !draft.enableIPv6 })}
              label={t('允许 AAAA / IPv6 DNS 查询')}
              disabled={locked}
            />
          </div>
          <div className="pb-adv-note">
            <Icon name="info" size={14} />
            <span>
              {t('无论此项如何设置，国内与私有域名都会优先走直连 DNS；关闭 IPv6 查询后，AAAA 记录会被忽略，但代理节点本身的 IPv6 连接不受影响。')}
            </span>
          </div>
        </Section>

        <Section
          icon="layers"
          title="FakeIP"
          description={t('由核心为域名分配 FakeIP 地址，TUN 反查域名后按规则分流；仅在 TUN 或 DNS 监听场景下有意义。')}
          actions={
            <Badge tone={draft.enableFakeIP ? 'accent' : 'neutral'}>
              {draft.enableFakeIP ? t('FakeIP 已开启') : t('FakeIP 已关闭')}
            </Badge>
          }
        >
          <div className="pb-adv-row">
            <div className="pb-adv-row-text">
              <strong>{t('启用 FakeIP')}</strong>
              <small>
                {t('开启后，A / AAAA 查询会返回 FakeIP 段内的地址，再由核心根据域名还原并按规则路由。可能影响依赖真实 IP 的应用或检测；遇到解析异常时可关闭。')}
              </small>
            </div>
            <SwitchControl
              checked={draft.enableFakeIP}
              onChange={() => update({ enableFakeIP: !draft.enableFakeIP })}
              label={t('启用 FakeIP')}
              disabled={locked}
            />
          </div>
          {draft.enableFakeIP && (
            <div className="pb-adv-form-row pb-adv-form-row-top">
              <Field id="pb-adv-fakeip-v4" label={t('IPv4 地址段')} hint="CIDR" error={errors.fakeipInet4Range}>
                <input
                  id="pb-adv-fakeip-v4"
                  className="pb-adv-input no-drag"
                  type="text"
                  value={draft.fakeipInet4Range}
                  onChange={(event) => update({ fakeipInet4Range: event.target.value })}
                  placeholder="198.18.0.0/15"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={locked}
                  aria-invalid={!!errors.fakeipInet4Range || undefined}
                  aria-describedby={errors.fakeipInet4Range ? 'pb-adv-fakeip-v4-error' : undefined}
                />
              </Field>
              <Field id="pb-adv-fakeip-v6" label={t('IPv6 地址段')} hint="CIDR" error={errors.fakeipInet6Range}>
                <input
                  id="pb-adv-fakeip-v6"
                  className="pb-adv-input no-drag"
                  type="text"
                  value={draft.fakeipInet6Range}
                  onChange={(event) => update({ fakeipInet6Range: event.target.value })}
                  placeholder="fc00::/18"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={locked}
                  aria-invalid={!!errors.fakeipInet6Range || undefined}
                  aria-describedby={errors.fakeipInet6Range ? 'pb-adv-fakeip-v6-error' : undefined}
                />
              </Field>
            </div>
          )}
          <div className="pb-adv-note">
            <Icon name="info" size={14} />
            <span>
              {t('FakeIP 仅在使用 TUN 或 DNS 监听时生效，且会改变 A / AAAA 的返回结果。默认关闭；不建议与依赖真实 IP 的场景同时使用，FakeIP 开启时国内与私有域名仍优先返回真实解析。')}
            </span>
          </div>
        </Section>
      </div>

      <div className="pb-adv-grid-2">
        <Section
          icon="radio-tower"
          title={t('DNS 监听与劫持')}
          description={t('让本机核心在指定地址监听 DNS，并在 TUN 或显式开启时劫持 DNS 查询，统一交给本配置解析。')}
          actions={
            <Badge tone={draft.enableDNSListen ? 'accent' : 'neutral'}>
              {draft.enableDNSListen
                ? t('监听 {address}:{port}', {
                    address: draft.dnsListenAddress || '—',
                    port: draft.dnsListenPort || '—',
                  })
                : t('未监听 DNS')}
            </Badge>
          }
        >
          <div className="pb-adv-row">
            <div className="pb-adv-row-text">
              <strong>{t('启用 DNS 监听')}</strong>
              <small>
                {t('开启后核心会按下方地址与端口监听 DNS，供本机应用或其他设备直接查询。默认 127.0.0.1:5353；如需局域网访问可改为 0.0.0.0，并注意仅用于可信网络。')}
              </small>
            </div>
            <SwitchControl
              checked={draft.enableDNSListen}
              onChange={() => update({ enableDNSListen: !draft.enableDNSListen })}
              label={t('启用 DNS 监听')}
              disabled={locked}
            />
          </div>
          {draft.enableDNSListen && (
            <>
              <div className="pb-adv-form-row pb-adv-form-row-top">
                <Field
                  id="pb-adv-listen-address"
                  label={t('监听地址')}
                  error={errors.dnsListenAddress}
                  className="pb-adv-grow"
                >
                  <AdvSelect
                    id="pb-adv-listen-address"
                    value={draft.dnsListenAddress}
                    onChange={(value) => update({ dnsListenAddress: value })}
                    disabled={locked}
                    invalid={!!errors.dnsListenAddress}
                    describedBy={errors.dnsListenAddress ? 'pb-adv-listen-address-error' : undefined}
                  >
                    {listenAddressOptions.map((option) => (
                      <option key={option.value || 'empty'} value={option.value}>
                        {t(option.label)}
                      </option>
                    ))}
                  </AdvSelect>
                </Field>
                <Field
                  id="pb-adv-listen-port"
                  label={t('监听端口')}
                  hint="1–65535"
                  error={errors.dnsListenPort}
                  className="pb-adv-port-field"
                >
                  <input
                    id="pb-adv-listen-port"
                    className="pb-adv-input no-drag"
                    type="number"
                    min={1}
                    max={65535}
                    step={1}
                    inputMode="numeric"
                    value={draft.dnsListenPort}
                    onChange={(event) => update({ dnsListenPort: event.target.value })}
                    placeholder="5353"
                    disabled={locked}
                    aria-invalid={!!errors.dnsListenPort || undefined}
                    aria-describedby={errors.dnsListenPort ? 'pb-adv-listen-port-error' : undefined}
                  />
                </Field>
              </div>
              {listenOnLan && (
                <div className="pb-adv-warn-inline" role="note">
                  <Icon name="circle-alert" size={13} />
                  <span>{t('监听 0.0.0.0 会向局域网开放 DNS 解析，请只在可信网络使用，并确认系统防火墙设置。')}</span>
                </div>
              )}
              {listenPortNeedsAdmin && (
                <div className="pb-adv-warn-inline" role="note">
                  <Icon name="circle-alert" size={13} />
                  <span>{t('端口低于 1024 通常需要管理员 / root 权限；推荐使用 5353，避免启动失败。')}</span>
                </div>
              )}
            </>
          )}

          <div className="pb-adv-row">
            <div className="pb-adv-row-text">
              <strong>{t('TUN 劫持 DNS 查询到本配置')}</strong>
              <small>
                {t('开启后，核心会劫持发往 53 端口的 DNS 查询并按上方 DNS 配置解析，避免 DNS 泄漏。开启 TUN 时核心始终会将进入虚拟网卡的 DNS 查询交给本机 DNS 模块（无论本开关是否关闭）；本开关主要控制非 TUN 场景下的 DNS 劫持规则。')}
              </small>
            </div>
            <SwitchControl
              checked={draft.enableDNSHijack}
              onChange={() => update({ enableDNSHijack: !draft.enableDNSHijack })}
              label={t('TUN 劫持 DNS 查询到本配置')}
              disabled={locked}
            />
          </div>
          {!draft.enableDNSHijack && tunOn && (
            <AdvBanner tone="warn" className="pb-adv-inline-banner">
              {t('检测到 TUN 模式已开启。关闭 DNS 劫持可能导致 TUN 下的 DNS 查询未按本配置解析，建议开启 DNS 劫持并保存。')}
            </AdvBanner>
          )}
          <div className="pb-adv-note">
            <Icon name="info" size={14} />
            <span>
              {t('DNS 监听与劫持都只在「启用自定义 DNS 配置」开启时生效。若关闭总开关，TUN 模式下核心会回退到内置的简化 DNS 配置，不再使用上方各项。')}
            </span>
          </div>
        </Section>

        <Section
          icon="hard-drive"
          title={t('DNS 缓存')}
          description={t('控制核心是否缓存解析结果以及缓存条数，减少重复查询、加快常用域名解析。')}
          actions={
            <Badge tone={draft.disableCache ? 'warn' : 'neutral'}>
              {draft.disableCache
                ? t('缓存已禁用')
                : t('缓存 {count} 条', { count: draft.cacheCapacity || '—' })}
            </Badge>
          }
        >
          <div className="pb-adv-row">
            <div className="pb-adv-row-text">
              <strong>{t('禁用 DNS 缓存')}</strong>
              <small>
                {t('开启后核心不缓存解析结果，每次查询都会重新解析。调试 DNS 或排查旧记录问题时可以临时禁用；日常使用建议保持关闭。')}
              </small>
            </div>
            <SwitchControl
              checked={draft.disableCache}
              onChange={() => update({ disableCache: !draft.disableCache })}
              label={t('禁用 DNS 缓存')}
              disabled={locked}
            />
          </div>
          {!draft.disableCache && (
            <div className="pb-adv-form-row pb-adv-form-row-single">
              <Field
                id="pb-adv-cache-capacity"
                label={t('缓存条数')}
                hint="128–4096"
                error={errors.cacheCapacity}
              >
                <input
                  id="pb-adv-cache-capacity"
                  className="pb-adv-input no-drag"
                  type="number"
                  min={128}
                  max={4096}
                  step={1}
                  inputMode="numeric"
                  value={draft.cacheCapacity}
                  onChange={(event) => update({ cacheCapacity: event.target.value })}
                  placeholder="4096"
                  disabled={locked}
                  aria-invalid={!!errors.cacheCapacity || undefined}
                  aria-describedby={errors.cacheCapacity ? 'pb-adv-cache-capacity-error' : undefined}
                />
              </Field>
            </div>
          )}
          <div className="pb-adv-note">
            <Icon name="info" size={14} />
            <span>
              {t('缓存条数越大，可复用的解析记录越多、内存占用也越高；建议保持默认 4096。禁用缓存后每次查询都会重新解析，延迟会略增。')}
            </span>
          </div>
        </Section>
      </div>

      <Section
        icon="radar"
        title={t('DNS 测试')}
        description={t('用当前核心或系统解析器即时查询一个域名，验证 DNS 配置是否生效。测试不会修改任何设置。')}
      >
        <div className="pb-adv-note pb-adv-query-scope">
          <Icon name="info" size={14} />
          <span>
            {t('核心运行时，查询由当前核心按')}
            <strong>{t('已保存')}</strong>
            {t('的 DNS 配置执行；未连接时引擎会回退到本机系统 DNS 解析器，并在结果中标注「系统 DNS」。')}
            {dirty && <em>{t('当前有未保存的修改，测试仍使用上次保存的配置；保存后再查询更准确。')}</em>}
          </span>
        </div>

        <form
          className="pb-adv-query-form"
          onSubmit={(event) => {
            event.preventDefault()
            void runQuery()
          }}
        >
          <div className="pb-adv-query-field">
            <label className="pb-adv-mini-label" htmlFor="pb-adv-query-name">
              {t('要查询的域名')}
            </label>
            <input
              id="pb-adv-query-name"
              className="pb-adv-input no-drag"
              type="text"
              value={queryName}
              onChange={(event) => setQueryName(event.target.value)}
              placeholder="example.com"
              autoComplete="off"
              spellCheck={false}
              aria-label={t('DNS 查询域名')}
              aria-invalid={!!queryNameError || undefined}
              aria-describedby={queryNameError ? 'pb-adv-query-name-error' : undefined}
            />
            {queryNameError && (
              <span className="pb-adv-field-error" id="pb-adv-query-name-error" role="alert">
                <Icon name="circle-alert" size={12} />
                {queryNameError}
              </span>
            )}
          </div>
          <div className="pb-adv-query-type">
            <label className="pb-adv-mini-label" htmlFor="pb-adv-query-type">
              {t('记录类型')}
            </label>
            <AdvSelect
              id="pb-adv-query-type"
              value={queryType}
              onChange={(value) => setQueryType(value as 'A' | 'AAAA' | 'CNAME' | 'TXT')}
              disabled={querying}
              ariaLabel={t('DNS 查询记录类型')}
            >
              {QUERY_TYPES.map((item) => (
                <option key={item.value} value={item.value}>
                  {t(item.label)}
                </option>
              ))}
            </AdvSelect>
          </div>
          <div className="pb-adv-query-actions">
            <button
              type="submit"
              className="pb-btn pb-btn-primary no-drag"
              disabled={!canQuery}
              aria-busy={querying || undefined}
            >
              {querying ? (
                <span className="pb-adv-spinner pb-adv-spinner-sm" aria-hidden="true" />
              ) : (
                <Icon name="radar" size={15} />
              )}
              {querying ? t('查询中…') : t('查询')}
            </button>
          </div>
        </form>

        {queryError && (
          <AdvBanner tone="error" title={t('查询失败')} className="pb-adv-query-error-banner">
            <p>{translateAdvancedError(t, queryError)}</p>
            <p className="pb-adv-banner-sub">
              {t('核心运行中时由核心 DNS 解析，未连接时回退到系统解析器。请检查本机引擎与代理连接状态后重试。')}
            </p>
          </AdvBanner>
        )}

        {queryResult && (
          <div className={cn('pb-adv-query-result', queryError && 'is-stale')}>
            <div className="pb-adv-query-result-head">
              <span className="pb-adv-query-domain">
                <Icon name="globe" size={14} />
                {queryResult.name || cleanQueryName || '—'}
              </span>
              <Badge tone="neutral">{queryResult.type || queryType}</Badge>
              <Badge tone={queryResult.source === 'core' ? 'accent' : 'warn'} dot>
                {queryResult.source === 'core' ? t('本机核心 DNS') : t('系统 DNS')}
              </Badge>
              <span className="pb-adv-query-elapsed">
                {t('耗时 {ms} ms', { ms: Math.max(0, Math.round(Number(queryResult.elapsedMs) || 0)) })}
              </span>
              {queryError && <Badge tone="warn">{t('上次结果')}</Badge>}
              <button
                type="button"
                className="pb-adv-text-btn no-drag"
                onClick={clearQuery}
                title={t('清除当前查询结果')}
              >
                {t('清除结果')}
              </button>
            </div>

            <DnsTrace raw={queryResult.raw} system={queryResult.source==='system'}/>
            {queryResult.error ? (
              <div className="pb-adv-query-failed" role="alert">
                <Icon name="circle-alert" size={14} />
                <span>{t('查询失败：{message}', { message: translateAdvancedError(t, queryResult.error) })}</span>
              </div>
            ) : Array.isArray(queryResult.answers) && queryResult.answers.length > 0 ? (
              <>
                <ul className="pb-adv-answer-list" aria-label={t('DNS 解析结果')}>
                  {queryResult.answers.map((answer, index) => (
                    <li key={`${index}-${answer}`}>
                      <code>{answer}</code>
                    </li>
                  ))}
                </ul>
                <div className="pb-adv-query-foot">
                  <span>
                    {t('共 {count} 条记录{source}。', {
                      count: queryResult.answers.length,
                      source:
                        queryResult.source === 'core'
                          ? t(' · 由运行中的核心按已保存的 DNS 配置解析')
                          : t(' · 代理未连接，由本机系统解析器返回'),
                    })}
                  </span>
                </div>
              </>
            ) : (
              <div className="pb-adv-query-empty">
                <Icon name="info" size={14} />
                <span>
                  {t('无解析结果 — 该域名没有 {type} 记录，或上游未返回答案。{fallback}', {
                    type: queryResult.type || queryType,
                    fallback:
                      queryResult.source !== 'core'
                        ? t(' 当前为系统 DNS 回退结果，连接代理后再测试可验证核心 DNS。')
                        : '',
                  })}
                </span>
              </div>
            )}
          </div>
        )}

        {!queryResult && !queryError && !querying && (
          <div className="pb-adv-query-placeholder">
            <Icon name="radar" size={15} />
            <span>{t('输入域名并选择记录类型，点击「查询」验证本机 DNS；测试结果会显示解析来源与耗时。')}</span>
          </div>
        )}
        {querying && (
          <div className="pb-adv-query-loading" role="status" aria-live="polite">
            <span className="pb-adv-spinner" aria-hidden="true" />
            <span>
              {t('正在通过 {name} 查询 {type} 记录…', {
                name: cleanQueryName || t('域名'),
                type: queryType,
              })}
            </span>
          </div>
        )}
      </Section>

      {saveError && (
        <AdvBanner tone="error" title={t('DNS 设置尚未保存')} className="pb-adv-save-error">
          <p>{translateAdvancedError(t, saveError)}</p>
          <p className="pb-adv-banner-sub">{t('修改仍保留在页面中，请修正后重试；如问题持续，查看设置页的本机引擎诊断信息。')}</p>
        </AdvBanner>
      )}

      <div className="pb-adv-savebar" role="group" aria-label={t('DNS 设置操作')}>
        <div className="pb-adv-savebar-info">
          {errorCount > 0 ? (
            <span className="pb-adv-savebar-msg is-error">
              <Icon name="circle-alert" size={13} />
              {t('有 {count} 项待修正', { count: errorCount })}
            </span>
          ) : dirty ? (
            <span className="pb-adv-savebar-msg is-dirty">
              <i aria-hidden="true" />
              {t('有未保存的修改')}
            </span>
          ) : savedAt ? (
            <span className="pb-adv-savebar-msg is-saved">
              <Icon name="circle-check" size={13} />
              {t('已保存并生效 · {time}', { time: formatClock(savedAt) })}
            </span>
          ) : (
            <span className="pb-adv-savebar-msg">
              <Icon name="info" size={13} />
              {t('修改会写入本机配置；连接中保存会自动重载核心')}
            </span>
          )}
          <span className="pb-adv-savebar-hint">
            {errorCount > 0
              ? t('请修正标红字段后再保存；未保存的修改不会影响当前 DNS。')
              : t('保存后写入本机引擎；若核心正在运行，会短暂重启以应用 DNS 设置。')}
          </span>
        </div>
        <div className="pb-adv-savebar-actions no-drag">
          <ActionButton
            icon="rotate-ccw"
            onClick={() => setResetOpen(true)}
            disabled={saving || resetting || !loaded}
            title={t('恢复为内置默认 DNS 配置')}
          >
            {resetting ? t('恢复中…') : t('恢复默认')}
          </ActionButton>
          <ActionButton
            icon={saving ? 'refresh-cw' : 'check'}
            variant="primary"
            onClick={() => void save()}
            disabled={saveDisabled}
            title={saveTitle}
          >
            {saving ? t('保存中…') : t('保存 DNS 设置')}
          </ActionButton>
        </div>
      </div>

      {resetOpen && (
        <ConfirmDialog
          title={t('恢复 DNS 默认设置？')}
          subtitle={t('直连使用阿里 DNS 与 DNSPod，代理使用 Cloudflare 与 Google。两组使用 DoH 443，缓存 4096 条。')}
          confirmLabel={t('恢复默认')}
          icon="rotate-ccw"
          danger
          busy={resetting}
          onClose={() => {
            if (!resetting) setResetOpen(false)
          }}
          onConfirm={() => void resetDefaults()}
        >
          <p>
            {t('将重置代理 DNS、直连 DNS、解析策略、FakeIP、DNS 监听与劫持、DNS 缓存等全部 DNS 选项为内置默认值。')}
          </p>
          <p>
            {t('当前未保存的修改会丢失；')}
            <strong>{t('若代理正在运行，核心会自动重载')}</strong>
            {t('，连接可能短暂中断。节点、规则、代理端口等其它设置不受影响。')}
          </p>
        </ConfirmDialog>
      )}
    </div>
  )
}

function DnsTrace({raw,system}:{raw:unknown;system:boolean}){
 const { t } = useI18n('advanced')
 if(system)return <p>{t('本机系统解析器 · 无核心规则、缓存和出站信息。')}</p>
 const r=(raw||{}) as {Status?:number;DNSServer?:{tag:string;type:string};Cached?:boolean;MatchedRule?:{description:string;index:number};Outbound?:{name:string;type:string};Answer?:{TTL:number}[]}
 const ttls=r.Answer?.map(a=>a.TTL).filter(Number.isFinite)??[]
 const rule = r.MatchedRule ? `#${r.MatchedRule.index} ${t(r.MatchedRule.description)}` : t('未返回')
 const server = r.DNSServer ? `${r.DNSServer.tag} · ${r.DNSServer.type}` : t('未返回')
 const outbound = r.Outbound?.name || r.Outbound?.type || t('未返回')
 const cache = r.Cached === true ? t('命中') : r.Cached === false ? t('未命中') : t('未知')
 const ttl = ttls.length ? t('{seconds} 秒', { seconds: Math.min(...ttls) }) : '—'
 return <div style={{lineHeight:1.85,overflowWrap:'anywhere',padding:'8px 0'}}>
  <div>{t('规则 {rule} → DNS {server} → 出站 {outbound}', { rule, server, outbound })}</div>
  <div>{t('响应码 {status} · 缓存 {cache} · 最小 TTL {ttl}', { status: r.Status ?? '—', cache, ttl })}</div>
 </div>
}
