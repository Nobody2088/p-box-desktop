import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Icon } from '../art'
import { PageHeader } from '../components/Page'
import { CryptoTab } from '../components/networktools/CryptoTab'
import { IpLookupTab, PingTab, PortScanTab } from '../components/networktools/ProbeTabs'
import { SiteCheckTab } from '../components/networktools/SiteCheckTab'
import { CertTab, DnsLeakTab, SpeedTestTab } from '../components/networktools/UtilityTabs'
import { FALLBACK_META, ToolsSpinner, normalizeToolsMeta } from '../components/networktools/shared'
import { useI18n, useT } from '../i18n'
import { api } from '../lib/api'
import { cn } from '../lib/format'
import type { ToolsMeta } from '../lib/types'
import { usePbox } from '../lib/usePbox'
import '../styles/pages-tools.css'
import '../styles/tools-tech.css'
import '../styles/tools-tech-guide.css'
import '../styles/i18n-tools-guide.css'
import '../styles/tools-business.css'

type ToolsTabId =
  | 'guide'
  | 'iplookup'
  | 'ping'
  | 'portscan'
  | 'sitecheck'
  | 'dnsleak'
  | 'speedtest'
  | 'crypto'
  | 'cert'

interface ToolsTabDef {
  id: ToolsTabId
  label: string
  icon: string
  hint: string
}

const TABS: ToolsTabDef[] = [
  { id: 'guide', label: '工具概览', icon: 'layout-grid', hint: '网络工具的能力与探测方式一览' },
  { id: 'iplookup', label: 'IP 查询', icon: 'map-pin', hint: '查询当前出口与任意 IP 的归属、地区与运营商' },
  { id: 'ping', label: 'Ping 测试', icon: 'activity', hint: 'TCP / ICMP / HTTP 延迟与丢包测试' },
  { id: 'portscan', label: '端口扫描', icon: 'radar', hint: '批量探测主机 TCP 端口开放状态' },
  { id: 'sitecheck', label: '站点连通', icon: 'globe-2', hint: '检测国际、AI、国内站点，支持自建分组与站点' },
  { id: 'dnsleak', label: 'DNS 泄漏检测', icon: 'dns', hint: '经当前 P-BOX 核心检测 DNS 解析是否泄漏' },
  { id: 'speedtest', label: '网络测速', icon: 'gauge', hint: '多源双向测速：延迟/抖动、下载/上传、实时仪表与历史' },
  { id: 'crypto', label: '加密工具', icon: 'key', hint: 'Base64 / URL / 哈希 / AES / JWT / UUID 本地工具' },
  { id: 'cert', label: '证书检测', icon: 'shield-check', hint: '读取并校验证书的有效期、SAN 与握手信息' },
]

interface GuideCard {
  id: Exclude<ToolsTabId, 'guide'>
  label: string
  icon: string
  description: string
  route: '本机直连' | '经当前代理' | '直连 / 代理' | '仅本机'
}

const GUIDE_CARDS: GuideCard[] = [
  {
    id: 'iplookup',
    label: 'IP 查询',
    icon: 'map-pin',
    description: '查看当前网络出口或任意 IP 的归属地、城市与运营商。',
    route: '直连 / 代理',
  },
  {
    id: 'ping',
    label: 'Ping 测试',
    icon: 'activity',
    description: '用 TCP、ICMP 或 HTTP 探测目标，查看每一跳延迟与丢包。',
    route: '本机直连',
  },
  {
    id: 'portscan',
    label: '端口扫描',
    icon: 'radar',
    description: '批量扫描主机 TCP 端口，快速识别开放、关闭与过滤状态。',
    route: '本机直连',
  },
  {
    id: 'sitecheck',
    label: '站点连通',
    icon: 'globe-2',
    description: '一键检查国际、AI 与国内站点，支持自建分组与站点。',
    route: '本机直连',
  },
  {
    id: 'dnsleak',
    label: 'DNS 泄漏检测',
    icon: 'dns',
    description: '通过 bash.ws 测试域名，确认 DNS 解析是否经当前节点发出。',
    route: '经当前代理',
  },
  {
    id: 'speedtest',
    label: '网络测速',
    icon: 'gauge',
    description: 'Ookla / Cloudflare / Fast.com 多源双向测速，支持直连与当前代理、多线程与时长、服务器选择、实时曲线动画和历史。',
    route: '直连 / 代理',
  },
  {
    id: 'crypto',
    label: '加密工具',
    icon: 'key',
    description: 'Base64、URL、哈希、AES、JWT 与 UUID，仅在本机处理。',
    route: '仅本机',
  },
  {
    id: 'cert',
    label: '证书检测',
    icon: 'shield-check',
    description: '读取 TLS 证书主体、签发者、有效期、SAN 与握手参数。',
    route: '本机直连',
  },
]

