import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Icon } from '../../art'
import { Badge } from '../Page'
import { api } from '../../lib/api'
import { cn } from '../../lib/format'
import { useI18n, type TFunction } from '../../i18n'
import type {
  ToolsLocation,
  ToolsMeta,
  ToolsPingProbe,
  ToolsPingResult,
  ToolsPingType,
  ToolsPortScanResult,
} from '../../lib/types'
import { TechStage, type TechStageTone } from './TechStage'
import {
  CopyButton,
  DEFAULT_COMMON_PORTS,
  ToolsError,
  ToolsField,
  ToolsIdle,
  ToolsNote,
  ToolsSpinner,
  formatElapsed,
  formatMs,
  joinPorts,
  parsePortsInput,
  validPort,
} from './shared'
import '../../styles/tools-tech.css'
import '../../styles/tools-tech-probes.css'
import '../../styles/i18n-tools-probes.css'

/* ════════════════════════════════════════════════════════════════════════
   网络工具 · 探针三页（IP 查询 / Ping 测试 / 端口扫描）
   NOC Instrument Deck：每个标签页 = TechStage 实时仪器 + 对称工作卡。
   ════════════════════════════════════════════════════════════════════════ */

function StagePill({
  tone = 'quiet',
  children,
}: {
  tone?: 'quiet' | 'good' | 'warn' | 'bad'
  children: ReactNode
}) {
  return (
    <span className={cn('pb-tools-stage-pill', tone !== 'quiet' && `is-${tone}`, tone === 'quiet' && 'is-quiet')}>
      <i aria-hidden="true" />
      {children}
    </span>
  )
}

function ProbeCardHead({
  icon,
  eyebrow,
  title,
  desc,
  aside,
}: {
  icon: string
  eyebrow: string
  title: ReactNode
  desc?: ReactNode
  aside?: ReactNode
}) {
  return (
    <div className="pb-probe-card-head">
      <div className="pb-probe-card-title">
        <span className="pb-probe-card-mark" aria-hidden="true">
          <Icon name={icon} size={17} />
        </span>
        <div className="pb-probe-card-copy">
          <span className="pb-tools-tech-eyebrow">
            <i aria-hidden="true" />
            {eyebrow}
          </span>
          <h3>{title}</h3>
          {desc ? <p>{desc}</p> : null}
        </div>
      </div>
      {aside ? <div className="pb-probe-card-aside">{aside}</div> : null}
    </div>
  )
}

/**
 * Keep the raw error source in state and localise it at render time so client
 * validation messages and backend errors follow live language switches. The
 * API layer may already have localised `err.message`; the raw payload is kept
 * on `detail` and is preferred so switching languages can undo it.
 */
function probeErrorSource(err: unknown, fallback: string): string {
  if (err && typeof err === 'object') {
    const detail = (err as { detail?: unknown }).detail
    if (detail && typeof detail === 'object') {
      const record = detail as Record<string, unknown>
      if (typeof record.error === 'string' && record.error.trim()) return record.error
      if (typeof record.message === 'string' && record.message.trim()) return record.message
    }
    const message = (err as { message?: unknown }).message
    if (typeof message === 'string' && message.trim()) return message
  }
  if (typeof err === 'string' && err.trim()) return err
  return fallback
}

/** `{n} hosts · {n} ports` summary used by the port scan header/readout. */
function hostPortSummary(hostCount: number, portCount: number, t: TFunction): string {
  return `${t('{n} 个主机', { n: hostCount })} · ${t('{n} 个端口', { n: portCount })}`
}

/* ════════════════════════════════════════════════════════════════════════
   IP 查询
   ════════════════════════════════════════════════════════════════════════ */

type IpLoading = { kind: 'my' | 'lookup'; target?: string }

function locationLine(result: ToolsLocation, t: TFunction): string {
  const direct = (result.location || '').trim()
  if (direct) return direct
  const parts = [result.country, result.province, result.city].map((item) => (item || '').trim()).filter(Boolean)
  return parts.length ? parts.join(' · ') : t('未知位置')
}

const IP_EXAMPLES = ['8.8.8.8', '1.1.1.1', '223.5.5.5']

/** Wireframe globe + sweep ring readout for the IP intelligence stage. */
function IpGlobe({
  state,
  country,
  city,
  viaProxy,
}: {
  state: 'idle' | 'loading' | 'done' | 'error'
  country: string
  city: string
  viaProxy: boolean | null
}) {
  const { t } = useI18n('tools-probes')
  const done = state === 'done'
  return (
    <div
      className={cn(
        'pb-ip-globe',
        done && 'is-active',
        state === 'loading' && 'is-scanning',
        state === 'error' && 'is-error',
      )}
      aria-hidden="true"
    >
      <div className="pb-ip-globe-head">
        <span className="pb-tools-stage-kicker-label">
          <i />
          GEO TRACE
        </span>
        <span className="pb-ip-globe-mode">
          {state === 'loading' ? 'SCANNING' : done ? 'LOCKED' : state === 'error' ? 'NO SIGNAL' : 'STANDBY'}
        </span>
      </div>
      <div className="pb-ip-globe-stage">
        <svg className="pb-ip-globe-svg" viewBox="0 0 220 220" focusable="false">
          <defs>
            <radialGradient id="pb-ip-sphere" cx="38%" cy="30%" r="78%">
              <stop offset="0%" stopColor="#bde9ff" stopOpacity="0.3" />
              <stop offset="55%" stopColor="#4b9bff" stopOpacity="0.12" />
              <stop offset="100%" stopColor="#0b1e46" stopOpacity="0.05" />
            </radialGradient>
            <linearGradient id="pb-ip-sweep" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="var(--tt-accent)" stopOpacity="0.48" />
              <stop offset="100%" stopColor="var(--tt-accent)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <g className="pb-ip-globe-orbit">
            <circle cx="110" cy="110" r="103" className="pb-ip-orbit-ring" />
            <circle cx="110" cy="110" r="103" className="pb-ip-orbit-tick" />
          </g>
          <circle cx="110" cy="110" r="86" className="pb-ip-fixed-ring" />
          <circle cx="110" cy="110" r="74" className="pb-ip-fixed-ring is-dashed" />
          <g className="pb-ip-cross">
            <path d="M110 8v12M110 200v12M8 110h12M200 110h12" />
          </g>
          <g className="pb-ip-compass">
            <text x="110" y="18">N</text>
            <text x="207" y="113">E</text>
            <text x="110" y="210">S</text>
            <text x="13" y="113">W</text>
          </g>
          <g className="pb-ip-globe-body">
            <circle cx="110" cy="110" r="56" className="pb-ip-sphere" />
            <ellipse cx="110" cy="110" rx="56" ry="20" className="pb-ip-gridline" />
            <ellipse cx="110" cy="110" rx="56" ry="38" className="pb-ip-gridline" />
            <ellipse cx="110" cy="110" rx="56" ry="52" className="pb-ip-gridline is-faint" />
            <ellipse cx="110" cy="110" rx="22" ry="56" className="pb-ip-gridline" />
            <ellipse cx="110" cy="110" rx="42" ry="56" className="pb-ip-gridline" />
            <line x1="54" y1="110" x2="166" y2="110" className="pb-ip-gridline is-axis" />
            <line x1="110" y1="54" x2="110" y2="166" className="pb-ip-gridline is-axis is-faint" />
          </g>
          <g className="pb-ip-globe-sweep">
            <path d="M110 110 L110 24 A86 86 0 0 1 171 48 Z" fill="url(#pb-ip-sweep)" />
            <line x1="110" y1="110" x2="110" y2="24" className="pb-ip-sweep-edge" />
          </g>
          <g className={cn('pb-ip-globe-marker', done && 'is-live')}>
            <circle cx="146" cy="84" r="17" className="pb-ip-marker-halo" />
            <circle cx="146" cy="84" r="8" className="pb-ip-marker-ring" />
            <circle cx="146" cy="84" r="3.6" className="pb-ip-marker-core" />
          </g>
        </svg>
        <span className="pb-ip-globe-tag">{done ? country || t('未知位置') : state === 'loading' ? t('定位中…') : '—'}</span>
        <span className="pb-ip-globe-scanline" />
      </div>
      <div className="pb-ip-globe-foot">
        <div className="pb-ip-globe-cell">
          <small>{t('归属区域')}</small>
          <strong>{done ? city || country || '—' : state === 'loading' ? t('解析中') : '—'}</strong>
        </div>
        <div className="pb-ip-globe-cell">
          <small>{t('出口属性')}</small>
          <strong>{done ? (viaProxy ? t('代理出口') : t('本机直连')) : state === 'loading' ? t('解析中') : '—'}</strong>
        </div>
      </div>
    </div>
  )
}

