import { formatDuration } from '../lib/format'
import { latencyText, resolveLatency } from '../lib/nodeUtils'
import { usePbox } from '../lib/usePbox'
import { PBOX_CORE_CHIP, PBOX_CORE_NAME } from '../lib/core'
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
  const {
    prefs,
    status,
    nodes,
    proxies,
    delays,
    currentNodeName,
    currentLabel,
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
  const modeLabel = modeValue === 'global' ? '全局模式' : modeValue === 'direct' ? '直连模式' : '规则模式'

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
                {connectionLabel}
              </span>
            </div>
            <span className="time">{formatDuration(uptime)}</span>
            <div className="conn">
              <PowerButton iconSize={31} />
              <div>
                <b>{powerLabel}</b>
                <span>
                  {PBOX_CORE_NAME} · {modeLabel}
                </span>
              </div>
            </div>
          </div>
        </section>

        <div className="fields">
          <div className="controls">
            <div className="notch">
              <h3>当前节点</h3>
              <button
                type="button"
                className="nodepick no-drag"
                onClick={nodes.length ? onNodePicker : () => onGo('nodes')}
                title={nodes.length ? '切换当前节点' : '添加节点'}
                aria-label={!nodes.length ? '添加节点' : `当前节点 ${currentLabel.label}，点击切换`}
              >
                <RegionFlag code={currentLabel.code} />
                <strong>{!nodes.length ? '添加节点' : currentNodeName ? currentLabel.label : '选择节点'}</strong>
                {!!nodes.length && currentNodeName && <small className={latency !== null && latency > 110 ? 'ping amber' : 'ping'}>
                  {latency !== null && latency > 0 ? `${latency} ms` : latencyText(latency, { testing: testingAll })}
                </small>}
                <Icon name="chevron-right" size={16} />
              </button>
            </div>
            <SettingRow icon="cpu" title="代理核心">
              <span
                className="pb-core-static"
                title="随应用内置的 P-BOX 魔改 sing-box 核心"
              >
                <Icon name="layers" size={14} />
                {PBOX_CORE_CHIP}
              </span>
            </SettingRow>
            <SettingRow icon="route" title="代理模式">
              <Segmented
                ariaLabel="代理模式"
                options={[
                  { value: 'rule', label: '规则' },
                  { value: 'global', label: '全局' },
                  { value: 'direct', label: '直连' },
                ]}
                value={modeValue}
                disabled={!!busy}
                onChange={(value) => void setMode(value)}
              />
            </SettingRow>
          </div>
          <div className="divider" aria-hidden="true" />
          <div className="controls">
            <SettingRow icon="monitor" title="系统代理">
              <SwitchControl
                checked={systemProxyOn}
                onChange={() => void toggleSystemProxy()}
                label="系统代理"
                disabled={!!busy}
                title="连接时把系统代理指向 P-BOX 本机端口"
              />
            </SettingRow>
            <SettingRow icon="network" title="TUN 模式">
              <SwitchControl
                checked={tunOn}
                onChange={() => void toggleTun()}
                label="TUN 模式"
                disabled={!!busy||(!tunSupported&&!tunOn)}
                title={tunSupported?'通过虚拟网卡接管流量':'当前权限不可用，请使用系统代理'}
              />
            </SettingRow>
            <div className="pb-entry-hint">
              <Icon name="shield-check" size={15} />
              <span>{isConnected ? (status?.allowLan?'局域网已开放 · 仅在可信网络使用':'本机入口 127.0.0.1 · 仅限本机') : '点击电源连接本机代理核心'}</span>
            </div>
          </div>
        </div>

        <section className="traffic">
          <div className="overview">
            <h3>实时流量</h3>
            <span>最近 60 秒</span>
            <button type="button" className="no-drag" onClick={() => onGo('traffic')}>
              <Icon name="arrow-up-right" size={17} />
              查看流量统计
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
