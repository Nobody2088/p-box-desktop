import { HomeAddress } from '../components/NodeAddress'
import { VisibleRows, moveOption } from '../components/VisibleRows'
import { useMemo, useState } from 'react'
import { OriginControl,useOrigin } from '../components/OriginControl'
import { useI18n } from '../i18n'
import { cn, formatDuration } from '../lib/format'
import { buildNodeLabels, labelForProxyName, localizeCityName, nodeDestination } from '../lib/regions'
import { latencyText, protocolSearch, resolveLatency } from '../lib/nodeUtils'
import { usePbox } from '../lib/usePbox'
import { PBOX_CORE_CHIP } from '../lib/core'
import { GlobeScene, Icon } from '../art'
import { XinghangHeader } from '../components/Chrome'
import { PowerButton } from '../components/PowerButton'
import { RegionFlag } from '../components/RegionFlag'
import { Speed } from '../components/Speed'
import { TrafficChart } from '../components/TrafficChart'
import type { RouteId } from '../lib/types'

export interface XinghangHomeProps {
  onGo: (route: RouteId) => void
  onHelp: () => void
  onModeChoice: () => void
}

export function XinghangHome({ onGo, onHelp, onModeChoice }: XinghangHomeProps) {
  const { t, lang } = useI18n('overview')
  const {
    prefs,
    nodes,
    proxies,
    delays,
    testing,
    testKind, stoppingTests, cancelTests,
    busy,
    currentNodeName,
    isConnected, connectionLabel,
    status,
    uptime,
    traffic,
    selectNode,
    testAll,
    toggleFavorite,
    notify,
  } = usePbox()

  const [query, setQuery] = useState('')
  const [onlyFav, setOnlyFav] = useState(false)

  const modeValue = status?.mode === 'global' || status?.mode === 'direct' ? status.mode : 'rule'
  const modeLabel = modeValue === 'global' ? t('全局模式') : modeValue === 'direct' ? t('直连模式') : t('规则模式')

  const nodeLabels = useMemo(() => buildNodeLabels(nodes, lang), [nodes, lang])
  const currentLabel = useMemo(() => {
    const current = nodes.find((node) => node.name === currentNodeName)
    return (current && nodeLabels[current.id]) || labelForProxyName(currentNodeName || 'P-BOX', lang)
  }, [currentNodeName, lang, nodeLabels, nodes])

  const sortedNodes = useMemo(() => {
    return [...nodes].sort((a, b) => {
      if (a.name === currentNodeName) return -1
      if (b.name === currentNodeName) return 1
      return (a.displayName ?? a.name).localeCompare(b.displayName ?? b.name, lang === 'en' ? 'en' : 'zh-CN')
    })
  }, [currentNodeName, lang, nodeLabels, nodes])

  const list = useMemo(() => {
    const q = query.trim().toLowerCase()
    return sortedNodes.filter((node) => {
      const label = nodeLabels[node.id]?.detail || ''
      const hay = `${label} ${node.displayName ?? node.name} ${protocolSearch(node)} ${node.server} ${node.serverPort}`.toLowerCase()
      return (!q || hay.includes(q)) && (!onlyFav || prefs.favorites.includes(node.name))
    })
  }, [nodeLabels, onlyFav, prefs.favorites, query, sortedNodes])

  const choose = (name: string) => {
    if (!isConnected) {
      notify('info', t('请先连接 P-BOX'), t('连接后才能切换出口节点'))
      return
    }
    if (busy) return
    void selectNode(name)
  }

  const origin = useOrigin(isConnected)
  const destination = currentNodeName && nodes.some(node=>node.name===currentNodeName) ? nodeDestination(currentLabel) : undefined
  const originPlace = origin.state.place
    ? { ...origin.state.place, city: localizeCityName(origin.state.place.city, lang) }
    : undefined
  return (
    <>
      <XinghangHeader active="overview" onGo={onGo} onHelp={onHelp} />
      <main className="pb-home pb-home-b">
        <section className="space" aria-label={t('实时航线')}>
          <GlobeScene origin={originPlace} destination={destination} className={prefs.reduceMotion?'still':''} />
          <div className="over">
            <span className="state">
              <i />
              {t(connectionLabel)}
            </span>
            <span className="time">{formatDuration(uptime)}</span>
            <OriginControl {...origin} connected={isConnected} destination={destination?.city} />
            <HomeAddress />
          </div>
          <div className="console">
            <PowerButton iconSize={27} />
            <div>
              <small>{t('当前节点')}</small>
              <strong>{!nodes.length ? <button type="button" className="pb-inline-link" onClick={() => onGo('nodes')}>{t('添加节点')}</button> : currentNodeName ? currentLabel.label : t('选择节点')}</strong>
            </div>
            <button type="button" onClick={onModeChoice} title={t('切换代理模式')}>
              <Icon name="route" size={16} />
              {modeLabel}
              <Icon name="chevron-down" size={14} />
            </button>
          </div>
        </section>

        <section className="station" aria-label={t('代理节点')}>
          <div className="overview">
            <h3>{t('代理节点')}</h3>
            <button type="button" onClick={() => onGo('nodes')} title={t('打开节点管理')}>
              <Icon name="panels-top-left" size={15} />
              {t('管理')}
            </button>
            <button
              type="button"
              onClick={() => testKind ? cancelTests() : void testAll()}
              disabled={testKind ? stoppingTests : !nodes.length || !!busy}
              title={testKind ? t('停止测速') + ' (Esc)' : t('测试全部节点延迟')}
            >
              <Icon name="gauge" size={17} />
              {testKind ? t('停止测速') : t('测速')}
            </button>
          </div>
          <div className="search">
            <Icon name="search" size={16} />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('搜索节点')}
              aria-label={t('搜索节点')}
            />
            <button
              type="button"
              className={cn('star-btn', onlyFav && 'is-on')}
              onClick={() => setOnlyFav((v) => !v)}
              aria-pressed={onlyFav}
              title={t('只看收藏')}
              aria-label={t('只看收藏')}
            >
              <Icon name="star" size={17} />
            </button>
          </div>
          <div className="list" role="listbox" onKeyDown={moveOption} aria-label={t('节点列表')}>
            {list.length === 0 ? (
              <div className="pb-empty-mini">
                <Icon name="globe" size={28} />
                <p>{nodes.length === 0 ? t('还没有节点') : t('没有匹配的节点')}</p>
                <span>
                  {nodes.length === 0
                    ? t('到「节点」添加分享链接或导入订阅。')
                    : t('换个关键词，或关闭收藏筛选。')}
                </span>
                {nodes.length === 0 && (
                  <button type="button" className="pb-inline-link" onClick={() => onGo('nodes')}>
                    {t('管理节点')} <Icon name="arrow-up-right" size={13} />
                  </button>
                )}
              </div>
            ) : (
              <VisibleRows items={list} height={47}>{(node, position) => {
                const label = nodeLabels[node.id]
                const active = node.name === currentNodeName
                const latency = resolveLatency({ name: node.name, proxies, nodes, delays })
                const testingNode = testing.has(node.name)
                const fav = prefs.favorites.includes(node.name)
                return (
                  <div key={node.id} className={cn('server', active && 'active')} role="option" aria-posinset={position+1} aria-setsize={list.length} aria-selected={active}>
                    <button
                      type="button"
                      onClick={() => choose(node.name)}
                      title={isConnected ? t('切换到 {label}', { label: label?.label || node.name }) : t('请先连接 P-BOX')}
                    >
                      <RegionFlag code={label?.code || 'UNKNOWN'} />
                      <span title={node.displayName ?? node.name}>{node.displayName ?? node.name}</span>
                      {active && <Icon name="check" size={15} />}
                      <small className={cn('ping', latency !== null && latency > 110 && 'amber')}>
                        {latencyText(latency, { testing: testingNode, failure: node.delayFailure, placeholder: '—' })}
                      </small>
                    </button>
                    <button
                      type="button"
                      className={cn(fav && 'on')}
                      onClick={() => toggleFavorite(node.name)}
                      aria-label={fav ? t('取消收藏') : t('收藏节点')}
                      title={fav ? t('取消收藏') : t('收藏节点')}
                    >
                      <Icon name="star" size={15} />
                    </button>
                  </div>
                )
              }}</VisibleRows>
            )}
          </div>
        </section>
      </main>
      <footer>
        <Speed value={isConnected ? traffic.down : 0} />
        <Speed up value={isConnected ? traffic.up : 0} />
        <TrafficChart samples={isConnected ? traffic.samples : []} ariaLabel={t('星航实时流量图')} />
        <div className="engine">
          <small>{t('代理核心')}</small>
          <span
            className="pb-core-static"
            title={t('随应用内置的 P-BOX 魔改 sing-box 核心')}
          >
            <Icon name="layers" size={14} />
            {t(PBOX_CORE_CHIP)}
          </span>
        </div>
      </footer>
    </>
  )
}
