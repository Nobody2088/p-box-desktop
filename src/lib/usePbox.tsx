/* eslint-disable react-refresh/only-export-components */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  api,
  BootFailure,
  getRuntime,
  initRuntime,
  restartDesktopEngine,
  setRuntime,
} from './api'
import { createNodeTest, runDelayPages, type NodeTest } from './nodeTests'
import { sleep } from './format'
import { getPrefs, setPrefs, toggleFavorite as toggleFavoritePref, usePrefs } from './prefs'
import { buildNodeLabels, labelForProxyName, nodeDestination, type NodeLabel } from './regions'
import { translate, useI18n } from '../i18n'
import type {
  ActivityEntry,
  CoreStatus,
  LicenseInfo,
  NodeItem,
  ProxyEntry,
  ProxySettings,
  ProxyStatus,
  RouteStats,
  RuleItem,
  RuntimeInfo,
  SystemInfo,
  SystemProxyState,
  TrafficRecord,
} from './types'

export type BootPhase = 'booting' | 'ready' | 'error'
export type BusyKind =
  | null
  | 'connecting'
  | 'disconnecting'
  | 'mode'
  | 'tun'
  | 'system'
  | 'node'
  | 'test'
  | 'restart'

export interface ToastSource {
  title: string
  titleVars?: Record<string, string | number>
  message?: string
  messageVars?: Record<string, string | number>
}

export interface ToastMessage {
  id: number
  kind: 'success' | 'error' | 'info'
  title: string
  message?: string
  /** Original source so a toast already on screen follows a language switch. */
  source?: ToastSource
}

export interface TrafficSample {
  up: number
  down: number
}

interface PboxContextValue {
  phase: BootPhase
  bootError: { message: string; logTail: string[] } | null
  runtime: RuntimeInfo | null
  status: ProxyStatus | null
  core: CoreStatus | null
  nodes: NodeItem[]
  proxies: Record<string, ProxyEntry>
  rules: RuleItem[]
  systemProxy: SystemProxyState | null
  routeStats: RouteStats | null
  license: LicenseInfo | null
  systemInfo: SystemInfo | null
  traffic: { up: number; down: number; samples: TrafficSample[]; connected: boolean }
  activities: ActivityEntry[]
  delays: Record<string, number>
  testing: Set<string>
  testingAll: boolean
  testKind: NodeTest['kind'] | null
  stoppingTests: boolean
  beginTests: (kind: NodeTest['kind']) => NodeTest | null
  cancelTests: () => void
  finishTests: (test: NodeTest) => void
  busy: BusyKind
  toast: ToastMessage | null
  prefs: ReturnType<typeof usePrefs>
  nodeLabels: Record<string, NodeLabel>
  resolveNodeCountry: (id: string) => Promise<void>
  currentNodeName: string
  currentNode: NodeItem | null
  currentLabel: NodeLabel
  currentGroup: string | null
  uptime: number
  isConnected: boolean
  isStopping: boolean
  transition: ProxyStatus['transition']
  powerLabel: string
  connectionLabel: string
  visualConnected: boolean
  systemProxyOn: boolean
  tunOn: boolean
  tunSupported: boolean
  notify: (kind: ToastMessage['kind'], title: string, message?: string) => void
  refresh: () => Promise<void>
  refreshRules: () => Promise<void>
  refreshNodes: () => Promise<boolean | undefined>
  togglePower: (connect?: boolean) => Promise<void>
  setMode: (mode: string) => Promise<void>
  followEgress: () => Promise<void>
  selectNode: (name: string, confirmed?:boolean) => Promise<void>
  testNode: (name: string, onFailure?: (reason?: NodeItem['delayFailure']) => void) => Promise<number | null>
  testAll: (visibleIds?: ReadonlySet<string>) => Promise<void>
  toggleSystemProxy: () => Promise<void>
  toggleTun: () => Promise<void>
  toggleFavorite: (name: string) => void
  toggleRuleDisabled: (index: number, disabled: boolean) => Promise<void>
  retryBoot: () => Promise<void>
  restartEngine: () => Promise<void>
  refreshSystemProxy: () => Promise<void>
  clearToast: () => void
}

const PboxContext = createContext<PboxContextValue | null>(null)

function valueOf<T>(result: PromiseSettledResult<T>): T | undefined {
  return result.status === 'fulfilled' ? result.value : undefined
}

const ZERO_TRAFFIC: TrafficSample[] = Array.from({ length: 48 }, () => ({ up: 0, down: 0 }))

