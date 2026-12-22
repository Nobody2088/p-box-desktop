import { useCallback, useEffect, useRef, useState } from 'react'
import { Icon } from '../../art'
import { ActionButton, Badge, EmptyBlock, MiniStat, Section } from '../Page'
import { api } from '../../lib/api'
import { PBOX_CORE_NAME } from '../../lib/core'
import { cn, formatBytes, formatClock, formatDuration } from '../../lib/format'
import type { ConnectionsResponse, ConnectionSnapshot } from '../../lib/types'
import { usePbox } from '../../lib/usePbox'
import { AdvBanner, ConfirmDialog, ErrorBanner, LoadingBlock, errorText } from './shared'

const MAX_ROWS = 200
const POLL_MS = 2000

const MODE_TEXT: Record<string, string> = { rule: '规则模式', global: '全局模式', direct: '直连模式' }

function baseName(value: string): string {
  const clean = value.trim().replace(/[\\/]+$/, '')
  if (!clean) return ''
  const parts = clean.split(/[\\/]/)
  return parts[parts.length - 1] || clean
}

function elapsedSeconds(start: string, now: number): number | null {
  if (!start) return null
  const at = Date.parse(start)
  if (!Number.isFinite(at)) return null
  return Math.max(0, Math.floor((now - at) / 1000))
}

function matchesQuery(conn: ConnectionSnapshot, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  const haystack = [
    conn.host,
    conn.destinationIP,
    conn.destinationPort ? String(conn.destinationPort) : '',
    conn.type,
    conn.network,
    conn.sourceIP,
    conn.sourcePort ? String(conn.sourcePort) : '',
    conn.process,
    baseName(conn.process),
    conn.rule,
    conn.chains.join(' '),
    conn.sniffHost || '',
  ]
    .join(' ')
    .toLowerCase()
  return q.split(/\s+/).every((part) => haystack.includes(part))
}

/* ───────────────────────────── component ───────────────────────────── */

