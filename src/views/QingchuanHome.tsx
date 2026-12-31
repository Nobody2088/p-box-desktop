import { HomeAddress } from '../components/NodeAddress'
import { useMemo } from 'react'
import { formatDuration } from '../lib/format'
import { latencyText, resolveLatency } from '../lib/nodeUtils'
import { usePbox } from '../lib/usePbox'
import { PBOX_CORE_CHIP, PBOX_CORE_NAME } from '../lib/core'
import { buildNodeLabels, labelForProxyName } from '../lib/regions'
import { useI18n } from '../i18n'
import { ForestScene, Icon } from '../art'
import { PowerButton } from '../components/PowerButton'
import { RegionFlag } from '../components/RegionFlag'
import { Speed } from '../components/Speed'
import { TrafficChart } from '../components/TrafficChart'
import { Segmented, SwitchControl, SettingRow } from '../components/controls'
import { QingchuanTitlebar } from '../components/Chrome'
import type { RouteId } from '../lib/types'

export interface HomeProps {
  onGo: (route: RouteId) => void
  onNodePicker: () => void
  onHelp: () => void
}

export function QingchuanHome({ onGo, onNodePicker, onHelp }: HomeProps) {
  const { t, lang } = useI18n('overview')
  const {
    prefs,
    status,
    nodes,
    proxies,
    delays,
    currentNodeName,
    isConnected, connectionLabel, powerLabel,
    uptime,
    traffic,
    busy,
    testingAll,
    systemProxyOn,
    tunOn,tunSupported,
    setMode,
    toggleSystemProxy,
    toggleTun,
  } = usePbox()

  const modeValue = status?.mode === 'global' || status?.mode === 'direct' ? status.mode : 'rule'
  const latency = currentNodeName
    ? resolveLatency({ name: currentNodeName, proxies, nodes, delays })
    : null
  const modeLabel = modeValue === 'global' ? t('全局模式') : modeValue === 'direct' ? t('直连模式') : t('规则模式')
  const currentLabel = useMemo(() => {
    const labels = buildNodeLabels(nodes, lang)
    const current = nodes.find((node) => node.name === currentNodeName)
    return (current && labels[current.id]) || labelForProxyName(currentNodeName || 'P-BOX', lang)
  }, [currentNodeName, lang, nodes])

  return (
    <>
      <main className="pb-home pb-home-a">
        <QingchuanTitlebar />
        <section className="summit">
          <div className="forest">
            <ForestFade />
          </div>
          <div className="over">
            <div className="bigstate">
              <span className="state">
                <i />
                {t(connectionLabel)}
              </span>
            </div>
            <span className="time">{formatDuration(uptime)}</span>
            <div className="conn">
              <PowerButton iconSize={31} />
              <div>
                <b>{t(powerLabel)}</b>
                <span>
                  {t(PBOX_CORE_NAME)} · {modeLabel}
                </span>
              </div>
            </div>
          </div>
        </section>

        <div className="fields">
          <div className="controls">
            <div className="notch">
              <h3>{t('当前节点')}</h3>
              <button
                type="button"
                className="nodepick no-drag"
                onClick={nodes.length ? onNodePicker : () => onGo('nodes')}
                title={nodes.length ? t('切换当前节点') : t('添加节点')}
                aria-label={!nodes.length ? t('添加节点') : t('当前节点 {label}，点击切换', { label: currentLabel.label })}
              >
                <RegionFlag code={currentLabel.code} />
                <strong title={currentNodeName ? currentLabel.label : undefined}>{!nodes.length ? t('添加节点') : currentNodeName ? currentLabel.label : t('选择节点')}</strong>
                {!!nodes.length && currentNodeName && <small className={latency !== null && latency > 110 ? 'ping amber' : 'ping'}>
                  {latency !== null && latency > 0 ? `${latency} ms` : latencyText(latency, { testing: testingAll, failure: nodes.find(node => node.name === currentNodeName)?.delayFailure })}
                </small>}
                <Icon name="chevron-right" size={16} />
              </button>
            </div>
            <HomeAddress />
            <SettingRow icon="cpu" title={t('代理核心')}>
              <span
                className="pb-core-static"
                title={t('随应用内置的 P-BOX 魔改 sing-box 核心')}
              >
                <Icon name="layers" size={14} />
                {t(PBOX_CORE_CHIP)}
              </span>
            </SettingRow>
            <SettingRow icon="route" title={t('代理模式')}>
              <Segmented
                ariaLabel={t('代理模式')}
                options={[
                  { value: 'rule', label: t('规则') },
                  { value: 'global', label: t('全局') },
                  { value: 'direct', label: t('直连') },
                ]}
                value={modeValue}
                disabled={!!busy}
                onChange={(value) => void setMode(value)}
              />
            </SettingRow>
          </div>
          <div className="divider" aria-hidden="true" />
          <div className="controls">
            <SettingRow icon="monitor" title={t('系统代理')}>
              <SwitchControl
                checked={systemProxyOn}
                onChange={() => void toggleSystemProxy()}
                label={t('系统代理')}
                disabled={!!busy}
                title={t('连接时把系统代理指向 P-BOX 本机端口')}
              />
            </SettingRow>
            <SettingRow icon="network" title={t('TUN 模式')}>
              <SwitchControl
                checked={tunOn}
                onChange={() => void toggleTun()}
                label={t('TUN 模式')}
                disabled={!!busy||(!tunSupported&&!tunOn)}
                title={tunSupported?t('通过虚拟网卡接管流量'):t('当前权限不可用，请使用系统代理')}
              />
            </SettingRow>
            <div className="pb-entry-hint">
              <Icon name="shield-check" size={15} />
              <span>{isConnected ? (status?.allowLan?t('局域网已开放 · 仅在可信网络使用'):t('本机入口 127.0.0.1 · 仅限本机')) : t('点击电源连接本机代理核心')}</span>
            </div>
          </div>
        </div>

        <section className="traffic">
          <div className="overview">
            <h3>{t('实时流量')}</h3>
            <span>{t('最近 60 秒')}</span>
            <button type="button" className="no-drag" onClick={() => onGo('traffic')}>
              <Icon name="arrow-up-right" size={17} />
              {t('查看流量统计')}
            </button>
          </div>
          <div className="rates">
            <Speed value={isConnected ? traffic.down : 0} />
            <Speed up value={isConnected ? traffic.up : 0} />
            <TrafficChart samples={isConnected ? traffic.samples : []} />
          </div>
        </section>
      </main>
    </>
  )
}

function ForestFade() {
  const { visualConnected, prefs } = usePbox()
  return <ForestScene winter={visualConnected} className={prefs.reduceMotion ? 'still' : ''} />
}