export function PboxProvider({ children }: { children: ReactNode }) {
  const prefs = usePrefs()
  const { t } = useI18n('shell')
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs
  const currentNameRef = useRef('')
  const runPowerRef = useRef<(connect: boolean) => Promise<void>>(async () => {})

  const [phase, setPhase] = useState<BootPhase>('booting')
  const [bootError, setBootError] = useState<{ message: string; logTail: string[] } | null>(null)
  const [runtime, setRuntimeState] = useState<RuntimeInfo | null>(null)
  const [status, setStatus] = useState<ProxyStatus | null>(null)
  const [core, applyCoreState] = useState<CoreStatus | null>(null)
  const healthRevision = useRef(0)
  const [nodes, setNodes] = useState<NodeItem[]>([])
  const [proxies, setProxies] = useState<Record<string, ProxyEntry>>({})
  const [rules, setRules] = useState<RuleItem[]>([])
  const [systemProxy, setSystemProxyState] = useState<SystemProxyState | null>(null)
  const [routeStats, setRouteStats] = useState<RouteStats | null>(null)
  const [license, setLicense] = useState<LicenseInfo | null>(null)
  const [systemInfo, setSystemInfo] = useState<SystemInfo | null>(null)
  const [traffic, setTraffic] = useState<{ up: number; down: number; samples: TrafficSample[]; connected: boolean }>({
    up: 0,
    down: 0,
    samples: ZERO_TRAFFIC,
    connected: false,
  })
  const [activities, setActivities] = useState<ActivityEntry[]>([])
  const delays = useMemo<Record<string, number>>(() =>
    Object.fromEntries(nodes.filter(n => n.lastTest).map(n => [n.name, n.delay])), [nodes])
  const [testing, setTesting] = useState<Set<string>>(new Set())
  const [testingAll, setTestingAll] = useState(false)
  const [operation, renderBusy] = useState<BusyKind>(null)
  const pending = status?.transition ?? (status?.stopping ? 'disconnecting' : status?.starting ? 'connecting' : undefined)
  const busy = operation ?? (pending === 'restarting' ? 'restart' : pending ?? null)
  const [toast, setToast] = useState<ToastMessage | null>(null)
  const [clock, setClock] = useState(() => Date.now())
  const [runtimeVersion, setRuntimeVersion] = useState(0)
  const [refreshing, setRefreshing] = useState(false)

  const toastSeq = useRef(0)
  const toastTimer = useRef<number | null>(null)
  const activitySeq = useRef(0)
  const autoTried = useRef(false)
  const initialBoot = useRef(false)
  const pollingRef = useRef(false)
  const busyRef = useRef<BusyKind>(null)
  const generation = useRef(0)
  // Acquire before React commits. Invalidate in-flight reads on both edges.
  const setBusy = useCallback((value: BusyKind) => {
    generation.current++
    busyRef.current = value
    renderBusy(value)
  }, [])
  const syncStatus = useCallback(async () => {
    const token = generation.current
    const next = await api.proxyStatus().catch(() => null)
    if (next && token === generation.current) setStatus(next)
    return next
  }, [])
  const phaseRef = useRef<BootPhase>('booting')
  phaseRef.current = phase
  const prevRunningRef = useRef<boolean | null>(null)

  const toastMessage = useCallback((kind: ToastMessage['kind'], source: ToastSource) => {
    const id = ++toastSeq.current
    setToast({
      id,
      kind,
      title: translate('shell', source.title, source.titleVars),
      message: source.message === undefined ? undefined : translate('shell', source.message, source.messageVars),
      source,
    })
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => {
      setToast((current) => (current?.id === id ? null : current))
    }, 3600)
  }, [])

  /** Public notify: callers pass text already translated through their own dictionary. */
  const notify = useCallback((kind: ToastMessage['kind'], title: string, message?: string) => {
    toastMessage(kind, { title, message })
  }, [toastMessage])

  /** Internal helper: keep the Chinese source so a visible toast follows language switches. */
  const notifySource = useCallback((kind: ToastMessage['kind'], source: ToastSource) => {
    toastMessage(kind, source)
  }, [toastMessage])

  const errText = useCallback((err: unknown): string => (
    translate('shell', err instanceof Error ? err.message : String(err))
  ), [])

  const clearToast = useCallback(() => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    setToast(null)
  }, [])

  const addActivity = useCallback((kind: ActivityEntry['kind'], text: string) => {
    setActivities((prev) => [{ id: ++activitySeq.current, at: Date.now(), kind, text }, ...prev].slice(0, 100))
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    return () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current)
    }
  }, [])

  const refreshRuntimeData = useCallback(async () => {
    const token = generation.current
    const [proxiesRes, rulesRes] = await Promise.allSettled([api.proxies(), api.rules()])
    if (token !== generation.current) return
    const p = valueOf(proxiesRes)
    const selectorsRead = !!p?.proxies && typeof p.proxies === 'object'
    setProxies(selectorsRead ? p.proxies : {})
    const r = valueOf(rulesRes)
    if (r && Array.isArray(r.rules)) setRules(r.rules)
    return selectorsRead
  }, [])

  const refreshAllInner = useCallback(async () => {
    const token = generation.current
    const [stRes, coreRes, nodesRes, sysRes, licRes, infoRes, statsRes] = await Promise.allSettled([
      api.proxyStatus(),
      api.coreStatus(),
      api.nodes(),
      api.systemProxyStatus(),
      api.licenseStatus(),
      api.systemInfo(),
      api.routeStats(),
    ])
    if (token !== generation.current) return
    const st = valueOf(stRes)
    if (st) setStatus(st)
    const c = valueOf(coreRes)
    if (c) applyCoreState(c)
    const n = valueOf(nodesRes)
    if (Array.isArray(n)) setNodes(n)
    const sy = valueOf(sysRes)
    if (sy) setSystemProxyState(sy)
    const li = valueOf(licRes)
    if (li?.license) setLicense(li.license)
    const info = valueOf(infoRes)
    if (info) setSystemInfo(info)
    const stats = valueOf(statsRes)
    if (stats) setRouteStats(stats)
    let selectorsRead = true
    if (st?.running) {
      selectorsRead = !!(await refreshRuntimeData())
    } else {
      if (st) setProxies({}) // An offline status supersedes the previous live selector.
      // The core is stopped: try reading cached rules when a previous session left them.
      try {
        const r = await api.rules()
        if (token === generation.current && Array.isArray(r.rules)) setRules(r.rules)
      } catch {
        // expected when everything is stopped
      }
    }
    return { status: st, complete: !!st && Array.isArray(n) && selectorsRead }
  }, [refreshRuntimeData])

  const boot = useCallback(async (forceRestart = false) => {
    setPhase('booting')
    setBootError(null)
    try {
      let rt: RuntimeInfo | null = getRuntime()
      if (forceRestart && window.pbox?.restartEngine) {
        rt = await restartDesktopEngine()
      } else if (!rt) {
        rt = await initRuntime()
      }
      if (!rt) throw new Error(translate('shell', '无法初始化 P-BOX 运行时'))
      setRuntimeState(rt)
      setRuntimeVersion((v) => v + 1)
      const st = (await refreshAllInner())?.status
      prevRunningRef.current = st?.running ?? null
      autoTried.current = autoTried.current || rt.firstLaunch === false || forceRestart || !st
      setActivities([{ id: ++activitySeq.current, at: Date.now(), kind: 'info', text: 'P-BOX 本机引擎已就绪' }])
      setPhase('ready')
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      const logTail = err instanceof BootFailure ? err.logTail : []
      setBootError({ message, logTail })
      setPhase('error')
    }
  }, [refreshAllInner])

  const retryBoot = useCallback(async () => {
    await boot(true)
  }, [boot])

  const restartEngine = useCallback(async () => {
    if (busyRef.current || pending) return
    setBusy('restart')
    try {
      const rt = await restartDesktopEngine()
      if (rt) setRuntimeState(rt)
      setRuntimeVersion((v) => v + 1)
      await refreshAllInner()
      const after = await api.proxyStatus().catch(() => null)
      if (after?.running) {
        notifySource('success', { title: '本机引擎已重启', message: '认证与代理状态已重新同步' })
        addActivity('info', '本机引擎已重启')
      } else {
        // restartCore() only restarts a core that was already running. Do not
        // claim a proxy restart when the user was disconnected.
        notifySource('info', { title: '本机引擎已重载', message: '代理核心当前未运行；连接后会重新启动核心' })
        addActivity('info', '本机引擎已重载（代理核心未运行）')
      }
    } catch (err) {
      await syncStatus()
      notifySource('error', { title: '重启引擎失败', message: errText(err) })
    } finally {
      setBusy(null)
    }
  }, [addActivity, errText, notifySource, refreshAllInner, pending, syncStatus])

  // Initial boot.
  useEffect(() => {
    if (initialBoot.current) return
    initialBoot.current = true
    void boot(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Live state polling. Keeps power, uptime, system proxy and the selected node in sync
  // with changes made from the bundled full console as well.
  useEffect(() => {
    if (phase !== 'ready') return
    let stopped = false
    let tick = 0
    const poll = async () => {
      if (stopped || pollingRef.current || busyRef.current) return
      const token = generation.current
      const stale = () => stopped || token !== generation.current
      pollingRef.current = true
      try {
        const st = await api.proxyStatus()
        if (stale()) return
        setStatus(st)
        if(st.healthRevision!==undefined && healthRevision.current!==st.healthRevision){
          const next=await api.nodes()
          if(stale())return
          if(Array.isArray(next)){setNodes(next);healthRevision.current=st.healthRevision}
        }
        const sys = await api.systemProxyStatus().catch(() => null)
        if (stale()) return
        if (sys) setSystemProxyState(sys)
        if (st.running && tick % 2 === 0) {
          await refreshRuntimeData()
        }
        if (!stale() && st.running && tick % 4 === 0) {
          const stats = await api.routeStats().catch(() => null)
          if (!stale() && stats) setRouteStats(stats)
        }
      } catch {
        // Keep last known state; the boot error screen handles a dead engine.
      } finally {
        pollingRef.current = false
        tick += 1
      }
    }
    const iv = window.setInterval(() => void poll(), 2800)
    void poll()
    return () => {
      stopped = true
      window.clearInterval(iv)
    }
  }, [phase, refreshRuntimeData])

  // The wallpaper season / status dot follows the real proxy state.
  useEffect(() => {
    if (phase !== 'ready' || !status) return
    const prev = prevRunningRef.current
    prevRunningRef.current = status.running
    if (prev === null) return
    if (prev !== status.running) {
      addActivity(status.running ? 'connect' : 'disconnect', status.running ? '代理已连接' : '代理已断开')
    }
  }, [phase, status, addActivity])

  // Consume the launch decision even when already running. A delayed request
  // may only connect, and any intervening operation cancels it.
  useEffect(() => {
    if (phase !== 'ready' || !status || autoTried.current) return
    autoTried.current = true
    if (!prefsRef.current.autoConnect || status.running || status.stopping || status.starting || status.transition) return
    const token = generation.current
    const timer = window.setTimeout(() => {
      if (token === generation.current && prefsRef.current.autoConnect) void runPowerRef.current(true)
    }, 500)
    return () => window.clearTimeout(timer)
  }, [phase, status?.running, status?.stopping, status?.starting, status?.transition])

  const lastTrafficAt = useRef(0)
  // Live traffic polling. The local engine samples the bundled core's cumulative
  // byte counters once per second (GET /api/traffic/live), so this works
  // without any renderer-side WebSocket.
  useEffect(() => {
    if (phase !== 'ready' || !status?.running) {
      setTraffic((prev) => ({ ...prev, up: 0, down: 0, connected: false }))
      return
    }
    let stopped = false
    let inFlight = false
    const poll = async () => {
      if (stopped || inFlight) return
      inFlight = true
      try {
        const data = await api.trafficLive()
        if (stopped) return
        const up = Number(data?.up) || 0
        const down = Number(data?.down) || 0
        const now = Date.now()
        const gap = Math.min(59, Math.max(0, Math.round((now - lastTrafficAt.current) / 1000) - 1))
        lastTrafficAt.current = now
        setTraffic((prev) => ({
          ...prev,
          up,
          down,
          connected: true,
          samples: [...(gap === 59 ? [] : prev.samples.slice(gap - 59)), ...Array(gap).fill({ up: 0, down: 0 }), { up, down }],
        }))
      } catch {
        if (!stopped) setTraffic((prev) => ({ ...prev, connected: false }))
      } finally {
        inFlight = false
      }
    }
    void poll()
    const timer = window.setInterval(() => void poll(), 1000)
    return () => {
      stopped = true
      window.clearInterval(timer)
      setTraffic((prev) => ({ ...prev, connected: false }))
    }
  }, [phase, status?.running, runtimeVersion])

  const refreshSystemProxy = useCallback(async () => {
    try {
      const token = generation.current
      const sys = await api.systemProxyStatus()
      if (token === generation.current) setSystemProxyState(sys)
    } catch {
      // noop
    }
  }, [])

  const waitForStatus = useCallback(
    async (predicate: (s: ProxyStatus) => boolean, timeoutMs = 30_000): Promise<ProxyStatus> => {
      const deadline = Date.now() + timeoutMs
      let last: ProxyStatus | null = null
      while (Date.now() < deadline) {
        try {
          last = await api.proxyStatus()
          setStatus(last)
          if (predicate(last)) return last
        } catch {
          // transient error while the core restarts
        }
        await sleep(450)
      }
      throw new Error(translate('shell', last ? '操作超时，请稍后重试' : '无法获取代理状态'))
    },
    [],
  )

  const doPower = useCallback(async (connect: boolean) => {
    if (busyRef.current || !status || status.stopping || status.starting || status.transition || status.running === connect || testingAll) return
    setBusy(connect ? 'connecting' : 'disconnecting')
    try {
      // Reconcile stale UI without ever inverting the requested action.
      const current = await api.proxyStatus()
      setStatus(current)
      if (current.stopping || current.starting || current.transition || current.running === connect) {
        await refreshSystemProxy()
        return
      }
      if (!connect) {
        const result = await api.proxyStop()
        if (result?.status) setStatus(result.status)
        const stopped = (s: ProxyStatus) => !s.running && !s.stopping && !s.starting && !s.transition
        // A legacy asynchronous stop may restore the OS proxy after responding.
        if (result?.status && stopped(result.status)) {
          await Promise.all([waitForStatus(stopped, 35_000), refreshSystemProxy()])
        } else {
          await waitForStatus(stopped, 35_000)
          await refreshSystemProxy()
        }
        notifySource('success', { title: '已断开连接', message: '本机代理端口已关闭' })
        return
      }
      const { tun: wantTun, systemProxy: applySystem } = prefsRef.current
      if (wantTun && !(current.supportedModes || ['tun', 'off']).includes('tun')) {
        throw new Error(current.tunUnavailableReason
          ? translate('shell', current.tunUnavailableReason)
          : translate('shell', '当前平台不支持 TUN 模式'))
      }
      const mode = wantTun ? 'tun' : 'off'
      if (current.transparentMode !== mode) await api.setTransparentMode(mode)
      const initial = (await api.proxyStart())?.status
      if (initial) setStatus(initial)
      // The desktop engine returns its settled state. Older engines may require polling.
      const ready = (s: ProxyStatus) => s.running && !s.stopping && !s.starting && !s.transition
      const started = initial && ready(initial) ? initial : await waitForStatus(ready, 30_000)
      let detail = wantTun ? 'TUN 模式已启用' : '仅启动本机代理端口'
      let failed = false
      if (!wantTun && applySystem) {
        try {
          await api.enableSystemProxy('127.0.0.1', started.mixedPort || 7890)
          detail = '系统代理已指向本机端口'
        } catch (err) {
          failed = true
          detail = errText(err)
        }
      }
      const [confirmed] = await Promise.all([api.proxyStatus(), refreshSystemProxy()])
      setStatus(confirmed)
      if (!ready(confirmed)) throw new Error(translate('shell', '核心未保持运行，请查看连接日志'))
      notifySource(failed ? 'error' : 'success', {
        title: failed ? '本机端口已启动，系统代理设置失败' : '已连接到 P-BOX',
        message: detail,
      })
    } catch (err) {
      const msg = errText(err)
      const [actual] = await Promise.all([syncStatus(), refreshSystemProxy()])
      const action = connect ? '连接' : '断开连接'
      const titleSource = !actual ? '无法确认代理状态' : actual.running === connect
        ? (connect ? '核心已运行，连接流程未完成' : '核心已停止，断开流程未完成')
        : action + '失败'
      addActivity('error', titleSource + '：' + msg)
      notifySource('error', { title: titleSource, message: msg })
    } finally {
      setBusy(null)
      // Ancillary statistics must not hold the power control hostage.
      const token = generation.current
      void refreshRuntimeData()
      void api.routeStats().then(stats => {
        if (generation.current === token) setRouteStats(stats)
      }).catch(() => {})
    }
  }, [addActivity, errText, notifySource, refreshRuntimeData, refreshSystemProxy, status, syncStatus, testingAll, waitForStatus])

  runPowerRef.current = doPower

  const togglePower = useCallback(async (connect = !status?.running) => {
    await doPower(connect)
  }, [doPower, status?.running])

  const setMode = useCallback(
    async (mode: string) => {
      if (busyRef.current || pending || !status || status.mode === mode) return
      const wasRunning = status.running
      setBusy('mode')
      try {
        await api.setMode(mode)
        if (wasRunning) {
          await waitForStatus((s) => s.mode === mode && !s.stopping && s.running, 30_000)
        } else {
          await waitForStatus((s) => s.mode === mode && !s.stopping, 8_000)
        }
        await refreshRuntimeData()
        const names: Record<string, string> = { rule: '规则', global: '全局', direct: '直连' }
        addActivity('mode', `代理模式已切换为${names[mode] || mode}`)
        notifySource('success', { title: '{name}模式已启用', titleVars: { name: translate('shell', names[mode] || mode) } })
      } catch (err) {
        await syncStatus()
        notifySource('error', { title: '切换代理模式失败', message: errText(err) })
      } finally {
        setBusy(null)
      }
    },
    [addActivity, errText, notifySource, refreshRuntimeData, status, waitForStatus, pending, syncStatus],
  )

  // The engine has committed the selection. The previous selector snapshot is
  // no longer authoritative, even if one or both subsequent reads fail.
  const syncSelection = useCallback(async (manualName?: string) => {
    setProxies({})
    setStatus(prev => prev && ({
      ...prev,
      selectedNode: manualName ?? prev.selectedNode,
      egress: prev.egress && { ...prev.egress, follow: manualName === undefined },
    }))
    await Promise.all([refreshRuntimeData(), syncStatus()])
  }, [refreshRuntimeData, syncStatus])

  const followEgress = useCallback(async()=>{
    if (busyRef.current || pending) return
    setBusy('node')
    try {
      await api.followEgress()
      await syncSelection()
      notifySource('success', { title: '已跟随策略出口' })
    } catch (err) {
      await syncStatus()
      notifySource('error', { title: '跟随失败', message: errText(err) })
    } finally { setBusy(null) }
  },[errText,notifySource,syncSelection,pending,syncStatus])

  const selectNode = useCallback(
    async (name: string, confirmed=false) => {
      if (busyRef.current || pending || !name) return
      if (name === currentNameRef.current && status?.running && !status.egress?.follow) return
      if (status?.egress?.follow && !confirmed && !window.confirm(translate('shell', '手选节点会退出自动策略，绕过默认出口的主备与前置链。要固定到此节点吗？'))) return
      setBusy('node')
      try {
        const { selectedNode } = await api.selectNode(name)
        await syncSelection(selectedNode)
        setPrefs({ lastNode: name })
        const label = nodes.find(node => node.name === name)?.displayName ?? name
        addActivity('node', `已切换到 ${label}`)
        notifySource('success', { title: '已选择 {label}', titleVars: { label } })
      } catch (err) {
        await syncStatus()
        notifySource('error', { title: '切换节点失败', message: errText(err) })
      } finally {
        setBusy(null)
      }
    },
    [addActivity, errText, notifySource, status, syncSelection, pending, syncStatus, nodes],
  )

  const refreshNodes = useCallback(async () => {
    const token = generation.current
    const [n, p, c] = await Promise.allSettled([api.nodes(), api.proxies(), api.coreStatus()])
    if (token !== generation.current) return
    const nv = valueOf(n)
    if (Array.isArray(nv)) setNodes(nv)
    const pv = valueOf(p)
    if (pv?.proxies) setProxies(pv.proxies)
    const cv = valueOf(c)
    if (cv) applyCoreState(cv)
    // An explicit refresh must report this failure, but a completed mutation
    // must not be reported as rejected just because rereading the list failed.
    return Array.isArray(nv)
  }, [])

  // The main window and tray share a single run, including all pages and workers.
  const activeTest = useRef<NodeTest | null>(null)
  const [testKind, setTestKind] = useState<NodeTest['kind'] | null>(null)
  const [stoppingTests, setStoppingTests] = useState(false)
  const beginTests = useCallback((kind: NodeTest['kind']) => {
    if (activeTest.current || busyRef.current) return null
    const test = createNodeTest(kind)
    activeTest.current = test
    setTestKind(kind)
    return test
  }, [])
  const finishTests = useCallback((test: NodeTest) => {
    if (activeTest.current !== test) return
    activeTest.current = null
    setTestKind(null)
    setStoppingTests(false)
  }, [])
  const cancelTests = useCallback(() => {
    const test = activeTest.current
    if (!test || test.controller.signal.aborted) return
    test.controller.abort()
    setStoppingTests(true)
    void api.cancelNodeTests(test.batchId).catch(error => {
      if (activeTest.current === test) notifySource('error', { title: '停止测速失败', message: errText(error) })
    })
  }, [errText, notifySource])
  useEffect(() => {
    if (!testKind) return
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      // Escape during a node test belongs to the test: cancel it without
      // letting the global route shortcut also jump back to the overview.
      // A modal dialog owns Escape while it is open.
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return
      event.preventDefault()
      event.stopImmediatePropagation()
      cancelTests()
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [cancelTests, testKind])

  const probeRows = useCallback(async (rows: NodeItem[], test: NodeTest, url: string) => {
    const result = await api.testNodeDelays(rows.map(n => n.id), url, test.batchId)
    if (test.controller.signal.aborted) return []
    const measured = new Map(result.map(r => [r.id, r]))
    setNodes(prev => prev.map(n => {
      const row = measured.get(n.id)
      return row ? { ...n, delay: row.delay, lastTest: row.lastTest, delayFailure: row.delayFailure } : n
    }))
    return result
  }, [])

  const testNode = useCallback(async (name: string, onFailure?: (reason?: NodeItem['delayFailure']) => void) => {
    const node = nodes.find(n => n.name === name && n.enabled !== false)
    if (!node) return null
    const test = beginTests('delay')
    if (!test) return null
    setTesting(new Set([name]))
    try {
      const [row] = await probeRows([node], test, prefsRef.current.delayTestUrl)
      if (!row?.delay && !test.controller.signal.aborted) onFailure?.(row?.delayFailure)
      return test.controller.signal.aborted ? null : row?.delay ?? 0
    } catch {
      return test.controller.signal.aborted ? null : 0
    } finally {
      if (test.controller.signal.aborted) await refreshNodes().catch(() => undefined)
      setTesting(new Set())
      finishTests(test)
    }
  }, [nodes, probeRows, beginTests, finishTests, refreshNodes])

  const testAll = useCallback(async (visibleIds?: ReadonlySet<string>) => {
    const test = beginTests('delay')
    if (!test) return
    const { signal } = test.controller
    const url = prefsRef.current.delayTestUrl
    setTestingAll(true)
    try {
      const targets = nodes.filter(n => n.enabled !== false && (!visibleIds || visibleIds.has(n.id)))
      if (!targets.length) {
        notifySource('info', { title: '还没有可测速的节点', message: '先在「节点」中添加分享链接或订阅，并启用至少一个节点' })
        return
      }
      let success = 0
      await runDelayPages(targets, signal, async page => {
        setTesting(new Set(page.map(n => n.name)))
        const results = await probeRows(page, test, url)
        success += results.filter(r => r.delay > 0).length
        setTesting(new Set())
      })
      if (signal.aborted) return
      const failed = targets.length - success
      addActivity('info', `已完成 ${targets.length} 个节点的延迟测速`)
      notifySource(failed ? 'info' : 'success', { title: '测速完成', message: '延迟测速成功 {success}，失败 {failed}', messageVars: { success, failed } })
    } catch (error) {
      if (!signal.aborted) notifySource('error', { title: '测速失败', message: errText(error) })
    } finally {
      if (signal.aborted) await refreshNodes().catch(() => undefined)
      setTesting(new Set())
      setTestingAll(false)
      finishTests(test)
    }
  }, [addActivity, nodes, notifySource, probeRows, beginTests, finishTests, refreshNodes, errText])

  const toggleSystemProxy = useCallback(async () => {
    if (busyRef.current || pending) return
    const current = status
    const wantOn = !(current?.running
      ? current.transparentMode === 'off' && !!systemProxy?.enabled
      : !prefsRef.current.tun && prefsRef.current.systemProxy)
    if(systemProxy?.pending){
      setBusy('system')
      try{await api.disableSystemProxy();await refreshSystemProxy();notifySource('success',{title:'已处理系统代理恢复请求'})}
      catch(err){notifySource('error',{title:'系统代理尚未恢复',message:errText(err)})}
      finally{setBusy(null)}
      return
    }
    if (!current?.running) {
      setPrefs({ systemProxy: wantOn, tun: false })
      notifySource('info', {
        title: wantOn ? '已记住系统代理设置' : '已关闭系统代理',
        message: wantOn ? '下次连接时会自动设置系统代理' : '下次连接时仅启动本机代理端口',
      })
      return
    }
    setBusy('system')
    try {
      if (!wantOn) {
        await api.disableSystemProxy()
        setPrefs({ systemProxy: false })
        await refreshSystemProxy()
        addActivity('settings', '已关闭系统代理')
        notifySource('success', { title: '已关闭系统代理', message: '代理仍在运行，端口保持可用' })
      } else {
        if (current.transparentMode !== 'off') {
          await api.setTransparentMode('off',true)
          await waitForStatus((s) => s.running && !s.stopping && s.transparentMode === 'off', 30_000)
        }
        if(current.transparentMode==='off')await api.enableSystemProxy('127.0.0.1', current.mixedPort || 7890)
        setPrefs({ systemProxy: true, tun: false })
        await refreshSystemProxy()
        addActivity('settings', '已开启系统代理')
        notifySource('success', { title: '系统代理已开启' })
      }
    } catch (err) {
      notifySource('error', { title: '切换系统代理失败', message: errText(err) })
      await refreshSystemProxy()
    } finally {
      setBusy(null)
    }
  }, [addActivity, errText, notifySource, refreshSystemProxy, status, systemProxy, pending, waitForStatus])

  const toggleTun = useCallback(async () => {
    if (busyRef.current || pending) return
    const current = status
    const running = !!current?.running
    const currentlyOn = running ? current?.transparentMode === 'tun' : prefsRef.current.tun
    const wantOn = !currentlyOn
    if (wantOn && !(current?.supportedModes || ['tun', 'off']).includes('tun')) {
      notifySource('error', {
        title: current?.tunUnavailableReason
          ? translate('shell', current.tunUnavailableReason)
          : '当前平台不支持 TUN 模式',
      })
      return
    }
    if (!running) {
      setBusy('tun')
      try {
        await api.setTransparentMode(wantOn ? 'tun' : 'off')
        setPrefs({ tun: wantOn, systemProxy: wantOn ? false : true })
        await waitForStatus((s) => !s.stopping && s.transparentMode === (wantOn ? 'tun' : 'off'), 8_000)
        notifySource('info', {
          title: wantOn ? '已选择 TUN 模式' : '已切换为系统代理模式',
          message: wantOn ? '连接时需要系统管理员授权' : '下次连接时使用系统代理',
        })
      } catch (err) {
        notifySource('error', { title: '设置代理模式失败', message: errText(err) })
      } finally {
        setBusy(null)
      }
      return
    }
    setBusy('tun')
    try {
      if (wantOn) {
        await api.setTransparentMode('tun')
        const next = await waitForStatus((s) => s.running && !s.stopping && s.transparentMode === 'tun', 35_000)
        setPrefs({ tun: true, systemProxy: false })
        setStatus(next)
        await refreshSystemProxy()
        addActivity('settings', '已开启 TUN 模式')
        notifySource('success', { title: 'TUN 模式已开启', message: '流量由系统虚拟网卡接管' })
      } else {
        await api.setTransparentMode('off',true)
        await waitForStatus((s) => s.running && !s.stopping && s.transparentMode === 'off', 35_000)
        setPrefs({ tun: false, systemProxy: true })
        await refreshSystemProxy()
        addActivity('settings', '已关闭 TUN 模式，恢复系统代理')
        notifySource('success', { title: '已切换为系统代理模式' })
      }
    } catch (err) {
      notifySource('error', { title: wantOn ? '开启 TUN 模式失败' : '关闭 TUN 模式失败', message: errText(err) })
      await refreshSystemProxy()
      const st = await api.proxyStatus().catch(() => null)
      if (st) setStatus(st)
    } finally {
      setBusy(null)
    }
  }, [addActivity, errText, notifySource, refreshSystemProxy, status, pending, waitForStatus])

  const toggleRuleDisabled = useCallback(
    async (index: number, disabled: boolean) => {
      try {
        await api.toggleRule(index, disabled)
        const r = await api.rules()
        if (Array.isArray(r.rules)) setRules(r.rules)
        notifySource('success', { title: disabled ? '规则已停用' : '规则已启用' })
      } catch (err) {
        notifySource('error', { title: '更新规则失败', message: errText(err) })
      }
    },
    [errText, notifySource],
  )

  const refresh = useCallback(async () => {
    if (refreshing || busyRef.current) return
    const token = generation.current
    setRefreshing(true)
    try {
      const result = await refreshAllInner()
      if (token !== generation.current || !result) return
      if (!result.complete) {
        notifySource('error', { title: '刷新失败', message: result.status ? '请稍后重试' : '无法获取代理状态' })
        return
      }
      notifySource('success', { title: '状态已刷新' })
    } catch (err) {
      notifySource('error', { title: '刷新失败', message: errText(err) })
    } finally {
      setRefreshing(false)
    }
  }, [errText, notifySource, refreshAllInner, refreshing])

  const refreshRules = useCallback(async () => {
    try {
      const r = await api.rules()
      if (Array.isArray(r.rules)) setRules(r.rules)
    } catch {
      // noop
    }
  }, [])

  const resolveNodeCountry = useCallback(async (id: string) => {
    try {
      const { server, countryCode } = await api.nodeCountry(id)
      if (countryCode) setNodes(items => items.map(item =>
        item.server === server && item.countryCode !== countryCode ? { ...item, countryCode } : item))
    } catch {
      // The node may have been removed while its domain was resolving.
    }
  }, [])

  const nodeLabels = useMemo(() => buildNodeLabels(nodes, prefs.language), [nodes, prefs.language])
  const currentGroup = useMemo(() => {
    if (status?.mode === 'global' && proxies.GLOBAL) return 'GLOBAL'
    if (proxies.proxy) return 'proxy'
    if (proxies['proxy-main']) return 'proxy-main'
    return null
  }, [proxies, status?.mode])

  const resolvedNodeName = useMemo(() => {
    if (!proxies) return ''
    const pick = (root: string): string => {
      let name = root
      const seen = new Set<string>()
      for (let i = 0; i < 8; i += 1) {
        const entry = proxies[name]
        if (!entry) return name
        if (!entry.all || entry.all.length === 0) return name
        if (!entry.now) return ''
        if (seen.has(entry.now)) return ''
        seen.add(entry.now)
        name = entry.now
      }
      return ''
    }
    for (const root of ['proxy', 'proxy-main']) {
      if (proxies[root]) {
        const found = pick(root)
        if (found) return found
      }
    }
    const leaf = Object.values(proxies).find((p) => !p.all || p.all.length === 0)
    return leaf?.name || ''
  }, [proxies])

  const fallbackSelected = prefs.lastNode && nodes.some((n) => n.name === prefs.lastNode)
    ? prefs.lastNode
    : nodes[0]?.name || ''
  const known = (name?: string) => name && nodes.some(n=>n.name===name) ? name : ''
  const loadBalanceName = translate('shell', '负载均衡')
  const policyEgressName = translate('shell', '策略出口')
  const currentNodeName = status?.egress?.follow ? (!['single','failover'].includes(status.egress.strategy) ? loadBalanceName : status.running ? known(proxies['proxy-main']?.now) || policyEgressName : status.egress.primary) : known(resolvedNodeName) || known(status?.selectedNode) || resolvedNodeName || fallbackSelected
  currentNameRef.current = currentNodeName

  const currentNode = useMemo(
    () => nodes.find((n) => n.name === currentNodeName) || null,
    [nodes, currentNodeName, prefs.language],
  )
  const currentLabel = useMemo(
    () => (currentNode ? nodeLabels[currentNode.id] : null) || labelForProxyName(currentNodeName || 'P-BOX', prefs.language),
    [currentNode, currentNodeName, nodeLabels, prefs.language],
  )

  const uptime = useMemo(() => {
    if (!status?.running) return 0
    if (status.startTime && !status.startTime.startsWith('0001')) {
      const started = Date.parse(status.startTime)
      if (!Number.isNaN(started)) return Math.max(0, Math.floor((clock - started) / 1000))
    }
    return status.uptime || 0
  }, [clock, status?.running, status?.startTime, status?.uptime])

  const systemProxyOn = systemProxy?.pending ? true : status?.running
    ? status.transparentMode === 'off' && !!systemProxy?.enabled
    : !prefs.tun && prefs.systemProxy
  const tunOn = status?.running ? status.transparentMode === 'tun' : prefs.tun
  const tunSupported = (status?.supportedModes || ['tun', 'off']).includes('tun')

  const toggleFavorite = useCallback((name: string) => {
    toggleFavoritePref(name)
  }, [])

  const transition = busy === 'connecting' || busy === 'disconnecting' ? busy
    : busy === 'restart' ? 'restarting'
    : pending
  const connectionLabel = transition === 'connecting' ? t('正在连接')
    : transition === 'disconnecting' ? t('正在断开连接')
    : transition === 'restarting' ? t('正在重载')
    : !status ? t('正在同步') : status.running ? t('已连接') : t('未连接')
  const powerLabel = transition || !status ? connectionLabel : status.running ? t('断开连接') : t('立即连接')
  const visualConnected = !!status?.running && !transition

  const value: PboxContextValue = {
    phase,
    bootError,
    runtime,
    status,
    core,
    nodes,
    proxies,
    rules,
    systemProxy,
    routeStats,
    license,
    systemInfo,
    traffic,
    activities,
    delays,
    testing,
    testingAll,
    testKind, stoppingTests, beginTests, cancelTests, finishTests,
    busy,
    toast,
    prefs,
    nodeLabels,
    resolveNodeCountry,
    currentNodeName,
    currentNode,
    currentLabel,
    currentGroup,
    uptime,
    isConnected: !!status?.running,
    transition, connectionLabel, powerLabel, visualConnected,
    isStopping: transition === 'disconnecting',
    systemProxyOn,
    tunOn,
    tunSupported,
    notify,
    refresh,
    refreshRules,
    refreshNodes,
    togglePower,
    setMode,
    followEgress,
    selectNode,
    testNode,
    testAll,
    toggleSystemProxy,
    toggleTun,
    toggleFavorite,
    toggleRuleDisabled,
    retryBoot,
    restartEngine,
    refreshSystemProxy,
    clearToast,
  }

  return <PboxContext.Provider value={value}>{children}</PboxContext.Provider>
}

export function usePbox(): PboxContextValue {
  const ctx = useContext(PboxContext)
  if (!ctx) throw new Error(translate('shell', 'usePbox 必须在 PboxProvider 内使用'))
  return ctx
}

export { nodeDestination }
export type { TrafficRecord, ProxySettings }
