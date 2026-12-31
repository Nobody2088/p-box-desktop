import { Fragment, useEffect, useRef, useState, type FormEvent } from 'react'
import { Icon } from '../../art'
import { Badge } from '../Page'
import { api } from '../../lib/api'
import { cn } from '../../lib/format'
import type { ToolsCertResult, ToolsDnsLeakResult } from '../../lib/types'
import { TechStage, type TechStageTone } from './TechStage'
import { useI18n, type TFunction } from '../../i18n'
import {
  ToolsError,
  ToolsField,
  ToolsIdle,
  ToolsNote,
  ToolsSpinner,
  errorText,
  formatCertDate,
  formatStamp,
  validPort,
} from './shared'
import '../../styles/tools-tech.css'
import '../../styles/tools-tech-utility.css'
import '../../styles/i18n-tools-utility.css'

/* ════════════════════════════════════════════════════════════════════════
   DNS 泄漏检测
   ════════════════════════════════════════════════════════════════════════ */

const LEAK_STEPS = [
  { icon: 'route', title: '连接节点', text: '确保 P-BOX 核心与当前代理节点正在运行' },
  { icon: 'dns', title: '查询测试域名', text: '核心向随机 bash.ws 测试域发起 DNS 查询' },
  { icon: 'shield-check', title: '读取检测结果', text: '汇总出口 IP 与 DNS 解析服务器，判断是否泄漏' },
]

type DnsPhase = 'idle' | 'running' | 'leaked' | 'clean' | 'unknown' | 'error'

/** 长规则文本：优先在逗号后换行（<wbr> 不改变 textContent / innerText）。 */
function BreakableText({ text }: { text: string }) {
  const parts = text.split(/(,)/)
  return (
    <>
      {parts.map((part, index) =>
        part === ',' ? (
          <Fragment key={index}>
            ,<wbr />
          </Fragment>
        ) : (
          <Fragment key={index}>{part}</Fragment>
        ),
      )}
    </>
  )
}

