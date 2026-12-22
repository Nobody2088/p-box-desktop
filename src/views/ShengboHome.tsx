import { formatDuration } from '../lib/format'
import { usePbox } from '../lib/usePbox'
import { PBOX_CORE_CHIP } from '../lib/core'
import { Icon } from '../art'
import { DeepSea } from '../components/DeepSea'
import { PowerButton } from '../components/PowerButton'
import { RegionFlag } from '../components/RegionFlag'
import { Speed } from '../components/Speed'
import { ShengboHeader } from '../components/Chrome'
import type { RouteId } from '../lib/types'

export interface ShengboHomeProps {
  onGo: (route: RouteId) => void
  onNodePicker: () => void
  onHelp: () => void
  onModeChoice: () => void
}

export function ShengboHome({ onGo, onNodePicker, onHelp, onModeChoice }: ShengboHomeProps) {
  const {
    prefs,
    status,
    isConnected, connectionLabel,
    uptime,
    traffic,
    currentLabel,
    currentNodeName,
    nodes,
    visualConnected, busy,
  } = usePbox()

  const modeValue = status?.mode === 'global' || status?.mode === 'direct' ? status.mode : 'rule'
  const modeLabel = modeValue === 'global' ? '全局模式' : modeValue === 'direct' ? '直连模式' : '规则模式'

  return (
    <>
      <main className="pb-home pb-home-c">
        <ShengboHeader active="overview" onGo={onGo} onHelp={onHelp} />
        <DeepSea still={prefs.reduceMotion} connected={visualConnected} down={traffic.down} up={traffic.up}/>
        <section className="dive-status" aria-label="P-BOX 实时状态">
          <div className="dive-heading">
            <i />
            <h1>{connectionLabel}</h1>
          </div>
          <time>{formatDuration(uptime)}</time>
          <PowerButton iconSize={24} showLabel />
          <div className="dive-flow">
            {(['down','up'] as const).map(key=>{
              const values=isConnected?traffic.samples.slice(-36).map(s=>s[key]):[]
              const peak=Math.max(1,...values)
              const pts=[...Array(36-values.length).fill(0),...values].map((v,i)=>[i*4,29-26*v/peak].join(',')).join(' ')
              return <div key={key}>
                <Speed up={key==='up'} value={isConnected ? traffic[key] : 0} />
                <svg viewBox="0 0 140 32" aria-hidden="true">
                  <polygon points={'0,32 '+pts+' 140,32'} fill="currentColor" opacity=".1"/>
                  <polyline points={pts} stroke="currentColor" fill="none" strokeWidth="1.6" strokeLinejoin="round" />
                </svg>
              </div>
            })}
          </div>
        </section>
        <footer className="dive-dock">
          <button type="button" className="no-drag" onClick={nodes.length ? onNodePicker : () => onGo('nodes')} title={nodes.length ? '切换当前节点' : '添加节点'}>
            <RegionFlag code={currentLabel.code} />
            <div>
              <small>当前节点</small>
              <strong>{!nodes.length ? '添加节点' : currentNodeName ? currentLabel.label : '选择节点'}</strong>
            </div>
            <Icon name="chevron-down" size={16} />
          </button>
          <button type="button" className="no-drag" onClick={onModeChoice} title="切换代理模式">
            <Icon name="route" size={24} />
            <div>
              <small>代理模式</small>
              <strong>{modeLabel}</strong>
            </div>
            <Icon name="chevron-down" size={16} />
          </button>
          <div
            className="pb-shengbo-core no-drag"
            title="随应用内置的 P-BOX 魔改 sing-box 核心"
          >
            <Icon name="layers" size={24} />
            <div>
              <small>代理核心</small>
              <strong>{PBOX_CORE_CHIP}</strong>
            </div>
          </div>
        </footer>
        <span className="sr-only" aria-live="polite">{busy ? '正在处理操作' : ''}</span>
      </main>
    </>
  )
}