export function ConnectionsTab() {
  const { isConnected, status, currentNodeName, notify } = usePbox()

  const [snapshot, setSnapshot] = useState<ConnectionsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [query, setQuery] = useState('')
  const [closing, setClosing] = useState<Set<string>>(() => new Set())
  const [closingAll, setClosingAll] = useState(false)
  const [confirmCloseAll, setConfirmCloseAll] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const aliveRef = useRef(true)
  const inFlightRef = useRef(false)
  const closingRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'poll' = 'poll') => {
    if (inFlightRef.current) return
    inFlightRef.current = true
    if (mode === 'initial') setLoading(true)
    if (mode === 'refresh') setRefreshing(true)
    try {
      const res = await api.connections()
      if (!aliveRef.current) return
      setSnapshot(res)
      setError(null)
      setActionError(null)
    } catch (err) {
      if (!aliveRef.current) return
      setError(errorText(err))
    } finally {
      inFlightRef.current = false
      if (aliveRef.current) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }, [])

  useEffect(() => {
    void load('initial')
  }, [load])

  useEffect(() => {
    if (!autoRefresh) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return
      void load('poll')
    }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [autoRefresh, load])

  const setRowClosing = (id: string, pending: boolean) => {
    if (pending) closingRef.current.add(id)
    else closingRef.current.delete(id)
    setClosing(new Set(closingRef.current))
  }

  const toggleAuto = () => {
    const next = !autoRefresh
    setAutoRefresh(next)
    if (next) void load('poll')
  }

  const closeOne = async (conn: ConnectionSnapshot) => {
    if (closingRef.current.has(conn.id) || closingAll) return
    setRowClosing(conn.id, true)
    setActionError(null)
    const label = conn.host || `${conn.destinationIP || '连接'}:${conn.destinationPort || ''}`
    try {
      await api.closeConnection(conn.id)
      if (!aliveRef.current) return
      notify('success', '已断开该连接', label)
      setSnapshot((prev) =>
        prev ? { ...prev, connections: prev.connections.filter((item) => item.id !== conn.id) } : prev,
      )
      void load('poll')
    } catch (err) {
      if (!aliveRef.current) return
      const message = errorText(err)
      setActionError(`断开连接「${label}」失败：${message}`)
      notify('error', '断开连接失败', message)
    } finally {
      if (aliveRef.current) setRowClosing(conn.id, false)
    }
  }

  const closeAll = async () => {
    if (closingAll) return
    setClosingAll(true)
    setActionError(null)
    try {
      await api.closeAllConnections()
      if (!aliveRef.current) return
      setSnapshot((prev) => (prev ? { ...prev, connections: [] } : prev))
      setConfirmCloseAll(false)
      notify('success', '已断开全部活动连接', '当前活动连接已清空；代理保持运行，节点与分流规则未改动')
      void load('poll')
    } catch (err) {
      if (!aliveRef.current) return
      const message = errorText(err)
      setConfirmCloseAll(false)
      setActionError(`断开全部连接失败：${message}`)
      notify('error', '断开全部连接失败', message)
    } finally {
      if (aliveRef.current) setClosingAll(false)
    }
  }

  /* ── derived ────────────────────────────────────────────────────────── */

  const connections = Array.isArray(snapshot?.connections) ? snapshot!.connections : []
  const serverConnected = snapshot?.connected ?? isConnected
  const connected = isConnected && serverConnected
  const total = connections.length
  const trimmedQuery = query.trim()
  const filtered = trimmedQuery ? connections.filter((conn) => matchesQuery(conn, trimmedQuery)) : connections
  const shown = filtered.slice(0, MAX_ROWS)
  const truncated = filtered.length > MAX_ROWS
  const autoHint = autoRefresh ? '实时 · 每 2 秒' : '自动刷新已暂停'
  const stale = !!error && !!snapshot

  return (
    <div className="pb-adv-tab pb-adv-tab-connections">
      <div className="pb-adv-stat-row">
        <MiniStat
          icon="activity"
          label="活动连接"
          value={connected ? String(total) : '—'}
          hint={!connected ? '代理未连接' : autoHint}
          tone="accent"
        />
        <MiniStat
          icon="download"
          label="累计下载"
          value={connected && snapshot ? formatBytes(snapshot.downloadTotal || 0) : '—'}
          hint="本次运行 · 核心累计"
        />
        <MiniStat
          icon="upload"
          label="累计上传"
          value={connected && snapshot ? formatBytes(snapshot.uploadTotal || 0) : '—'}
          hint="本次运行 · 核心累计"
        />
        <MiniStat
          icon="gauge"
          label="当前节点"
          value={connected ? currentNodeName || '未选择节点' : '未连接'}
          hint={
            connected
              ? `${MODE_TEXT[status?.mode || 'rule'] || '规则模式'} · ${PBOX_CORE_NAME}`
              : '连接后可查看活动连接'
          }
          tone={connected ? 'good' : undefined}
        />
      </div>

      {stale && (
        <AdvBanner
          tone="warn"
          title="刷新活动连接失败"
          role="status"
          action={
            <ActionButton
              icon="refresh-cw"
              onClick={() => void load('refresh')}
              disabled={refreshing || loading}
            >
              {refreshing ? '刷新中…' : '重试'}
            </ActionButton>
          }
        >
          <p>
            {error}。当前显示的是 {snapshot ? formatClock(snapshot.updatedAt) : '上次'} 的连接快照
            {autoRefresh ? '；自动刷新会在下个周期重试。' : '；自动刷新已暂停，可手动刷新。'}
          </p>
        </AdvBanner>
      )}

      <Section
        icon="activity"
        title="活动连接"
        description="来自本机核心 Clash API /connections 的活动快照；默认每 2 秒自动刷新。断开连接只结束现有会话，不会关闭代理或修改节点、规则。"
        actions={
          <>
            <Badge tone={autoRefresh ? 'good' : 'neutral'} dot>
              {autoRefresh ? '实时 · 2s' : '已暂停'}
            </Badge>
            <ActionButton
              icon={autoRefresh ? 'pause' : 'play'}
              onClick={toggleAuto}
              title={autoRefresh ? '暂停每 2 秒的自动刷新' : '恢复每 2 秒自动刷新并立即刷新一次'}
            >
              {autoRefresh ? '暂停自动刷新' : '继续自动刷新'}
            </ActionButton>
            <ActionButton
              icon="refresh-cw"
              onClick={() => void load('refresh')}
              disabled={loading || refreshing}
              title="立即读取一次活动连接快照"
            >
              {refreshing ? '刷新中…' : '刷新'}
            </ActionButton>
            <ActionButton
              icon="trash-2"
              variant="danger"
              onClick={() => setConfirmCloseAll(true)}
              disabled={!connected || total === 0 || closingAll || loading}
              title={
                !connected
                  ? '代理未连接，没有可断开的连接'
                  : total === 0
                    ? '当前没有活动连接'
                    : `断开当前全部 ${total} 条活动连接`
              }
            >
              {closingAll ? '断开中…' : '断开全部连接'}
            </ActionButton>
          </>
        }
      >
        {actionError && (
          <AdvBanner tone="error" title="断开连接失败" className="pb-adv-inline-banner">
            <p>{actionError}</p>
          </AdvBanner>
        )}

        {loading && !snapshot ? (
          <LoadingBlock label="正在读取本机核心的活动连接…" />
        ) : error && !snapshot ? (
          <ErrorBanner
            title="无法读取活动连接"
            message={`${error}。请确认本机引擎与代理核心正在运行后重试。`}
            onRetry={() => void load('refresh')}
            retryDisabled={refreshing || loading}
          />
        ) : !connected ? (
          <EmptyBlock
            icon="wifi"
            title="代理未连接"
            description="连接后可查看由本机核心转发的活动连接。连接成功后，这里会每 2 秒自动刷新；断开代理不会丢失任何节点或规则。"
            action={
              <ActionButton
                icon="refresh-cw"
                onClick={() => void load('refresh')}
                disabled={refreshing || loading}
              >
                {refreshing ? '刷新中…' : '立即刷新'}
              </ActionButton>
            }
          />
        ) : total === 0 ? (
          <EmptyBlock
            icon="activity"
            title="暂无活动连接"
            description="代理已连接，但当前没有经过核心的流量。打开浏览器或应用访问网络后，活动连接会出现在这里。"
            action={
              <ActionButton
                icon="refresh-cw"
                onClick={() => void load('refresh')}
                disabled={refreshing || loading}
              >
                {refreshing ? '刷新中…' : '立即刷新'}
              </ActionButton>
            }
          />
        ) : (
          <>
            <div className="pb-adv-conn-toolbar">
              <div className="pb-adv-search">
                <Icon name="search" size={15} />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="搜索域名、IP、进程、规则或网络…"
                  aria-label="搜索活动连接"
                  spellCheck={false}
                  autoComplete="off"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    aria-label="清空搜索"
                    title="清空搜索"
                  >
                    <Icon name="x" size={13} />
                  </button>
                )}
              </div>
              <span className="pb-adv-conn-count" aria-live="polite">
                {trimmedQuery
                  ? `匹配 ${filtered.length} 条 · 共 ${total} 条`
                  : `共 ${total} 条活动连接`}
                {truncated ? ` · 仅显示前 ${MAX_ROWS} 条` : ''}
              </span>
              <span className="pb-adv-conn-meta">
                <Icon name="clock" size={13} />
                {snapshot ? `更新于 ${formatClock(snapshot.updatedAt)}` : '尚未更新'}
              </span>
              {snapshot?.memory != null && (
                <span className="pb-adv-conn-meta">
                  <Icon name="hard-drive" size={13} />
                  核心内存 {formatBytes(snapshot.memory)}
                </span>
              )}
            </div>

            {filtered.length === 0 ? (
              <EmptyBlock
                icon="search"
                title="没有匹配的连接"
                description={`没有活动连接匹配「${trimmedQuery}」。可更换关键词，或清空搜索查看全部 ${total} 条连接。`}
                action={
                  <ActionButton icon="x" onClick={() => setQuery('')}>
                    清空搜索
                  </ActionButton>
                }
              />
            ) : (
              <div className="pb-adv-conn-table-wrap">
                <div className="pb-adv-conn-table" role="table" aria-label="活动连接列表">
                  <div className="pb-adv-conn-head" role="row">
                    <span role="columnheader">目标</span>
                    <span role="columnheader">进程 / 来源</span>
                    <span role="columnheader">规则 / 链路</span>
                    <span role="columnheader">流量</span>
                    <span role="columnheader">时长</span>
                    <span role="columnheader" className="pb-adv-sr-only">
                      操作
                    </span>
                  </div>
                  {shown.map((conn) => {
                    const isClosing = closing.has(conn.id)
                    const destPort = conn.destinationPort ? `:${conn.destinationPort}` : ''
                    const destAddr = conn.destinationIP ? `${conn.destinationIP}${destPort}` : ''
                    const primary = conn.host || destAddr || '未知目标'
                    const subDest = conn.host && destAddr ? destAddr : ''
                    const procName = baseName(conn.process)
                    const chainsText = (conn.chains || []).filter(Boolean).join(' → ')
                    const seconds = elapsedSeconds(conn.start, now)
                    return (
                      <div
                        key={conn.id}
                        role="row"
                        className={cn('pb-adv-conn-row', isClosing && 'is-closing')}
                      >
                        <div role="cell" data-label="目标" className="pb-adv-conn-target">
                          <strong className="pb-adv-conn-host" title={primary}>
                            {primary}
                          </strong>
                          <div className="pb-adv-conn-tags">
                            {conn.network && <span className="pb-adv-tag">{conn.network}</span>}
                            {conn.type && <span className="pb-adv-tag">{conn.type}</span>}
                            {conn.sniffHost && conn.sniffHost !== conn.host && (
                              <span className="pb-adv-tag is-sniff" title={`SNI / Host：${conn.sniffHost}`}>
                                SNI {conn.sniffHost}
                              </span>
                            )}
                          </div>
                          {subDest && (
                            <span className="pb-adv-conn-sub" title={`目标地址 ${subDest}`}>
                              {subDest}
                            </span>
                          )}
                        </div>

                        <div role="cell" data-label="进程 / 来源" className="pb-adv-conn-proc">
                          <span
                            className="pb-adv-conn-proc-name"
                            title={conn.process || '未识别进程'}
                          >
                            {procName || '—'}
                          </span>
                          <span className="pb-adv-conn-sub">
                            来源 {conn.sourceIP || '—'}
                            {conn.sourcePort ? `:${conn.sourcePort}` : ''}
                          </span>
                        </div>

                        <div role="cell" data-label="规则 / 链路" className="pb-adv-conn-rule">
                          <span
                            className="pb-adv-conn-rule-name"
                            title={conn.rule || chainsText || '未命中规则'}
                          >
                            {conn.rule || chainsText || '—'}
                          </span>
                          {conn.rule && chainsText && (
                            <span className="pb-adv-conn-sub" title={chainsText}>
                              {chainsText}
                            </span>
                          )}
                        </div>

                        <div role="cell" data-label="流量" className="pb-adv-conn-bytes">
                          <span className="pb-adv-bytes-line" title={`上传 ${formatBytes(conn.upload || 0)}`}>
                            <Icon name="arrow-up" size={11} />
                            {formatBytes(conn.upload || 0)}
                          </span>
                          <span className="pb-adv-bytes-line" title={`下载 ${formatBytes(conn.download || 0)}`}>
                            <Icon name="arrow-down" size={11} />
                            {formatBytes(conn.download || 0)}
                          </span>
                        </div>

                        <div
                          role="cell"
                          data-label="时长"
                          className="pb-adv-conn-duration"
                          title={conn.start ? `开始于 ${conn.start}` : undefined}
                        >
                          {seconds === null ? '—' : formatDuration(seconds)}
                        </div>

                        <div role="cell" className="pb-adv-conn-close">
                          <button
                            type="button"
                            className="pb-adv-icon-btn is-danger no-drag"
                            onClick={() => void closeOne(conn)}
                            disabled={isClosing || closingAll}
                            aria-label={`断开连接 ${primary}`}
                            title={isClosing ? '正在断开…' : '断开此连接（不影响其它连接）'}
                          >
                            {isClosing ? (
                              <span className="pb-adv-spinner pb-adv-spinner-sm" aria-hidden="true" />
                            ) : (
                              <Icon name="x" size={14} />
                            )}
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
                {truncated && (
                  <div className="pb-adv-conn-limit">
                    <Icon name="info" size={13} />
                    <span>
                      共 {filtered.length} 条匹配连接，仅显示前 {MAX_ROWS} 条
                      {trimmedQuery ? '；可缩小搜索范围查看更精确的结果。' : '；可用搜索缩小范围。'}
                    </span>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </Section>

      <div className="pb-adv-note pb-adv-footnote-card">
        <Icon name="shield-check" size={14} />
        <span>
          连接列表与累计流量来自本机核心，不会上传到任何服务器。单条「断开」只会结束对应连接，不会修改分流规则、节点选择或代理状态；「断开全部连接」同样保持代理运行。
        </span>
      </div>

      {confirmCloseAll && (
        <ConfirmDialog
          title="断开全部活动连接？"
          subtitle="将通知本机核心关闭当前所有活动连接。"
          confirmLabel="断开全部连接"
          icon="trash-2"
          danger
          busy={closingAll}
          onClose={() => {
            if (!closingAll) setConfirmCloseAll(false)
          }}
          onConfirm={() => void closeAll()}
        >
          <p>
            当前共有 <strong>{total}</strong> 条活动连接。断开后，正在使用代理的应用会重新建立连接。
          </p>
          <p>
            这不会关闭代理、切换节点或更改分流规则，仅清空核心内的现有连接；累计流量统计不会被重置。
          </p>
        </ConfirmDialog>
      )}
    </div>
  )
}

export default ConnectionsTab
