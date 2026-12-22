import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../../art'
import { ActionButton, Badge, Section } from '../Page'
import { Segmented } from '../controls'
import { api } from '../../lib/api'
import { PBOX_CORE_NAME } from '../../lib/core'
import { cn, formatClock } from '../../lib/format'
import type { DesktopSettingsResponse } from '../../lib/types'
import { usePbox } from '../../lib/usePbox'
import {
  AdvBanner,
  CopyButton,
  ErrorBanner,
  LoadingBlock,
  StateCard,
  errorText,
} from './shared'

type LogLevel = 'debug' | 'info' | 'warn' | 'error'
type TunStack = 'gvisor' | 'system' | 'mixed'

const LOG_LEVELS: { value: LogLevel; label: string }[] = [
  { value: 'debug', label: '调试' },
  { value: 'info', label: '信息' },
  { value: 'warn', label: '警告' },
  { value: 'error', label: '错误' },
]

const LOG_NOTES: Record<LogLevel, string> = {
  debug:
    '最详细：记录连接、规则匹配与核心调试信息，适合排查问题；日志量与磁盘占用会明显增加，日常不建议长期开启。',
  info: '默认级别：记录启动、连接与重要事件，适合日常使用。',
  warn: '仅记录警告与错误，日志更少；适合希望减少日志输出的日常使用。',
  error: '仅记录错误，最安静；出现问题时可能缺少排查所需的上下文。',
}

function normalizeLogLevel(value: unknown): LogLevel {
  return value === 'debug' || value === 'warn' || value === 'error' ? value : 'info'
}

const TUN_STACKS: { value: TunStack; label: string }[] = [
  { value: 'gvisor', label: 'gVisor' },
  { value: 'system', label: 'System' },
  { value: 'mixed', label: 'Mixed' },
]

const TUN_STACK_NOTES: Record<TunStack, string> = {
  gvisor: 'gVisor 用户态网络栈：更稳定、隔离性更好，兼容大多数场景，是默认选择。',
  system: 'System 系统栈：使用操作系统网络栈，吞吐与延迟表现通常更好，但不同系统 / 驱动下兼容性可能有差异。',
  mixed: 'Mixed 混合栈：TCP 使用系统栈、UDP 使用 gVisor 栈，兼顾性能与兼容性。',
}

function normalizeTunStack(value: unknown): TunStack {
  return value === 'system' || value === 'mixed' ? value : 'gvisor'
}

const MODE_TEXT: Record<string, string> = { rule: '规则模式', global: '全局模式', direct: '直连模式' }

const DEFAULT_HTTP_PORT = 7892
const DEFAULT_SOCKS_PORT = 7891

/** First candidate that is a valid TCP port; keeps the read-only view safe on partial status payloads. */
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

/* ───────────────────────────── component ───────────────────────────── */

