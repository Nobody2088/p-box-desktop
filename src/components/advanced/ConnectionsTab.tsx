import { useCallback, useEffect, useRef, useState } from 'react'
import { Icon } from '../../art'
import { ActionButton, Badge, EmptyBlock, MiniStat, Section } from '../Page'
import { api } from '../../lib/api'
import { PBOX_CORE_NAME } from '../../lib/core'
import { cn, formatBytes, formatClock, formatDuration } from '../../lib/format'
import type { ConnectionsResponse, ConnectionSnapshot } from '../../lib/types'
import { usePbox } from '../../lib/usePbox'
import { useI18n } from '../../i18n'
import {
  AdvBanner,
  ConfirmDialog,
  ErrorBanner,
  LoadingBlock,
  errorClause,
  errorText,
  translateAdvancedError,
} from './shared'

const MAX_ROWS = 200
const POLL_MS = 2000

const MODE_TEXT: Record<string, string> = { rule: '规则模式', global: '全局模式', direct: '直连模式' }

type ActionError =
  | { kind: 'one'; label: string; message: string }
  | { kind: 'all'; message: string }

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
  const { t } = useI18n('advanced')
  const { isConnected, status, currentNodeName, currentNode, notify } = usePbox()

  const [snapshot, setSnapshot] = useState<ConnectionsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [query, setQuery] = useState('')
  const [closing, setClosing] = useState<Set<string>>(() => new Set())
  const [closingAll, setClosingAll] = useState(false)
  const [confirmCloseAll, setConfirmCloseAll] = useState(false)
  const [actionError, setActionError] = useState<ActionError | null>(null)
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
    const label = conn.host || `${conn.destinationIP || t('连接')}:${conn.destinationPort || ''}`
    try {
      await api.closeConnection(conn.id)
      if (!aliveRef.current) return
      notify('success', t('已断开该连接'), label)
      setSnapshot((prev) =>
        prev ? { ...prev, connections: prev.connections.filter((item) => item.id !== conn.id) } : prev,
      )
      void load('poll')
    } catch (err) {
      if (!aliveRef.current) return
      const message = errorText(err)
      setActionError({ kind: 'one', label, message })
      notify('error', t('断开连接失败'), translateAdvancedError(t, message))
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
      notify(
        'success',
        t('已断开全部活动连接'),
        t('当前活动连接已清空；代理保持运行，节点与分流规则未改动'),
      )
      void load('poll')
    } catch (err) {
      if (!aliveRef.current) return
      const message = errorText(err)
      setConfirmCloseAll(false)
      setActionError({ kind: 'all', message })
      notify('error', t('断开全部连接失败'), translateAdvancedError(t, message))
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
  const autoHint = autoRefresh ? t('实时 · 每 2 秒') : t('自动刷新已暂停')
  const stale = !!error && !!snapshot

  return (
    <div className="pb-adv-tab pb-adv-tab-connections">
      <div className="pb-adv-stat-row">
        <MiniStat
          icon="activity"
          label={t('活动连接')}
          value={connected ? String(total) : '—'}
          hint={!connected ? t('代理未连接') : autoHint}
          tone="accent"
        />
        <MiniStat
          icon="download"
          label={t('累计下载')}
          value={connected && snapshot ? formatBytes(snapshot.downloadTotal || 0) : '—'}
          hint={t('本次运行 · 核心累计')}
        />
        <MiniStat
          icon="upload"
          label={t('累计上传')}
          value={connected && snapshot ? formatBytes(snapshot.uploadTotal || 0) : '—'}
          hint={t('本次运行 · 核心累计')}
        />
        <MiniStat
          icon="gauge"
          label={t('当前节点')}
          value={connected ? (currentNode?.displayName ?? currentNodeName) || t('未选择节点') : t('未连接')}
          hint={
            connected
              ? t('{mode} · {core}', {
                  mode: t(MODE_TEXT[status?.mode || 'rule'] || '规则模式'),
                  core: t(PBOX_CORE_NAME),
                })
              : t('连接后可查看活动连接')
          }
          tone={connected ? 'good' : undefined}
        />
      </div>

      {stale && (
        <AdvBanner
          tone="warn"
          title={t('刷新活动连接失败')}
          role="status"
          action={
            <ActionButton
              icon="refresh-cw"
              onClick={() => void load('refresh')}
              disabled={refreshing || loading}
            >
              {refreshing ? t('刷新中…') : t('重试')}
            </ActionButton>
          }
        >
          <p>
            {t('{error}。当前显示的是 {time} 的连接快照{tail}', {
              error: errorClause(t, error),
              time: snapshot ? formatClock(snapshot.updatedAt) : t('上次'),
              tail: autoRefresh
                ? t('；自动刷新会在下个周期重试。')
                : t('；自动刷新已暂停，可手动刷新。'),
            })}
          </p>
        </AdvBanner>
      )}

      <Section
        icon="activity"
        title={t('活动连接')}
        description={t('来自本机核心 Clash API /connections 的活动快照；默认每 2 秒自动刷新。断开连接只结束现有会话，不会关闭代理或修改节点、规则。')}
        actions={
          <>
            <Badge tone={autoRefresh ? 'good' : 'neutral'} dot>
              {autoRefresh ? t('实时 · 2s') : t('已暂停')}
            </Badge>
            <ActionButton
              icon={autoRefresh ? 'pause' : 'play'}
              onClick={toggleAuto}
              title={autoRefresh ? t('暂停每 2 秒的自动刷新') : t('恢复每 2 秒自动刷新并立即刷新一次')}
            >
              {autoRefresh ? t('暂停自动刷新') : t('继续自动刷新')}
            </ActionButton>
            <ActionButton
              icon="refresh-cw"
              onClick={() => void load('refresh')}
              disabled={loading || refreshing}
              title={t('立即读取一次活动连接快照')}
            >
              {refreshing ? t('刷新中…') : t('刷新')}
            </ActionButton>
            <ActionButton
              icon="trash-2"
              variant="danger"
              onClick={() => setConfirmCloseAll(true)}
              disabled={!connected || total === 0 || closingAll || loading}
              title={
                !connected
                  ? t('代理未连接，没有可断开的连接')
                  : total === 0
                    ? t('当前没有活动连接')
                    : t('断开当前全部 {total} 条活动连接', { total })
              }
            >
              {closingAll ? t('断开中…') : t('断开全部连接')}
            </ActionButton>
          </>
        }
      >
        {actionError && (
          <AdvBanner tone="error" title={t('断开连接失败')} className="pb-adv-inline-banner">
            <p>
              {actionError.kind === 'one'
                ? t('断开连接「{label}」失败：{message}', {
                    label: actionError.label,
                    message: translateAdvancedError(t, actionError.message),
                  })
                : t('断开全部连接失败：{message}', {
                    message: translateAdvancedError(t, actionError.message),
                  })}
            </p>
          </AdvBanner>
        )}

        {loading && !snapshot ? (
          <LoadingBlock label={t('正在读取本机核心的活动连接…')} />
        ) : error && !snapshot ? (
          <ErrorBanner
            title={t('无法读取活动连接')}
            message={t('{error}。请确认本机引擎与代理核心正在运行后重试。', {
              error: errorClause(t, error),
            })}
            onRetry={() => void load('refresh')}
            retryDisabled={refreshing || loading}
          />
        ) : !connected ? (
          <EmptyBlock
            icon="wifi"
            title={t('代理未连接')}
            description={t('连接后可查看由本机核心转发的活动连接。连接成功后，这里会每 2 秒自动刷新；断开代理不会丢失任何节点或规则。')}
            action={
              <ActionButton
                icon="refresh-cw"
                onClick={() => void load('refresh')}
                disabled={refreshing || loading}
              >
                {refreshing ? t('刷新中…') : t('立即刷新')}
              </ActionButton>
            }
          />
        ) : total === 0 ? (
          <EmptyBlock
            icon="activity"
            title={t('暂无活动连接')}
            description={t('代理已连接，但当前没有经过核心的流量。打开浏览器或应用访问网络后，活动连接会出现在这里。')}
            action={
              <ActionButton
                icon="refresh-cw"
                onClick={() => void load('refresh')}
                disabled={refreshing || loading}
              >
                {refreshing ? t('刷新中…') : t('立即刷新')}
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
                  placeholder={t('搜索域名、IP、进程、规则或网络…')}
                  aria-label={t('搜索活动连接')}
                  spellCheck={false}
                  autoComplete="off"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    aria-label={t('清空搜索')}
                    title={t('清空搜索')}
                  >
                    <Icon name="x" size={13} />
                  </button>
                )}
              </div>
              <span className="pb-adv-conn-count" aria-live="polite">
                {trimmedQuery
                  ? t('匹配 {matched} 条 · 共 {total} 条', { matched: filtered.length, total })
                  : t('共 {total} 条活动连接', { total })}
                {truncated ? ` · ${t('仅显示前 {max} 条', { max: MAX_ROWS })}` : ''}
              </span>
              <span className="pb-adv-conn-meta">
                <Icon name="clock" size={13} />
                {snapshot ? t('更新于 {time}', { time: formatClock(snapshot.updatedAt) }) : t('尚未更新')}
              </span>
              {snapshot?.memory != null && (
                <span className="pb-adv-conn-meta">
                  <Icon name="hard-drive" size={13} />
                  {t('核心内存 {size}', { size: formatBytes(snapshot.memory) })}
                </span>
              )}
            </div>

            {filtered.length === 0 ? (
              <EmptyBlock
                icon="search"
                title={t('没有匹配的连接')}
                description={t('没有活动连接匹配「{query}」。可更换关键词，或清空搜索查看全部 {total} 条连接。', {
                  query: trimmedQuery,
                  total,
                })}
                action={
                  <ActionButton icon="x" onClick={() => setQuery('')}>
                    {t('清空搜索')}
                  </ActionButton>
                }
              />
            ) : (
              <div className="pb-adv-conn-table-wrap">
                <div className="pb-adv-conn-table" role="table" aria-label={t('活动连接列表')}>
                  <div className="pb-adv-conn-head" role="row">
                    <span role="columnheader">{t('目标')}</span>
                    <span role="columnheader">{t('进程 / 来源')}</span>
                    <span role="columnheader">{t('规则 / 链路')}</span>
                    <span role="columnheader">{t('流量')}</span>
                    <span role="columnheader">{t('时长')}</span>
                    <span role="columnheader" className="pb-adv-sr-only">
                      {t('操作')}
                    </span>
                  </div>
                  {shown.map((conn) => {
                    const isClosing = closing.has(conn.id)
                    const destPort = conn.destinationPort ? `:${conn.destinationPort}` : ''
                    const destAddr = conn.destinationIP ? `${conn.destinationIP}${destPort}` : ''
                    const primary = conn.host || destAddr || t('未知目标')
                    const subDest = conn.host && destAddr ? destAddr : ''
                    const procName = baseName(conn.process)
                    const chainsText = (conn.chains || []).filter(Boolean).join(' → ')
                    const ruleText = conn.rule ? t(conn.rule) : ''
                    const seconds = elapsedSeconds(conn.start, now)
                    return (
                      <div
                        key={conn.id}
                        role="row"
                        className={cn('pb-adv-conn-row', isClosing && 'is-closing')}
                      >
                        <div role="cell" data-label={t('目标')} className="pb-adv-conn-target">
                          <strong className="pb-adv-conn-host" title={primary}>
                            {primary}
                          </strong>
                          <div className="pb-adv-conn-tags">
                            {conn.network && <span className="pb-adv-tag">{conn.network}</span>}
                            {conn.type && <span className="pb-adv-tag">{conn.type}</span>}
                            {conn.sniffHost && conn.sniffHost !== conn.host && (
                              <span className="pb-adv-tag is-sniff" title={t('SNI / Host：{host}', { host: conn.sniffHost })}>
                                SNI {conn.sniffHost}
                              </span>
                            )}
                          </div>
                          {subDest && (
                            <span className="pb-adv-conn-sub" title={t('目标地址 {addr}', { addr: subDest })}>
                              {subDest}
                            </span>
                          )}
                        </div>

                        <div role="cell" data-label={t('进程 / 来源')} className="pb-adv-conn-proc">
                          <span
                            className="pb-adv-conn-proc-name"
                            title={conn.process || t('未识别进程')}
                          >
                            {procName || '—'}
                          </span>
                          <span className="pb-adv-conn-sub">
                            {t('来源 {source}', { source: conn.sourceIP || '—' })}
                            {conn.sourcePort ? `:${conn.sourcePort}` : ''}
                          </span>
                        </div>

                        <div role="cell" data-label={t('规则 / 链路')} className="pb-adv-conn-rule">
                          <span
                            className="pb-adv-conn-rule-name"
                            title={ruleText || chainsText || t('未命中规则')}
                          >
                            {ruleText || chainsText || '—'}
                          </span>
                          {conn.rule && chainsText && (
                            <span className="pb-adv-conn-sub" title={chainsText}>
                              {chainsText}
                            </span>
                          )}
                        </div>

                        <div role="cell" data-label={t('流量')} className="pb-adv-conn-bytes">
                          <span className="pb-adv-bytes-line" title={t('上传 {size}', { size: formatBytes(conn.upload || 0) })}>
                            <Icon name="arrow-up" size={11} />
                            {formatBytes(conn.upload || 0)}
                          </span>
                          <span className="pb-adv-bytes-line" title={t('下载 {size}', { size: formatBytes(conn.download || 0) })}>
                            <Icon name="arrow-down" size={11} />
                            {formatBytes(conn.download || 0)}
                          </span>
                        </div>

                        <div
                          role="cell"
                          data-label={t('时长')}
                          className="pb-adv-conn-duration"
                          title={conn.start ? t('开始于 {time}', { time: conn.start }) : undefined}
                        >
                          {seconds === null ? '—' : formatDuration(seconds)}
                        </div>

                        <div role="cell" className="pb-adv-conn-close">
                          <button
                            type="button"
                            className="pb-adv-icon-btn is-danger no-drag"
                            onClick={() => void closeOne(conn)}
                            disabled={isClosing || closingAll}
                            aria-label={t('断开连接 {target}', { target: primary })}
                            title={isClosing ? t('正在断开…') : t('断开此连接（不影响其它连接）')}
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
                      {t('共 {matched} 条匹配连接，仅显示前 {max} 条{tail}', {
                        matched: filtered.length,
                        max: MAX_ROWS,
                        tail: trimmedQuery
                          ? t('；可缩小搜索范围查看更精确的结果。')
                          : t('；可用搜索缩小范围。'),
                      })}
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
          {t('连接列表与累计流量来自本机核心，不会上传到任何服务器。单条「断开」只会结束对应连接，不会修改分流规则、节点选择或代理状态；「断开全部连接」同样保持代理运行。')}
        </span>
      </div>

      {confirmCloseAll && (
        <ConfirmDialog
          title={t('断开全部活动连接？')}
          subtitle={t('将通知本机核心关闭当前所有活动连接。')}
          confirmLabel={t('断开全部连接')}
          icon="trash-2"
          danger
          busy={closingAll}
          onClose={() => {
            if (!closingAll) setConfirmCloseAll(false)
          }}
          onConfirm={() => void closeAll()}
        >
          <p>
            {t('当前共有')} <strong>{total}</strong>{' '}
            {t('条活动连接。断开后，正在使用代理的应用会重新建立连接。')}
          </p>
          <p>
            {t('这不会关闭代理、切换节点或更改分流规则，仅清空核心内的现有连接；累计流量统计不会被重置。')}
          </p>
        </ConfirmDialog>
      )}
    </div>
  )
}

export default ConnectionsTab
