import { useCallback, useEffect, useMemo, useState } from 'react'
import { useI18n } from './i18n'
import { useQuickBridge } from './lib/quick'
import { usePbox } from './lib/usePbox'
import type { RouteId } from './lib/types'
import { XinghangHeader, Sidebar, ShengboHeader } from './components/Chrome'
import { QingchuanTitlebar } from './components/Chrome'
import { NodePickerModal } from './components/NodePickerModal'
import { HelpModal } from './components/HelpModal'
import { ChoiceModal } from './components/ChoiceModal'
import { QingchuanHome } from './views/QingchuanHome'
import { XinghangHome } from './views/XinghangHome'
import { ShengboHome } from './views/ShengboHome'
import { NodesPage } from './views/NodesPage'
import { RulesPage } from './views/RulesPage'
import { TrafficPage } from './views/TrafficPage'
import { LogsPage } from './views/LogsPage'
import { SettingsPage } from './views/SettingsPage'
import { AdvancedPage } from './views/AdvancedPage'
import { NetworkToolsPage } from './views/NetworkToolsPage'

const ROUTES: RouteId[] = ['overview', 'nodes', 'rules', 'traffic', 'logs', 'tools', 'settings', 'advanced']
const ROUTE_TITLES: Record<RouteId, string> = {
  overview: '概览',
  nodes: '节点',
  rules: '分流规则',
  traffic: '流量统计',
  logs: '连接日志',
  tools: '网络工具',
  settings: '设置',
  advanced: '高级',
}
const SHORTCUT_ROUTES: Record<string, RouteId> = {
  '1': 'overview',
  '2': 'nodes',
  '3': 'rules',
  '4': 'traffic',
  '5': 'logs',
  '6': 'advanced',
  '7': 'tools',
}

function readRouteFromLocation(): RouteId {
  try {
    const raw = window.location.hash.replace(/^#\/?/, '').split('?')[0]
    if ((ROUTES as string[]).includes(raw)) return raw as RouteId
  } catch {
    /* ignore */
  }
  return 'overview'
}

type ChoiceKind = 'mode' | null

export default function App() {
  const pbox = usePbox()
  const { t } = useI18n('shell')
  const { prefs, isConnected, status, busy, setMode } = pbox
  const [route, setRoute] = useState<RouteId>(() => readRouteFromLocation())
  const [nodePickerOpen, setNodePickerOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [choice, setChoice] = useState<ChoiceKind>(null)

  const go = useCallback((next: RouteId) => {
    setRoute(next)
    setNodePickerOpen(false)
    setHelpOpen(false)
    setChoice(null)
    try {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/${next}`)
    } catch {
      /* ignore */
    }
    window.setTimeout(() => {
      document.querySelector('.pb-submain')?.scrollTo?.({ top: 0 })
    }, 0)
  }, [])

  useQuickBridge(go)

  useEffect(() => {
    const onHash = () => setRoute(readRouteFromLocation())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  // Theme the whole document so toasts, portals and native areas inherit the skin.
  useEffect(() => {
    document.body.className = [prefs.skin, prefs.os, isConnected ? '' : 'off', prefs.reduceMotion ? 'still' : '']
      .filter(Boolean)
      .join(' ')
  }, [isConnected, prefs.os, prefs.reduceMotion, prefs.skin])

  useEffect(() => {
    document.title = `${t(ROUTE_TITLES[route])} · P-BOX`
  }, [route, t])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector('[role="dialog"][aria-modal="true"]')) return
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      if ((event.metaKey || event.ctrlKey) && !event.altKey) {
        if (SHORTCUT_ROUTES[event.key]) {
          event.preventDefault()
          go(SHORTCUT_ROUTES[event.key])
          return
        }
        if (event.key === ',') {
          event.preventDefault()
          go('settings')
          return
        }
      }
      if (event.key === 'Escape' && route !== 'overview' && !nodePickerOpen && !helpOpen && !choice) {
        event.preventDefault()
        go('overview')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [choice, go, helpOpen, nodePickerOpen, route])

  const openNodePicker = useCallback(() => setNodePickerOpen(true), [])
  const openHelp = useCallback(() => setHelpOpen(true), [])
  const openModeChoice = useCallback(() => setChoice('mode'), [])

  const modeValue = status?.mode === 'global' || status?.mode === 'direct' ? status.mode : 'rule'

  const page = useMemo(() => {
    switch (route) {
      case 'nodes':
        return <NodesPage />
      case 'rules':
        return <RulesPage />
      case 'traffic':
        return <TrafficPage onOpenLogs={() => go('logs')} />
      case 'logs':
        return <LogsPage onOpenTraffic={() => go('traffic')} />
      case 'tools':
        return <NetworkToolsPage />
      case 'settings':
        return <SettingsPage onHelp={openHelp} />
      case 'advanced':
        return <AdvancedPage onOpenSettings={() => go('settings')} />
      default:
        return null
    }
  }, [go, openHelp, route])

  let shell
  if (route === 'overview') {
    if (prefs.skin === 'a') {
      shell = <QingchuanHome onGo={go} onNodePicker={openNodePicker} onHelp={openHelp} />
    } else if (prefs.skin === 'b') {
      shell = <XinghangHome onGo={go} onHelp={openHelp} onModeChoice={openModeChoice} />
    } else {
      shell = (
        <ShengboHome onGo={go} onNodePicker={openNodePicker} onHelp={openHelp} onModeChoice={openModeChoice} />
      )
    }
  } else if (prefs.skin === 'a') {
    shell = (
      <>
        <main className="pb-submain pb-submain-a">
          <QingchuanTitlebar />
          {page}
        </main>
      </>
    )
  } else if (prefs.skin === 'b') {
    shell = (
      <>
        <XinghangHeader active={route} onGo={go} onHelp={openHelp} />
        <main className="pb-submain pb-submain-b">{page}</main>
      </>
    )
  } else {
    shell = (
      <>
        <main className="pb-submain pb-submain-c">
          <ShengboHeader active={route} onGo={go} onHelp={openHelp} />
          {page}
        </main>
      </>
    )
  }

  return (
    <>
      <div id="app" data-skin={prefs.skin} data-os={prefs.os} data-sidebar={prefs.sidebar[prefs.skin] ? 'open' : 'closed'}>
        <Sidebar active={route} onGo={go} onHelp={openHelp} />
        {prefs.skin === 'b' ? <div className="pb-star-frame">{shell}</div> : shell}
      </div>

      {nodePickerOpen && (
        <NodePickerModal
          onClose={() => setNodePickerOpen(false)}
          onManage={() => {
            setNodePickerOpen(false)
            go('nodes')
          }}
        />
      )}

      {helpOpen && <HelpModal onClose={() => setHelpOpen(false)} />}

      {choice === 'mode' && (
        <ChoiceModal
          title={t('代理模式')}
          subtitle={t('控制流量如何选择出口。切换会立刻应用到本机核心。')}
          value={modeValue}
          busy={!!busy}
          onClose={() => setChoice(null)}
          onSelect={(value) => {
            if (value !== modeValue) void setMode(value)
          }}
          options={[
            { value: 'rule', label: t('规则模式'), description: t('按分流规则匹配，未命中走默认代理'), icon: 'route' },
            { value: 'global', label: t('全局模式'), description: t('所有流量都从当前节点出去'), icon: 'globe' },
            { value: 'direct', label: t('直连模式'), description: t('所有流量直接连接，不经过代理'), icon: 'zap' },
          ]}
        />
      )}
    </>
  )
}