const RADAR_BARS = [5, 9, 7, 12, 8, 14, 10, 6, 11, 8, 13, 7]

function GuideTab({
  setTab,
  isConnected,
  directMode,
  nodeLabel,
}: {
  setTab: (id: ToolsTabId) => void
  isConnected: boolean
  directMode: boolean
  nodeLabel: string
}) {
  const t = useT('tools-guide')
  return (
    <div className="pb-tools-tab pb-tools-tab-guide">
      <section
        className={cn(
          'pb-tools-stage is-display pb-tools-guide-hero',
          isConnected && !directMode ? 'is-online' : 'is-offline',
        )}
        data-tone={isConnected && !directMode ? 'green' : 'amber'}
        aria-labelledby="pb-tools-guide-title"
      >
        <div className="pb-tools-stage-decor" aria-hidden="true">
          <span className="pb-tools-stage-grid" />
          <span className="pb-tools-stage-glow is-a" />
          <span className="pb-tools-stage-glow is-b" />
          <span className="pb-tools-stage-orbit" />
          <span className="pb-tools-stage-orbit is-inner" />
          <span className="pb-tools-stage-orbit is-local" />
        </div>

        <div className="pb-tools-guide-hero-copy">
          <div className="pb-tools-guide-hero-head">
            <span className="pb-tools-stage-mark" aria-hidden="true">
              <Icon name="radar" size={19} />
            </span>
            <div className="pb-tools-stage-copy">
              <span className="pb-tools-stage-kicker">
                <i aria-hidden="true" />
                LOCAL NETWORK TOOLKIT
              </span>
              <h2 id="pb-tools-guide-title">
                {t('把本机网络，')}
                <br />
                <em>{t('看清楚。')}</em>
              </h2>
            </div>
          </div>
          <p className="pb-tools-guide-lead">
            {t(
              '网络工具把常用的本机网络诊断集中在一个工作台：查询出口与 IP 归属、测试延迟和端口、检查站点连通、DNS 泄漏与 TLS 证书，也提供不上传数据的本地加解密工具。',
            )}
          </p>
          <div className="pb-tools-guide-pills">
            <span>
              <Icon name="laptop" size={13} /> {t('本机直连探测')}
            </span>
            <span>
              <Icon name={directMode ? 'zap' : 'route'} size={13} />{' '}
              {directMode ? t('直连模式 · 不经过节点') : t('经当前节点探测')}
            </span>
            <span>
              <Icon name="shield-check" size={13} /> {t('加密工具本机处理')}
            </span>
          </div>
          <div className="pb-tools-guide-hero-actions pb-tools-stage-actions">
            <button
              type="button"
              id="pb-tools-guide-cta-ip"
              className="pb-btn pb-btn-primary pb-tools-btn"
              onClick={() => setTab('iplookup')}
            >
              <Icon name="map-pin" size={15} /> {t('查询当前出口')}
            </button>
            <button
              type="button"
              id="pb-tools-guide-cta-ping"
              className="pb-btn pb-btn-ghost pb-tools-btn"
              onClick={() => setTab('ping')}
            >
              <Icon name="activity" size={15} /> {t('开始 Ping')}
            </button>
          </div>
          <div className={cn('pb-tools-guide-conn', isConnected && !directMode ? 'is-on' : 'is-off')} role="status">
            <span className="pb-tools-guide-conn-dot" aria-hidden="true" />
            {directMode ? (
              <span>
                {t('当前核心运行在直连模式：出口查询与代理测速走直连，不经过当前节点；DNS 泄漏检测需先切换到规则或全局代理模式。')}
              </span>
            ) : isConnected ? (
              <span>
                {t('当前已连接{node}：查询当前出口、DNS 泄漏检测与代理测速将经当前 P-BOX 节点。', {
                  node: nodeLabel ? ` · ${nodeLabel}` : '',
                })}
              </span>
            ) : (
              <span>
                {t('当前未连接：IP 查询返回本机公网出口；DNS 泄漏检测与代理测速需先连接节点。')}
              </span>
            )}
          </div>
        </div>

        <div className="pb-tools-guide-radar" data-on={isConnected && !directMode ? 'true' : 'false'} aria-hidden="true">
          <div className="pb-tools-guide-radar-grid" />
          <div className="pb-tools-guide-radar-top">
            <span className="pb-tools-guide-radar-label">
              <i />
              LIVE TOPOLOGY
            </span>
            <span className="pb-tools-guide-radar-state">
              <i />
              {directMode ? 'DIRECT MODE' : isConnected ? 'NODE LINKED' : 'DIRECT ONLY'}
            </span>
          </div>
          <div className="pb-tools-radar-rings">
            <i />
            <i />
            <i />
            <i />
          </div>
          <span className="pb-tools-radar-sweep" />
          <svg
            className="pb-tools-guide-radar-route"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            focusable="false"
          >
            <path d="M14 70 Q 26 58 47 51" />
            <path d="M53 48 Q 70 36 83 27" className={isConnected ? 'is-on' : 'is-off'} />
            <path d="M56 54 Q 74 62 85 79" />
            <circle cx="14" cy="70" r="0.9" />
            <circle cx="83" cy="27" r="0.9" className={isConnected ? 'is-on' : 'is-off'} />
            <circle cx="85" cy="79" r="0.9" />
          </svg>
          <span className="pb-tools-radar-core">
            <Icon name="radar" size={30} />
          </span>
          <span className="pb-tools-radar-tag is-origin">{t('本机')}</span>
          <span className="pb-tools-radar-tag is-proxy">{directMode ? t('直连出口') : t('当前节点')}</span>
          <span className="pb-tools-radar-tag is-target">{t('目标')}</span>
          <span className="pb-tools-radar-readout">NETWORK · DIAGNOSTICS</span>
          <span className="pb-tools-radar-meta">
            <b>08</b> TOOLS · <b>01</b> LOCAL
          </span>
          <span className="pb-tools-radar-bars">
            {RADAR_BARS.map((height, index) => (
              <i key={index} style={{ height: `${height}px` }} />
            ))}
          </span>
        </div>
      </section>

      <section className="pb-tools-guide-section">
        <div className="pb-tools-guide-section-head">
          <div className="pb-tools-guide-section-title">
            <span className="pb-tools-guide-kicker">
              <i aria-hidden="true" />
              TOOLBOX
            </span>
            <h3>{t('工具速览')}</h3>
          </div>
          <span className="pb-tools-guide-section-meta">
            <span className="pb-tools-guide-section-count">08</span>
            {t('个工具 · 点击卡片直接打开')}
          </span>
        </div>
        <div className="pb-tools-guide-grid">
          {GUIDE_CARDS.map((item, index) => {
            const cardRoute = directMode
              ? item.id === 'dnsleak'
                ? t('当前模式不可用')
                : item.id === 'speedtest' || item.id === 'iplookup'
                  ? t('直连')
                  : t(item.route)
              : t(item.route)
            const cardIsProxyTag =
              !directMode && (item.route === '经当前代理' || item.route === '直连 / 代理')
            return (
            <button
              key={item.id}
              type="button"
              className="pb-tools-guide-card"
              data-tab-target={item.id}
              onClick={() => setTab(item.id)}
            >
              <span className="pb-tools-guide-card-head">
                <span className="pb-tools-guide-card-icon" aria-hidden="true">
                  <Icon name={item.icon} size={18} />
                </span>
                <span className="pb-tools-guide-card-body">
                  <span className="pb-tools-guide-card-top">
                    <strong>{t(item.label)}</strong>
                    <span
                      className={cn(
                        'pb-tools-guide-card-tag',
                        cardIsProxyTag && 'is-proxy',
                      )}
                    >
                      {cardRoute}
                    </span>
                  </span>
                  <span className="pb-tools-guide-card-desc">{t(item.description)}</span>
                </span>
                <span className="pb-tools-guide-card-arrow" aria-hidden="true">
                  <Icon name="arrow-right" size={15} />
                </span>
              </span>
              <span className="pb-tools-guide-card-foot" aria-hidden="true">
                <span className="pb-tools-guide-card-code">
                  TOOL {String(index + 1).padStart(2, '0')}
                </span>
                <span className="pb-tools-guide-card-rule" />
                <span className="pb-tools-guide-card-open">OPEN</span>
              </span>
            </button>
            )
          })}
        </div>
      </section>

      <section className="pb-tools-guide-section">
        <div className="pb-tools-guide-section-head">
          <div className="pb-tools-guide-section-title">
            <span className="pb-tools-guide-kicker">
              <i aria-hidden="true" />
              ROUTING &amp; NOTES
            </span>
            <h3>{t('探测方式')}</h3>
          </div>
          <span className="pb-tools-guide-section-meta">{t('请求从哪里发出，一目了然')}</span>
        </div>
        <div className="pb-tools-guide-notes-grid">
          <div className="pb-tools-guide-routes">
            <div className="pb-tools-guide-route">
              <div className="pb-tools-guide-route-rail" aria-hidden="true">
                <span className="pb-tools-guide-route-icon is-direct">
                  <Icon name="laptop" size={19} />
                </span>
                <span className="pb-tools-guide-route-wire" />
                <span className="pb-tools-guide-route-no">01</span>
              </div>
              <div className="pb-tools-guide-route-body">
                <span className="pb-tools-guide-route-kicker">DIRECT · LOCAL EGRESS</span>
                <div className="pb-tools-guide-route-title">
                  <strong>{t('本机网络直连')}</strong>
                  <span className="pb-tools-guide-route-chip">{t('不经代理')}</span>
                </div>
                <p>
                  {directMode
                    ? t('直连模式下，Ping 测试、端口扫描、站点连通、证书检测与 IP 查询都从本机网络直连发起，不经过当前节点。')
                    : t(
                        'Ping 测试、端口扫描、站点连通与证书检测从本机网络直连发起；未连接节点时，IP 查询也直接使用本机公网出口。查询任意 IP 的归属信息始终从本机直连发起。',
                      )}
                </p>
              </div>
            </div>
            <div className="pb-tools-guide-route">
              <div className="pb-tools-guide-route-rail" aria-hidden="true">
                <span className="pb-tools-guide-route-icon is-proxy">
                  <Icon name="route" size={19} />
                </span>
                <span className="pb-tools-guide-route-wire is-proxy" />
                <span className="pb-tools-guide-route-no is-proxy">02</span>
              </div>
              <div className="pb-tools-guide-route-body">
                <span className="pb-tools-guide-route-kicker">PROXY · VIA PBOX CORE</span>
                <div className="pb-tools-guide-route-title">
                  <strong>{t('经当前 P-BOX 代理 / 核心')}</strong>
                  <span className={cn('pb-tools-guide-route-chip', !directMode && 'is-proxy')}>
                    {directMode ? t('当前不可用') : t('需先连接节点')}
                  </span>
                </div>
                <p>
                  {directMode
                    ? t('当前核心运行在直连模式，不经过节点：DNS 泄漏检测暂不可用；出口查询与网络测速请使用直连。切换到规则或全局代理模式后可经当前节点检测。')
                    : t(
                        '已连接时，「查询当前出口」走当前节点；DNS 泄漏检测通过运行中的 P-BOX 核心 DNS 发起查询；代理测速经当前节点多线程下载与上传、测量延迟 / 抖动。未连接时，DNS 泄漏检测与代理测速会返回明确错误（可切换直连测速）。',
                      )}
                </p>
              </div>
            </div>
          </div>
          <div className="pb-tools-guide-aside">
            <div className="pb-tools-guide-aside-card">
              <span className="pb-tools-guide-aside-top">
                <span className="pb-tools-guide-aside-icon" aria-hidden="true">
                  <Icon name="info" size={16} />
                </span>
                <span className="pb-tools-guide-aside-kicker">SCOPE</span>
              </span>
              <strong>{t('与 Web 端的分工')}</strong>
              <p>
                {t('DNS 提供商配置、DDNS 同步、SSL 证书签发仍由 Web 端提供；本机同步提供常用诊断与本地工具。')}
              </p>
            </div>
            <div className="pb-tools-guide-aside-card is-warn">
              <span className="pb-tools-guide-aside-top">
                <span className="pb-tools-guide-aside-icon" aria-hidden="true">
                  <Icon name="circle-alert" size={16} />
                </span>
                <span className="pb-tools-guide-aside-kicker">NOTICE</span>
              </span>
              <strong>{t('使用须知')}</strong>
              <p>
                {t('仅扫描或探测您拥有、或已获得明确授权的目标；加密工具只做本地数据处理，请妥善保管密钥与明文，不要在不可信设备上保留敏感内容。')}
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}

type MetaState = 'loading' | 'ready' | 'fallback'

// Local built-in metadata only. Never cache diagnostic results, errors or user input.
let toolsMeta: { value: ToolsMeta; until: number } | undefined
export function NetworkToolsPage() {
  const { t } = useI18n('tools-guide')
  const { isConnected, currentNodeName, currentNode, status } = usePbox()
  const [tab, setTab] = useState<ToolsTabId>('guide')
  const [visited, setVisited] = useState(() => new Set<ToolsTabId>(['guide']))
  const [meta, setMeta] = useState<ToolsMeta>(FALLBACK_META)
  const [metaState, setMetaState] = useState<MetaState>('loading')
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])

  const nodeLabel = currentNode?.displayName ?? (currentNodeName || status?.selectedNode || '')
  const directMode = !!status?.running && status?.mode === 'direct'

  const loadMeta = useCallback(async () => {
    if (toolsMeta && performance.now() < toolsMeta.until) {
      setMeta(toolsMeta.value)
      setMetaState('ready')
      return
    }
    setMetaState('loading')
    try {
      const raw = await api.toolsMeta()
      const value = normalizeToolsMeta(raw)
      if (Array.isArray(raw?.common_ports) && Array.isArray(raw?.ping_types)) toolsMeta = {value, until: performance.now()+60_000}
      setMeta(value)
      setMetaState('ready')
    } catch {
      // Keep the built-in defaults so every tab remains usable when meta fails.
      setMeta((prev) => prev || FALLBACK_META)
      setMetaState('fallback')
    }
  }, [])

  useEffect(() => {
    void loadMeta()
  }, [loadMeta])

  const switchTab = useCallback((next: ToolsTabId) => {
    setVisited(prev => prev.has(next) ? prev : new Set(prev).add(next))
    setTab(next)
    // The tab bar sits at the top of the page; bring the active tab and the
    // freshly opened panel into view on narrow layouts without moving focus.
    window.setTimeout(() => {
      try {
        const activeBtn = document.getElementById(`pb-tools-tab-${next}`)
        const scroller = activeBtn?.closest('.pb-tools-tabs') as HTMLElement | null
        if (activeBtn && scroller) {
          const tabRect = activeBtn.getBoundingClientRect()
          const scrollerRect = scroller.getBoundingClientRect()
          const target = scroller.scrollLeft + (tabRect.left - scrollerRect.left) - (scrollerRect.width - tabRect.width) / 2
          scroller.scrollTo({ left: Math.max(0, target) })
        }
      } catch {
        /* ignore */
      }
      try {
        document.querySelector('.pb-submain')?.scrollTo?.({ top: 0 })
      } catch {
        /* ignore */
      }
      if (window.innerWidth <= 760) window.scrollTo?.({ top: 0 })
    }, 0)
  }, [])

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next = -1
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % TABS.length
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + TABS.length) % TABS.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = TABS.length - 1
    if (next < 0) return
    event.preventDefault()
    switchTab(TABS[next].id)
    tabRefs.current[next]?.focus()
  }

  const metaLoading = metaState === 'loading'

  return (
    <div className="pb-page pb-page-tools pb-tools-page">
      <PageHeader
        eyebrow="NETWORK TOOLS"
        icon="radar"
        title={t('网络工具')}
        description={t(
          '网络诊断会访问目标地址或检测服务。加密工具仅在本机处理输入内容。',
        )}
        actions={
          <div
            className={cn('pb-tools-head-status', directMode ? 'is-direct' : isConnected ? 'is-on' : 'is-off')}
            role="status"
            aria-live="polite"
            title={directMode ? t('当前核心运行在直连模式，不经过节点') : t('连接状态来自本机 P-BOX 核心')}
          >
            <span className="pb-tools-head-status-dot" aria-hidden="true" />
            <span className="pb-tools-head-status-main">
              <strong>{directMode ? t('直连模式') : isConnected ? t('已连接') : t('未连接')}</strong>
              <small>
                {directMode
                  ? t('不经过当前节点')
                  : isConnected
                    ? nodeLabel || t('当前节点')
                    : t('本机直连 · 代理功能未启用')}
              </small>
            </span>
          </div>
        }
      />

      <div className="pb-tools-tabbar">
        <div className="pb-tools-tabs" role="tablist" aria-label={t('网络工具功能')}>
          {TABS.map((item, index) => {
            const active = tab === item.id
            return (
              <button
                key={item.id}
                ref={(node) => {
                  tabRefs.current[index] = node
                }}
                id={`pb-tools-tab-${item.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`pb-tools-panel-${item.id}`}
                tabIndex={active ? 0 : -1}
                className={cn('pb-tools-tab-btn', active && 'is-active')}
                onClick={() => switchTab(item.id)}
                onKeyDown={(event) => onTabKeyDown(event, index)}
                title={item.id === 'dnsleak' && directMode ? t('当前模式不可用') : t(item.hint)}
              >
                <Icon name={item.icon} size={15} />
                <span>{t(item.label)}</span>
              </button>
            )
          })}
        </div>
        <span className="pb-tools-tabbar-meta">
          <Icon name="shield-check" size={13} />
          {t('本机处理 · 数据不上传')}
        </span>
      </div>

      {metaState === 'loading' && (
        <div className="pb-tools-meta-strip" role="status" aria-live="polite">
          <ToolsSpinner small />
          <span>{t('正在加载常用端口与站点清单…')}</span>
        </div>
      )}
      {metaState === 'fallback' && (
        <div className="pb-tools-alert pb-tools-meta-alert" role="alert">
          <Icon name="circle-alert" size={16} />
          <div className="pb-tools-alert-body">
            <span>{t('工具配置加载失败，已使用内置默认配置。常用端口与站点清单可能与本机引擎不一致。')}</span>
          </div>
          <button type="button" className="pb-tools-inline-btn" onClick={() => void loadMeta()}>
            <Icon name="refresh-cw" size={13} /> {t('重新加载')}
          </button>
        </div>
      )}

      <div className="pb-tools-panels">
        {TABS.map((item) => (
          <div
            key={item.id}
            id={`pb-tools-panel-${item.id}`}
            role="tabpanel"
            aria-labelledby={`pb-tools-tab-${item.id}`}
            data-tab={item.id}
            className="pb-tools-panel"
            hidden={tab !== item.id}
          >
            {visited.has(item.id) && <>
            {item.id === 'guide' && (
              <GuideTab setTab={switchTab} isConnected={isConnected} directMode={directMode} nodeLabel={nodeLabel} />
            )}
            {item.id === 'iplookup' && (
              <IpLookupTab active={tab === 'iplookup'} connected={isConnected} directMode={directMode} />
            )}
            {item.id === 'ping' && <PingTab meta={meta} />}
            {item.id === 'portscan' && <PortScanTab meta={meta} />}
            {item.id === 'sitecheck' && <SiteCheckTab meta={meta} metaLoading={metaLoading} />}
            {item.id === 'dnsleak' && (
              <DnsLeakTab
                key={JSON.stringify([isConnected, status?.transition, status?.startTime, status?.mode, status?.mixedPort, currentNodeName, status?.egress])}
                connected={isConnected && !status?.transition}
                direct={status?.mode === 'direct'}
              />
            )}
            {item.id === 'speedtest' && (
              <SpeedTestTab meta={meta} isConnected={isConnected} directMode={directMode} />
            )}
            {item.id === 'crypto' && <CryptoTab />}
            {item.id === 'cert' && <CertTab />}
            </>}
          </div>
        ))}
      </div>

      <div className="pb-footnote">
        <Icon name="shield-check" size={14} />
        <span>
          {t(
            '网络工具的诊断请求由本机 P-BOX 引擎发起或转发；工具输入与结果只保存在当前页面内存中，不会上传到远程服务器。仅对您拥有或已获授权的目标进行探测。',
          )}
        </span>
      </div>
    </div>
  )
}

export default NetworkToolsPage
