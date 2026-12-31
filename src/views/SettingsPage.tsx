import { useCallback, useEffect, useRef, useState } from 'react'
import { Maintenance } from '../components/Maintenance'
import { LanguageToggle } from '../components/LanguageToggle'
import { Icon } from '../art'
import { Modal } from '../components/Modal'
import { useI18n, translate } from '../i18n'
import { ActionButton, Badge, MiniStat, PageHeader, Section } from '../components/Page'
import { Segmented, SwitchControl } from '../components/controls'
import { api } from '../lib/api'
import {
  PBOX_CORE_NAME,
  PBOX_CORE_SETTING_VALUE,
  PBOX_CORE_SOURCE,
  findSingboxCore,
  singboxCoreVersion,
} from '../lib/core'
import { cn, formatDuration } from '../lib/format'
import { setPrefs } from '../lib/prefs'
import {
  SKINS,
  type DesktopSettings,
  type DesktopPaths,
  type DesktopSettingsResponse,
  type ProxyMode,
  type ProxyStatus,
  type SkinCode,
} from '../lib/types'
import { usePbox } from '../lib/usePbox'
import '../styles/pages-settings.css'
import '../styles/i18n-settings.css'

const SKIN_COVERS: Record<SkinCode, string> = {
  a: './skins/qingchuan.jpg',
  b: './skins/xinghang.jpg',
  c: './skins/shengbo.jpg',
}

/** English preview covers (960×600) so the skin picker matches the active UI language. */
const SKIN_COVERS_EN: Record<SkinCode, string> = {
  a: './skins/qingchuan-en.jpg',
  b: './skins/xinghang-en.jpg',
  c: './skins/shengbo-en.jpg',
}

const DEFAULT_TEST_URL = 'https://www.google.com/generate_204'
const DEFAULT_HTTP_PORT = 7892
const DEFAULT_SOCKS_PORT = 7891

const MODE_OPTIONS: { value: ProxyMode; label: string }[] = [
  { value: 'rule', label: '规则' },
  { value: 'global', label: '全局' },
  { value: 'direct', label: '直连' },
]

const MODE_NAMES: Record<string, string> = { rule: '规则', global: '全局', direct: '直连' }
const MODE_HINTS: Record<string, string> = {
  rule: '按规则分流',
  global: '全部走当前节点',
  direct: '全部直接连接',
}
const MODE_DESCRIPTIONS: Record<string, string> = {
  rule: '按分流规则匹配流量；未命中的请求走默认代理。',
  global: '所有流量都从当前节点出去，适合需要统一出口的场景。',
  direct: '所有流量直接连接，不经过代理节点转发。',
}

const PATH_ROWS: { key: keyof DesktopPaths; label: string; icon: string }[] = [
  { key: 'dataDir', label: '数据目录', icon: 'folder' },
  { key: 'configPath', label: '运行配置', icon: 'file-text' },
  { key: 'logsDir', label: '日志目录', icon: 'file-text' },
  { key: 'rulesDir', label: '规则目录', icon: 'list-filter' },
  { key: 'coresDir', label: '核心目录', icon: 'cpu' },
]

type ConfirmKind = 'reset' | 'restart' | null

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function platformLabel(platform?: string): string {
  const value = (platform || '').toLowerCase()
  if (!value) return '—'
  if (value.includes('darwin') || value.includes('mac')) return 'macOS'
  if (value.includes('win')) return 'Windows'
  if (value.includes('linux')) return 'Linux'
  return platform || '—'
}

function detectWindows(platform?: string): boolean {
  const value = (platform || '').toLowerCase()
  // Note: "darwin" contains "win" — never use a bare /win/i test here.
  if (value) return value.startsWith('win') || value.includes('windows')
  if (typeof navigator === 'undefined') return false
  return /win/i.test(`${navigator.platform || ''} ${navigator.userAgent || ''}`)
}

function validatePort(
  raw: string,
  emptyMessage = '请输入混合代理端口',
): { value: number | null; error: string | null } {
  const text = raw.trim()
  if (!text) return { value: null, error: translate('settings', emptyMessage) }
  if (!/^\d+$/.test(text)) {
    return { value: null, error: translate('settings', '端口需为 1024–65535 之间的整数') }
  }
  const value = Number(text)
  if (!Number.isInteger(value) || value < 1024 || value > 65535) {
    return { value: null, error: translate('settings', '端口需为 1024–65535 之间的整数') }
  }
  return { value, error: null }
}

/** First candidate that is a valid TCP port; used to fall back safely between remote and live status. */
function firstValidPort(...candidates: unknown[]): number | null {
  for (const candidate of candidates) {
    const value =
      typeof candidate === 'number'
        ? candidate
        : typeof candidate === 'string' && candidate.trim()
          ? Number(candidate)
          : NaN
    if (Number.isInteger(value) && value >= 1024 && value <= 65535) return value
  }
  return null
}

function validateTestUrl(raw: string): string | null {
  const value = raw.trim()
  if (!value) return translate('settings', '请输入延迟测试地址')
  if (!/^https?:\/\//i.test(value)) {
    return translate('settings', '请输入以 http:// 或 https:// 开头的完整地址')
  }
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return translate('settings', '仅支持 http:// 或 https:// 地址')
    }
    if (!parsed.hostname) return translate('settings', '地址缺少主机名')
  } catch {
    return translate('settings', '地址格式无效，请检查后重试')
  }
  return null
}

function statusNeedsRefresh(current: ProxyStatus | null, next: ProxyStatus | null | undefined): boolean {
  if (!current || !next) return true
  return (
    current.running !== next.running ||
    current.mode !== next.mode ||
    current.mixedPort !== next.mixedPort ||
    current.httpPort !== next.httpPort ||
    !!current.httpPortEnabled !== !!next.httpPortEnabled ||
    current.socksPort !== next.socksPort ||
    !!current.socksPortEnabled !== !!next.socksPortEnabled ||
    !!current.allowLan !== !!next.allowLan ||
    current.transparentMode !== next.transparentMode
  )
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fall through to the legacy path below.
  }
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.top = '-1000px'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(area)
    return ok
  } catch {
    return false
  }
}

type LocalProxyKind = 'http' | 'socks'

interface LocalProxyRowProps {
  kind: LocalProxyKind
  icon: string
  title: string
  description: string
  switchLabel: string
  inputId: string
  errorId: string
  addressId: string
  enabled: boolean
  address: string
  allowLan: boolean
  inputValue: string
  inputError: string | null
  saving: boolean
  toggling: boolean
  switchDisabled: boolean
  saveDisabled: boolean
  saveTitle?: string
  onInputChange: (value: string) => void
  onBlur: () => void
  onToggle: () => void
  onSave: () => void
}