export function IpLookupTab({
  active,
  connected = false,
  directMode = false,
}: {
  active: boolean
  connected?: boolean
  directMode?: boolean
}) {
  const { t } = useI18n('tools-probes')
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState<IpLoading | null>(null)
  const [result, setResult] = useState<ToolsLocation | null>(null)
  const [error, setError] = useState<string | null>(null)
  const autoRan = useRef(false)
  const requestSeq = useRef(0)

  const loadMyIp = useCallback(async () => {
    const seq = ++requestSeq.current
    setLoading({ kind: 'my' })
    setError(null)
    setResult(null)
    try {
      const data = await api.toolsMyIp()
      if (seq !== requestSeq.current) return
      setResult(data)
    } catch (err) {
      if (seq !== requestSeq.current) return
      setError(probeErrorSource(err, '查询当前出口失败，请稍后重试。'))
    } finally {
      if (seq === requestSeq.current) setLoading(null)
    }
  }, [])

  const lookup = useCallback(async (raw: string) => {
    const target = raw.trim()
    if (!target) {
      await loadMyIp()
      return
    }
    const seq = ++requestSeq.current
    setLoading({ kind: 'lookup', target })
    setError(null)
    setResult(null)
    try {
      const data = await api.toolsLookupIp(target)
      if (seq !== requestSeq.current) return
      setResult(data)
    } catch (err) {
      if (seq !== requestSeq.current) return
      setError(probeErrorSource(err, 'IP 查询失败，请检查地址格式后重试。'))
    } finally {
      if (seq === requestSeq.current) setLoading(null)
    }
  }, [loadMyIp])

  // First time the tab is opened, resolve the current exit IP automatically.
  useEffect(() => {
    if (!active || autoRan.current) return
    autoRan.current = true
    void loadMyIp()
  }, [active, loadMyIp])

  const busy = loading !== null
  const errorMsg = error ? t(error) : null

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    void lookup(input)
  }

  const resultState: 'idle' | 'loading' | 'done' | 'error' = loading
    ? 'loading'
    : result
      ? 'done'
      : error
        ? 'error'
        : 'idle'
  const heroTone: TechStageTone = loading
    ? 'amber'
    : error
      ? 'red'
      : result
        ? result.via_proxy
          ? 'violet'
          : 'cyan'
        : 'cyan'

  const heroIp = result?.ip || (loading?.kind === 'lookup' ? loading.target || '' : '')
  const heroLocation = result ? locationLine(result, t) : ''
  const statusLabel = loading
    ? t('查询中')
    : result
      ? t('已解析')
      : error
        ? t('查询失败')
        : t('待查询')
  const statusTone = loading ? 'warn' : result ? 'good' : error ? 'bad' : 'quiet'

  const kvItems = result
    ? [
        { label: t('国家 / 地区'), value: result.country || '—', icon: 'globe-2' },
        { label: t('省 / 州'), value: result.province || '—', icon: 'map-pin' },
        { label: t('城市'), value: result.city || '—', icon: 'map-pin' },
        { label: t('区县'), value: result.district || '—', icon: 'layers' },
        { label: t('运营商 / ISP'), value: result.isp || '—', icon: 'server' },
        {
          label: t('IP 归属'),
          value: result.is_china_ip ? t('中国大陆 IP') : t('非中国大陆 IP'),
          icon: 'shield-check',
        },
      ]
    : []

  return (
    <div className="pb-tools-tab pb-tools-tab-iplookup pb-probe-tab">
      <TechStage
        icon="map-pin"
        kicker="IP INTELLIGENCE"
        title={t('IP 归属情报')}
        description={
          directMode
            ? t('读取本机网络的公网出口与任意 IP 的地理归属、运营商与出口属性；直连模式下当前出口与任意 IP 查询均从本机直连发起。')
            : t('读取当前网络出口或任意 IP 的地理归属、运营商与出口属性；当前出口经节点解析，任意 IP 查询始终从本机直连发起。')
        }
        tone={heroTone}
        badges={
          <>
            <StagePill tone={statusTone}>{statusLabel}</StagePill>
            <StagePill tone="quiet">{connected && !directMode ? t('经当前代理') : t('本机直连')}</StagePill>
            <StagePill tone="quiet">IPv4 · IPv6</StagePill>
          </>
        }
      >
        <div className="pb-ip-hero-copy">
          <span className="pb-tools-stage-kicker-label">
            <i aria-hidden="true" />
            {loading ? t('解析中') : result ? t('当前读数') : t('实时读数')}
          </span>
          <strong className={cn('pb-tools-ip-address', !heroIp && 'is-placeholder', heroIp.length > 20 && 'is-long')}>
            {heroIp || '— — —'}
          </strong>
          <div className="pb-ip-hero-loc">
            <span className="pb-ip-hero-loc-item">
              <Icon name="map-pin" size={14} />
              <span>
                {result
                  ? heroLocation
                  : loading
                    ? t('正在解析当前出口的地理位置…')
                    : error
                      ? t('未获取到归属信息，请检查输入后重试')
                      : t('等待查询当前出口')}
              </span>
            </span>
            {result?.isp ? (
              <span className="pb-ip-hero-loc-item is-isp">
                <Icon name="server" size={13} />
                <span>{result.isp}</span>
              </span>
            ) : null}
          </div>
          <div className="pb-ip-hero-tags">
            {result ? (
              <>
                <span className="pb-tools-stage-tag">
                  <Icon name="globe-2" size={11} />
                  {result.is_china_ip ? t('中国大陆 IP') : t('境外 IP')}
                </span>
                <span className="pb-tools-stage-tag">
                  <Icon name={result.via_proxy ? 'route' : 'wifi'} size={11} />
                  {result.via_proxy ? t('代理出口') : t('本机直连出口')}
                </span>
                {result.city ? (
                  <span className="pb-tools-stage-tag">
                    <Icon name="compass" size={11} />
                    {result.city}
                  </span>
                ) : null}
              </>
            ) : loading ? (
              <span className="pb-tools-stage-tag">
                <ToolsSpinner small />
                {loading.kind === 'my'
                  ? t('正在读取当前出口')
                  : t('正在解析 {target}', { target: loading.target || '' })}
              </span>
            ) : error ? (
              <span className="pb-tools-stage-tag">
                <Icon name="circle-alert" size={11} />
                {t('查询失败 · 可修正后重试')}
              </span>
            ) : (
              <span className="pb-tools-stage-tag">
                <Icon name="circle-dot" size={11} />
                {t('等待查询 · 自动读取当前出口')}
              </span>
            )}
            <span className="pb-tools-stage-tag">
              <Icon name="shield-check" size={11} />
              {t('归属查询不经代理')}
            </span>
          </div>
        </div>
        <IpGlobe
          state={resultState}
          country={result?.country || ''}
          city={result?.city || ''}
          viaProxy={result ? Boolean(result.via_proxy) : null}
        />
      </TechStage>

      {/* ── 查询卡 ─────────────────────────────────────────────────────── */}
      <section className="pb-card pb-probe-card pb-tools-form-card pb-tools-tech-panel pb-ip-query-card">
        <ProbeCardHead
          icon="search"
          eyebrow="QUERY CONSOLE"
          title={t('查询控制台')}
          desc={t('输入任意 IPv4 / IPv6 地址解析归属，或一键读取当前网络出口。')}
          aside={
            <Badge tone="accent" dot>
              {t('支持 IPv4 / IPv6')}
            </Badge>
          }
        />
        <form className="pb-ip-form" onSubmit={onSubmit} noValidate>
          <label className="pb-tools-sr-only" htmlFor="pb-tools-ip-input">
            {t('要查询的 IP 地址')}
          </label>
          <div className="pb-ip-search">
            <Icon name="search" size={16} />
            <input
              id="pb-tools-ip-input"
              className="pb-tools-input pb-tools-ip-input"
              type="text"
              inputMode="text"
              autoComplete="off"
              spellCheck={false}
              placeholder={t('输入 IP，例如 8.8.8.8；留空查询当前出口')}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              disabled={busy}
              aria-label={t('要查询的 IP 地址')}
            />
            {input && !busy ? (
              <button
                type="button"
                className="pb-tools-input-clear"
                aria-label={t('清空 IP 输入')}
                onClick={() => setInput('')}
              >
                <Icon name="x" size={14} />
              </button>
            ) : null}
          </div>
          <div className="pb-ip-actions">
            <button
              id="pb-tools-ip-query"
              type="submit"
              className="pb-btn pb-btn-primary pb-tools-btn"
              disabled={busy}
              aria-busy={busy}
            >
              {busy && loading?.kind === 'lookup' ? <ToolsSpinner small /> : <Icon name="search" size={15} />}
              {t('查询')}
            </button>
            <button
              id="pb-tools-ip-my"
              type="button"
              className="pb-btn pb-btn-ghost pb-tools-btn pb-ip-my-btn"
              disabled={busy}
              onClick={() => void loadMyIp()}
            >
              {busy && loading?.kind === 'my' ? <ToolsSpinner small /> : <Icon name="radar" size={15} />}
              {t('查询当前出口')}
            </button>
          </div>
        </form>
        <div className="pb-ip-query-foot">
          <ToolsNote icon="info" className="pb-ip-query-note">
            {directMode
              ? t('核心运行在直连模式：「查询当前出口」直接使用本机公网出口，不经过当前节点；查询任意 IP 的归属信息也从本机直连发起。')
              : t('已连接时「查询当前出口」走当前节点，未连接时为本机公网出口；查询任意 IP 的归属信息始终从本机直连发起。')}
          </ToolsNote>
          <div className="pb-ip-examples" role="group" aria-label={t('IP 示例')}>
            <span className="pb-ip-examples-label">{t('示例')}</span>
            {IP_EXAMPLES.map((ip) => (
              <button
                key={ip}
                type="button"
                className="pb-ip-example"
                disabled={busy}
                onClick={() => setInput(ip)}
              >
                {ip}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* ── 归属详情卡 ─────────────────────────────────────────────────── */}
      <section
        id="pb-tools-ip-result"
        className="pb-card pb-probe-card pb-tools-result pb-tools-ip-result pb-tools-tech-panel"
        aria-live="polite"
        data-ip-result={resultState}
        data-via-proxy={result ? String(Boolean(result.via_proxy)) : undefined}
      >
        <ProbeCardHead
          icon="layers"
          eyebrow="ATTRIBUTION"
          title={t('归属详情')}
          desc={
            result
              ? `${result.ip || '—'} · ${locationLine(result, t)}`
              : loading
                ? t('正在解析归属与运营商信息…')
                : error
                  ? t('本次查询未返回归属信息')
                  : t('查询结果的国家、地区、运营商与归属属性会展示在这里。')
          }
          aside={
            result ? (
              <>
                <Badge tone={result.is_china_ip ? 'accent' : 'neutral'} dot>
                  {result.is_china_ip ? t('中国大陆 IP') : t('境外 IP')}
                </Badge>
                <Badge tone={result.via_proxy ? 'accent' : 'neutral'} dot>
                  {result.via_proxy ? t('代理出口') : t('本机直连出口')}
                </Badge>
                <CopyButton text={result.ip || ''} label={t('复制 IP')} />
              </>
            ) : loading ? (
              <Badge tone="warn" dot>
                {t('解析中')}
              </Badge>
            ) : error ? (
              <Badge tone="bad" dot>
                {t('查询失败')}
              </Badge>
            ) : (
              <Badge tone="neutral" dot>
                {t('等待查询')}
              </Badge>
            )
          }
        />

        <div className="pb-ip-result-body" data-state={resultState}>
          {loading ? (
            <div className="pb-ip-skeleton" role="status" aria-live="polite" aria-label={t('正在解析归属信息')}>
              <span className="pb-ip-skeleton-scan" aria-hidden="true" />
              {Array.from({ length: 6 }).map((_, index) => (
                <span key={index} className="pb-ip-skeleton-tile" style={{ animationDelay: `${index * 80}ms` }} />
              ))}
            </div>
          ) : null}

          {error && !loading ? (
            <ToolsError
              message={errorMsg || ''}
              hint={t('请检查 IP 地址格式后重试；当前出口查询依赖本机 P-BOX 引擎。')}
            />
          ) : null}

          {result && !loading && !error ? (
            <>
              <div className="pb-ip-kv-grid">
                {kvItems.map((item, index) => (
                  <div key={item.label} className={cn('pb-probe-kv', index === 4 && 'is-isp')} data-kv={index}>
                    <small>
                      <span className="pb-probe-kv-index">0{index + 1}</span>
                      <span>{item.label}</span>
                      <Icon name={item.icon} size={11} />
                    </small>
                    <span className="pb-probe-kv-value">{item.value}</span>
                  </div>
                ))}
              </div>
              <div className="pb-ip-result-foot">
                <span className="pb-ip-result-foot-item">
                  <Icon name="shield-check" size={13} />
                  {t('归属信息仅保存在当前页面内存，不上传服务器。')}
                </span>
                <span className="pb-ip-result-foot-item">
                  <Icon name="clock-3" size={13} />
                  {t('出口路径：{path}', {
                    path: result.via_proxy ? t('经当前 P-BOX 节点') : t('本机直连'),
                  })}
                </span>
              </div>
            </>
          ) : null}

          {!loading && !error && !result ? (
            <div className="pb-probe-empty pb-ip-empty">
              <span className="pb-probe-empty-art" aria-hidden="true">
                <svg viewBox="0 0 84 44" className="pb-empty-wave" focusable="false">
                  <path d="M2 24h16l5-13 7 25 6-19 4 7h14" />
                  <circle cx="70" cy="24" r="3" />
                </svg>
              </span>
              <div className="pb-probe-empty-copy">
                <strong>{t('等待查询')}</strong>
                <small>{t('输入一个 IP 地址并点击「查询」，或直接查询当前网络出口。')}</small>
              </div>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  )
}

/* ════════════════════════════════════════════════════════════════════════
   Ping 测试
   ════════════════════════════════════════════════════════════════════════ */

const PING_TYPES: { value: ToolsPingType; label: string; hint: string }[] = [
  { value: 'tcp', label: 'TCP', hint: 'TCP 连接探测，适合检测端口可达性与连接耗时' },
  { value: 'icmp', label: 'ICMP', hint: '系统 ICMP Echo，部分系统或网络可能限制 ICMP' },
  { value: 'http', label: 'HTTP', hint: 'HTTP(S) 请求探测，默认使用 HTTPS 443 端口' },
]

const PROBE_STATUS: Record<string, { label: string; tone: 'good' | 'warn' | 'bad' }> = {
  success: { label: '成功', tone: 'good' },
  timeout: { label: '超时', tone: 'warn' },
  error: { label: '失败', tone: 'bad' },
}

function percentText(value: number): string {
  const n = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0
  return `${Number(n.toFixed(1))}%`
}

function niceCeil(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 5
  if (value <= 5) return 5
  const pow = 10 ** Math.floor(Math.log10(value))
  const n = value / pow
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10
  return step * pow
}

/** RTT waveform generated from result.probes (or a quiet baseline when idle). */
function PingWave({ probes, running }: { probes: ToolsPingProbe[]; running: boolean }) {
  const { t } = useI18n('tools-probes')
  const W = 320
  const H = 132
  const left = 28
  const right = 10
  const top = 14
  const bottom = 22
  const plotW = W - left - right
  const plotH = H - top - bottom
  const baseY = top + plotH

  const times = probes.map((probe) =>
    probe.status === 'success' && probe.time !== null && probe.time !== undefined && Number.isFinite(Number(probe.time))
      ? Number(probe.time)
      : null,
  )
  const maxTime = Math.max(1, ...times.filter((value): value is number => value !== null))
  const scaleMax = niceCeil(maxTime)
  const xs = probes.map((_, index) =>
    probes.length <= 1 ? left + plotW / 2 : left + (index / (probes.length - 1)) * plotW,
  )
  const ys = times.map((value) =>
    value === null ? null : baseY - Math.max(0.04, Math.min(1, value / scaleMax)) * plotH,
  )

  const runs: string[] = []
  let current: string[] = []
  probes.forEach((_, index) => {
    const y = ys[index]
    if (y !== null && y !== undefined) {
      const command = current.length === 0 ? 'M' : 'L'
      current.push(`${command} ${xs[index].toFixed(1)} ${y.toFixed(1)}`)
    } else if (current.length) {
      runs.push(current.join(' '))
      current = []
    }
  })
  if (current.length) runs.push(current.join(' '))

  const successCount = times.filter((value) => value !== null).length
  const summary =
    probes.length === 0
      ? t('响应波形：等待探测')
      : `${t('响应波形：共 {n} 次探测', { n: probes.length })} · ${t('成功 {n} 次', { n: successCount })} · ${t('最高 {max} ms', { max: maxTime })}`

  return (
    <div className={cn('pb-ping-scope', running && 'is-running', probes.length === 0 && 'is-idle')}>
      <div className="pb-ping-scope-head">
        <span className="pb-tools-stage-kicker-label">
          <i />
          RTT WAVE
        </span>
        <span className="pb-ping-scope-legend" aria-hidden="true">
          <span>
            <i className="is-ok" />
            {t('成功')}
          </span>
          <span>
            <i className="is-timeout" />
            {t('超时')}
          </span>
          <span>
            <i className="is-error" />
            {t('失败')}
          </span>
        </span>
      </div>
      <div className="pb-ping-scope-canvas">
        <svg
          className="pb-ping-wave-svg"
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label={summary}
        >
          <defs>
            <linearGradient id="pb-ping-bar" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--tt-accent)" stopOpacity="0.42" />
              <stop offset="100%" stopColor="var(--tt-accent)" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          {[0, 0.5, 1].map((t) => (
            <line
              key={`grid-${t}`}
              x1={left}
              x2={W - right}
              y1={top + t * plotH}
              y2={top + t * plotH}
              className={cn('pb-wave-grid', t === 1 && 'is-base')}
            />
          ))}
          <text x={left - 7} y={top + 3} textAnchor="end" className="pb-wave-axis">
            {scaleMax}
          </text>
          <text x={left - 7} y={top + plotH / 2 + 3} textAnchor="end" className="pb-wave-axis">
            {Number((scaleMax / 2).toFixed(1))}
          </text>
          <text x={left - 7} y={baseY + 3} textAnchor="end" className="pb-wave-axis">
            0
          </text>
          <text x={W - right} y={top - 3} textAnchor="end" className="pb-wave-unit">
            RTT ms
          </text>

          {probes.length === 0 ? (
            <>
              <line
                x1={left}
                x2={W - right}
                y1={baseY}
                y2={baseY}
                className={cn('pb-wave-baseline', running && 'is-running')}
              />
              {running ? (
                <line x1={left} x2={left + 40} y1={baseY} y2={baseY} className="pb-wave-scanner" />
              ) : (
                <g className="pb-wave-idle-dots" aria-hidden="true">
                  {[0.22, 0.5, 0.78].map((ratio, index) => (
                    <circle
                      key={ratio}
                      cx={left + ratio * plotW}
                      cy={baseY}
                      r="2.6"
                      style={{ animationDelay: `${index * 220}ms` }}
                    />
                  ))}
                </g>
              )}
            </>
          ) : (
            <>
              {times.map((value, index) => {
                const y = ys[index]
                if (value === null || y === null || y === undefined) return null
                return (
                  <rect
                    key={`bar-${index}`}
                    x={xs[index] - 6}
                    y={y}
                    width={12}
                    height={Math.max(1, baseY - y)}
                    rx={3}
                    className="pb-wave-bar"
                  />
                )
              })}
              {runs.map((path, index) => (
                <path key={`line-${index}`} d={path} className="pb-wave-line" />
              ))}
              {probes.map((probe, index) => {
                const y = ys[index]
                const pointY = y === null || y === undefined ? baseY : y
                return (
                  <g
                    key={`pt-${probe.seq}-${index}`}
                    className={cn('pb-wave-point', `is-${probe.status}`)}
                    data-wave-seq={probe.seq}
                    data-wave-status={probe.status}
                  >
                    <circle cx={xs[index]} cy={pointY} r={11} className="pb-wave-halo" />
                    {probe.status === 'success' && y !== null && y !== undefined ? (
                      <circle cx={xs[index]} cy={y} r={3.6} className="pb-wave-dot" />
                    ) : probe.status === 'timeout' ? (
                      <circle cx={xs[index]} cy={baseY} r={3.2} className="pb-wave-dot is-timeout" />
                    ) : (
                      <path
                        d={`M${(xs[index] - 3.4).toFixed(1)} ${(baseY - 3.4).toFixed(1)} L${(xs[index] + 3.4).toFixed(1)} ${(baseY + 3.4).toFixed(1)} M${(xs[index] + 3.4).toFixed(1)} ${(baseY - 3.4).toFixed(1)} L${(xs[index] - 3.4).toFixed(1)} ${(baseY + 3.4).toFixed(1)}`}
                        className="pb-wave-cross"
                      />
                    )}
                    <text x={xs[index]} y={H - 5} textAnchor="middle" className="pb-wave-seq">
                      {probe.seq}
                    </text>
                  </g>
                )
              })}
            </>
          )}
        </svg>
      </div>
    </div>
  )
}

export function PingTab({ meta }: { meta: ToolsMeta }) {
  const { t } = useI18n('tools-probes')
  const [host, setHost] = useState(meta.default_ping_host || 'www.baidu.com')
  const hostDirty = useRef(false)
  const [type, setType] = useState<ToolsPingType>('tcp')
  const [port, setPort] = useState('443')
  const [count, setCount] = useState('4')
  const [timeoutSec, setTimeoutSec] = useState('5')
  const [intervalSec, setIntervalSec] = useState('1')
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<ToolsPingResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [errorHint, setErrorHint] = useState<string | null>(null)

  useEffect(() => {
    if (!hostDirty.current && meta.default_ping_host) setHost(meta.default_ping_host)
  }, [meta.default_ping_host])

  const currentType = PING_TYPES.find((item) => item.value === type) || PING_TYPES[0]

  const startPing = async () => {
    if (loading) return
    const target = host.trim()
    if (!target) {
      setError('请输入要 Ping 的目标主机，例如 www.baidu.com 或 127.0.0.1。')
      setErrorHint(null)
      return
    }
    let portNumber: number | undefined
    if (type !== 'icmp') {
      const parsedPort = validPort(port)
      if (parsedPort === null) {
        setError('端口需为 1–65535 之间的整数。')
        setErrorHint(null)
        return
      }
      portNumber = parsedPort
    }
    const countNumber = Number(count)
    if (!Number.isInteger(countNumber) || countNumber < 1 || countNumber > 10) {
      setError('探测次数需为 1–10 之间的整数。')
      setErrorHint(null)
      return
    }
    const timeoutNumber = Number(timeoutSec)
    if (!Number.isFinite(timeoutNumber) || timeoutNumber < 1 || timeoutNumber > 10) {
      setError('超时时间需为 1–10 秒。')
      setErrorHint(null)
      return
    }
    const intervalNumber = Number(intervalSec)
    if (!Number.isFinite(intervalNumber) || intervalNumber < 0 || intervalNumber > 2) {
      setError('探测间隔需为 0–2 秒。')
      setErrorHint(null)
      return
    }

    setLoading(true)
    setError(null)
    setErrorHint(null)
    setResult(null)
    try {
      const data = await api.toolsPing({
        host: target,
        type,
        count: countNumber,
        timeout: timeoutNumber,
        interval: intervalNumber,
        ...(portNumber !== undefined ? { port: portNumber } : {}),
      })
      setResult(data)
    } catch (err) {
      setError(probeErrorSource(err, 'Ping 测试失败，请稍后重试。'))
      setErrorHint(
        type === 'icmp'
          ? 'ICMP 依赖系统 ping 能力，可能因权限或网络限制不可用；可改用 TCP 或 HTTP 类型继续测试。'
          : null,
      )
    } finally {
      setLoading(false)
    }
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void startPing()
  }

  const errorMsg = error ? t(error) : null
  const errorHintMsg = errorHint ? t(errorHint) : undefined
  const countN = Number(count) || 4
  const stats = result?.stats
  const probes = result?.probes ?? []
  const received = stats?.received ?? 0
  const sent = stats?.sent ?? 0
  const lossRate =
    stats && Number.isFinite(stats.loss_rate)
      ? stats.loss_rate
      : sent > 0
        ? (Math.max(0, sent - received) / sent) * 100
        : 0
  const allFailed = !!result && result.probes.length > 0 && received === 0
  const partial = !!result && received > 0 && received < sent
  const lastSuccess = [...probes].reverse().find((probe) => probe.status === 'success' && probe.time != null)

  const pingState: 'idle' | 'loading' | 'done' | 'error' = loading ? 'loading' : result ? 'done' : error ? 'error' : 'idle'
  const heroTone: TechStageTone = loading
    ? 'amber'
    : error
      ? 'red'
      : result
        ? allFailed
          ? 'red'
          : partial
            ? 'amber'
            : 'green'
        : 'cyan'

  const activeType = result?.type ?? type
  const activeTypeLabel = PING_TYPES.find((item) => item.value === activeType)?.label || activeType
  const targetHost = result?.host || host.trim() || t('未设置目标')
  const portSuffix = activeType !== 'icmp' ? `:${result?.port ?? (port || '443')}` : ''
  const heroReading = result && stats?.avg != null ? stats.avg.toFixed(1) : null
  const readingLabel = result ? t('平均 RTT') : t('实时 RTT')
  const statusLabel = loading
    ? t('探测中')
    : result
      ? allFailed
        ? t('探测失败')
        : partial
          ? t('部分丢包')
          : t('探测完成')
      : error
        ? t('探测失败')
        : t('待探测')
  const statusTone: 'quiet' | 'good' | 'warn' | 'bad' = loading
    ? 'warn'
    : result
      ? allFailed
        ? 'bad'
        : partial
          ? 'warn'
          : 'good'
      : error
        ? 'bad'
        : 'quiet'

  const resultDesc = result
    ? [
        result.host || targetHost,
        t('{type} 探测', { type: activeTypeLabel }),
        result.port && result.type !== 'icmp' ? t('端口 {port}', { port: result.port }) : '',
        result.resolved_ip ? t('解析到 {ip}', { ip: result.resolved_ip }) : '',
        result.elapsed_ms !== undefined ? t('总耗时 {elapsed}', { elapsed: formatElapsed(result.elapsed_ms) }) : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : loading
      ? t('正在探测 {host} · {type} · {count} 次探测', {
          host: targetHost,
          type: activeTypeLabel,
          count: countN,
        })
      : error
        ? t('本次探测未返回响应数据')
        : t('逐次响应、延迟与丢包统计会在这里汇总。')

  return (
    <div className="pb-tools-tab pb-tools-tab-ping pb-probe-tab">
      <TechStage
        icon="activity"
        kicker="REALTIME LATENCY PROBE"
        title={t('实时延迟探测')}
        description={t(
          '从本机直连探测目标主机的可达性与响应时间；逐次记录 RTT、丢包与响应地址，支持 TCP、ICMP 与 HTTP。',
        )}
        tone={heroTone}
        badges={
          <>
            <StagePill tone={statusTone}>{statusLabel}</StagePill>
            <StagePill tone="quiet">{activeTypeLabel}</StagePill>
            <StagePill tone="quiet">{t('本机直连')}</StagePill>
          </>
        }
      >
        <div className="pb-ping-hero-copy">
          <span className="pb-tools-stage-kicker-label">
            <i aria-hidden="true" />
            {readingLabel}
          </span>
          <div className={cn('pb-tools-stage-readout pb-ping-readout', heroReading === null && 'is-placeholder')}>
            <b>{heroReading ?? '—'}</b>
            <em>ms</em>
          </div>
          <div className="pb-ping-target-row">
            <span className="pb-ping-target">
              <Icon name="activity" size={13} />
              <strong>{targetHost}</strong>
              <span>
                {activeTypeLabel}
                {portSuffix}
              </span>
            </span>
            {result && lastSuccess?.time != null ? (
              <span className="pb-ping-latest">
                {t('最新')} <b>{Number(lastSuccess.time).toFixed(1)}</b> ms
              </span>
            ) : (
              <span className="pb-ping-latest is-quiet">{loading ? t('采集中…') : t('等待探测')}</span>
            )}
          </div>
          <div className="pb-ping-hero-tags">
            <span className="pb-tools-stage-tag">
              <Icon name="layers" size={11} />
              {t('{n} 次探测', { n: result ? sent : countN })}
            </span>
            <span className="pb-tools-stage-tag">
              <Icon name="clock-3" size={11} />
              {result?.type === 'icmp'
                ? t('ICMP 不使用端口')
                : t('端口 {port}', { port: result?.port ?? (port || '443') })}
            </span>
            <span className="pb-tools-stage-tag">
              <Icon name="shield-check" size={11} />
              {t('不经过代理')}
            </span>
          </div>
          <div className="pb-tools-stage-metrics pb-ping-metrics">
            <div className="pb-tools-stage-metric" data-metric="sent">
              <small>
                <Icon name="upload" size={10} /> {t('已发送')}
              </small>
              <strong>
                {result ? stats?.sent ?? 0 : 0}
                <em> {t('个', { n: result ? stats?.sent ?? 0 : 0 })}</em>
              </strong>
            </div>
            <div className="pb-tools-stage-metric" data-metric="loss">
              <small>
                <Icon name="circle-alert" size={10} /> {t('丢包率')}
              </small>
              <strong>{result ? percentText(lossRate) : '—'}</strong>
            </div>
            <div className="pb-tools-stage-metric" data-metric="avg">
              <small>
                <Icon name="activity" size={10} /> {t('平均延迟')}
              </small>
              <strong className={result ? 'is-accent' : undefined}>
                {result && stats?.avg != null ? stats.avg.toFixed(1) : '—'}
                {result && stats?.avg != null ? <em> ms</em> : null}
              </strong>
            </div>
          </div>
        </div>
        <PingWave probes={probes} running={loading} />
      </TechStage>

      {/* ── 探测参数卡 ─────────────────────────────────────────────────── */}
      <section className="pb-card pb-probe-card pb-tools-form-card pb-tools-tech-panel pb-ping-form-card">
        <ProbeCardHead
          icon="sliders-horizontal"
          eyebrow="PROBE PARAMETERS"
          title={t('探测参数')}
          desc={t('选择探测协议并配置目标、端口与采样节奏；参数在启动时校验。')}
          aside={
            <Badge tone="neutral" dot>
              {t('本机直连')}
            </Badge>
          }
        />
        <form onSubmit={submit} noValidate>
          <div className="pb-ping-grid">
            <div className="pb-tools-field pb-tools-field-type pb-ping-type-field">
              <span className="pb-tools-label" id="pb-tools-ping-type-label">
                {t('探测协议')}
              </span>
              <div className="pb-tools-seg pb-ping-seg" role="group" aria-labelledby="pb-tools-ping-type-label">
                {PING_TYPES.map((item) => (
                  <button
                    key={item.value}
                    id={`pb-tools-ping-type-${item.value}`}
                    type="button"
                    className={cn('pb-tools-seg-btn', type === item.value && 'is-active')}
                    aria-pressed={type === item.value}
                    disabled={loading}
                    onClick={() => setType(item.value)}
                  >
                    <span className="pb-tools-seg-dot" aria-hidden="true" />
                    {item.label}
                  </button>
                ))}
              </div>
              <small className="pb-tools-field-hint">{t(currentType.hint)}</small>
            </div>

            <ToolsField
              htmlFor="pb-tools-ping-host"
              label={t('目标主机')}
              className="pb-ping-host-field"
              hint={t('支持域名与 IPv4 地址，例如 www.baidu.com 或 127.0.0.1')}
            >
              <input
                id="pb-tools-ping-host"
                className="pb-tools-input"
                type="text"
                placeholder={t('例如 www.baidu.com 或 127.0.0.1')}
                autoComplete="off"
                spellCheck={false}
                value={host}
                onChange={(event) => {
                  hostDirty.current = true
                  setHost(event.target.value)
                }}
                disabled={loading}
              />
            </ToolsField>

            <ToolsField
              htmlFor="pb-tools-ping-port"
              label={t('端口')}
              className="pb-ping-port-field"
              hint={t('TCP / HTTP 默认 443')}
            >
              <input
                id="pb-tools-ping-port"
                className="pb-tools-input pb-tools-mono-input"
                type="number"
                inputMode="numeric"
                min={1}
                max={65535}
                step={1}
                value={port}
                onChange={(event) => setPort(event.target.value)}
                disabled={loading || type === 'icmp'}
                aria-describedby="pb-tools-ping-port-note"
                title={type === 'icmp' ? t('ICMP 不使用端口') : t('TCP / HTTP 探测端口')}
              />
            </ToolsField>

            <ToolsField
              htmlFor="pb-tools-ping-count"
              label={t('次数')}
              className="pb-ping-count-field"
              hint={t('1–10 次')}
            >
              <input
                id="pb-tools-ping-count"
                className="pb-tools-input pb-tools-mono-input"
                type="number"
                inputMode="numeric"
                min={1}
                max={10}
                step={1}
                value={count}
                onChange={(event) => setCount(event.target.value)}
                disabled={loading}
              />
            </ToolsField>

            <ToolsField
              htmlFor="pb-tools-ping-timeout"
              label={t('超时')}
              className="pb-ping-timeout-field"
              hint={t('1–10 秒')}
            >
              <div className="pb-tools-input-unit">
                <input
                  id="pb-tools-ping-timeout"
                  className="pb-tools-input pb-tools-mono-input"
                  type="number"
                  inputMode="decimal"
                  min={1}
                  max={10}
                  step={1}
                  value={timeoutSec}
                  onChange={(event) => setTimeoutSec(event.target.value)}
                  disabled={loading}
                />
                <span aria-hidden="true">{t('秒')}</span>
              </div>
            </ToolsField>

            <ToolsField
              htmlFor="pb-tools-ping-interval"
              label={t('间隔')}
              className="pb-ping-interval-field"
              hint={t('0–2 秒')}
            >
              <div className="pb-tools-input-unit">
                <input
                  id="pb-tools-ping-interval"
                  className="pb-tools-input pb-tools-mono-input"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={2}
                  step={0.1}
                  value={intervalSec}
                  onChange={(event) => setIntervalSec(event.target.value)}
                  disabled={loading}
                />
                <span aria-hidden="true">{t('秒')}</span>
              </div>
            </ToolsField>
          </div>

          <div className="pb-probe-form-foot">
            <div className="pb-tools-actions">
              <button
                id="pb-tools-ping-start"
                type="submit"
                className="pb-btn pb-btn-primary pb-tools-btn"
                disabled={loading}
                aria-busy={loading}
              >
                {loading ? <ToolsSpinner small /> : <Icon name="play" size={15} />}
                {loading ? t('Ping 中…') : t('开始 Ping')}
              </button>
            </div>
            <span className="pb-tools-actions-hint" id="pb-tools-ping-port-note">
              {type === 'icmp'
                ? t('ICMP 不使用端口，忽略端口设置。')
                : t('TCP / HTTP 默认 443；HTTP 走 HTTPS。')}
              {` ${t('次数 1–10，超时 1–10 秒，间隔 0–2 秒。')}`}
            </span>
          </div>
        </form>

        {error ? <ToolsError message={errorMsg || ''} hint={errorHintMsg} /> : null}
      </section>

      {/* ── 响应详情卡 ─────────────────────────────────────────────────── */}
      <section
        id="pb-tools-ping-result"
        className="pb-card pb-probe-card pb-tools-result pb-tools-ping-result pb-tools-tech-panel"
        data-ping-result={pingState === 'loading' ? 'running' : pingState}
        data-received={result ? stats?.received : undefined}
        data-sent={result ? stats?.sent : undefined}
        aria-live="polite"
      >
        <ProbeCardHead
          icon="audio-lines"
          eyebrow="TELEMETRY"
          title={t('响应详情')}
          desc={resultDesc}
          aside={
            result && stats ? (
              <div className="pb-probe-card-badges">
                <Badge tone={received > 0 ? (received === sent ? 'good' : 'warn') : 'bad'} dot>
                  {received > 0
                    ? received === sent
                      ? t('全部响应')
                      : t('部分响应')
                    : t('无响应')}
                </Badge>
                <Badge tone="neutral" dot>
                  {activeTypeLabel}
                </Badge>
              </div>
            ) : loading ? (
              <Badge tone="warn" dot>
                {t('采集中')}
              </Badge>
            ) : null
          }
        />

        {pingState === 'done' && stats ? (
          <>
            <div className="pb-probe-metrics pb-ping-metrics-grid">
              <div className="pb-tools-metric pb-probe-metric" data-metric="sent">
                <small>{t('发送')}</small>
                <strong>
                  {stats.sent}
                  <em> {t('个', { n: stats.sent })}</em>
                </strong>
              </div>
              <div className="pb-tools-metric pb-probe-metric" data-metric="received">
                <small>{t('接收')}</small>
                <strong>
                  {stats.received}
                  <em> {t('个', { n: stats.received })}</em>
                </strong>
              </div>
              <div
                className={cn(
                  'pb-tools-metric pb-probe-metric',
                  `is-${lossRate >= 100 && sent > 0 ? 'bad' : lossRate > 0 ? 'warn' : 'good'}`,
                )}
                data-metric="loss"
              >
                <small>{t('丢包率')}</small>
                <strong>{percentText(lossRate)}</strong>
              </div>
              <div className="pb-tools-metric pb-probe-metric" data-metric="min">
                <small>{t('最小延迟')}</small>
                <strong>{formatMs(stats.min)}</strong>
              </div>
              <div className="pb-tools-metric pb-probe-metric is-accent" data-metric="avg">
                <small>{t('平均延迟')}</small>
                <strong>{formatMs(stats.avg)}</strong>
              </div>
              <div className="pb-tools-metric pb-probe-metric" data-metric="max">
                <small>{t('最大延迟')}</small>
                <strong>{formatMs(stats.max)}</strong>
              </div>
            </div>

            {allFailed ? (
              <ToolsNote tone="warn" icon="circle-alert" className="pb-tools-result-note">
                {result?.type === 'icmp'
                  ? t(
                      'ICMP 未收到响应：可能被系统权限或网络策略限制，也可能是目标不可达。可改用 TCP 或 HTTP 重试。',
                    )
                  : t('目标没有响应：请确认主机可达、端口已开放，或适当调大超时时间。')}
              </ToolsNote>
            ) : null}

            <div className="pb-tools-table-wrap pb-probe-table-wrap">
              <table className="pb-tools-table pb-tools-probe-table">
                <colgroup>
                  <col className="pb-probe-col-seq" />
                  <col className="pb-probe-col-status" />
                  <col className="pb-probe-col-time" />
                  <col />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col" className="pb-tools-col-seq">
                      {t('序号')}
                    </th>
                    <th scope="col" className="pb-tools-col-status">
                      {t('状态')}
                    </th>
                    <th scope="col" className="pb-tools-col-time">
                      {t('耗时')}
                    </th>
                    <th scope="col">{t('地址 / TTL 或错误')}</th>
                  </tr>
                </thead>
                <tbody>
                  {probes.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="pb-tools-table-empty">
                        {t('没有返回探测记录。')}
                      </td>
                    </tr>
                  ) : null}
                  {probes.map((probe, index) => {
                    const status = PROBE_STATUS[probe.status] || { label: probe.status, tone: 'neutral' as const }
                    const hasError = probe.status === 'error' && !!probe.error
                    return (
                      <tr
                        key={`${probe.seq}-${index}`}
                        className={cn('pb-tools-probe-row', `is-${probe.status}`)}
                        data-probe-seq={probe.seq}
                        data-probe-status={probe.status}
                      >
                        <td className="pb-tools-col-seq">
                          <span className="pb-tools-seq">{probe.seq}</span>
                        </td>
                        <td className="pb-tools-col-status">
                          <Badge tone={status.tone} dot>
                            {t(status.label)}
                          </Badge>
                        </td>
                        <td className="pb-tools-col-time">
                          <span className="pb-tools-probe-time">
                            {probe.time !== null && probe.time !== undefined && Number.isFinite(Number(probe.time))
                              ? formatMs(probe.time)
                              : '—'}
                          </span>
                        </td>
                        <td>
                          {hasError ? (
                            <span className="pb-tools-probe-error">{t(probe.error || '')}</span>
                          ) : probe.ip ? (
                            <span className="pb-tools-probe-addr">
                              <code>{probe.ip}</code>
                              {probe.ttl !== undefined && probe.ttl !== null ? (
                                <span className="pb-tools-probe-ttl">TTL {probe.ttl}</span>
                              ) : null}
                            </span>
                          ) : (
                            <span className="pb-tools-muted">{probe.status === 'timeout' ? t('无响应') : '—'}</span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </>
        ) : null}

        {pingState === 'loading' ? (
          <div className="pb-probe-pending" role="status" aria-live="polite">
            <div className="pb-probe-pending-main">
              <span className="pb-probe-pending-icon" aria-hidden="true">
                <ToolsSpinner />
              </span>
              <div>
                <strong>{t('正在采集响应…')}</strong>
                <small>
                  {t('{host} · {type} · {count} 次探测，结果会逐次填入下方详情', {
                    host: targetHost,
                    type: activeTypeLabel,
                    count: countN,
                  })}
                </small>
              </div>
            </div>
            <div className="pb-probe-pending-rows" aria-hidden="true">
              {[0, 1, 2].map((index) => (
                <span key={index} className="pb-probe-skeleton-row" style={{ animationDelay: `${index * 120}ms` }} />
              ))}
            </div>
          </div>
        ) : null}

        {pingState === 'idle' ? (
          <div className="pb-probe-empty">
            <span className="pb-probe-empty-art" aria-hidden="true">
              <svg viewBox="0 0 84 44" className="pb-empty-wave" focusable="false">
                <path d="M2 24h16l5-13 7 25 6-19 4 7h14" />
                <circle cx="70" cy="24" r="3" />
              </svg>
            </span>
            <div className="pb-probe-empty-copy">
              <strong>{t('等待探测')}</strong>
              <small>{t('设置目标主机与探测参数后开始 Ping，响应波形与逐次结果会显示在这里。')}</small>
            </div>
          </div>
        ) : null}

        {pingState === 'error' ? (
          <div className="pb-probe-empty is-error">
            <span className="pb-probe-empty-art" aria-hidden="true">
              <Icon name="circle-alert" size={20} />
            </span>
            <div className="pb-probe-empty-copy">
              <strong>{t('本次探测未返回结果')}</strong>
              <small>{t('请查看上方错误提示，调整主机、端口或超时设置后重试。')}</small>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  )
}

/* ════════════════════════════════════════════════════════════════════════
   端口扫描
   ════════════════════════════════════════════════════════════════════════ */

const PORT_STATUS: Record<string, { label: string; tone: 'good' | 'warn' | 'neutral' | 'bad' }> = {
  open: { label: '开放', tone: 'good' },
  closed: { label: '关闭', tone: 'neutral' },
  filtered: { label: '超时（过滤）', tone: 'warn' },
}

function splitHosts(raw: string): string[] {
  return raw
    .split(/[\n,，;；\s]+/)
    .map((item) => item.trim())
    .filter(Boolean)
}

const RADAR_BLIPS = [
  { x: 26, y: 36 },
  { x: 64, y: 22 },
  { x: 73, y: 58 },
  { x: 46, y: 68 },
  { x: 60, y: 77 },
  { x: 22, y: 62 },
]

/** NOC radar sweep: concentric rings, rotating beam and optional hit blips. */
function PortRadar({
  state,
  hits,
  targets,
}: {
  state: 'idle' | 'loading' | 'done' | 'error'
  hits: number
  targets: number
}) {
  const { t } = useI18n('tools-probes')
  const running = state === 'loading'
  const done = state === 'done'
  return (
    <div
      className={cn('pb-port-radar', running && 'is-running', done && hits > 0 && 'is-hit', state === 'error' && 'is-error')}
      aria-hidden="true"
    >
      <div className="pb-port-radar-head">
        <span className="pb-tools-stage-kicker-label">
          <i />
          RADAR SWEEP
        </span>
        <span className="pb-port-radar-mode">
          {running ? 'SCANNING' : done ? (hits > 0 ? `${hits} HIT` : 'CLEAR') : state === 'error' ? 'NO SIGNAL' : 'STANDBY'}
        </span>
      </div>
      <div className="pb-port-radar-scope">
        <span className="pb-port-radar-ring is-1" />
        <span className="pb-port-radar-ring is-2" />
        <span className="pb-port-radar-ring is-3" />
        <span className="pb-port-radar-axis is-x" />
        <span className="pb-port-radar-axis is-y" />
        <span className="pb-port-radar-sweep" />
        {RADAR_BLIPS.map((blip, index) => (
          <span
            key={index}
            className={cn(
              'pb-port-radar-blip',
              done && index < Math.min(hits, RADAR_BLIPS.length) && 'is-hit',
              running && 'is-scanning',
            )}
            style={{ left: `${blip.x}%`, top: `${blip.y}%`, animationDelay: `${index * 140}ms` }}
          />
        ))}
        <span className="pb-port-radar-core">
          <Icon name="compass" size={14} />
        </span>
      </div>
      <div className="pb-port-radar-foot">
        <span>
          <b>{targets}</b> {t('个目标', { n: targets })}
        </span>
        <span>
          <b>{hits}</b> {t('个命中', { n: hits })}
        </span>
      </div>
    </div>
  )
}

export function PortScanTab({ meta }: { meta: ToolsMeta }) {
  const { t } = useI18n('tools-probes')
  const metaPorts = joinPorts(meta.common_ports.map((item) => item.port)) || DEFAULT_COMMON_PORTS
  const [hosts, setHosts] = useState('')
  const [ports, setPorts] = useState(metaPorts)
  const [timeoutSec, setTimeoutSec] = useState('3')
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<ToolsPortScanResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [errorKind, setErrorKind] = useState<'hosts' | 'ports' | 'timeout' | 'request' | null>(null)
  const portsDirty = useRef(false)

  useEffect(() => {
    if (portsDirty.current) return
    const next = joinPorts(meta.common_ports.map((item) => item.port)) || DEFAULT_COMMON_PORTS
    setPorts(next)
  }, [meta.common_ports])

  const serviceByPort = useMemo(() => {
    const map = new Map<number, string>()
    for (const item of meta.common_ports) {
      if (item.port && item.service) map.set(item.port, item.service)
    }
    return map
  }, [meta.common_ports])

  const selectedPorts = useMemo(() => {
    const set = new Set<number>()
    for (const token of ports.split(/[,\s，、;；]+/).filter(Boolean)) {
      if (/^\d+$/.test(token)) set.add(Number(token))
    }
    return set
  }, [ports])

  const previewHosts = useMemo(() => splitHosts(hosts), [hosts])
  const previewPortCount = useMemo(() => {
    const parsed = parsePortsInput(ports)
    return parsed.error ? 0 : parsed.ports.length
  }, [ports])

  const setPortsInput = (next: string) => {
    portsDirty.current = true
    setPorts(next)
  }

  const toggleCommonPort = (port: number) => {
    const tokens = ports.split(/[,\s，、;；]+/).filter(Boolean)
    const index = tokens.findIndex((token) => /^\d+$/.test(token) && Number(token) === port)
    let nextTokens: string[]
    if (index >= 0) {
      nextTokens = tokens.filter((_, i) => i !== index)
    } else {
      nextTokens = [...tokens, String(port)]
    }
    setPortsInput(nextTokens.join(','))
  }

  const fillCommonPorts = () => {
    setPortsInput(metaPorts)
    setError(null)
    setErrorKind(null)
  }

  const startScan = async () => {
    if (loading) return
    const hostList = splitHosts(hosts)
    if (!hostList.length) {
      setErrorKind('hosts')
      setError('请输入要扫描的主机，例如 example.com 或 127.0.0.1，可逗号或换行分隔多个。')
      return
    }
    const parsed = parsePortsInput(ports)
    if (parsed.error) {
      setErrorKind('ports')
      setError(parsed.error)
      return
    }
    const timeoutNumber = Number(timeoutSec)
    if (!Number.isFinite(timeoutNumber) || timeoutNumber < 1 || timeoutNumber > 10) {
      setErrorKind('timeout')
      setError('超时时间需为 1–10 秒。')
      return
    }

    setLoading(true)
    setError(null)
    setErrorKind(null)
    setResult(null)
    try {
      const data = await api.toolsPortScan({
        hosts: hosts.trim(),
        ports: ports.trim(),
        timeout: timeoutNumber,
      })
      setResult(data)
    } catch (err) {
      setErrorKind('request')
      setError(probeErrorSource(err, '端口扫描失败，请稍后重试。'))
    } finally {
      setLoading(false)
    }
  }

  const hostEntries = result ? Object.entries(result.hosts || {}) : []
  const fallbackOpen = hostEntries.reduce(
    (sum, [, rows]) => sum + rows.filter((row) => row.status === 'open').length,
    0,
  )
  const fallbackClosed = hostEntries.reduce(
    (sum, [, rows]) => sum + rows.filter((row) => row.status === 'closed').length,
    0,
  )
  const fallbackFiltered = hostEntries.reduce(
    (sum, [, rows]) => sum + rows.filter((row) => row.status === 'filtered').length,
    0,
  )
  const stats = result
    ? {
        scanned: result.stats?.scanned ?? result.port_count ?? 0,
        open: result.stats?.open ?? fallbackOpen,
        closed: result.stats?.closed ?? fallbackClosed,
        filtered: result.stats?.filtered ?? fallbackFiltered,
      }
    : null
  const hostCount = result ? result.host_count ?? hostEntries.length : 0
  const portCount = result ? result.port_count ?? stats?.scanned ?? 0 : 0
  // `parsePortsInput` localises at call time; re-read it in render so the port
  // validation message follows live language switches as well.
  const errorSourceText = errorKind === 'ports' ? parsePortsInput(ports).error || error : error
  const errorMsg = errorSourceText ? t(errorSourceText) : null

  const scanState: 'idle' | 'loading' | 'done' | 'error' = loading ? 'loading' : result ? 'done' : error ? 'error' : 'idle'
  const heroTone: TechStageTone = loading
    ? 'amber'
    : error
      ? 'red'
      : result && stats
        ? stats.open > 0
          ? 'green'
          : 'cyan'
        : 'cyan'
  const openCount = stats?.open ?? 0
  const statusLabel = loading
    ? t('扫描中')
    : result
      ? stats && stats.open > 0
        ? t('发现开放端口')
        : t('未发现开放')
      : error
        ? t('扫描失败')
        : t('待扫描')
  const statusTone: 'quiet' | 'good' | 'warn' | 'bad' = loading
    ? 'warn'
    : result
      ? openCount > 0
        ? 'good'
        : 'quiet'
      : error
        ? 'bad'
        : 'quiet'

  const scanHostsPreview = previewHosts.length
    ? previewHosts.slice(0, 2).join(' · ') + (previewHosts.length > 2 ? ` +${previewHosts.length - 2}` : '')
    : t('等待输入目标主机')
  const resultDesc = result
    ? t('{summary} · 耗时 {elapsed}', {
        summary: hostPortSummary(hostCount, portCount, t),
        elapsed: formatElapsed(result.elapsed_ms),
      })
    : loading
      ? t('正在扫描 {hosts} · {ports} · 超时 {timeout} 秒', {
          hosts: t('{n} 个主机', { n: previewHosts.length || 1 }),
          ports: t('{n} 个端口', { n: previewPortCount || 0 }),
          timeout: timeoutSec || '3',
        })
      : error
        ? t('本次扫描未返回端口结果')
        : t('按主机分组的端口状态、服务与耗时明细会在这里展示。')

  return (
    <div className="pb-tools-tab pb-tools-tab-portscan pb-probe-tab">
      <TechStage
        icon="radar"
        kicker="PORT RECON RADAR"
        title={t('端口侦察雷达')}
        description={t('对自有或已获授权的目标主机发起 TCP 端口侦察，识别开放、关闭与过滤状态，并匹配常见服务。')}
        tone={heroTone}
        badges={
          <>
            <StagePill tone={statusTone}>{statusLabel}</StagePill>
            <StagePill tone="quiet">TCP Connect</StagePill>
            <StagePill tone="quiet">{t('本机直连')}</StagePill>
          </>
        }
      >
        <div className="pb-port-hero-copy">
          <span className="pb-tools-stage-kicker-label">
            <i aria-hidden="true" />
            {t('开放端口数')}
          </span>
          <div className="pb-tools-stage-readout pb-port-readout">
            <b>{openCount}</b>
            <em>{t('个开放')}</em>
          </div>
          <div className="pb-ping-target-row pb-port-target-row">
            <span className="pb-ping-target">
              <Icon name="server" size={13} />
              <strong>
                {result
                  ? hostCount > 1
                    ? t('{n} 个主机', { n: hostCount })
                    : hostEntries[0]?.[0] || t('{n} 个主机', { n: hostCount })
                  : scanHostsPreview}
              </strong>
              <span>
                {result
                  ? t('已扫 {n} 个端口', { n: portCount })
                  : hostPortSummary(previewHosts.length || 0, previewPortCount, t)}
              </span>
            </span>
            {result ? (
              <span className="pb-ping-latest">
                {t('耗时')} <b>{formatElapsed(result.elapsed_ms)}</b>
              </span>
            ) : (
              <span className="pb-ping-latest is-quiet">{loading ? t('扫描中…') : t('等待扫描')}</span>
            )}
          </div>
          <div className="pb-ping-hero-tags">
            <span className="pb-tools-stage-tag">
              <Icon name="globe" size={11} />
              {t('{n} 个主机', { n: result ? hostCount : previewHosts.length || 0 })}
            </span>
            <span className="pb-tools-stage-tag">
              <Icon name="clock-3" size={11} />
              {t('超时 {sec} 秒', { sec: timeoutSec || '3' })}
            </span>
            <span className="pb-tools-stage-tag">
              <Icon name="shield-check" size={11} />
              {t('仅限授权目标')}
            </span>
          </div>
          <div className="pb-tools-stage-metrics pb-port-metrics">
            <div className="pb-tools-stage-metric" data-metric="scanned">
              <small>
                <Icon name="layers" size={10} /> {t('已扫端口')}
              </small>
              <strong>{stats ? stats.scanned : 0}</strong>
            </div>
            <div className="pb-tools-stage-metric" data-metric="hosts">
              <small>
                <Icon name="server" size={10} /> {t('主机数')}
              </small>
              <strong>{stats ? hostCount : 0}</strong>
            </div>
            <div className="pb-tools-stage-metric" data-metric="filtered">
              <small>
                <Icon name="funnel" size={10} /> {t('过滤数')}
              </small>
              <strong className={stats && stats.filtered > 0 ? 'is-accent' : undefined}>{stats ? stats.filtered : 0}</strong>
            </div>
            <div className="pb-tools-stage-metric" data-metric="elapsed">
              <small>
                <Icon name="clock-3" size={10} /> {t('耗时')}
              </small>
              <strong>{result ? formatElapsed(result.elapsed_ms) : '—'}</strong>
            </div>
          </div>
        </div>
        <PortRadar state={scanState} hits={openCount} targets={result ? hostCount : previewHosts.length} />
      </TechStage>

      {/* ── 扫描参数卡 ─────────────────────────────────────────────────── */}
      <section className="pb-card pb-probe-card pb-tools-form-card pb-tools-tech-panel pb-port-form-card">
        <ProbeCardHead
          icon="sliders-horizontal"
          eyebrow="SCAN PARAMETERS"
          title={t('扫描参数')}
          desc={t('指定目标主机、端口清单与连接超时；多个目标用换行或逗号分隔，端口支持区间。')}
          aside={
            <Badge tone="neutral" dot>
              {t('仅限自有 / 授权目标')}
            </Badge>
          }
        />
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void startScan()
          }}
          noValidate
        >
          <div className="pb-port-fields">
            <ToolsField
              htmlFor="pb-tools-portscan-hosts"
              label={t('目标主机')}
              className="pb-port-hosts-field"
              aside={t('逗号 / 换行分隔多个')}
              hint={t('支持域名与 IP，例如 example.com 或 127.0.0.1')}
            >
              <textarea
                id="pb-tools-portscan-hosts"
                className="pb-tools-input pb-tools-textarea pb-tools-hosts-area"
                rows={3}
                placeholder={t('example.com 或 127.0.0.1，可逗号/换行分隔多个')}
                autoComplete="off"
                spellCheck={false}
                value={hosts}
                onChange={(event) => setHosts(event.target.value)}
                disabled={loading}
              />
            </ToolsField>

            <div className="pb-port-side">
              <ToolsField
                htmlFor="pb-tools-portscan-ports"
                label={t('端口')}
                className="pb-port-ports-field"
                aside={t('单个端口或范围')}
                hint={t('例如 80,443,8000-8100')}
              >
                <input
                  id="pb-tools-portscan-ports"
                  className="pb-tools-input pb-tools-mono-input"
                  type="text"
                  inputMode="numeric"
                  placeholder={t('80,443 或 1-1024')}
                  autoComplete="off"
                  spellCheck={false}
                  value={ports}
                  onChange={(event) => setPortsInput(event.target.value)}
                  disabled={loading}
                />
              </ToolsField>

              <ToolsField
                htmlFor="pb-tools-portscan-timeout"
                label={t('超时')}
                className="pb-port-timeout-field"
                hint={t('1–10 秒')}
              >
                <div className="pb-tools-input-unit">
                  <input
                    id="pb-tools-portscan-timeout"
                    className="pb-tools-input pb-tools-mono-input"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={10}
                    step={1}
                    value={timeoutSec}
                    onChange={(event) => setTimeoutSec(event.target.value)}
                    disabled={loading}
                  />
                  <span aria-hidden="true">{t('秒')}</span>
                </div>
              </ToolsField>

              <div className="pb-tools-field pb-port-range-field">
                <span className="pb-tools-label">{t('本次范围')}</span>
                <div className="pb-port-range-tile" aria-live="polite">
                  <Icon name="layers" size={14} />
                  <strong>{previewHosts.length || 0}</strong>
                  <span>{t('个主机', { n: previewHosts.length || 0 })}</span>
                  <i aria-hidden="true">×</i>
                  <strong>{previewPortCount}</strong>
                  <span>{t('个端口', { n: previewPortCount })}</span>
                </div>
                <small className="pb-tools-field-hint">{t('启动前会校验主机与端口格式')}</small>
              </div>
            </div>
          </div>

          <div className="pb-tools-port-presets pb-port-presets">
            <div className="pb-tools-port-presets-head">
              <span className="pb-tools-label">
                {t('常用端口')}
                <em className="pb-tools-label-em">
                  {t('点击添加或移除 · 已选 {n}', { n: selectedPorts.size })}
                </em>
              </span>
              <button
                id="pb-tools-portscan-common"
                type="button"
                className="pb-tools-inline-btn"
                onClick={fillCommonPorts}
                disabled={loading}
              >
                <Icon name="list" size={13} /> {t('填入常用端口')}
              </button>
            </div>
            <div
              className="pb-tools-chips pb-port-chips"
              role="group"
              aria-label={t('常用端口快捷选择')}
            >
              {meta.common_ports.map((item) => {
                const pressed = selectedPorts.has(Number(item.port))
                return (
                  <button
                    key={`${item.port}-${item.service}`}
                    type="button"
                    className={cn('pb-tools-port-chip pb-port-chip', pressed && 'is-active')}
                    aria-pressed={pressed}
                    disabled={loading}
                    onClick={() => toggleCommonPort(Number(item.port))}
                    title={`${item.port}${item.service ? ` · ${item.service}` : ''}`}
                  >
                    <span className="pb-port-chip-led" aria-hidden="true" />
                    <span className="pb-tools-port-chip-num">{item.port}</span>
                    {item.service ? <span className="pb-tools-port-chip-svc">{item.service}</span> : null}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="pb-probe-form-foot">
            <div className="pb-tools-actions">
              <button
                id="pb-tools-portscan-start"
                type="submit"
                className="pb-btn pb-btn-primary pb-tools-btn"
                disabled={loading}
                aria-busy={loading}
              >
                {loading ? <ToolsSpinner small /> : <Icon name="radar" size={15} />}
                {loading ? t('扫描中…') : t('开始扫描')}
              </button>
            </div>
            <span className="pb-tools-actions-hint">
              {t('仅用于扫描你自己拥有或已获得授权的目标。扫描从本机网络直连发起。')}
            </span>
          </div>
        </form>

        {error ? <ToolsError message={errorMsg || ''} /> : null}
      </section>

      {/* ── 扫描结果卡 ─────────────────────────────────────────────────── */}
      <section
        id="pb-tools-portscan-result"
        className="pb-card pb-probe-card pb-tools-result pb-tools-portscan-result pb-tools-tech-panel"
        data-portscan-result={scanState === 'loading' ? 'running' : scanState}
        data-open-count={result && stats ? stats.open : undefined}
        data-host-count={result ? hostCount : undefined}
        aria-live="polite"
      >
        <ProbeCardHead
          icon="radar"
          eyebrow="RECON REPORT"
          title={t('扫描结果')}
          desc={resultDesc}
          aside={
            result && stats ? (
              <div className="pb-probe-card-badges">
                <Badge tone={stats.open > 0 ? 'good' : 'neutral'} dot>
                  {stats.open > 0
                    ? t('发现 {n} 个开放端口', { n: stats.open })
                    : t('未发现开放端口')}
                </Badge>
                <Badge tone="neutral" dot>
                  {t('{n} 个主机', { n: hostCount })}
                </Badge>
              </div>
            ) : loading ? (
              <Badge tone="warn" dot>
                {t('扫描中')}
              </Badge>
            ) : null
          }
        />

        {scanState === 'done' && stats ? (
          <>
            <div className="pb-probe-stats pb-tools-portstat-strip">
              <div className="pb-tools-portstat pb-probe-stat">
                <small>{t('主机数')}</small>
                <strong>{hostCount}</strong>
              </div>
              <div className="pb-tools-portstat pb-probe-stat">
                <small>{t('端口数')}</small>
                <strong>{portCount}</strong>
              </div>
              <div className="pb-tools-portstat pb-probe-stat is-good">
                <small>{t('开放')}</small>
                <strong>{stats.open}</strong>
              </div>
              <div className="pb-tools-portstat pb-probe-stat is-neutral">
                <small>{t('关闭')}</small>
                <strong>{stats.closed}</strong>
              </div>
              <div className="pb-tools-portstat pb-probe-stat is-warn">
                <small>{t('超时 / 过滤')}</small>
                <strong>{stats.filtered}</strong>
              </div>
              <div className="pb-tools-portstat pb-probe-stat">
                <small>{t('耗时')}</small>
                <strong className="is-text">{formatElapsed(result?.elapsed_ms)}</strong>
              </div>
            </div>

            {hostEntries.length === 0 ? (
              <ToolsIdle
                icon="server"
                title={t('没有返回主机结果')}
                text={t('请确认目标主机可解析，或调大超时时间后重试。')}
                className="pb-tools-result-idle"
              />
            ) : null}

            <div className="pb-tools-port-hosts pb-port-hosts">
              {hostEntries.map(([host, rows]) => {
                const openCountForHost = rows.filter((row) => row.status === 'open').length
                const closedCount = rows.filter((row) => row.status === 'closed').length
                const filteredCount = rows.filter((row) => row.status === 'filtered').length
                return (
                  <section key={host} className="pb-tools-port-host pb-port-host" data-host={host}>
                    <div className="pb-tools-port-host-head pb-port-host-head">
                      <div className="pb-tools-port-host-title">
                        <span className="pb-tools-port-host-icon" aria-hidden="true">
                          <Icon name="server" size={15} />
                        </span>
                        <strong>{host}</strong>
                        <span className="pb-tools-port-host-count">
                          {t('{n} 个端口', { n: rows.length })}
                        </span>
                      </div>
                      <div className="pb-tools-port-host-badges">
                        <Badge tone="good" dot>
                          {t('开放 {n}', { n: openCountForHost })}
                        </Badge>
                        <Badge tone="neutral">{t('关闭 {n}', { n: closedCount })}</Badge>
                        <Badge tone="warn">{t('过滤 {n}', { n: filteredCount })}</Badge>
                      </div>
                    </div>

                    {rows.length === 0 ? (
                      <p className="pb-tools-muted pb-tools-port-empty">
                        {t('该主机没有返回端口结果。')}
                      </p>
                    ) : (
                      <div className="pb-tools-table-wrap pb-probe-table-wrap">
                        <table className="pb-tools-table pb-tools-port-table">
                          <colgroup>
                            <col className="pb-port-col-num" />
                            <col className="pb-port-col-svc" />
                            <col className="pb-port-col-status" />
                            <col className="pb-port-col-time" />
                          </colgroup>
                          <thead>
                            <tr>
                              <th scope="col">{t('端口')}</th>
                              <th scope="col">{t('服务')}</th>
                              <th scope="col">{t('状态')}</th>
                              <th scope="col">{t('耗时')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {rows.map((row) => {
                              const status = PORT_STATUS[row.status] || {
                                label: String(row.status),
                                tone: 'neutral' as const,
                              }
                              const service = row.service || serviceByPort.get(Number(row.port)) || '—'
                              return (
                                <tr
                                  key={`${host}-${row.port}`}
                                  className={cn('pb-tools-port-row', `is-${row.status}`)}
                                  data-port={row.port}
                                  data-status={row.status}
                                >
                                  <td className="pb-tools-port-cell">
                                    <span className="pb-tools-port-number">{row.port}</span>
                                  </td>
                                  <td>
                                    <span className="pb-tools-service">{service}</span>
                                  </td>
                                  <td>
                                    <Badge tone={status.tone} dot>
                                      {t(status.label)}
                                    </Badge>
                                  </td>
                                  <td className="pb-tools-port-time-cell">
                                    <span className="pb-tools-port-time">
                                      {row.time !== undefined && row.time !== null && Number.isFinite(Number(row.time))
                                        ? formatMs(row.time, 0)
                                        : '—'}
                                    </span>
                                    {row.error ? (
                                      <span className="pb-tools-port-row-error" title={t(row.error)}>
                                        {t(row.error)}
                                      </span>
                                    ) : null}
                                  </td>
                                </tr>
                              )
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                )
              })}
            </div>
          </>
        ) : null}

        {scanState === 'loading' ? (
          <div className="pb-probe-pending" role="status" aria-live="polite">
            <div className="pb-probe-pending-main">
              <span className="pb-probe-pending-icon" aria-hidden="true">
                <ToolsSpinner />
              </span>
              <div>
                <strong>{t('正在扫描端口…')}</strong>
                <small>
                  {t('正在扫描 {hosts} · {ports} · 超时 {timeout} 秒', {
                    hosts: t('{n} 个主机', { n: previewHosts.length || 1 }),
                    ports: t('{n} 个端口', { n: previewPortCount || 0 }),
                    timeout: timeoutSec || '3',
                  })}
                </small>
              </div>
            </div>
            <div className="pb-probe-pending-rows" aria-hidden="true">
              {[0, 1, 2].map((index) => (
                <span key={index} className="pb-probe-skeleton-row" style={{ animationDelay: `${index * 120}ms` }} />
              ))}
            </div>
          </div>
        ) : null}

        {scanState === 'idle' ? (
          <div className="pb-probe-empty">
            <span className="pb-probe-empty-art" aria-hidden="true">
              <Icon name="radar" size={22} />
            </span>
            <div className="pb-probe-empty-copy">
              <strong>{t('等待扫描')}</strong>
              <small>{t('填写目标主机与端口后开始扫描，各主机的开放、关闭与过滤端口会在这里分组展示。')}</small>
            </div>
          </div>
        ) : null}

        {scanState === 'error' ? (
          <div className="pb-probe-empty is-error">
            <span className="pb-probe-empty-art" aria-hidden="true">
              <Icon name="circle-alert" size={20} />
            </span>
            <div className="pb-probe-empty-copy">
              <strong>{t('本次扫描未返回结果')}</strong>
              <small>{t('请查看上方错误提示，确认目标主机可解析并适当调大超时时间后重试。')}</small>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  )
}