export function ProxySettingsTab({ onOpenSettings }: { onOpenSettings?: () => void }) {
  const {
    status,
    core,
    busy,
    isConnected,
    systemProxy,
    systemProxyOn,
    tunOn,
    notify,
    refresh,
  } = usePbox()

  const [remote, setRemote] = useState<DesktopSettingsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [retryTick, setRetryTick] = useState(0)
  const [logLevel, setLogLevel] = useState<LogLevel>('info')
  const [tunStack, setTunStack] = useState<TunStack>('gvisor')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  const aliveRef = useRef(true)
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  useEffect(() => {
    let alive = true
    setLoading(true)
    setLoadError(null)
    ;(async () => {
      try {
        const res = await api.desktopSettings()
        if (!alive) return
        if (!res || !res.settings || typeof res.settings !== 'object') {
          throw new Error('本机引擎未返回有效的代理设置')
        }
        setRemote(res)
        setLogLevel(normalizeLogLevel(res.settings.logLevel))
        setTunStack(normalizeTunStack(res.settings.tunStack))
      } catch (err) {
        if (alive) setLoadError(errorText(err))
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [retryTick])

  const savedLogLevel = normalizeLogLevel(remote?.settings.logLevel)
  const savedTunStack = normalizeTunStack(remote?.settings.tunStack)
  const logDirty = !!remote && logLevel !== savedLogLevel
  const stackDirty = !!remote && tunStack !== savedTunStack
  const dirty = logDirty || stackDirty
  const engineBusy = !!busy
  const controlsDisabled = saving || engineBusy
  const saveDisabled = !remote || !dirty || saving || engineBusy || loading

  const running = !!status?.running

  const save = async () => {
    if (!remote || saving || engineBusy || !dirty) return
    setSaving(true)
    setSaveError(null)
    try {
      const res = await api.updateDesktopSettings({ logLevel, tunStack })
      if (!aliveRef.current) return
      if (res && res.settings) {
        setRemote(res)
        setLogLevel(normalizeLogLevel(res.settings.logLevel))
        setTunStack(normalizeTunStack(res.settings.tunStack))
      } else {
        setRemote((prev) =>
          prev
            ? { ...prev, settings: { ...prev.settings, logLevel, tunStack } }
            : prev,
        )
      }
      setSavedAt(Date.now())
      setSaveError(null)
      const parts: string[] = []
      if (logDirty) parts.push('日志级别')
      if (stackDirty) parts.push('TUN 协议栈')
      notify(
        'success',
        '代理设置已保存',
        `${parts.length ? `${parts.join('、')}已更新` : '设置已更新'}；${
          running ? '核心会自动重载以应用新设置，连接可能短暂中断' : '下次连接时生效'
        }`,
      )
      try {
        await refresh()
      } catch {
        /* the saved response already updates this page */
      }
    } catch (err) {
      if (!aliveRef.current) return
      const message = errorText(err)
      setSaveError(message)
      notify('error', '保存代理设置失败', message)
    } finally {
      if (aliveRef.current) setSaving(false)
    }
  }

  const refreshPage = async () => {
    if (refreshing || loading) return
    setRefreshing(true)
    try {
      const res = await api.desktopSettings()
      if (!aliveRef.current) return
      if (res && res.settings) {
        const nextLog = normalizeLogLevel(res.settings.logLevel)
        const nextStack = normalizeTunStack(res.settings.tunStack)
        setRemote(res)
        setLoadError(null)
        if (!logDirty) setLogLevel(nextLog)
        if (!stackDirty) setTunStack(nextStack)
      }
      try {
        await refresh()
      } catch {
        /* ignore */
      }
    } catch (err) {
      if (aliveRef.current) {
        setLoadError(errorText(err))
        notify('error', '刷新代理设置失败', errorText(err))
      }
    } finally {
      if (aliveRef.current) setRefreshing(false)
    }
  }

  const discard = () => {
    if (saving) return
    setLogLevel(savedLogLevel)
    setTunStack(savedTunStack)
    setSaveError(null)
  }

  /* ── read-only overview values ─────────────────────────────────────── */

  const effectiveStatus = status || remote?.status || null
  const mixedPort = effectiveStatus?.mixedPort ?? remote?.settings?.mixedPort ?? null
  const allowLan = remote?.settings?.allowLan ?? effectiveStatus?.allowLan ?? false
  const modeRaw = effectiveStatus?.mode || remote?.settings?.mode || 'rule'
  const modeText = MODE_TEXT[modeRaw] || modeRaw || '—'
  const coreRaw = effectiveStatus?.coreType || remote?.settings?.coreType || core?.currentCore || ''
  const coreText = coreRaw ? PBOX_CORE_NAME : '—'
  const coreVersion = effectiveStatus?.coreVersion || ''
  const systemProxyText = systemProxyOn ? '已开启' : '未开启'
  const systemProxyHint =
    systemProxyOn && systemProxy?.host
      ? `${systemProxy.host}:${systemProxy.port || mixedPort || '—'}`
      : systemProxyOn
        ? '由系统代理接管流量'
        : '连接时由「设置」页决定是否启用'
  const tunText = tunOn ? '已开启' : '未开启'
  const tunHint = tunOn
    ? '流量由 TUN 接管 · 需要管理员权限'
    : '可在「设置」页切换；TUN 需要管理员 / root 权限'
  const httpEnabled = effectiveStatus?.httpPortEnabled ?? remote?.settings?.httpPortEnabled ?? false
  const socksEnabled = effectiveStatus?.socksPortEnabled ?? remote?.settings?.socksPortEnabled ?? false
  const httpPort = firstValidPort(effectiveStatus?.httpPort, remote?.settings?.httpPort) ?? DEFAULT_HTTP_PORT
  const socksPort =
    firstValidPort(effectiveStatus?.socksPort, remote?.settings?.socksPort) ?? DEFAULT_SOCKS_PORT
  const httpAddress = `http://127.0.0.1:${httpPort}`
  const socksAddress = `socks5://127.0.0.1:${socksPort}`
  const localEnabledCount = (httpEnabled ? 1 : 0) + (socksEnabled ? 1 : 0)

  const effectiveNow = useMemo(() => formatClock(Date.now()), [savedAt, remote, refreshing]) // eslint-disable-line react-hooks/exhaustive-deps

  if (loading && !remote) {
    return (
      <div className="pb-adv-tab pb-adv-tab-proxy">
        <StateCard>
          <LoadingBlock label="正在读取本机代理设置…" />
        </StateCard>
      </div>
    )
  }

  if (loadError && !remote) {
    return (
      <div className="pb-adv-tab pb-adv-tab-proxy">
        <StateCard>
          <ErrorBanner
            title="无法读取代理设置"
            message={`${loadError}。请确认本机引擎正在运行后重试。`}
            onRetry={() => setRetryTick((value) => value + 1)}
            retryDisabled={loading}
          />
        </StateCard>
      </div>
    )
  }

  return (
    <div className="pb-adv-tab pb-adv-tab-proxy">
      {loadError && (
        <ErrorBanner
          title="刷新代理设置失败"
          message={`${loadError}。当前显示的是上次读取的设置。`}
          onRetry={() => void refreshPage()}
          retryDisabled={refreshing || loading}
        />
      )}

      <Section
        icon="gauge"
        title="当前代理配置"
        description="只读展示本机引擎当前生效的代理参数。端口、局域网、系统代理、TUN、自动连接、延迟测试地址与本地 HTTP / SOCKS5 服务器在「设置」页修改。"
        actions={
          <>
            <Badge tone={isConnected ? 'good' : 'neutral'} dot>
              {isConnected ? '代理已连接' : '代理未连接'}
            </Badge>
            <ActionButton
              icon="refresh-cw"
              onClick={() => void refreshPage()}
              disabled={refreshing || loading || saving}
              title="重新读取本机当前代理设置与状态"
            >
              {refreshing ? '刷新中…' : '刷新'}
            </ActionButton>
            {onOpenSettings && (
              <ActionButton
                icon="settings"
                variant="primary"
                onClick={onOpenSettings}
                title="前往「设置」页修改端口、局域网、本地 HTTP / SOCKS5 服务器、系统代理、TUN 与延迟测试地址"
              >
                打开设置
              </ActionButton>
            )}
          </>
        }
      >
        <div className="pb-adv-overview-grid">
          <div className="pb-adv-overview-cell">
            <span className="pb-adv-overview-icon">
              <Icon name="network" size={16} />
            </span>
            <div>
              <small>混合端口</small>
              <strong>{mixedPort ?? '—'}</strong>
              <span>{allowLan ? '局域网可访问' : '仅 127.0.0.1'}</span>
            </div>
          </div>
          <div className="pb-adv-overview-cell">
            <span className="pb-adv-overview-icon">
              <Icon name="wifi" size={16} />
            </span>
            <div>
              <small>允许局域网</small>
              <strong>{allowLan ? '已允许' : '仅本机'}</strong>
              <span>{allowLan ? '同一局域网设备可连接' : '不向局域网开放代理端口'}</span>
            </div>
          </div>
          <div className="pb-adv-overview-cell">
            <span className="pb-adv-overview-icon">
              <Icon name="route" size={16} />
            </span>
            <div>
              <small>当前模式</small>
              <strong>{modeText}</strong>
              <span>{modeRaw === 'rule' ? '按分流规则选择出口' : modeRaw === 'global' ? '全部走当前节点' : '全部直连'}</span>
            </div>
          </div>
          <div className="pb-adv-overview-cell">
            <span className="pb-adv-overview-icon">
              <Icon name="cpu" size={16} />
            </span>
            <div>
              <small>当前核心</small>
              <strong>{coreText}</strong>
              <span>{coreVersion ? `版本 ${coreVersion.startsWith('v') ? coreVersion : `v${coreVersion}`}` : '版本读取中'} · {running ? '运行中' : '已停止'}</span>
            </div>
          </div>
          <div className="pb-adv-overview-cell">
            <span className="pb-adv-overview-icon">
              <Icon name="globe" size={16} />
            </span>
            <div>
              <small>系统代理</small>
              <strong>{systemProxyText}</strong>
              <span>{systemProxyHint}</span>
            </div>
          </div>
          <div className="pb-adv-overview-cell">
            <span className="pb-adv-overview-icon">
              <Icon name="shield" size={16} />
            </span>
            <div>
              <small>TUN 模式</small>
              <strong>{tunText}</strong>
              <span>{tunHint}</span>
            </div>
          </div>
        </div>

        <div className="pb-adv-local-proxy" aria-label="本地 HTTP 与 SOCKS5 代理服务器概览">
          <div className="pb-adv-local-head">
            <div className="pb-adv-local-heading">
              <Icon name="server" size={15} />
              <strong>本地 HTTP / SOCKS5 代理服务器</strong>
              <Badge tone={localEnabledCount > 0 ? 'good' : 'neutral'} dot>
                {localEnabledCount > 0 ? `已启用 ${localEnabledCount} / 2` : '默认关闭'}
              </Badge>
            </div>
            <p>
              本地 HTTP / SOCKS5 需在「设置」页启用并自定义端口（位于「本机端口与测速」）；系统代理仍指向混合端口；修改请前往设置页。
            </p>
          </div>
          <div className="pb-adv-local-grid">
            <div
              className={cn('pb-adv-local-card', httpEnabled && 'is-enabled')}
              role="group"
              aria-label="本地 HTTP 代理状态"
            >
              <div className="pb-adv-local-card-head">
                <span className="pb-adv-local-icon" aria-hidden="true">
                  <Icon name="globe" size={15} />
                </span>
                <strong className="pb-adv-local-name">本地 HTTP 代理</strong>
                <Badge tone={httpEnabled ? 'good' : 'neutral'} dot>
                  {httpEnabled ? '已启用' : '未启用'}
                </Badge>
                <CopyButton
                  text={httpAddress}
                  label="本地 HTTP 代理地址"
                  notify={notify}
                />
              </div>
              <code className="pb-adv-local-address" id="pb-adv-local-http-address">
                {httpAddress}
              </code>
              <span className="pb-adv-local-hint">
                {httpEnabled
                  ? `${allowLan ? '已启用 · 局域网已开放' : '已启用 · 仅本机 127.0.0.1 可访问'} · 与混合端口共用节点、模式与分流规则`
                  : '默认关闭 · 启用后与混合端口共用节点、模式与分流规则'}
              </span>
            </div>
            <div
              className={cn('pb-adv-local-card', socksEnabled && 'is-enabled')}
              role="group"
              aria-label="本地 SOCKS5 代理状态"
            >
              <div className="pb-adv-local-card-head">
                <span className="pb-adv-local-icon" aria-hidden="true">
                  <Icon name="network" size={15} />
                </span>
                <strong className="pb-adv-local-name">本地 SOCKS5 代理</strong>
                <Badge tone={socksEnabled ? 'good' : 'neutral'} dot>
                  {socksEnabled ? '已启用' : '未启用'}
                </Badge>
                <CopyButton
                  text={socksAddress}
                  label="本地 SOCKS5 代理地址"
                  notify={notify}
                />
              </div>
              <code className="pb-adv-local-address" id="pb-adv-local-socks-address">
                {socksAddress}
              </code>
              <span className="pb-adv-local-hint">
                {socksEnabled
                  ? `${allowLan ? '已启用 · 局域网已开放' : '已启用 · 仅本机 127.0.0.1 可访问'} · 与混合端口共用节点、模式与分流规则`
                  : '默认关闭 · 启用后与混合端口共用节点、模式与分流规则'}
              </span>
            </div>
          </div>
        </div>

        <div className="pb-adv-note">
          <Icon name="info" size={14} />
          <span>
            以上为只读概览，修改端口、允许局域网、本地 HTTP / SOCKS5 服务器、系统代理、TUN 模式、自动连接与延迟测试地址请点击
            {onOpenSettings ? '「打开设置」' : '「设置」页'}。切换代理模式或 TUN 时会立即应用到本机引擎，在线操作可能让连接短暂中断。
          </span>
        </div>
      </Section>

      <div className="pb-adv-grid-2">
        <Section
          icon="file-text"
          title="日志级别"
          description="控制本机核心日志的详细程度，影响日志文件大小与排查问题时可获得的信息。"
          actions={
            logDirty ? (
              <Badge tone="warn" dot>
                未保存
              </Badge>
            ) : undefined
          }
        >
          <div className="pb-adv-row pb-adv-row-stack">
            <div className="pb-adv-row-text">
              <strong>
                当前级别
                <Badge tone="neutral">{LOG_LEVELS.find((item) => item.value === logLevel)?.label || '信息'}</Badge>
              </strong>
              <small>{LOG_NOTES[logLevel]}</small>
            </div>
            <Segmented
              options={LOG_LEVELS}
              value={logLevel}
              onChange={(value) => setLogLevel(value)}
              ariaLabel="核心日志级别"
              disabled={controlsDisabled}
            />
          </div>
          <div className="pb-adv-note">
            <Icon name="info" size={14} />
            <span>
              调试（debug）便于排查连接与规则问题，但日志量会明显增加；日常使用建议保持「信息」。保存后若核心正在运行，会自动重载以应用新级别。
            </span>
          </div>
        </Section>

        <Section
          icon="layers"
          title="TUN 协议栈"
          description="仅在 TUN 模式下生效，决定核心如何接管系统流量。修改并保存后，运行中的核心会自动重载。"
          actions={
            stackDirty ? (
              <Badge tone="warn" dot>
                未保存
              </Badge>
            ) : undefined
          }
        >
          <div className="pb-adv-row pb-adv-row-stack">
            <div className="pb-adv-row-text">
              <strong>
                TUN 栈
                <Badge tone={tunOn ? 'accent' : 'neutral'}>{tunOn ? 'TUN 已开启' : 'TUN 未开启'}</Badge>
              </strong>
              <small>{TUN_STACK_NOTES[tunStack]}</small>
            </div>
            <Segmented
              options={TUN_STACKS}
              value={tunStack}
              onChange={(value) => setTunStack(value)}
              ariaLabel="TUN 协议栈"
              disabled={controlsDisabled}
            />
          </div>
          <div className="pb-adv-note">
            <Icon name="shield" size={14} />
            <span>
              gVisor 更稳、System 性能更好、Mixed 混合两者；不确定时保持 gVisor。TUN 需要管理员 / root 权限，且需要配合「DNS
              设置」中的 DNS 劫持才能完整接管 DNS；当前 TUN {tunOn ? '已开启' : '未开启'}。
            </span>
          </div>
        </Section>
      </div>

      <div className="pb-adv-note pb-adv-footnote-card">
        <Icon name="info" size={14} />
        <span>
          本页只管理核心日志级别与 TUN 协议栈。节点在「节点」页管理，分流规则在「分流规则」页，DNS 解析在「DNS 设置」标签；其它代理参数在「设置」页。
          这些设置都保存在本机引擎中，不会上传到任何服务器。
        </span>
      </div>

      {saveError && (
        <AdvBanner tone="error" title="代理设置尚未保存" className="pb-adv-save-error">
          <p>{saveError}</p>
          <p className="pb-adv-banner-sub">修改仍保留在页面中，请修正后重试；如问题持续，可查看设置页的本机引擎诊断信息。</p>
        </AdvBanner>
      )}

      <div className="pb-adv-savebar" role="group" aria-label="代理设置操作">
        <div className="pb-adv-savebar-info">
          {dirty ? (
            <span className="pb-adv-savebar-msg is-dirty">
              <i aria-hidden="true" />
              有未保存的修改
              {logDirty && stackDirty ? '（日志级别、TUN 协议栈）' : logDirty ? '（日志级别）' : '（TUN 协议栈）'}
            </span>
          ) : savedAt ? (
            <span className="pb-adv-savebar-msg is-saved">
              <Icon name="circle-check" size={13} />
              已保存并生效 · {formatClock(savedAt)}
            </span>
          ) : (
            <span className="pb-adv-savebar-msg">
              <Icon name="info" size={13} />
              修改保存在本机引擎；核心运行时保存会自动重载
            </span>
          )}
          <span className="pb-adv-savebar-hint">
            {engineBusy
              ? '引擎正在处理其它操作，请稍候再保存。'
              : `保存后写入本机设置${running ? '；代理正在运行，核心会短暂重启以应用日志级别 / TUN 栈' : '；下次连接时生效'}。${effectiveNow ? '' : ''}`}
          </span>
        </div>
        <div className="pb-adv-savebar-actions no-drag">
          <ActionButton
            icon="rotate-ccw"
            onClick={discard}
            disabled={!dirty || saving}
            title="放弃未保存的修改，恢复为已保存的值"
          >
            还原
          </ActionButton>
          <ActionButton
            icon={saving ? 'refresh-cw' : 'check'}
            variant="primary"
            onClick={() => void save()}
            disabled={saveDisabled}
            title={
              engineBusy
                ? '引擎正在处理其它操作，请稍候'
                : !dirty
                  ? '没有需要保存的修改'
                  : saving
                    ? '正在保存…'
                    : '保存日志级别与 TUN 协议栈'
            }
          >
            {saving ? '保存中…' : '保存代理设置'}
          </ActionButton>
        </div>
      </div>
    </div>
  )
}

export default ProxySettingsTab