function LocalProxyRow({
  kind,
  icon,
  title,
  description,
  switchLabel,
  inputId,
  errorId,
  addressId,
  enabled,
  address,
  allowLan,
  inputValue,
  inputError,
  saving,
  toggling,
  switchDisabled,
  saveDisabled,
  saveTitle,
  onInputChange,
  onBlur,
  onToggle,
  onSave,
}: LocalProxyRowProps) {
  const { t } = useI18n('settings')
  const label = kind === 'http' ? 'HTTP' : 'SOCKS5'
  const addressHint = enabled
    ? allowLan
      ? t('局域网已开放')
      : t('仅本机 127.0.0.1 可访问')
    : t('启用后监听此地址')
  return (
    <div
      className={cn('pb-listener-row', enabled && 'is-enabled')}
      role="group"
      aria-label={t('本地 {label} 代理设置', { label })}
      data-listener={kind}
    >
      <div className="pb-listener-head">
        <div className="pb-listener-title">
          <span className="pb-listener-icon" aria-hidden="true">
            <Icon name={icon} size={15} />
          </span>
          <strong>{title}</strong>
          <Badge tone={enabled ? 'good' : 'neutral'} dot>
            {enabled ? t('已启用') : t('未启用')}
          </Badge>
        </div>
        <div className="pb-listener-toggle">
          <span className="pb-listener-toggle-label" aria-hidden="true">
            {t('启用')}
          </span>
          <SwitchControl
            checked={enabled}
            onChange={onToggle}
            label={switchLabel}
            title={enabled ? t('关闭本地 {label} 代理', { label }) : t('启用本地 {label} 代理', { label })}
            disabled={switchDisabled || toggling}
          />
        </div>
      </div>
      <small className="pb-listener-desc">{description}</small>
      <div className="pb-listener-address">
        <Icon name="link" size={12} />
        <code id={addressId}>{address}</code>
        <span className={cn('pb-listener-address-hint', enabled && allowLan && 'is-lan')}>
          {addressHint}
        </span>
      </div>
      <div className="pb-listener-port">
        <label className="pb-listener-port-label" htmlFor={inputId}>
          {t('端口')}
        </label>
        <div className="pb-inline-form pb-port-form pb-listener-port-form">
          <input
            id={inputId}
            type="number"
            inputMode="numeric"
            min={1024}
            max={65535}
            step={1}
            value={inputValue}
            onChange={(event) => onInputChange(event.target.value)}
            onBlur={onBlur}
            onKeyDown={(event) => {
              if (event.key === 'Enter') onSave()
            }}
            placeholder={kind === 'http' ? String(DEFAULT_HTTP_PORT) : String(DEFAULT_SOCKS_PORT)}
            aria-label={t('本地 {label} 端口', { label })}
            aria-invalid={!!inputError}
            aria-describedby={inputError ? errorId : undefined}
            spellCheck={false}
            disabled={saving || toggling}
          />
          <button
            id={`pb-${kind}-port-save`}
            type="button"
            className="pb-btn pb-btn-primary no-drag"
            onClick={onSave}
            disabled={saveDisabled}
            title={saveTitle}
          >
            <Icon name="check" size={15} />
            {saving ? t('应用中…') : t('应用 {label} 端口', { label })}
          </button>
        </div>
      </div>
      {inputError && (
        <span className="pb-field-error pb-listener-error" id={errorId} role="alert">
          <Icon name="circle-alert" size={13} />
          {inputError}
        </span>
      )}
    </div>
  )
}