export function DnsLeakTab({ connected, direct = false }: { connected: boolean; direct?: boolean }) {
  const { t } = useI18n('tools-utility')
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<ToolsDnsLeakResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  const available = connected && !direct
  const blocked = !available
  const guidance = !connected
    ? t('请先连接节点，再开始 DNS 泄漏检测。')
    : direct
      ? t('当前为直连模式，DNS 泄漏检测需通过代理节点发起；请先切换到规则或全局代理模式。')
      : t('请切换到规则或全局代理模式后再检测。')
  const steps = direct
    ? [
        { icon: 'route', title: '切换到代理模式', text: '直连模式下不可检测；请先切换到规则或全局代理模式' },
        ...LEAK_STEPS.slice(1),
      ]
    : LEAK_STEPS
  const startTest = async () => {
    if (blocked || request.current) return
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setError(null)
    setResult(null)
    try {
      const data = await api.toolsDnsLeak(controller.signal)
      if (!data?.servers?.length || !data.client_ip) throw Error(t('未收到有效的解析器和出口记录，请重新检测。'))
      if (!controller.signal.aborted) setResult(data)
    } catch (err) {
      if (!controller.signal.aborted) setError(errorText(err, 'DNS 泄漏检测失败，请稍后重试。'))
    } finally {
      request.current = null
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  const servers = result && Array.isArray(result.servers) ? result.servers : []
  const chinaCount = servers.filter((server) => server.is_china).length
  const leakKnown = result ? typeof result.leaked === 'boolean' : false
  const inconclusive =
    !!result &&
    (servers.length === 0 ||
      /无法判断|unable to determine|cannot determine|inconclusive/i.test(result.conclusion || ''))
  const verdict = !result ? 'clean' : !leakKnown || inconclusive ? 'unknown' : result.leaked ? 'leaked' : 'clean'
  const verdictTitle =
    verdict === 'leaked'
      ? t('发现直连 DNS')
      : verdict === 'clean'
        ? t('未发现直连 DNS')
        : t('无法判断 DNS 是否泄漏')
  const verdictIcon = verdict === 'leaked' ? 'shield' : verdict === 'clean' ? 'shield-check' : 'circle-help'

  const phase: DnsPhase = loading
    ? 'running'
    : error
      ? 'error'
      : result
        ? (verdict as 'leaked' | 'clean' | 'unknown')
        : 'idle'

  const stageTone: TechStageTone =
    phase === 'leaked' || phase === 'error'
      ? 'red'
      : phase === 'clean'
        ? 'green'
        : phase === 'unknown'
          ? 'amber'
          : phase === 'idle' && !available
            ? 'amber'
            : 'cyan'

  const statusLabel =
    phase === 'running'
      ? t('检测中')
      : phase === 'error'
        ? t('检测失败')
        : phase === 'leaked'
          ? t('有泄漏风险')
          : phase === 'clean'
            ? t('未发现直连')
            : phase === 'unknown'
              ? t('无法判断')
              : available
                ? t('尚未检测')
                : direct
                  ? t('直连模式不可用')
                  : t('未连接')

  const pillTone =
    phase === 'leaked' || phase === 'error'
      ? 'is-bad'
      : phase === 'clean'
        ? 'is-good'
        : phase === 'unknown'
          ? 'is-warn'
          : phase === 'idle'
            ? 'is-quiet'
            : ''

  const readout: { word?: string; num?: string; unit?: string } =
    phase === 'running'
      ? { word: t('检测中…') }
      : phase === 'error'
        ? { word: t('检测失败') }
        : phase === 'idle'
          ? { word: direct ? t('需切换模式') : t('尚未检测') }
          : { num: String(servers.length), unit: t('解析服务器') }

  const subline = blocked ? guidance
    : phase === 'running' ? t('正在通过核心检测，请保持节点连接…')
    : phase === 'error' ? t('本次检测未能完成；请查看下方错误提示后重试。')
    : result ? t(result.conclusion)
    : t('点击「开始检测」查看实际解析服务器和核心使用的 DNS 上游。')

  const stepState = (index: number): 'done' | 'active' | 'idle' => {
    if (index === 0) return available || result || loading ? 'done' : 'idle'
    if (index === 1) return loading ? 'active' : result ? 'done' : 'idle'
    return result ? 'done' : loading ? 'idle' : 'idle'
  }
  const stepFlag = (index: number): string => {
    if (index === 0 && direct) return t('待切换模式')
    const state = stepState(index)
    if (state === 'done') return t('已完成')
    if (state === 'active') return t('进行中')
    if (index === 0) return t('待连接')
    if (index === 1) return loading ? t('进行中') : t('待执行')
    return t('待执行')
  }

  const chainNodes = [
    {
      key: 'local',
      icon: 'laptop',
      title: t('本机'),
      sub: result?.client_ip || t('客户端出口'),
      cls: 'is-local',
    },
    { key: 'core', icon: 'shield', title: t('P-BOX 核心'), sub: t('DNS 出口'), cls: 'is-core' },
    { key: 'probe', icon: 'globe', title: 'bash.ws', sub: t('8 个测试域'), cls: 'is-probe' },
    {
      key: 'resolver',
      icon: 'server',
      title: result ? t('{n} 个解析', { n: servers.length }) : t('解析服务器'),
      sub: result
        ? chinaCount > 0
          ? t('中国 DNS {n}', { n: chinaCount })
          : servers.length > 0
            ? t('未发现中国 DNS')
            : t('未返回节点')
        : loading
          ? t('解析中…')
          : t('待解析'),
      cls: 'is-resolver',
    },
  ]

  return (
    <div className="pb-tools-tab pb-tools-tab-dnsleak" data-phase={phase}>
      <TechStage
        icon="dns"
        kicker="DNS LEAK SHIELD"
        title={t('DNS 泄漏检测')}
        description={
          direct
            ? t('DNS 泄漏检测需经当前代理节点发起；当前核心运行在直连模式，检测暂不可用。')
            : t('通过当前核心查询 bash.ws 测试域名，结合核心 DNS 路由和解析器记录评估泄漏风险。')
        }
        tone={stageTone}
        className={cn('pb-dns-stage', `is-${phase}`)}
        badges={
          <>
            <Badge tone={direct ? 'warn' : connected ? 'good' : 'warn'} dot>
              {direct ? t('直连模式') : connected ? t('已连接节点') : t('尚未连接节点')}
            </Badge>
            <Badge tone="neutral" dot>
              {direct ? t('需切换到代理模式') : t('经当前核心')}
            </Badge>
          </>
        }
      >
        <div className="pb-dns-hero-main">
          <div className="pb-dns-hero-status">
            <span className="pb-tools-stage-kicker-label">
              <i />
              LEAK VERDICT · BASH.WS PROBE
            </span>
            <span className={cn('pb-tools-stage-pill', pillTone)}>
              <i />
              {statusLabel}
            </span>
          </div>
          <div className="pb-dns-hero-readout">
            {readout.word ? (
              <span className={cn('pb-tools-stage-readout pb-dns-readout is-word', phase === 'running' && 'is-running')}>
                <b>{readout.word}</b>
              </span>
            ) : (
              <span className="pb-tools-stage-readout pb-dns-readout">
                <b>{readout.num}</b>
                <em>{readout.unit}</em>
              </span>
            )}
          </div>
          <p className="pb-dns-hero-sub">{subline}</p>
          <div className="pb-tools-stage-actions pb-dns-hero-actions">
            <button
              id="pb-tools-dnsleak-start"
              type="button"
              className="pb-btn pb-btn-primary pb-tools-btn"
              disabled={loading || blocked}
              title={blocked ? guidance : undefined}
              aria-busy={loading}
              onClick={() => void startTest()}
            >
              {loading ? <ToolsSpinner small /> : <Icon name="shield-check" size={15} />}
              {loading ? t('检测中…') : t('开始检测')}
            </button>
            <span className="pb-dns-hero-hint">
              {direct ? t('直连模式下无法开始检测。') : t('检测过程中请保持当前节点连接。')}
            </span>
          </div>
          {loading && (
            <div className="pb-dns-scan" aria-hidden="true">
              <i />
            </div>
          )}
        </div>

        <div className={cn('pb-dns-instrument', `is-${phase}`)}>
          <div className="pb-dns-instrument-head">
            <span className="pb-tools-stage-kicker-label">
              <i />
              RESOLUTION PATH
            </span>
            <span className="pb-dns-instrument-meta">
              {loading
                ? t('查询中…')
                : result
                  ? t('{n} 个解析节点', { n: servers.length })
                  : t('等待检测')}
            </span>
          </div>
          <div className="pb-dns-chain">
            {chainNodes.map((node, index) => (
              <Fragment key={node.key}>
                {index > 0 && (
                  <span className="pb-dns-link" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                )}
                <div
                  className={cn(
                    'pb-dns-node',
                    node.cls,
                    node.key === 'resolver' && phase === 'leaked' && 'is-alert',
                    node.key === 'resolver' && phase === 'clean' && 'is-safe',
                  )}
                >
                  <span className="pb-dns-node-icon" aria-hidden="true">
                    <Icon name={node.icon} size={14} />
                  </span>
                  <strong>{node.title}</strong>
                  <small>{node.sub}</small>
                </div>
              </Fragment>
            ))}
          </div>

          <ul className="pb-dns-resolvers" aria-label={t('解析服务器预览')}>
            {servers.length > 0 ? (
              <>
                {servers.slice(0, 3).map((server, index) => (
                  <li key={`${server.ip}-${index}`} className={cn('pb-dns-resolver', server.is_china && 'is-china')}>
                    <span className="pb-dns-resolver-dot" aria-hidden="true" />
                    <code>{server.ip || '—'}</code>
                    <span className="pb-dns-resolver-geo">
                      {[server.country, server.isp].filter(Boolean).join(' · ') || t('未知归属')}
                    </span>
                    <em>{server.is_china ? t('中国 DNS') : server.country ? t('境外 DNS') : t('未知归属')}</em>
                  </li>
                ))}
                {servers.length > 3 && (
                  <li className="pb-dns-resolver is-more">
                    <span className="pb-dns-resolver-dot" aria-hidden="true" />
                    <span>
                      {t('另有 {n} 个解析服务器，完整列表见下方结果', { n: servers.length - 3 })}
                    </span>
                  </li>
                )}
              </>
            ) : phase === 'running' ? (
              <>
                <li className="pb-dns-resolver is-ghost" aria-hidden="true">
                  <span className="pb-dns-resolver-dot" />
                  <span className="pb-dns-ghost-line" />
                  <span className="pb-dns-ghost-line is-short" />
                </li>
                <li className="pb-dns-resolver is-ghost" aria-hidden="true">
                  <span className="pb-dns-resolver-dot" />
                  <span className="pb-dns-ghost-line" />
                  <span className="pb-dns-ghost-line is-short" />
                </li>
              </>
            ) : (
              <li className="pb-dns-resolver is-note">
                <span className="pb-dns-resolver-dot" aria-hidden="true" />
                <span>
                  {phase === 'error'
                    ? t('未获取到解析服务器')
                    : phase === 'unknown'
                      ? t('本次未返回解析服务器记录')
                      : phase === 'clean'
                        ? t('未返回解析服务器记录')
                        : t('检测完成后在此显示解析服务器')}
                </span>
              </li>
            )}
          </ul>
        </div>

        <div className="pb-tools-stage-metrics pb-dns-metrics">
          <div className="pb-tools-stage-metric">
            <small>
              <Icon name="server" size={11} /> {t('解析服务器数')}
            </small>
            <strong className={cn(!result && 'is-placeholder')}>
              {result ? servers.length : '—'}
              {result ? <em>{t('个', { n: servers.length })}</em> : null}
            </strong>
            <span>
              {result
                ? t('中国 DNS {china} · 其他 {overseas}', {
                    china: chinaCount,
                    overseas: servers.length - chinaCount,
                  })
                : t('等待解析结果')}
            </span>
          </div>
          <div className="pb-tools-stage-metric">
            <small>
              <Icon name="route" size={11} /> {t('命中规则')}
            </small>
            <strong className="is-text">{result?.matched_rule ? <BreakableText text={result.matched_rule} /> : '—'}</strong>
            <span>{result?.matched_rule ? t('本次查询命中的路由规则') : t('未返回命中规则')}</span>
          </div>
          <div className="pb-tools-stage-metric">
            <small>
              <Icon name="activity" size={11} /> {t('测试 ID')}
            </small>
            <strong className={cn('is-text', !result && 'is-placeholder')}>{result?.test_id || '—'}</strong>
            <span>{result ? t('bash.ws 检测批次标识') : t('每次检测生成唯一标识')}</span>
          </div>
          <div className="pb-tools-stage-metric">
            <small>
              <Icon name="laptop" size={11} /> {t('出口 IP')}
            </small>
            <strong className={cn('is-text', !result && 'is-placeholder')}>{result?.client_ip || '—'}</strong>
            <span>{result ? t('客户端当前出口地址') : t('检测后显示当前出口')}</span>
          </div>
        </div>
      </TechStage>

      <section
        className="pb-card pb-tools-tech-panel pb-dns-flow-card"
        aria-label={t('DNS 泄漏检测流程')}
      >
        <div className="pb-dns-flow-head">
          <div className="pb-dns-flow-head-main">
            <span className="pb-tools-tech-eyebrow">
              <i />
              INSPECTION PIPELINE
            </span>
            <h3>{t('三步完成 DNS 泄漏检测')}</h3>
            <p>{t('先确认节点连接，再由核心发出随机域名查询，最后读取解析服务器与命中规则。')}</p>
          </div>
          <span className="pb-dns-flow-meta">
            <Icon name="clock-3" size={12} /> {t('最多约 45 秒')}
          </span>
        </div>

        <ol className="pb-tools-steps" aria-label={t('DNS 泄漏检测步骤')}>
          {steps.map((step, index) => {
            const state = stepState(index)
            return (
              <li key={step.title} className={cn('pb-tools-step', `is-${state}`)} data-step-state={state}>
                <span className="pb-tools-step-no" aria-hidden="true">
                  {String(index + 1).padStart(2, '0')}
                </span>
                <span className="pb-tools-step-icon" aria-hidden="true">
                  <Icon name={step.icon} size={16} />
                </span>
                <span className="pb-tools-step-body">
                  <strong>{t(step.title)}</strong>
                  <small>{t(step.text)}</small>
                  <span className="pb-dns-step-flag">{stepFlag(index)}</span>
                </span>
              </li>
            )
          })}
        </ol>

        {blocked ? (
          <ToolsNote tone="warn" icon="circle-alert">{guidance}</ToolsNote>
        ) : (
          <ToolsNote icon="info">{t('测试通过核心查询 8 个域名，bash.ws 会看到出口与解析器 IP。')}</ToolsNote>
        )}
      </section>

      {error && (
        <ToolsError
          message={t(error)}
          hint={
            !connected
              ? t('请先连接节点，确保 P-BOX 核心 DNS 正在运行，然后再试一次。')
              : t('请确认核心和节点可用，稍后重试。')
          }
        />
      )}

      {loading && (
        <div className="pb-card pb-tools-tech-panel pb-dns-loading" role="status" aria-live="polite">
          <div className="pb-dns-loading-main">
            <span className="pb-dns-loading-spinner" aria-hidden="true">
              <ToolsSpinner />
            </span>
            <div>
              <strong>{t('正在读取解析记录…')}</strong>
              <small>{t('正在通过本机核心查询 bash.ws 测试域名并读取解析结果，请稍候。')}</small>
            </div>
          </div>
          <div className="pb-dns-scan is-wide" aria-hidden="true">
            <i />
          </div>
          <div className="pb-dns-loading-steps" aria-hidden="true">
            <span className="is-on">{t('本机 → P-BOX 核心')}</span>
            <span className="is-on">{t('8 个随机测试域')}</span>
            <span>{t('读取解析服务器')}</span>
            <span>{t('汇总结论')}</span>
          </div>
        </div>
      )}

      {!loading && !result && !error && (
        <ToolsIdle
          icon="shield-check"
          title={t('尚未进行 DNS 泄漏检测')}
          text={blocked ? guidance : t('点击「开始检测」查看实际解析服务器和核心使用的 DNS 上游。')}
          className="pb-dns-idle"
        />
      )}

      {result && (
        <section
          id="pb-tools-dnsleak-result"
          className="pb-card pb-tools-tech-panel pb-tools-result pb-tools-dnsleak-result"
          data-leak={verdict === 'unknown' ? 'unknown' : String(result.leaked)}
          data-dnsleak-result="done"
          aria-live="polite"
        >
          <div className={cn('pb-tools-leak-banner', `is-${verdict}`)}>
            <span className="pb-tools-leak-banner-icon" aria-hidden="true">
              <Icon name={verdictIcon} size={24} />
            </span>
            <div className="pb-tools-leak-banner-body">
              <span className="pb-tools-leak-kicker">DNS LEAK TEST · VERDICT</span>
              <h3>{verdictTitle}</h3>
              {result.conclusion && <p>{t(result.conclusion)}</p>}
            </div>
            <span className="pb-tools-leak-stamp">
              <Icon name="clock-3" size={13} /> {formatStamp(result.tested_at)}
            </span>
          </div>

          {result.details && <p className="pb-tools-leak-details">{t(result.details)}</p>}
          {result.service_conclusion && <p className="pb-tools-leak-details">bash.ws · {result.service_conclusion}</p>}

          <div className="pb-dns-result-tiles is-quad">
            <div className="pb-dns-tile">
              <small>
                <Icon name="laptop" size={11} /> {t('客户端出口 IP')}
              </small>
              <code title={result.client_ip || undefined}>{result.client_ip || '—'}</code>
              <span>{t('bash.ws 观察到的出口')}</span>
            </div>
            <div className="pb-dns-tile">
              <small>
                <Icon name="server" size={11} /> {t('解析服务器数')}
              </small>
              <code>
                {servers.length}
                <em> {t('个', { n: servers.length })}</em>
              </code>
              <span>
                {t('中国 DNS {china} 个 · 其他 {overseas} 个', {
                  china: chinaCount,
                  overseas: servers.length - chinaCount,
                })}
              </span>
            </div>
            <div className="pb-dns-tile">
              <small>
                <Icon name="activity" size={11} /> {t('测试 ID')}
              </small>
              <code title={result.test_id || undefined}>{result.test_id || '—'}</code>
              <span>{t('bash.ws 检测批次标识')}</span>
            </div>
            <div className="pb-dns-tile">
              <small>
                <Icon name="clock-3" size={11} /> {t('检测时间')}
              </small>
              <code>{formatStamp(result.tested_at)}</code>
              <span>{t('本机时间 · 结果仅保存在当前页面')}</span>
            </div>
          </div>

          <div className="pb-dns-result-tiles is-triple">
            <div className="pb-dns-tile">
              <small>
                <Icon name="route" size={11} /> {t('命中规则')}
              </small>
              {result.matched_rule ? (
                <code title={result.matched_rule}>
                  <BreakableText text={result.matched_rule} />
                </code>
              ) : (
                <code className="is-empty">—</code>
              )}
              <span>
                {result.matched_rule ? t('本次查询命中的路由规则') : t('本次未返回命中规则')}
              </span>
            </div>
            <div className="pb-dns-tile">
              <small>
                <Icon name="dns" size={11} /> {t('DNS 服务器')}
              </small>
              {result.dns_server ? (
                <code title={result.dns_server}>{result.dns_server}</code>
              ) : (
                <code className="is-empty">—</code>
              )}
              <span>
                {result.dns_server ? t('核心实际使用的上游 DNS') : t('本次未返回 DNS 服务器')}
              </span>
            </div>
            <div className="pb-dns-tile">
              <small>
                <Icon name="network" size={11} /> {t('服务器类型')}
              </small>
              {result.dns_server_type ? (
                <code title={result.dns_server_type}>{result.dns_server_type}</code>
              ) : (
                <code className="is-empty">—</code>
              )}
              <span>
                {result.dns_server_type ? t('上游 DNS 传输协议') : t('本次未返回服务器类型')}
              </span>
            </div>
          </div>

          <div className="pb-tools-dns-list-head">
            <div>
              <span className="pb-tools-tech-eyebrow">
                <i />
                RESOLVER NODES
              </span>
              <h4>{t('解析服务器')}</h4>
              <p>
                {t('共 {n} 个 · 中国 DNS {china} 个 · 其他 DNS {overseas} 个', {
                  n: servers.length,
                  china: chinaCount,
                  overseas: servers.length - chinaCount,
                })}
              </p>
            </div>
            <span className={cn('pb-dns-list-badge', chinaCount > 0 ? 'is-china' : verdict === 'clean' && 'is-ok')}>
              <i aria-hidden="true" />
              {chinaCount > 0
                ? t('发现 {n} 个中国 DNS', { n: chinaCount })
                : servers.length > 0
                  ? t('未发现中国 DNS')
                  : t('无解析服务器记录')}
            </span>
          </div>

          {servers.length === 0 ? (
            <div className="pb-dns-empty">
              <span className="pb-dns-empty-icon" aria-hidden="true">
                <Icon name="dns" size={18} />
              </span>
              <div>
                <strong>{t('没有返回 DNS 服务器记录')}</strong>
                <small>
                  {t('可能是测试域名未产生解析记录，或检测结果不完整；可以稍后重新检测。')}
                </small>
              </div>
            </div>
          ) : (
            <ul className="pb-tools-dns-list">
              {servers.map((server, index) => (
                <li
                  key={`${server.ip}-${index}`}
                  className={cn('pb-tools-dns-server', server.is_china && 'is-china')}
                  data-china={server.is_china ? 'true' : 'false'}
                >
                  <span className="pb-tools-dns-server-icon" aria-hidden="true">
                    <Icon name="server" size={15} />
                  </span>
                  <span className="pb-tools-dns-server-main">
                    <code>{server.ip || '—'}</code>
                    <small>
                      {[server.country, server.isp].filter(Boolean).join(' · ') || t('未知归属')}
                    </small>
                  </span>
                  <Badge tone={server.is_china ? 'warn' : 'neutral'} dot>
                    {server.is_china ? t('中国 DNS') : server.country ? t('境外 DNS') : t('未知归属')}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}

/* 网络测速已拆分为独立组件，保持原有导出路径以兼容页面引用。 */
export { SpeedTestTab } from './SpeedTestTab'

/* ════════════════════════════════════════════════════════════════════════
   证书检测
   ════════════════════════════════════════════════════════════════════════ */

function certDaysInfo(
  days: number,
  t: TFunction,
): {
  tone: 'good' | 'warn' | 'bad' | 'neutral'
  label: string
  text: string
} {
  if (!Number.isFinite(days)) return { tone: 'neutral', label: t('未知'), text: t('有效期未知') }
  if (days < 0)
    return {
      tone: 'bad',
      label: t('已过期'),
      text: t('已过期 {n} 天', { n: Math.abs(Math.round(days)) }),
    }
  if (days <= 30) {
    return {
      tone: 'warn',
      label: t('即将过期'),
      text: days === 0 ? t('今天到期') : t('剩余 {n} 天', { n: Math.round(days) }),
    }
  }
  return { tone: 'good', label: t('正常'), text: t('剩余 {n} 天', { n: Math.round(days) }) }
}

function shortIssuer(issuer: string | null | undefined): string {
  if (!issuer) return '—'
  const parts = issuer.split(',').map((part) => part.trim())
  const org = parts.find((part) => /^O=/.test(part))
  if (org) return org.slice(2).replace(/\\,/g, ',')
  const cn = parts.find((part) => /^CN=/.test(part))
  if (cn) return cn.slice(3)
  return issuer
}

const CERT_RING_RADIUS = 82
const CERT_RING_LENGTH = 2 * Math.PI * CERT_RING_RADIUS

export function CertTab() {
  const { t } = useI18n('tools-utility')
  const [host, setHost] = useState('example.com')
  const [port, setPort] = useState('443')
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<ToolsCertResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [errorHint, setErrorHint] = useState<string | null>(null)

  const startCheck = async () => {
    if (loading) return
    const target = host.trim()
    if (!target) {
      setError('请输入要检测的域名或 IP，例如 example.com。')
      setErrorHint(null)
      return
    }
    const portNumber = validPort(port)
    if (portNumber === null) {
      setError('端口需为 1–65535 之间的整数，默认 443。')
      setErrorHint(null)
      return
    }

    setLoading(true)
    setError(null)
    setErrorHint(null)
    setResult(null)
    try {
      const data = await api.toolsCertCheck(target, portNumber)
      if (data && data.error) {
        setError(data.error)
        setErrorHint('已返回部分证书信息，请检查下方内容；也可以更换目标域名或端口后重试。')
      }
      setResult(data)
    } catch (err) {
      setError(errorText(err, '证书检测失败，请稍后重试。'))
      setErrorHint('请确认域名可解析、端口已开放并运行 TLS 服务；IP 地址同样支持检测。')
    } finally {
      setLoading(false)
    }
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void startCheck()
  }

  const days = result ? Number(result.days_remaining) : NaN
  const daysInfo = certDaysInfo(days, t)
  const authorized = !!result?.authorized
  const san = result && Array.isArray(result.san) ? result.san : []
  const hasResult = !!result
  const safeDays = Number.isFinite(days) ? Math.round(days) : null

  /* 有效期弧：剩余天数 / 证书总有效期；缺失日期时退化为按 30 天预警档位估计 */
  let validityDays = 0
  let fraction = 0
  if (result) {
    const from = Date.parse(result.valid_from)
    const to = Date.parse(result.valid_to)
    const span = to - from
    if (Number.isFinite(span) && span > 0) {
      validityDays = Math.max(1, Math.round(span / 86400000))
      if (Number.isFinite(days)) fraction = Math.min(1, Math.max(0, days / validityDays))
    } else if (Number.isFinite(days)) {
      fraction = days < 0 ? 0 : days <= 30 ? Math.max(0.06, (days / 30) * 0.3) : 0.72
    }
  }
  const ringDash = certRingLengthDash(fraction)
  const ringPct = Math.round(fraction * 100)

  const certState = loading
    ? 'loading'
    : result
      ? daysInfo.tone === 'bad'
        ? 'bad'
        : !authorized
          ? 'unauthorized'
          : daysInfo.tone === 'warn'
            ? 'warn'
            : daysInfo.tone === 'good'
              ? 'good'
              : 'unknown'
      : error
        ? 'error'
        : 'idle'

  const stageTone: TechStageTone =
    certState === 'bad' || certState === 'error'
      ? 'red'
      : certState === 'warn' || certState === 'unauthorized' || certState === 'unknown'
        ? 'amber'
        : certState === 'good'
          ? 'green'
          : 'cyan'

  const pillTone =
    certState === 'bad' || certState === 'error'
      ? 'is-bad'
      : certState === 'warn' || certState === 'unauthorized' || certState === 'unknown'
        ? 'is-warn'
        : certState === 'good'
          ? 'is-good'
          : certState === 'idle'
            ? 'is-quiet'
            : ''

  const statusLabel =
    certState === 'loading'
      ? t('检测中')
      : certState === 'bad'
        ? t('已过期')
        : certState === 'unauthorized'
          ? t('校验未通过')
          : certState === 'warn'
            ? t('即将过期')
            : certState === 'good'
              ? t('证书有效')
              : certState === 'unknown'
                ? t('有效期未知')
                : certState === 'error'
                  ? t('检测失败')
                  : t('尚未检测')

  const readoutText =
    certState === 'loading'
      ? t('检测中…')
      : certState === 'bad'
        ? daysInfo.text
        : certState === 'unauthorized' || certState === 'warn' || certState === 'good' || certState === 'unknown'
          ? daysInfo.text
          : certState === 'error'
            ? t('检测失败')
            : t('等待检测')

  const heroSub =
    certState === 'loading'
      ? t('正在连接 {host}:{port} 并读取 TLS 证书链…', {
          host: host.trim() || t('目标主机'),
          port: port || '443',
        })
      : certState === 'error'
        ? t('未能读取目标证书；请检查域名解析、端口连通性与 TLS 服务后重试。')
        : certState === 'idle'
          ? t('输入域名或 IP 与端口，读取目标 TLS 证书链、有效期、SAN 与握手参数。')
          : !authorized
            ? t('已读取 {host}:{port} 的证书，但本机校验未通过；请查看下方详情。', {
                host: result?.host || host.trim(),
                port: result?.port || port,
              })
            : t('已读取 {host}:{port} 的证书链与握手参数。', {
                host: result?.host || host.trim(),
                port: result?.port || port,
              })

  const verdictTone: 'good' | 'warn' | 'bad' | 'neutral' =
    !hasResult || daysInfo.tone === 'neutral'
      ? 'neutral'
      : daysInfo.tone === 'bad'
        ? 'bad'
        : daysInfo.tone === 'warn' || !authorized
          ? 'warn'
          : 'good'

  const verdictTitle = !result
    ? ''
    : daysInfo.tone === 'bad'
      ? authorized
        ? t('证书已过期')
        : t('证书已过期 · 校验未通过')
      : daysInfo.tone === 'warn'
        ? authorized
          ? t('证书即将过期')
          : t('证书即将过期 · 校验未通过')
        : !authorized
          ? t('证书校验未通过')
          : daysInfo.tone === 'good'
            ? t('证书有效')
            : t('证书有效期未知')

  const verdictText = !result
    ? ''
    : !authorized
      ? t('未通过本机证书链或主机名校验；下方信息仍为实际读取到的证书内容。')
      : daysInfo.tone === 'bad'
        ? t('证书已超出有效期，请更换有效证书后再继续使用。')
        : daysInfo.tone === 'warn'
          ? t('证书即将到期，建议尽快更新证书以避免服务中断。')
          : daysInfo.tone === 'good'
            ? t('证书链与主机名校验通过，证书处于有效期内。')
            : t('未能解析证书有效期，请检查证书内容后重试。')

  const verdictIcon = !authorized
    ? 'shield'
    : daysInfo.tone === 'bad'
      ? 'shield'
      : daysInfo.tone === 'warn'
        ? 'clock-3'
        : 'shield-check'

  const ringAria = result
    ? safeDays === null
      ? t('证书有效期未知')
      : safeDays < 0
        ? t('证书已过期 {n} 天', { n: Math.abs(safeDays) })
        : t('剩余有效期 {n} 天', { n: safeDays })
    : certState === 'loading'
      ? t('正在读取证书有效期')
      : certState === 'error'
        ? t('未能读取证书有效期')
        : t('尚未检测证书')

  const issuerShort = shortIssuer(result?.issuer)

  return (
    <div className="pb-tools-tab pb-tools-tab-cert" data-cert-state={certState}>
      <TechStage
        icon="shield-check"
        kicker="TLS CERT INSPECTOR"
        title={t('证书检测')}
        description={t(
          '连接目标的 TLS 端口，读取证书主体、签发者、有效期、SAN 与握手参数；证书链与主机名会在本机完成校验。',
        )}
        tone={stageTone}
        className={cn('pb-cert-stage', `is-${certState}`)}
        badges={
          <>
            <Badge tone={result ? (authorized ? 'good' : 'warn') : 'neutral'} dot>
              {result
                ? authorized
                  ? t('校验通过')
                  : t('校验未通过')
                : certState === 'loading'
                  ? t('正在读取')
                  : t('本机直连')}
            </Badge>
            <Badge tone="neutral" dot>
              {t('不发送业务数据')}
            </Badge>
          </>
        }
      >
        <div className="pb-cert-hero-main">
          <div className="pb-cert-hero-status">
            <span className="pb-tools-stage-kicker-label">
              <i />
              CERTIFICATE POSTURE · VALIDITY
            </span>
            <span className={cn('pb-tools-stage-pill', pillTone)}>
              <i />
              {statusLabel}
            </span>
          </div>
          <div className="pb-cert-hero-readout">
            <span className={cn('pb-tools-stage-readout pb-cert-readout is-word', certState === 'loading' && 'is-running')}>
              <b>{readoutText}</b>
            </span>
          </div>
          <p className="pb-cert-hero-sub">{heroSub}</p>
          <div className="pb-cert-hero-tags">
            <span className="pb-tools-stage-tag">
              <Icon name="laptop" size={11} /> {t('本机直连')}
            </span>
            <span className="pb-tools-stage-tag">
              <Icon name="shield-check" size={11} />{' '}
              {result
                ? authorized
                  ? t('证书链 + 主机名校验通过')
                  : t('校验未通过')
                : t('等待校验')}
            </span>
            <span className="pb-tools-stage-tag">
              <Icon name="key" size={11} /> {result?.protocol || (result ? 'TLS' : t('TLS 握手'))}
            </span>
            {result?.valid_to && (
              <span className="pb-tools-stage-tag">
                <Icon name="clock-3" size={11} />{' '}
                {t('到期 {date}', { date: formatCertDate(result.valid_to).split(' ')[0] })}
              </span>
            )}
          </div>
          {result && !authorized && (
            <div className="pb-tools-stage-warning pb-cert-hero-warning">
              <Icon name="circle-alert" size={13} />
              <span>{t('证书链或主机名校验未通过，请勿在敏感场景继续访问该站点。')}</span>
            </div>
          )}
        </div>

        <div className={cn('pb-cert-instrument', `is-${certState}`)}>
          <div className="pb-cert-instrument-head">
            <span className="pb-tools-stage-kicker-label">
              <i />
              VALIDITY ARC
            </span>
            <span className="pb-cert-instrument-meta">
              {result
                ? t('有效期 {n} 天', { n: validityDays || '—' })
                : certState === 'loading'
                  ? t('读取中…')
                  : certState === 'error'
                    ? t('未获取')
                    : t('等待检测')}
            </span>
          </div>
          <div className="pb-cert-ring-wrap">
            <svg
              className="pb-cert-ring-svg"
              viewBox="0 0 200 200"
              role="img"
              aria-label={ringAria}
              data-fraction={fraction.toFixed(3)}
            >
              <circle className="pb-cert-ring-ticks" cx="100" cy="100" r="94" />
              <circle className="pb-cert-ring-track" cx="100" cy="100" r="82" />
              <circle
                className="pb-cert-ring-progress"
                cx="100"
                cy="100"
                r={CERT_RING_RADIUS}
                strokeDasharray={CERT_RING_LENGTH}
                strokeDashoffset={ringDash}
                transform="rotate(-90 100 100)"
              />
              <circle className="pb-cert-ring-mark" cx="100" cy="18" r="3" />
            </svg>
            <div className="pb-cert-ring-center">
              {result ? (
                <>
                  <span className="pb-cert-ring-cap">
                    {safeDays !== null && safeDays < 0 ? t('已过期') : t('剩余')}
                  </span>
                  <strong>{safeDays !== null ? Math.abs(safeDays) : '—'}</strong>
                  <span className="pb-cert-ring-unit">{t('天', { n: Math.abs(safeDays ?? 0) })}</span>
                </>
              ) : certState === 'loading' ? (
                <>
                  <ToolsSpinner />
                  <span className="pb-cert-ring-wait">{t('检测中')}</span>
                </>
              ) : certState === 'error' ? (
                <>
                  <Icon name="circle-alert" size={22} />
                  <span className="pb-cert-ring-wait">{t('未获取')}</span>
                </>
              ) : (
                <>
                  <Icon name="shield-check" size={22} />
                  <span className="pb-cert-ring-wait">{t('待检测')}</span>
                </>
              )}
            </div>
            <span className="pb-cert-ring-shield" aria-hidden="true">
              <Icon name="shield-check" size={14} />
            </span>
          </div>
          <div className="pb-cert-ring-legend">
            <div className="pb-cert-ring-legend-head">
              <span>{t('有效期弧')}</span>
              <strong>{result ? `${ringPct}%` : '—'}</strong>
            </div>
            <div className="pb-cert-ring-tier">
              <span className={cn('is-good', hasResult && daysInfo.tone === 'good' && 'is-on')}>
                <i aria-hidden="true" /> {t('正常 > 30 天')}
              </span>
              <span className={cn('is-warn', hasResult && daysInfo.tone === 'warn' && 'is-on')}>
                <i aria-hidden="true" /> {t('临期 0–30 天')}
              </span>
              <span className={cn('is-bad', hasResult && daysInfo.tone === 'bad' && 'is-on')}>
                <i aria-hidden="true" /> {t('过期 < 0 天')}
              </span>
            </div>
          </div>
        </div>

        <div className="pb-tools-stage-metrics pb-cert-metrics">
          <div className="pb-tools-stage-metric">
            <small>
              <Icon name="key" size={11} /> {t('TLS 版本')}
            </small>
            <strong className={cn('is-text', !result?.protocol && 'is-placeholder')}>{result?.protocol || '—'}</strong>
            <span>{result?.protocol ? t('TLS 握手协商结果') : t('检测后显示协议版本')}</span>
          </div>
          <div className="pb-tools-stage-metric">
            <small>
              <Icon name="key" size={11} /> {t('加密套件')}
            </small>
            <strong className={cn('is-text', !result?.cipher && 'is-placeholder')}>{result?.cipher || '—'}</strong>
            <span>{result?.cipher ? t('TLS 对称加密套件') : t('检测后显示加密套件')}</span>
          </div>
          <div className="pb-tools-stage-metric">
            <small>
              <Icon name="file-text" size={11} /> {t('签发者')}
            </small>
            <strong className={cn('is-text', !result?.issuer && 'is-placeholder')} title={result?.issuer || undefined}>
              {issuerShort}
            </strong>
            <span>{result?.issuer ? t('证书颁发机构 (Issuer)') : t('检测后显示签发者')}</span>
          </div>
          <div className="pb-tools-stage-metric">
            <small>
              <Icon name="globe" size={11} /> {t('主机名校验')}
            </small>
            <strong
              className={cn('is-text', !result && 'is-placeholder', result && (authorized ? 'is-ok' : 'is-danger'))}
            >
              {result ? (authorized ? t('已通过') : t('未通过')) : '—'}
            </strong>
            <span>{result ? t('证书链 + 主机名 SAN 校验') : t('检测后显示校验结果')}</span>
          </div>
        </div>
      </TechStage>

      <section
        className="pb-card pb-tools-tech-panel pb-cert-target-card"
        aria-label={t('证书检测目标')}
      >
        <div className="pb-tools-card-head pb-cert-target-head">
          <div className="pb-tools-card-title">
            <span className="pb-tools-card-icon" aria-hidden="true">
              <Icon name="shield-check" size={17} />
            </span>
            <div>
              <span className="pb-tools-tech-eyebrow">
                <i />
                TARGET ENDPOINT
              </span>
              <h2>{t('检测目标')}</h2>
              <p>{t('输入域名或 IP 与端口，读取目标 TLS 证书链、有效期与握手参数。')}</p>
            </div>
          </div>
          <Badge tone="neutral" dot>
            {t('本机直连')}
          </Badge>
        </div>

        <form onSubmit={submit} noValidate className="pb-cert-form">
          <div className="pb-cert-form-grid">
            <ToolsField
              htmlFor="pb-tools-cert-host"
              label={t('域名或 IP')}
              aside="HOST"
              className="pb-tools-grow-field pb-cert-host-field"
              hint={t('例如 example.com 或 www.baidu.com')}
            >
              <input
                id="pb-tools-cert-host"
                className="pb-tools-input pb-tools-mono-input"
                type="text"
                placeholder={t('域名或 IP，例如 example.com')}
                autoComplete="off"
                spellCheck={false}
                value={host}
                onChange={(event) => setHost(event.target.value)}
                disabled={loading}
              />
            </ToolsField>
            <ToolsField
              htmlFor="pb-tools-cert-port"
              label={t('端口')}
              aside="PORT"
              className="pb-tools-narrow-field pb-cert-port-field"
              hint={t('默认 443 · 1–65535')}
            >
              <input
                id="pb-tools-cert-port"
                className="pb-tools-input pb-tools-mono-input"
                type="number"
                inputMode="numeric"
                min={1}
                max={65535}
                step={1}
                value={port}
                onChange={(event) => setPort(event.target.value)}
                disabled={loading}
              />
            </ToolsField>
          </div>

          <ToolsNote icon="info">
            {t(
              '检测从本机直连目标端口，仅读取 TLS 握手与证书信息，不会发送业务数据。证书链与主机名会在本机完成校验。',
            )}
          </ToolsNote>

          <div className="pb-tools-form-foot pb-cert-form-foot">
            <div className="pb-tools-actions">
              <button
                id="pb-tools-cert-check"
                type="submit"
                className="pb-btn pb-btn-primary pb-tools-btn"
                disabled={loading}
                aria-busy={loading}
              >
                {loading ? <ToolsSpinner small /> : <Icon name="shield-check" size={15} />}
                {loading ? t('检测中…') : t('检测证书')}
              </button>
            </div>
            <span className="pb-tools-actions-hint">
              {t('支持域名与 IP 地址；默认检测 HTTPS 443 端口。')}
            </span>
          </div>
        </form>

        {error && <ToolsError message={t(error)} hint={errorHint ? t(errorHint) : undefined} />}
      </section>

      <section
        className={cn('pb-card pb-tools-tech-panel pb-cert-detail-card', !result && 'is-placeholder')}
        aria-label={t('证书详情')}
        data-cert-detail={result ? 'done' : loading ? 'loading' : 'empty'}
      >
        <div className="pb-tools-result-head pb-cert-detail-head">
          <div className="pb-tools-result-title">
            <span className="pb-tools-result-icon" aria-hidden="true">
              <Icon name="shield-check" size={17} />
            </span>
            <div>
              <span className="pb-tools-tech-eyebrow">
                <i />
                CERTIFICATE RECORD
              </span>
              <h3>{t('证书详情')}</h3>
              <p>{t('证书链、有效期、SAN 与 TLS 握手信息')}</p>
            </div>
          </div>
          {result ? (
            <Badge tone={verdictTone === 'neutral' ? 'neutral' : verdictTone} dot>
              {statusLabel}
            </Badge>
          ) : (
            <Badge tone="neutral" dot>
              {loading ? t('正在检测') : error ? t('暂无详情') : t('等待检测')}
            </Badge>
          )}
        </div>

        {result ? (
          <div
            id="pb-tools-cert-result"
            className="pb-cert-result"
            data-cert-result="done"
            data-authorized={String(authorized)}
            aria-live="polite"
          >
            {!authorized && (
              <ToolsNote tone="warn" icon="circle-alert" className="pb-tools-result-note">
                {t('证书链或主机名校验未通过，请勿在敏感场景继续访问该站点。')}
              </ToolsNote>
            )}

            <div className={cn('pb-cert-verdict', `is-${verdictTone}`)}>
              <span className="pb-cert-verdict-icon" aria-hidden="true">
                <Icon name={verdictIcon} size={22} />
              </span>
              <div className="pb-cert-verdict-body">
                <span className="pb-cert-target">
                  <Icon name="globe" size={12} /> {result.host || host}:{result.port || port}
                </span>
                <strong className="pb-cert-verdict-title">{verdictTitle}</strong>
                <p>{verdictText}</p>
              </div>
              <span className="pb-cert-verdict-days">{daysInfo.label}</span>
            </div>

            <div className="pb-cert-dates">
              <div className="pb-cert-date-tile">
                <small>
                  <Icon name="clock-3" size={11} /> {t('生效时间')}
                </small>
                <strong title={result.valid_from || undefined}>{formatCertDate(result.valid_from)}</strong>
                <span>{t('Not Before · 证书开始生效')}</span>
              </div>
              <div className="pb-cert-date-tile">
                <small>
                  <Icon name="clock-3" size={11} /> {t('到期时间')}
                </small>
                <strong title={result.valid_to || undefined}>{formatCertDate(result.valid_to)}</strong>
                <span>{t('Not After · 证书到期时间')}</span>
              </div>
              <div
                className={cn('pb-tools-cert-days pb-cert-date-tile pb-cert-days-tile', `is-${daysInfo.tone}`)}
                data-days-tone={daysInfo.tone}
              >
                <small>
                  <Icon name="shield-check" size={11} /> {t('剩余有效期')}
                </small>
                <strong className="pb-cert-days-text">{daysInfo.text}</strong>
                <span className="pb-cert-days-meta">
                  <Badge tone={daysInfo.tone} dot>
                    {daysInfo.label}
                  </Badge>
                  <em>DAY COUNT</em>
                </span>
              </div>
            </div>

            <div className="pb-tools-cert-fields pb-cert-fields">
              <div className="pb-tools-cert-field">
                <small>
                  <Icon name="circle-user-round" size={11} /> {t('主体 (Subject)')}
                </small>
                <span title={result.subject || undefined}>{result.subject || '—'}</span>
              </div>
              <div className="pb-tools-cert-field">
                <small>
                  <Icon name="file-text" size={11} /> {t('签发者 (Issuer)')}
                </small>
                <span title={result.issuer || undefined}>{result.issuer || '—'}</span>
              </div>
              <div className="pb-tools-cert-field">
                <small>
                  <Icon name="key" size={11} /> {t('TLS 协议')}
                </small>
                <code>{result.protocol || '—'}</code>
              </div>
              <div className="pb-tools-cert-field">
                <small>
                  <Icon name="key" size={11} /> {t('加密套件')}
                </small>
                <code>{result.cipher || '—'}</code>
              </div>
              <div className="pb-tools-cert-field">
                <small>
                  <Icon name="tags" size={11} /> {t('序列号 (Serial)')}
                </small>
                <code>{result.serial || '—'}</code>
              </div>
              <div className="pb-tools-cert-field">
                <small>
                  <Icon name="shield-check" size={11} /> {t('授权校验')}
                </small>
                <span className={cn('pb-tools-cert-auth', authorized ? 'is-ok' : 'is-bad')}>
                  {authorized ? (
                    <>
                      <Icon name="circle-check" size={14} /> {t('已通过证书链与主机名校验')}
                    </>
                  ) : (
                    <>
                      <Icon name="circle-alert" size={14} /> {t('未通过校验')}
                    </>
                  )}
                </span>
              </div>
            </div>

            <div className="pb-tools-cert-san pb-cert-san">
              <div className="pb-tools-cert-san-head">
                <div>
                  <span className="pb-tools-tech-eyebrow">
                    <i />
                    SUBJECT ALT NAMES
                  </span>
                  <h4>{t('SAN · 主题备用名称')}</h4>
                </div>
                <span className="pb-cert-san-count">{t('{n} 个', { n: san.length })}</span>
              </div>
              {san.length === 0 ? (
                <p className="pb-tools-muted pb-cert-san-empty">{t('该证书未提供 SAN 扩展。')}</p>
              ) : (
                <ul className="pb-tools-san-list">
                  {san.map((name, index) => (
                    <li key={`${name}-${index}`}>
                      <Icon name="globe" size={12} />
                      <code title={name}>{name}</code>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ) : loading ? (
          <div className="pb-cert-skeleton" role="status" aria-live="polite">
            <div className="pb-cert-skeleton-head">
              <ToolsSpinner small />
              <span>
                {t('正在读取 {target} 的证书链与握手信息…', {
                  target: `${host.trim() || t('目标主机')}:${port || '443'}`,
                })}
              </span>
            </div>
            <div className="pb-cert-skeleton-grid is-three">
              <span className="is-tall" />
              <span className="is-tall" />
              <span className="is-tall" />
            </div>
            <div className="pb-cert-skeleton-grid is-two">
              <span />
              <span />
              <span />
              <span />
            </div>
            <div className="pb-cert-skeleton-grid is-san">
              <span />
              <span />
              <span />
            </div>
          </div>
        ) : (
          <div className="pb-cert-empty">
            <span className="pb-cert-empty-icon" aria-hidden="true">
              <Icon name={error ? 'circle-alert' : 'shield-check'} size={18} />
            </span>
            <div>
              <strong>{error ? t('检测未完成，暂无证书详情') : t('尚未检测证书')}</strong>
              <small>
                {error
                  ? t('请根据上方错误提示修正目标后重新检测，读取到的证书信息会显示在这里。')
                  : t('输入域名或 IP 并点击「检测证书」，有效期与签发信息会显示在这里。')}
              </small>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}

function certRingLengthDash(fraction: number): number {
  const clamped = Math.min(1, Math.max(0, fraction))
  return CERT_RING_LENGTH * (1 - clamped)
}