export function SettingsPage({
  onHelp,
  onDirtyChange,
}: {
  onHelp: () => void
  onDirtyChange?: (dirty: boolean) => void
}) {
  const { t, isEn } = useI18n('settings')
  const {
    prefs,
    phase,
    runtime,
    systemInfo,
    status,
    core,
    busy, connectionLabel, transition,
    uptime,
    isConnected,
    systemProxyOn,systemProxy,
    tunOn,
    tunSupported,
    testingAll,
    notify,
    refresh,
    toggleSystemProxy,
    toggleTun, togglePower,
    restartEngine,
    setMode,
  } = usePbox()

  const [remote, setRemote] = useState<DesktopSettingsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [portInput, setPortInput] = useState(() => (status?.mixedPort ? String(status.mixedPort) : ''))
  const [httpPortInput, setHttpPortInput] = useState(() =>
    String(firstValidPort(status?.httpPort) ?? DEFAULT_HTTP_PORT),
  )
  const [socksPortInput, setSocksPortInput] = useState(() =>
    String(firstValidPort(status?.socksPort) ?? DEFAULT_SOCKS_PORT),
  )
  const [testUrlInput, setTestUrlInput] = useState(() => prefs.delayTestUrl || DEFAULT_TEST_URL)
  const [portTouched, setPortTouched] = useState(false)
  const [httpPortTouched, setHttpPortTouched] = useState(false)
  const [socksPortTouched, setSocksPortTouched] = useState(false)
  const [testUrlTouched, setTestUrlTouched] = useState(false)
  const [portSaving, setPortSaving] = useState(false)
  const [lanSaving, setLanSaving] = useState(false)
  const [httpSaving, setHttpSaving] = useState(false)
  const [socksSaving, setSocksSaving] = useState(false)
  const [httpToggling, setHttpToggling] = useState(false)
  const [socksToggling, setSocksToggling] = useState(false)
  const [testUrlSaving, setTestUrlSaving] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [copiedDiag, setCopiedDiag] = useState(false)
  const [confirm, setConfirm] = useState<ConfirmKind>(null)

  const portDirty = useRef(false)
  const httpPortDirty = useRef(false)
  const socksPortDirty = useRef(false)
  const testUrlDirty = useRef(false)
  const pathTimer = useRef<number | null>(null)
  const diagTimer = useRef<number | null>(null)
  const statusRef = useRef<ProxyStatus | null>(status)
  statusRef.current = status

  useEffect(() => {
    return () => {
      if (pathTimer.current) window.clearTimeout(pathTimer.current)
      if (diagTimer.current) window.clearTimeout(diagTimer.current)
    }
  }, [])

  const loadRemote = useCallback(async (initial = false) => {
    if (initial) {
      setLoading(true)
      setLoadError(null)
    }
    try {
      const res = await api.desktopSettings()
      setRemote(res)
      setLoadError(null)
      const engineUrl = typeof res.settings?.testUrl === 'string' ? res.settings.testUrl.trim() : ''
      if (engineUrl && /^https?:\/\//i.test(engineUrl)) {
        setPrefs({ delayTestUrl: engineUrl })
        if (!testUrlDirty.current) setTestUrlInput(engineUrl)
      }
      if (!portDirty.current && res.settings?.mixedPort) {
        setPortInput(String(res.settings.mixedPort))
      }
    } catch (err) {
      setLoadError(errorText(err))
    } finally {
      if (initial) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadRemote(true)
  }, [loadRemote])

  const remotePort = remote?.settings?.mixedPort
  const hookPort = status?.mixedPort
  useEffect(() => {
    if (portDirty.current) return
    const next = remotePort || hookPort
    if (next) setPortInput(String(next))
  }, [remotePort, hookPort])

  const savedHttpPort =
    firstValidPort(remote?.settings?.httpPort, status?.httpPort) ?? DEFAULT_HTTP_PORT
  const savedSocksPort =
    firstValidPort(remote?.settings?.socksPort, status?.socksPort) ?? DEFAULT_SOCKS_PORT
  const httpEnabled = remote?.settings?.httpPortEnabled ?? status?.httpPortEnabled ?? false
  const socksEnabled = remote?.settings?.socksPortEnabled ?? status?.socksPortEnabled ?? false

  useEffect(() => {
    if (httpPortDirty.current) return
    setHttpPortInput(String(savedHttpPort))
  }, [savedHttpPort])

  useEffect(() => {
    if (socksPortDirty.current) return
    setSocksPortInput(String(savedSocksPort))
  }, [savedSocksPort])

  useEffect(() => {
    if (testUrlDirty.current) return
    if (prefs.delayTestUrl) setTestUrlInput(prefs.delayTestUrl)
  }, [prefs.delayTestUrl])

  const localProxyBusy = httpSaving || socksSaving || httpToggling || socksToggling
  const saving = portSaving || lanSaving || testUrlSaving || localProxyBusy
  const engineLocked = !!busy || saving || testingAll

  const modeRaw = status?.mode || remote?.settings?.mode || 'rule'
  const modeValue: ProxyMode = modeRaw === 'global' || modeRaw === 'direct' ? modeRaw : 'rule'
  const coreData = remote?.core || core
  const coreInfo = findSingboxCore(coreData)
  const coreVersion = singboxCoreVersion(coreData, status?.coreVersion)
  const effectivePort = remotePort || hookPort || null
  const allowLan = remote?.settings?.allowLan ?? status?.allowLan ?? false
  const effectiveTestUrl = remote?.settings?.testUrl || prefs.delayTestUrl
  const portCheck = validatePort(portInput)
  const portError = portTouched ? portCheck.error : null
  const httpPortCheck = validatePort(httpPortInput, '请输入本地 HTTP 端口')
  const socksPortCheck = validatePort(socksPortInput, '请输入本地 SOCKS5 端口')
  const httpPortError = httpPortTouched ? httpPortCheck.error : null
  const socksPortError = socksPortTouched ? socksPortCheck.error : null
  const httpAddress = `http://127.0.0.1:${savedHttpPort}`
  const socksAddress = `socks5://127.0.0.1:${savedSocksPort}`
  const localEnabledCount = (httpEnabled ? 1 : 0) + (socksEnabled ? 1 : 0)
  const testUrlError = validateTestUrl(testUrlInput)
  const shownTestUrlError = testUrlTouched ? testUrlError : null
  // Buffered port and test-URL edits are only written when their explicit
  // Apply/Save button is clicked. Derive dirtiness from the actual drafts so
  // reverting a value clears the warning, and report it to App for leave
  // confirmation (Esc, navigation, shortcuts and the quick panel).
  const mixedPortDirty = portDirty.current && portInput.trim() !== String(effectivePort ?? '')
  const httpPortDraftDirty = httpPortDirty.current && httpPortInput.trim() !== String(savedHttpPort)
  const socksPortDraftDirty = socksPortDirty.current && socksPortInput.trim() !== String(savedSocksPort)
  const testUrlDraftDirty = testUrlDirty.current && testUrlInput.trim() !== (effectiveTestUrl || '').trim()
  const hasUnsavedChanges =
    mixedPortDirty || httpPortDraftDirty || socksPortDraftDirty || testUrlDraftDirty
  const onDirtyChangeRef = useRef(onDirtyChange)
  onDirtyChangeRef.current = onDirtyChange
  useEffect(() => {
    onDirtyChangeRef.current?.(hasUnsavedChanges)
  }, [hasUnsavedChanges])
  useEffect(() => () => {
    onDirtyChangeRef.current?.(false)
  }, [])
  const platformRaw = remote?.platform || runtime?.platform || systemInfo?.platform || ''
  const isWindows = detectWindows(platformRaw)
  const defaultSkin: SkinCode = isWindows ? 'b' : 'a'
  const defaultSkinName = SKINS.find((skin) => skin.code === defaultSkin)?.name || '晴川'
  const currentSkin = SKINS.find((skin) => skin.code === prefs.skin) || SKINS[0]
  const appVersion = remote?.version || runtime?.version || systemInfo?.version || '—'
  const appearanceIsDefault = prefs.skin === defaultSkin && !prefs.reduceMotion
  const pathRows = remote?.paths
    ? PATH_ROWS.map((row) => ({ ...row, value: remote.paths[row.key] || '' })).filter((row) => !!row.value)
    : []

  const engineStatus = runtime?.engine?.status
  const engineReady = engineStatus === 'ready' || (!engineStatus && phase === 'ready')
  const engineLabel = engineReady
    ? t('就绪')
    : engineStatus === 'starting' || engineStatus === 'restarting' || phase === 'booting'
      ? t('启动中')
      : t('未就绪')
  const engineTone: 'good' | 'warn' | undefined = engineReady ? 'good' : 'warn'
  const engineHint = runtime?.engine?.port
    ? t('API 端口 {port}', { port: runtime.engine.port })
    : t('仅监听 127.0.0.1')
  const proxyCoreValue = transition
    ? t(connectionLabel)
    : !status
      ? t('同步中')
      : status.running
        ? t('运行中')
        : t('已停止')
  const proxyCoreTone: 'good' | 'warn' | undefined = transition ? 'warn' : status?.running ? 'good' : undefined
  const proxyCoreHint = `${t(PBOX_CORE_NAME)}${coreVersion !== '—' ? ` ${coreVersion}` : ''}`

  const systemProxyHint = systemProxy?.pending
    ? t('上次系统代理未完全恢复，请点击开关重试。')
    : tunOn
      ? t('当前由 TUN 接管流量；开启系统代理会关闭 TUN 并切回系统代理模式。')
      : isConnected
        ? t('在线时切换会立即设置或清除系统代理；关闭后本机代理端口仍可手动使用。')
        : t('下次连接时，将系统代理指向 127.0.0.1 的本机端口。')

  const tunHint = !tunSupported
    ? t(status?.tunUnavailableReason || '当前环境无可用的 TUN 权限')
    : tunOn
      ? isConnected
        ? t('当前由 TUN 接管流量。关闭后会切回系统代理模式，切换会短暂重启核心。')
        : t('已选择 TUN 模式，连接时需要系统管理员授权。')
      : isConnected
        ? t('切换会短暂重启核心并请求系统管理员授权。取消时恢复原设置。')
        : t('开启后，连接时需要系统管理员授权才能创建虚拟网卡。')

  const busyText =
    busy === 'mode'
      ? t('正在切换代理模式…')
      : busy === 'tun'
        ? t('正在应用 TUN…')
        : busy === 'system'
          ? t('正在切换系统代理…')
          : busy === 'restart'
            ? t('正在重载引擎…')
            : busy === 'connecting' || busy === 'disconnecting'
              ? t(connectionLabel) + '…'
              : busy === 'node'
                ? t('正在切换节点…')
                : busy === 'test'
                  ? t('正在测速…')
                  : ''

  const closeConfirm = useCallback(() => setConfirm(null), [])

  const chooseSkin = (skin: SkinCode) => {
    if (prefs.skin === skin) return
    setPrefs({ skin })
    const name = SKINS.find((item) => item.code === skin)?.name || '默认'
    notify(
      'info',
      t('已切换为「{name}」外观', { name: t(name) }),
      t('皮肤只改变桌面端界面，不影响代理与分流规则'),
    )
  }

  const refreshAll = useCallback(async () => {
    if (refreshing) return
    setRefreshing(true)
    try {
      await Promise.all([refresh(), loadRemote(false)])
    } finally {
      setRefreshing(false)
    }
  }, [loadRemote, refresh, refreshing])

  const changeMode = async (next: ProxyMode) => {
    if (engineLocked || next === modeValue) return
    await setMode(next)
    void loadRemote(false)
  }

  const savePort = async () => {
    setPortTouched(true)
    if (engineLocked || portCheck.value === null) return
    const next = portCheck.value
    if (next === effectivePort) return
    setPortSaving(true)
    try {
      const res = await api.updateDesktopSettings({ mixedPort: next })
      setRemote(res)
      setLoadError(null)
      portDirty.current = false
      const saved = res.settings?.mixedPort || next
      setPortInput(String(saved))
      if (statusNeedsRefresh(statusRef.current, res.status)) await refresh()
      notify(
        'success',
        t('混合代理端口已更新'),
        t('已保存为 {port}；若代理正在运行，核心会短暂重启以应用新端口', { port: saved }),
      )
    } catch (err) {
      notify('error', t('更新混合代理端口失败'), t(errorText(err)))
    } finally {
      setPortSaving(false)
    }
  }

  const toggleLocalProxy = async (kind: LocalProxyKind) => {
    if (engineLocked) return
    const isHttp = kind === 'http'
    if (isHttp ? httpToggling : socksToggling) return
    const label = isHttp ? 'HTTP' : 'SOCKS5'
    const currentEnabled = isHttp ? httpEnabled : socksEnabled
    const next = !currentEnabled
    const setToggling = isHttp ? setHttpToggling : setSocksToggling
    setToggling(true)
    try {
      const res = await api.updateDesktopSettings(
        isHttp ? { httpPortEnabled: next } : { socksPortEnabled: next },
      )
      const settings: DesktopSettings = {
        ...(remote?.settings as DesktopSettings | undefined),
        ...(res.settings || {}),
        ...(isHttp ? { httpPortEnabled: next } : { socksPortEnabled: next }),
      }
      setRemote({ ...res, settings })
      setLoadError(null)
      if (statusNeedsRefresh(statusRef.current, res.status)) await refresh()
      const savedPort =
        firstValidPort(
          isHttp ? settings.httpPort : settings.socksPort,
          isHttp ? savedHttpPort : savedSocksPort,
        ) ?? (isHttp ? DEFAULT_HTTP_PORT : DEFAULT_SOCKS_PORT)
      const nextAllowLan = settings.allowLan ?? allowLan
      const address = isHttp
        ? `http://127.0.0.1:${savedPort}`
        : `socks5://127.0.0.1:${savedPort}`
      if (next) {
        const lanHint = nextAllowLan ? t(' · 局域网已开放') : t(' · 仅本机 127.0.0.1 可访问')
        notify(
          'success',
          t('已启用本地 {label} 代理', { label }),
          `${address}${lanHint}${t('；与混合端口共用节点与分流规则')}${
            statusRef.current?.running ? t('，运行中的核心会短暂重启') : ''
          }`,
        )
      } else {
        notify(
          'success',
          t('已关闭本地 {label} 代理', { label }),
          t('本机 {label} 入站已关闭；混合端口与其它入站不受影响', { label }),
        )
      }
    } catch (err) {
      notify(
        'error',
        next ? t('启用本地 {label} 代理失败', { label }) : t('关闭本地 {label} 代理失败', { label }),
        t(errorText(err)),
      )
    } finally {
      setToggling(false)
    }
  }

  const saveLocalPort = async (kind: LocalProxyKind) => {
    const isHttp = kind === 'http'
    const label = isHttp ? 'HTTP' : 'SOCKS5'
    const raw = isHttp ? httpPortInput : socksPortInput
    const savedPort = isHttp ? savedHttpPort : savedSocksPort
    const setTouched = isHttp ? setHttpPortTouched : setSocksPortTouched
    const setSaving = isHttp ? setHttpSaving : setSocksSaving
    const setInput = isHttp ? setHttpPortInput : setSocksPortInput
    const dirtyRef = isHttp ? httpPortDirty : socksPortDirty
    setTouched(true)
    const check = validatePort(raw, `请输入本地 ${label} 端口`)
    if (engineLocked || check.value === null) return
    const next = check.value
    if (next === savedPort) return
    setSaving(true)
    try {
      const res = await api.updateDesktopSettings(isHttp ? { httpPort: next } : { socksPort: next })
      const saved =
        firstValidPort(
          isHttp ? res.settings?.httpPort : res.settings?.socksPort,
          next,
        ) ?? next
      const settings: DesktopSettings = {
        ...(remote?.settings as DesktopSettings | undefined),
        ...(res.settings || {}),
        ...(isHttp ? { httpPort: saved } : { socksPort: saved }),
      }
      setRemote({ ...res, settings })
      setLoadError(null)
      dirtyRef.current = false
      setInput(String(saved))
      const enabledNow = isHttp
        ? (settings.httpPortEnabled ?? httpEnabled)
        : (settings.socksPortEnabled ?? socksEnabled)
      if (statusNeedsRefresh(statusRef.current, res.status)) await refresh()
      const address = isHttp ? `http://127.0.0.1:${saved}` : `socks5://127.0.0.1:${saved}`
      notify(
        'success',
        t('本地 {label} 端口已更新', { label }),
        `${address} · ${
          enabledNow
            ? statusRef.current?.running
              ? t('已启用，核心会短暂重启以应用新端口')
              : t('已启用，下次连接时使用新端口')
            : t('已保存，启用本地 {label} 代理后生效', { label })
        }`,
      )
    } catch (err) {
      notify('error', t('更新本地 {label} 端口失败', { label }), t(errorText(err)))
    } finally {
      setSaving(false)
    }
  }

  const toggleAllowLan = async () => {
    if (engineLocked) return
    const next = !allowLan
    setLanSaving(true)
    try {
      const res = await api.updateDesktopSettings({ allowLan: next })
      setRemote(res)
      setLoadError(null)
      if (statusNeedsRefresh(statusRef.current, res.status)) await refresh()
      notify(
        'success',
        next ? t('已允许局域网连接') : t('已关闭局域网连接'),
        next
          ? t('同一局域网设备可通过本机 IP 访问混合端口 {port} 及已启用的本地 HTTP / SOCKS5 端口；请只在可信网络使用', {
              port: res.settings?.mixedPort || effectivePort || '',
            })
          : t('代理端口仅本机 127.0.0.1 可访问'),
      )
    } catch (err) {
      notify('error', t('更新局域网设置失败'), t(errorText(err)))
    } finally {
      setLanSaving(false)
    }
  }

  const saveTestUrl = async () => {
    setTestUrlTouched(true)
    if (engineLocked || testUrlError) return
    const next = testUrlInput.trim()
    if (next === (effectiveTestUrl || '').trim()) return
    setTestUrlSaving(true)
    try {
      const res = await api.updateDesktopSettings({ testUrl: next })
      setRemote(res)
      setLoadError(null)
      testUrlDirty.current = false
      const saved = res.settings?.testUrl || next
      setTestUrlInput(saved)
      setPrefs({ delayTestUrl: saved })
      if (statusNeedsRefresh(statusRef.current, res.status)) await refresh()
      notify('success', t('默认延迟测试地址已更新'), saved)
    } catch (err) {
      notify('error', t('更新延迟测试地址失败'), t(errorText(err)))
    } finally {
      setTestUrlSaving(false)
    }
  }

  const resetAppearance = () => {
    setPrefs({ skin: defaultSkin, reduceMotion: false })
    setConfirm(null)
    notify('success', t('已恢复默认外观'), t('收藏节点、最近节点、测速地址与连接偏好保持不变'))
  }

  const doRestart = async () => {
    setConfirm(null)
    await restartEngine()
    await loadRemote(false)
  }

  const copyPath = async (key: string, label: string, value: string) => {
    const ok = await copyToClipboard(value)
    if (!ok) {
      notify('error', t('复制失败'), t('当前系统不允许访问剪贴板'))
      return
    }
    setCopiedKey(key)
    notify('success', t('已复制{label}', { label }), value)
    if (pathTimer.current) window.clearTimeout(pathTimer.current)
    pathTimer.current = window.setTimeout(() => setCopiedKey(null), 2000)
  }

  const copyDiagnostics = async () => {
    const payload = {
      capturedAt: new Date().toISOString(),
      app: {
        version: appVersion,
        platform: platformRaw || '—',
        mode: runtime?.mode || 'desktop',
        isDev: !!runtime?.isDev,
      },
      engine: runtime?.engine
        ? {
            status: runtime.engine.status,
            port: runtime.engine.port,
            restarts: runtime.engine.restarts,
            dataDir: runtime.engine.dataDir,
          }
        : null,
      settings: remote?.settings || null,
      status: status || remote?.status || null,
      core: coreData || null,
      paths: remote?.paths || null,
      prefs,
      systemInfo: systemInfo || null,
    }
    const ok = await copyToClipboard(JSON.stringify(payload, null, 2))
    if (!ok) {
      notify('error', t('复制失败'), t('当前系统不允许访问剪贴板'))
      return
    }
    setCopiedDiag(true)
    notify('success', t('诊断信息已复制'), t('不包含管理口令、节点密钥与订阅地址'))
    if (diagTimer.current) window.clearTimeout(diagTimer.current)
    diagTimer.current = window.setTimeout(() => setCopiedDiag(false), 2000)
  }

  const portButtonDisabled =
    portSaving || !!busy || testingAll || lanSaving || testUrlSaving || localProxyBusy || portCheck.value === null || portCheck.value === effectivePort
  const testUrlButtonDisabled =
    testUrlSaving || !!busy || testingAll || portSaving || lanSaving || localProxyBusy || !!testUrlError || testUrlInput.trim() === (effectiveTestUrl || '').trim()
  const httpSaveDisabled =
    engineLocked || httpPortCheck.value === null || httpPortCheck.value === savedHttpPort
  const socksSaveDisabled =
    engineLocked || socksPortCheck.value === null || socksPortCheck.value === savedSocksPort
  const httpSaveTitle =
    httpPortError || (httpPortCheck.value === savedHttpPort ? t('端口未修改') : undefined)
  const socksSaveTitle =
    socksPortError || (socksPortCheck.value === savedSocksPort ? t('端口未修改') : undefined)
  // API errors are already localised; avoid doubling the sentence period in English
  // when an error message ends with punctuation of its own.
  const loadLead = isEn ? t(loadError || '').replace(/[.。]\s*$/, '') : t(loadError || '')

  return (
    <div className="pb-page pb-page-settings">
      <PageHeader
        eyebrow="SETTINGS"
        icon="settings"
        title={t('设置')}
        description={t('调整界面、本机代理和数据目录。更改仅影响这台设备。')}
        actions={
          <ActionButton icon="circle-help" onClick={onHelp}>
            {t('帮助与关于')}
          </ActionButton>
        }
      />

      {loadError && (
        <div className="pb-settings-load-error" role="alert">
          <Icon name="circle-alert" size={16} />
          <div>
            <strong>{remote ? t('刷新本机引擎设置失败') : t('无法读取本机引擎设置')}</strong>
            <p>
              {remote
                ? t('{message}。当前显示的是上次读取的设置。', { message: loadLead })
                : t('{message}。连接开关仍可使用，但端口、局域网与测速地址的保存可能失败。', {
                    message: loadLead,
                  })}
            </p>
            <ActionButton icon="refresh-cw" onClick={() => void loadRemote(true)}>
              {t('重试')}
            </ActionButton>
          </div>
        </div>
      )}

      <Section
        icon="palette"
        title={t('外观与界面')}
        description={t('三套皮肤只改变桌面端界面；窗口外观随当前系统自动适配；连接与分流行为由本机代理引擎决定。')}
        actions={<Badge tone="accent">{t(currentSkin.name)} · {currentSkin.latin}</Badge>}
      >
        <div className="pb-skin-grid" role="radiogroup" aria-label={t('外观皮肤')}>
          {SKINS.map((skin) => {
            const active = prefs.skin === skin.code
            return (
              <button
                key={skin.code}
                type="button"
                role="radio"
                aria-checked={active}
                className={cn('pb-skin-card', `pb-skin-${skin.code}`, active && 'is-active')}
                onClick={() => chooseSkin(skin.code)}
              >
                <span className="pb-skin-cover">
                  <img src={(isEn ? SKIN_COVERS_EN : SKIN_COVERS)[skin.code]} alt={t('{name} 界面预览', { name: t(skin.name) })} draggable={false} />
                  <span className="pb-skin-check">{active ? <Icon name="check" size={16} /> : null}</span>
                </span>
                <span className="pb-skin-meta">
                  <span className="pb-skin-title">
                    <i style={{ background: skin.accent }} />
                    <strong>{t(skin.name)}</strong>
                    <em>{skin.latin}</em>
                    {active && <Badge tone="accent">{t('使用中')}</Badge>}
                  </span>
                  <small>{t(skin.tagline)}</small>
                </span>
              </button>
            )
          })}
        </div>
        <div className="pb-setting-line">
          <div>
            <strong>{t('系统外观')}</strong>
            <small>
              {t(
                '窗口按钮、圆角与排版细节会按当前运行系统自动识别（{os}），无需手动切换，也不会被旧偏好覆盖。',
                { os: prefs.os === 'win' ? 'Windows' : 'macOS' },
              )}
            </small>
          </div>
          <Badge tone="good">
            {t('自动识别 · {os}', { os: prefs.os === 'win' ? 'Windows' : 'macOS' })}
          </Badge>
        </div>
        <div className="pb-setting-line" id="pb-language-setting">
          <div>
            <strong>{t('界面语言')}</strong>
            <small>{t('选择界面显示语言，立即生效并保存在本机；会随偏好设置一起备份。')}</small>
          </div>
          <LanguageToggle variant="setting" />
        </div>
        <div className="pb-setting-line">
          <div>
            <strong>{t('减少动态效果')}</strong>
            <small>{t('关闭皮肤插画与过渡动画，降低渲染负担；偏好会保存在本机。')}</small>
          </div>
          <SwitchControl
            checked={prefs.reduceMotion}
            onChange={() => setPrefs({ reduceMotion: !prefs.reduceMotion })}
            label={t('减少动态效果')}
          />
        </div>
        <div className="pb-setting-line">
          <div>
            <strong>{t('启动时自动连接')}</strong>
            <small>{t('打开 P-BOX 且本机引擎就绪后，自动连接上次使用的节点；每次启动只尝试一次。')}</small>
          </div>
          <SwitchControl
            checked={prefs.autoConnect}
            onChange={() => setPrefs({ autoConnect: !prefs.autoConnect })}
            label={t('启动时自动连接')}
          />
        </div>
        <div className="pb-settings-actions">
          <ActionButton
            icon="rotate-ccw"
            variant="ghost"
            onClick={() => setConfirm('reset')}
            disabled={appearanceIsDefault}
          >
            {t('恢复默认外观')}
          </ActionButton>
          <span className="pb-settings-actions-hint">
            {t('仅重置皮肤与动态效果，不影响收藏、最近节点与测速地址；窗口外观始终自动跟随当前系统。')}
          </span>
        </div>
      </Section>

      <div className="pb-grid-2">
        <Section
          icon="route"
          title={t('连接与分流')}
          description={t('模式与系统代理的切换会立即应用到本机引擎；在线操作可能让连接短暂中断。')}
          actions={busyText ? <Badge tone="accent" dot>{busyText}</Badge> : undefined}
        >
          <div className="pb-setting-line">
            <div>
              <strong>{t('代理模式')}</strong>
              <small>{t(MODE_DESCRIPTIONS[modeValue])}</small>
            </div>
            <Segmented
              ariaLabel={t('代理模式')}
              options={MODE_OPTIONS.map((option) => ({ ...option, label: t(option.label) }))}
              value={modeValue}
              onChange={(value) => void changeMode(value)}
              disabled={engineLocked}
            />
          </div>
          <div className="pb-setting-line">
            <div>
              <strong>{t('代理核心')}</strong>
              <small>
                {t('随应用内置的 Web 端魔改核心；不支持切换到其它核心或替换为官方 sing-box。')}
              </small>
            </div>
            <span
              className="pb-core-static"
              title={t('随应用内置的 P-BOX 魔改 sing-box 核心')}
            >
              <Icon name="layers" size={14} />
              {t(PBOX_CORE_SETTING_VALUE)}
            </span>
          </div>
          <div className="pb-setting-line">
            <div>
              <strong>{t('使用系统代理')}</strong>
              <small>{systemProxyHint}</small>
            </div>
            <SwitchControl
              checked={systemProxyOn}
              onChange={() => {
                if (!engineLocked) void toggleSystemProxy()
              }}
              label={t('使用系统代理')}
              disabled={engineLocked}
            />
          </div>
          <div className="pb-setting-line">
            <div>
              <strong>
                {t('TUN 模式')}
                {!tunSupported && <Badge tone="warn">{t('权限不可用')}</Badge>}
              </strong>
              <small>{tunHint}</small>
              {tunSupported&&tunOn&&!isConnected&&<button type="button" className="pb-btn" disabled={engineLocked} onClick={()=>void togglePower(true)}>{t('授权并连接')}</button>}
            </div>
            <SwitchControl
              checked={tunOn}
              onChange={() => {
                if (!engineLocked && (tunSupported||tunOn)) void toggleTun()
              }}
              label={t('TUN 模式')}
              disabled={engineLocked || (!tunSupported&&!tunOn)}
            />
          </div>
          <div className="pb-setting-note">
            <Icon name="shield" size={14} />
            <span>
              {t('仅在连接期间使用临时网络助手，授权由系统处理。P-BOX 不接收或保存管理员密码。')}
            </span>
          </div>
        </Section>

        <Section
          icon="network"
          title={t('本机端口与测速')}
          description={t('混合端口、局域网访问与默认延迟测试地址保存在本机引擎设置中。')}
          actions={saving ? <Badge tone="accent" dot>{t('正在保存…')}</Badge> : undefined}
        >
          <div className="pb-setting-line pb-setting-line-stack">
            <div>
              <strong>{t('混合代理端口')}</strong>
              <small>
                {t('HTTP 与 SOCKS5 共用的本机端口（1024–65535）。macOS / Windows 的系统代理会指向 127.0.0.1 的这个端口；修改后若正在连接，核心会短暂重启。')}
              </small>
            </div>
            <div className="pb-inline-form pb-port-form">
              <input
                type="number"
                min={1024}
                max={65535}
                step={1}
                value={portInput}
                onChange={(event) => {
                  portDirty.current = true
                  setPortTouched(true)
                  setPortInput(event.target.value)
                }}
                onBlur={() => setPortTouched(true)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void savePort()
                }}
                placeholder="7890"
                aria-label={t('混合代理端口')}
                aria-invalid={!!portError}
                aria-describedby={portError ? 'pb-port-error' : undefined}
                spellCheck={false}
                disabled={portSaving}
              />
              <ActionButton
                icon="check"
                variant="primary"
                onClick={() => void savePort()}
                disabled={portButtonDisabled}
              >
                {portSaving ? t('应用中…') : t('应用端口')}
              </ActionButton>
            </div>
            {portError && (
              <span className="pb-field-error" id="pb-port-error" role="alert">
                <Icon name="circle-alert" size={13} />
                {portError}
              </span>
            )}
          </div>

          <div className="pb-setting-line">
            <div>
              <strong>
                {t('允许局域网连接')}
                {allowLan && <Badge tone="warn">{t('已开放局域网')}</Badge>}
              </strong>
              <small>
                {allowLan
                  ? t(
                      '已开启：同一局域网设备可通过本机 IP 访问混合端口 {port} 及已启用的本地 HTTP / SOCKS5 端口；未启用端口认证，请只在可信网络开启。',
                      { port: effectivePort ?? '—' },
                    )
                  : t('关闭时仅本机 127.0.0.1 可访问；混合端口与已启用的本地 HTTP / SOCKS5 端口均不暴露给局域网设备。')}
              </small>
            </div>
            <SwitchControl
              checked={allowLan}
              onChange={() => void toggleAllowLan()}
              label={t('允许局域网连接')}
              disabled={engineLocked}
            />
          </div>


          <div className="pb-setting-line pb-setting-line-stack">
            <div>
              <strong>{t('默认延迟测试地址')}</strong>
              <small>
                {t('节点测速与健康检查共用的 URL，仅支持 http:// 或 https://。保存后同时写入界面偏好与本机引擎，确保测速使用同一地址。')}
              </small>
            </div>
            <div className="pb-inline-form">
              <input
                type="url"
                value={testUrlInput}
                onChange={(event) => {
                  testUrlDirty.current = true
                  setTestUrlTouched(true)
                  setTestUrlInput(event.target.value)
                }}
                onBlur={() => setTestUrlTouched(true)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void saveTestUrl()
                }}
                placeholder={DEFAULT_TEST_URL}
                aria-label={t('默认延迟测试地址')}
                aria-invalid={!!shownTestUrlError}
                aria-describedby={shownTestUrlError ? 'pb-testurl-error' : undefined}
                spellCheck={false}
              />
              <ActionButton
                icon="check"
                variant="primary"
                onClick={() => void saveTestUrl()}
                disabled={testUrlButtonDisabled}
              >
                {testUrlSaving ? t('保存中…') : t('保存地址')}
              </ActionButton>
            </div>
            {shownTestUrlError && (
              <span className="pb-field-error" id="pb-testurl-error" role="alert">
                <Icon name="circle-alert" size={13} />
                {shownTestUrlError}
              </span>
            )}
          </div>
        </Section>
      </div>

      <Section
        className="pb-settings-listeners"
        icon="server"
        title={t('本地 HTTP / SOCKS5 代理入口')}
        description={t('除混合端口外，可分别开启独立的本地 HTTP 与 SOCKS5 代理入口，端口可自定义；与混合端口共用当前节点、模式与分流规则，均受「允许局域网连接」影响。')}
        actions={
          <Badge tone={localEnabledCount > 0 ? 'good' : 'neutral'} dot>
            {localEnabledCount > 0
              ? t('已启用 {n} / 2', { n: localEnabledCount })
              : t('可选 · 默认关闭')}
          </Badge>
        }
      >
        <div className="pb-local-proxy is-wide" role="group" aria-label={t('本地 HTTP 与 SOCKS5 代理服务器')}>
          <div className="pb-local-proxy-list is-wide">

              <LocalProxyRow
                kind="http"
                icon="globe"
                title={t('本地 HTTP 代理')}
                description={t('独立 HTTP 代理入口，适合浏览器或只接受 HTTP 代理的客户端。')}
                switchLabel={t('启用本地 HTTP 代理')}
                inputId="pb-http-port"
                errorId="pb-http-port-error"
                addressId="pb-http-address"
                enabled={httpEnabled}
                address={httpAddress}
                allowLan={allowLan}
                inputValue={httpPortInput}
                inputError={httpPortError}
                saving={httpSaving}
                toggling={httpToggling}
                switchDisabled={engineLocked}
                saveDisabled={httpSaveDisabled}
                saveTitle={httpSaveTitle}
                onInputChange={(value) => {
                  httpPortDirty.current = value.trim() !== String(savedHttpPort)
                  setHttpPortTouched(true)
                  setHttpPortInput(value)
                }}
                onBlur={() => setHttpPortTouched(true)}
                onToggle={() => void toggleLocalProxy('http')}
                onSave={() => void saveLocalPort('http')}
              />
              <LocalProxyRow
                kind="socks"
                icon="network"
                title={t('本地 SOCKS5 代理')}
                description={t('独立 SOCKS5 代理入口，适合终端工具或支持 SOCKS5 的客户端。')}
                switchLabel={t('启用本地 SOCKS5 代理')}
                inputId="pb-socks-port"
                errorId="pb-socks-port-error"
                addressId="pb-socks-address"
                enabled={socksEnabled}
                address={socksAddress}
                allowLan={allowLan}
                inputValue={socksPortInput}
                inputError={socksPortError}
                saving={socksSaving}
                toggling={socksToggling}
                switchDisabled={engineLocked}
                saveDisabled={socksSaveDisabled}
                saveTitle={socksSaveTitle}
                onInputChange={(value) => {
                  socksPortDirty.current = value.trim() !== String(savedSocksPort)
                  setSocksPortTouched(true)
                  setSocksPortInput(value)
                }}
                onBlur={() => setSocksPortTouched(true)}
                onToggle={() => void toggleLocalProxy('socks')}
                onSave={() => void saveLocalPort('socks')}
              />
          </div>
        </div>
      </Section>

      <Section
        icon="cpu"
        title={t('引擎状态')}
        description={t('本机独立引擎与代理核心的实时状态。管理 API 与核心 API 只监听 127.0.0.1，不向局域网暴露。')}
        actions={
          <ActionButton
            icon="refresh-cw"
            onClick={() => void refreshAll()}
            disabled={refreshing || loading}
          >
            {refreshing ? t('刷新中…') : t('刷新状态')}
          </ActionButton>
        }
      >
        <div className="pb-stat-row">
          <MiniStat
            icon="server"
            label={t('本机引擎')}
            value={engineLabel}
            hint={engineHint}
            tone={engineTone}
          />
          <MiniStat
            icon="cpu"
            label={t('代理核心')}
            value={proxyCoreValue}
            hint={proxyCoreHint}
            tone={proxyCoreTone}
          />
          <MiniStat
            icon="route"
            label={t('代理模式')}
            value={t('{mode}模式', { mode: t(MODE_NAMES[modeRaw] || modeRaw) })}
            hint={t(MODE_HINTS[modeValue])}
          />
          <MiniStat
            icon="network"
            label={t('混合端口')}
            value={effectivePort ? String(effectivePort) : '—'}
            hint={allowLan ? t('局域网可访问') : t('仅 127.0.0.1')}
          />
        </div>
        <div className="pb-kv-list pb-settings-status-list">
          <div>
            <span>{t('核心版本')}</span>
            <strong>
              {t(PBOX_CORE_NAME)}
              {coreVersion !== '—' ? ` ${coreVersion}` : ''}
            </strong>
          </div>
          <div>
            <span>{t('引擎版本')}</span>
            <strong>{systemInfo?.version ? `P-BOX ${systemInfo.version}` : '—'}</strong>
          </div>
          <div>
            <span>{t('运行时长')}</span>
            <strong>{status?.running ? formatDuration(uptime) : '—'}</strong>
          </div>
          <div>
            <span>{t('系统代理')}</span>
            <strong>{systemProxyOn ? t('已开启') : t('未开启')}</strong>
          </div>
          <div>
            <span>{t('TUN 模式')}</span>
            <strong>
              {tunOn ? t('已开启') : t('未开启')}
              {!tunSupported ? t(' · 当前权限不可用') : ''}
            </strong>
          </div>
          <div>
            <span>{t('管理 API')}</span>
            <strong>{t('仅监听 127.0.0.1')}</strong>
          </div>
        </div>
      </Section>

      <div className="pb-grid-2">
        <Section
          icon="hard-drive"
          title={t('本机数据与诊断')}
          description={t('节点、订阅、规则、日志与每日流量都保存在本机应用数据目录；复制出的诊断信息不包含管理口令、节点密钥与订阅地址。')}
        >
          {loading ? (
            <div className="pb-settings-loading">
              <Icon name="refresh-cw" size={15} />
              {t('正在读取本机引擎设置与目录…')}
            </div>
          ) : pathRows.length > 0 ? (
            <div className="pb-path-list" aria-label={t('本机数据目录')}>
              {pathRows.map((row) => (
                <div key={row.key} className={cn('pb-path-row', copiedKey === row.key && 'is-copied')}>
                  <span className="pb-path-label">
                    <Icon name={row.icon} size={14} />
                    {t(row.label)}
                  </span>
                  <code className="pb-path-value" title={row.value}>
                    {row.value}
                  </code>
                  <button
                    type="button"
                    className="pb-path-copy no-drag"
                    onClick={() => void copyPath(row.key, t(row.label), row.value)}
                    aria-label={t('复制{label}路径', { label: t(row.label) })}
                    title={
                      copiedKey === row.key
                        ? t('已复制')
                        : t('复制{label}路径', { label: t(row.label) })
                    }
                  >
                    <Icon name={copiedKey === row.key ? 'check' : 'copy'} size={14} />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="pb-settings-loading">
              <Icon name="circle-alert" size={15} />
              {t('未读取到本机数据目录，请先重试刷新引擎设置。')}
            </div>
          )}

          <div className="pb-settings-actions">
            <ActionButton
              icon={copiedDiag ? 'check' : 'copy'}
              onClick={() => void copyDiagnostics()}
            >
              {copiedDiag ? t('已复制诊断') : t('复制诊断信息')}
            </ActionButton>
            <ActionButton
              icon="rotate-cw"
              onClick={() => setConfirm('restart')}
              disabled={!!busy || refreshing}
            >
              {busy === 'restart' ? t('正在重载…') : t('重载本机引擎')}
            </ActionButton>
            <ActionButton
              icon="rotate-ccw"
              variant="ghost"
              onClick={() => setConfirm('reset')}
              disabled={appearanceIsDefault}
            >
              {t('重置界面设置')}
            </ActionButton>
          </div>
          <div className="pb-setting-note">
            <Icon name="shield-check" size={14} />
            <span>
              {t('所有数据只保存在本机应用数据目录；无需账号，也不会上传到云服务。界面仅通过 127.0.0.1 回环 API 与本机核心通信。')}
            </span>
          </div>
        </Section>

        <Maintenance />
        <Section
          icon="shield-check"
          title={t('关于 P-BOX 桌面端')}
          description={t('独立桌面端，随应用内置 {core} 核心；所有功能都在本机完成。', {
            core: t(PBOX_CORE_NAME),
          })}
        >
          <div className="pb-about-block">
            <div>
              <small>{t('应用版本')}</small>
              <strong>P-BOX {appVersion}</strong>
              <span>{runtime?.isDev ? t('开发模式') : t('独立桌面端')}</span>
            </div>
            <div>
              <small>{t('运行平台')}</small>
              <strong>{platformLabel(platformRaw)}</strong>
              <span>
                {platformRaw || '—'}
                {status?.arch ? ` · ${status.arch}` : ''}
              </span>
            </div>
            <div>
              <small>{t('当前外观')}</small>
              <strong>
                {t(currentSkin.name)} <em>{currentSkin.latin}</em>
              </strong>
              <span>{t(currentSkin.tagline)}</span>
            </div>
            <div>
              <small>{t('当前核心')}</small>
              <strong>
                {t(PBOX_CORE_NAME)}
                {coreVersion !== '—' ? ` ${coreVersion}` : ''}
              </strong>
              <span>
                {proxyCoreValue}
                {coreInfo ? (coreInfo.installed ? t(' · 已就绪') : t(' · 未检测到')) : ''}
              </span>
            </div>
          </div>
          <div className="pb-kv-list pb-settings-core-list">
            <div>
              <span>{t('核心来源')}</span>
              <strong>{t(PBOX_CORE_SOURCE)}</strong>
            </div>
            <div>
              <span>{t('更新方式')}</span>
              <strong>{t('随 P-BOX 桌面端应用发布')}</strong>
            </div>
          </div>
          <div className="pb-setting-note">
            <Icon name="shield" size={14} />
            <span>
              {t('核心以当前系统用户运行；TUN 模式可能需要管理员 / root 权限。P-BOX 无需账号或云服务，节点、规则与流量数据都留在本机。')}
            </span>
          </div>
        </Section>
      </div>

      <div className="pb-footnote">
        <Icon name="info" size={14} />
        <span>
          {t('以上设置都保存在这台电脑上；P-BOX 不会把节点、规则或流量数据发送到远程服务器。')}
        </span>
      </div>

      {confirm === 'reset' && (
        <Modal
          title={t('恢复默认外观？')}
          subtitle={t('只重置界面外观，不会改动节点、规则与测速地址。')}
          onClose={closeConfirm}
          size="sm"
          footer={
            <div className="help-actions">
              <button type="button" className="btn ghost" onClick={closeConfirm}>
                {t('取消')}
              </button>
              <button type="button" className="btn primary" onClick={resetAppearance}>
                {t('恢复默认外观')}
              </button>
            </div>
          }
        >
          <div className="pb-confirm-body">
            <p>
              {t('将皮肤恢复为')} <strong>{t(defaultSkinName)}</strong>
              {t('，并关闭「减少动态效果」；窗口外观会自动跟随当前系统。')}
            </p>
            <p>
              {t('只重置界面外观：收藏节点、最近使用的节点、启动时自动连接、系统代理、TUN 与延迟测试地址都会保持不变。')}
            </p>
          </div>
        </Modal>
      )}

      {confirm === 'restart' && (
        <Modal
          title={t('重载本机引擎？')}
          subtitle={t('会重启本机引擎并短暂中断当前代理连接。')}
          onClose={closeConfirm}
          size="sm"
          footer={
            <div className="help-actions">
              <button type="button" className="btn ghost" onClick={closeConfirm}>
                {t('取消')}
              </button>
              <button type="button" className="btn primary" onClick={() => void doRestart()}>
                <Icon name="rotate-cw" size={15} />
                {t('重载引擎')}
              </button>
            </div>
          }
        >
          <div className="pb-confirm-body">
            <p>
              {t('重载会重启 P-BOX 的本机引擎进程，并重新建立界面与本机引擎的连接。当前代理连接与实时流量会短暂中断，随后界面会自动同步状态。')}
            </p>
            <p>
              {t('节点、订阅、规则与设置都保存在本机应用数据目录，不会丢失；重载完成后如需继续代理，请确认连接状态。')}
            </p>
          </div>
        </Modal>
      )}
    </div>
  )
}
