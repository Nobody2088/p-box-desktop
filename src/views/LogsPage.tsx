import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { cn, formatClock, stripAnsi } from '../lib/format'
import { api } from '../lib/api'
import { usePbox } from '../lib/usePbox'
import type { ActivityEntry } from '../lib/types'
import { Icon } from '../art'
import { ActionButton, Badge, EmptyBlock, MiniStat, PageHeader, Section } from '../components/Page'
import { localizeBackendText, translate, useI18n, type TFunction } from '../i18n'
import '../styles/pages-traffic.css'
import '../styles/i18n-traffic-logs.css'

const LOG_LIMIT = 500
const REFRESH_MS = 3000
const REFRESH_SECONDS = REFRESH_MS / 1000
const NEAR_BOTTOM_PX = 80
const ACTIVITY_LIMIT = 8

type LogLevel = 'error' | 'warn' | 'info' | 'debug' | 'plain'
type LevelFilter = 'all' | 'error' | 'warn' | 'info' | 'debug'
type BadgeTone = 'neutral' | 'accent' | 'good' | 'warn' | 'bad'

interface LogEntry {
  line: string
  /** Zero-based position in the fetched ring buffer, used as the stable line number. */
  index: number
  level: LogLevel
}

const LEVEL_FILTERS: { value: LevelFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'error', label: '错误' },
  { value: 'warn', label: '警告' },
  { value: 'info', label: '信息' },
  { value: 'debug', label: '调试' },
]

const ACTIVITY_LABELS: Record<ActivityEntry['kind'], string> = {
  connect: '连接',
  disconnect: '断开',
  node: '节点',
  mode: '模式',
  settings: '设置',
  info: '信息',
  error: '错误',
}

const ACTIVITY_TONES: Record<ActivityEntry['kind'], BadgeTone> = {
  connect: 'good',
  disconnect: 'neutral',
  node: 'accent',
  mode: 'accent',
  settings: 'neutral',
  info: 'neutral',
  error: 'bad',
}

const HAN = /[\u3400-\u9fff]/

/**
 * Recent-activity text comes from `usePbox` (and, for errors, the engine) and
 * is stored verbatim. Localise it at render time so switching language updates
 * the panel: static entries use the logs dictionary, dynamic ones are matched
 * here, and any already-English text from future hook-side i18n passes through.
 */
function activityText(raw: string, t: TFunction): string {
  if (!raw || !HAN.test(raw)) return raw
  let match = raw.match(/^已完成 (\d+) 个节点的延迟测速$/)
  if (match) return t('已完成 {n} 个节点的延迟测速', { n: Number(match[1]) })
  match = raw.match(/^已切换到 (.+)$/)
  if (match) return t('已切换到 {name}', { name: match[1] })
  match = raw.match(/^代理模式已切换为(.+)$/)
  if (match) return t('代理模式已切换为{mode}', { mode: t(match[1]) })
  // Errors are recorded as `title：message`; translate the title and hand the
  // engine message to the shared backend localiser.
  match = raw.match(/^(.+?)：(.+)$/)
  if (match) return `${t(match[1])}: ${localizeBackendText(match[2])}`
  return t(raw)
}

/**
 * The engine mixes PBox 魔改 sing-box lines (`ERROR`, `WARN`, `INFO`, `DEBUG`)
 * with Go/logrus style `level=info` output. Parse case-insensitively and treat
 * anything unrecognised as a plain line that is still shown under “全部”.
 */
function levelOf(line: string): LogLevel {
  if (/\b(?:ERROR|ERRO|ERR|FATAL|PANIC|CRITICAL)\b/i.test(line)) return 'error'
  if (/\b(?:WARN|WARNING)\b/i.test(line)) return 'warn'
  if (/\b(?:DEBUG|TRACE|DBG)\b/i.test(line)) return 'debug'
  if (/\bINFO\b/i.test(line)) return 'info'
  return 'plain'
}

function cleanLogLine(value: unknown): string {
  return stripAnsi(String(value ?? ''))
    .replace(/\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .trimEnd()
}

/**
 * `api.proxyLogs` normally resolves to `string[]`. Older / partially wrapped
 * engine responses may arrive as an object; accept the known list fields and
 * otherwise degrade to an empty list instead of throwing.
 */
function normalizeLogs(raw: unknown): string[] {
  let list: unknown = raw
  if (list && typeof list === 'object' && !Array.isArray(list)) {
    const box = list as Record<string, unknown>
    if (Array.isArray(box.lines)) list = box.lines
    else if (Array.isArray(box.logs)) list = box.logs
    else if (Array.isArray(box.data)) list = box.data
    else list = []
  }
  if (!Array.isArray(list)) return []
  const result: string[] = []
  for (const item of list) {
    if (item === null || item === undefined) continue
    const line = cleanLogLine(item)
    if (line) result.push(line)
  }
  return result.slice(-LOG_LIMIT)
}

/** Wrap case-insensitive search matches in <mark> without using raw HTML. */
function highlightMatch(text: string, query: string): ReactNode {
  const needle = query.toLowerCase()
  if (!needle) return text
  const haystack = text.toLowerCase()
  let from = 0
  let at = haystack.indexOf(needle, from)
  if (at === -1) return text
  const parts: ReactNode[] = []
  let key = 0
  while (at !== -1) {
    if (at > from) parts.push(text.slice(from, at))
    parts.push(
      <mark key={key} className="pb-log-hit">
        {text.slice(at, at + needle.length)}
      </mark>,
    )
    key += 1
    from = at + needle.length
    at = haystack.indexOf(needle, from)
  }
  if (from < text.length) parts.push(text.slice(from))
  return parts
}

/**
 * Standalone log viewer: reads the local engine's memory ring buffer, keeps
 * the last lines on screen while refreshing and pairs the terminal with the
 * native recent-activity panel. No Web-console / backend links.
 */
export function LogsPage({ onOpenTraffic }: { onOpenTraffic?: () => void }) {
  const { activities, isConnected, notify, refresh } = usePbox()
  const { t, isEn } = useI18n('logs')

  const [logs, setLogs] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [levelFilter, setLevelFilter] = useState<LevelFilter>('all')
  const [query, setQuery] = useState('')
  const [live, setLive] = useState(true)
  const [countdown, setCountdown] = useState(REFRESH_SECONDS)
  const [lastUpdated, setLastUpdated] = useState<number | null>(null)
  const [fetchCount, setFetchCount] = useState(0)
  const [atBottom, setAtBottom] = useState(true)

  const logBoxRef = useRef<HTMLDivElement>(null)
  // Whether the viewer should follow new output. Flips off as soon as the user
  // scrolls more than NEAR_BOTTOM_PX away from the end.
  const stickRef = useRef(true)
  const mountedRef = useRef(true)
  const inFlightRef = useRef(false)

  const load = useCallback(
    async (manual = false) => {
      if (inFlightRef.current) return
      inFlightRef.current = true
      setLoading(true)
      try {
        const raw = await api.proxyLogs(LOG_LIMIT)
        if (!mountedRef.current) return
        setLogs(normalizeLogs(raw))
        setError(null)
        setLastUpdated(Date.now())
        setFetchCount((count) => count + 1)
      } catch (err) {
        if (!mountedRef.current) return
        const message = err instanceof Error ? err.message : String(err)
        const text = message || '读取本机日志失败'
        setError(text)
        if (manual) notify('error', translate('logs', '读取连接日志失败'), translate('logs', text))
      } finally {
        inFlightRef.current = false
        if (mountedRef.current) setLoading(false)
      }
    },
    [notify],
  )

  // Initial read. A failed fetch keeps the previous lines; only the first load
  // can show the error state instead of the terminal.
  useEffect(() => {
    mountedRef.current = true
    void load(false)
    return () => {
      mountedRef.current = false
    }
  }, [load])

  // Auto-refresh chain: wait 3s, fetch, then schedule the next tick. The chain
  // resets cleanly on pause / resume and never overlaps a manual refresh.
  useEffect(() => {
    if (!live) return undefined
    let cancelled = false
    let timeoutId: number | undefined
    let intervalId: number | undefined
    let nextAt = Date.now() + REFRESH_MS

    const schedule = () => {
      if (cancelled) return
      nextAt = Date.now() + REFRESH_MS
      setCountdown(REFRESH_SECONDS)
      timeoutId = window.setTimeout(() => {
        void (async () => {
          await load(false)
          if (!cancelled) schedule()
        })()
      }, REFRESH_MS)
    }

    schedule()
    intervalId = window.setInterval(() => {
      if (cancelled) return
      setCountdown(Math.max(0, Math.ceil((nextAt - Date.now()) / 1000)))
    }, 250)

    return () => {
      cancelled = true
      if (timeoutId !== undefined) window.clearTimeout(timeoutId)
      if (intervalId !== undefined) window.clearInterval(intervalId)
    }
  }, [live, load])

  const parsed = useMemo<LogEntry[]>(
    () => logs.map((line, index) => ({ line, index, level: levelOf(line) })),
    [logs],
  )

  const counts = useMemo(() => {
    const next = { error: 0, warn: 0, info: 0, debug: 0, plain: 0 }
    for (const entry of parsed) next[entry.level] += 1
    return next
  }, [parsed])

  const searchTerm = query.trim()
  const filtered = useMemo(() => {
    const needle = searchTerm.toLowerCase()
    return parsed.filter((entry) => {
      if (levelFilter !== 'all' && entry.level !== levelFilter) return false
      if (needle && !entry.line.toLowerCase().includes(needle)) return false
      return true
    })
  }, [levelFilter, parsed, searchTerm])

  const recentActivities = useMemo(() => activities.slice(0, ACTIVITY_LIMIT), [activities])

  // Rearm follow mode whenever the filter set changes, then keep the view at
  // the newest line only while the user is within NEAR_BOTTOM_PX of the bottom.
  useEffect(() => {
    const el = logBoxRef.current
    if (!el) return
    if (stickRef.current) {
      el.scrollTop = el.scrollHeight
      setAtBottom(true)
    } else {
      setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_BOTTOM_PX)
    }
  }, [filtered])

  const handleLogScroll = useCallback(() => {
    const el = logBoxRef.current
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_BOTTOM_PX
    stickRef.current = nearBottom
    setAtBottom(nearBottom)
  }, [])

  const jumpToLatest = useCallback(() => {
    const el = logBoxRef.current
    if (!el) return
    stickRef.current = true
    setAtBottom(true)
    el.scrollTop = el.scrollHeight
  }, [])

  const updateQuery = useCallback((next: string) => {
    stickRef.current = true
    setAtBottom(true)
    setQuery(next)
  }, [])

  const selectLevel = useCallback(
    (next: LevelFilter) => {
      if (next === levelFilter) return
      stickRef.current = true
      setAtBottom(true)
      setLevelFilter(next)
    },
    [levelFilter],
  )

  const clearFilters = useCallback(() => {
    stickRef.current = true
    setAtBottom(true)
    setQuery('')
    setLevelFilter('all')
  }, [])

  const copyAll = useCallback(async () => {
    if (logs.length === 0) {
      notify('info', translate('logs', '暂无可复制的日志'), translate('logs', '等待本机核心输出日志后再试'))
      return
    }
    try {
      await navigator.clipboard.writeText(logs.join('\n'))
      notify(
        'success',
        translate('logs', '已复制全部日志'),
        translate('logs', '共 {n} 行，已写入系统剪贴板', { n: logs.length }),
      )
    } catch {
      notify('error', translate('logs', '复制失败'), translate('logs', '当前系统不允许访问剪贴板'))
    }
  }, [logs, notify])

  const copyVisible = useCallback(async () => {
    if (filtered.length === 0) return
    try {
      await navigator.clipboard.writeText(filtered.map((entry) => entry.line).join('\n'))
      notify(
        'success',
        translate('logs', '已复制筛选结果'),
        translate('logs', '共 {n} 行，已写入系统剪贴板', { n: filtered.length }),
      )
    } catch {
      notify('error', translate('logs', '复制失败'), translate('logs', '当前系统不允许访问剪贴板'))
    }
  }, [filtered, notify])

  const refreshConnection = useCallback(() => {
    void refresh()
    void load(true)
  }, [load, refresh])

  const hasLogs = logs.length > 0
  const hasFilter = query.trim().length > 0 || levelFilter !== 'all'
  // Keep the header badge width stable: the refresh button carries the
  // “刷新中…” state while the countdown keeps ticking down to the next poll.
  const refreshBadge = live ? t('自动刷新 · {s}s', { s: countdown }) : t('自动刷新已暂停')
  const errorHint = error
    ? t('读取失败，请看下方提示')
    : counts.error > 0
      ? t('红色行需要优先关注')
      : t('没有错误日志')

  return (
    <div className="pb-page pb-page-logs">
      <PageHeader
        eyebrow="LOGS"
        title={t('连接日志')}
        icon="file-text"
        description={t('查看代理核心与桌面引擎的实时日志。记录仅保存在本机内存中。')}
        actions={
          <>
            <Badge tone={live ? 'good' : 'neutral'} dot>
              {refreshBadge}
            </Badge>
            <ActionButton
              icon="refresh-cw"
              onClick={() => void load(true)}
              disabled={loading}
              title={t('立即读取最新日志')}
            >
              {loading ? t('刷新中…') : t('刷新')}
            </ActionButton>
            <ActionButton
              icon={live ? 'pause' : 'play'}
              onClick={() => setLive((value) => !value)}
              title={live ? t('暂停自动刷新（当前日志保留在屏幕上）') : t('继续每 3 秒自动刷新')}
            >
              {live ? t('暂停刷新') : t('继续刷新')}
            </ActionButton>
            <ActionButton
              icon="copy"
              onClick={() => void copyAll()}
              disabled={!hasLogs}
              title={
                hasLogs
                  ? t('复制全部 {n} 行日志（不含行号）', { n: logs.length })
                  : t('暂无日志可复制')
              }
            >
              {t('复制全部')}
            </ActionButton>
            {onOpenTraffic && (
              <ActionButton
                icon="chart-no-axes-combined"
                variant="primary"
                onClick={onOpenTraffic}
                title={t('前往查看实时吞吐与按日流量历史')}
              >
                {t('查看流量统计')}
              </ActionButton>
            )}
          </>
        }
      />

      <div className="pb-stat-row">
        <MiniStat
          icon="terminal"
          label={t('日志行数')}
          value={logs.length}
          hint={t('环形缓冲 · 最多 {n} 行', { n: LOG_LIMIT })}
        />
        <MiniStat
          icon="circle-alert"
          label={t('错误')}
          value={counts.error}
          hint={errorHint}
          tone={counts.error > 0 || error ? 'warn' : 'good'}
        />
        <MiniStat
          icon="activity"
          label={t('警告 / 信息')}
          value={`${counts.warn} / ${counts.info}`}
          hint={t('调试 {debug} 行 · 筛选后 {shown} 行', {
            debug: counts.debug,
            shown: filtered.length,
          })}
        />
        <MiniStat
          icon="refresh-cw"
          label={t('自动刷新')}
          value={live ? t('每 3 秒') : t('已暂停')}
          hint={
            live
              ? loading
                ? `${t('正在拉取最新日志')} · ${t('已刷新 {n} 次', { n: fetchCount })}`
                : `${t('{s}s 后拉取', { s: countdown })} · ${t('已刷新 {n} 次', { n: fetchCount })}`
              : `${t('已刷新 {n} 次', { n: fetchCount })} · ${t('点击继续恢复')}`
          }
          tone="accent"
        />
      </div>

      <div className="pb-logs-layout">
        <Section
          className="pb-logs-main"
          icon="terminal"
          title={t('核心日志')}
          description={t('本机核心与桌面引擎的 stdout / stderr · 内存环形缓冲约 {n} 行', { n: LOG_LIMIT })}
        >
          {hasLogs && (
            <div className="pb-log-toolbar">
              <div className="pb-search pb-log-search">
                <Icon name="search" size={15} />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => updateQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      event.preventDefault()
                      updateQuery('')
                    }
                  }}
                  placeholder={t('搜索日志关键词…')}
                  aria-label={t('搜索日志')}
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => updateQuery('')}
                    title={t('清空搜索')}
                    aria-label={t('清空搜索')}
                  >
                    <Icon name="x" size={14} />
                  </button>
                )}
              </div>
              <div className="pb-tabs pb-tabs-small pb-log-levels" role="tablist" aria-label={t('日志级别')}>
                {LEVEL_FILTERS.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    role="tab"
                    aria-selected={levelFilter === item.value}
                    className={levelFilter === item.value ? 'is-active' : ''}
                    onClick={() => selectLevel(item.value)}
                  >
                    {t(item.label)}
                  </button>
                ))}
              </div>
              <span className="pb-log-count" aria-live="polite">
                {hasFilter ? (
                  <>
                    {t('显示')} <b>{filtered.length}</b> / {logs.length} {t('行')}
                  </>
                ) : (
                  <>{t('共 {n} 行', { n: logs.length })}</>
                )}
              </span>
            </div>
          )}

          {loading && !hasLogs && !error ? (
            <div className="pb-log-box pb-log-skeleton" role="status" aria-label={t('正在读取本机日志')}>
              {Array.from({ length: 7 }, (_, index) => (
                <i key={index} className="pb-log-skel-line" style={{ width: `${[86, 62, 93, 48, 74, 58, 81][index]}%` }} />
              ))}
            </div>
          ) : error && !hasLogs ? (
            <EmptyBlock
              icon="circle-alert"
              title={t('读取连接日志失败')}
              description={t(error)}
              action={
                <ActionButton icon="refresh-cw" onClick={() => void load(true)} disabled={loading}>
                  {loading ? t('重试中…') : t('重试')}
                </ActionButton>
              }
            />
          ) : !hasLogs ? (
            <EmptyBlock
              icon="terminal"
              title={t('暂无日志')}
              description={
                isConnected
                  ? t('本机核心已连接，暂时还没有日志输出；有新输出时会自动显示在这里。')
                  : t('连接后核心日志会显示在这里。')
              }
              action={
                !isConnected ? (
                  <ActionButton icon="refresh-cw" onClick={refreshConnection}>
                    {t('刷新连接状态')}
                  </ActionButton>
                ) : undefined
              }
            />
          ) : (
            <>
              {error && (
                <div className="pb-log-error-banner" role="alert">
                  <Icon name="circle-alert" size={15} />
                  <span>
                    <strong>{t('刷新失败，当前显示的是上次读取的日志。')}</strong>
                    {isEn ? ' ' : ''}
                    {t(error)}
                  </span>
                  <button type="button" className="pb-log-retry" onClick={() => void load(true)} disabled={loading}>
                    {loading ? t('重试中…') : t('重试')}
                  </button>
                </div>
              )}

              {filtered.length === 0 ? (
                <div className="pb-log-box pb-log-nomatch" role="status">
                  <span className="pb-log-nomatch-icon">
                    <Icon name="list-filter" size={22} />
                  </span>
                  <strong>{t('没有匹配的日志')}</strong>
                  <p>{t('当前关键词或级别下没有结果，换个关键词或放宽级别再试试。')}</p>
                  <button type="button" className="pb-log-clear" onClick={clearFilters}>
                    <Icon name="rotate-ccw" size={13} /> {t('清空筛选')}
                  </button>
                </div>
              ) : (
                <div className="pb-log-view-wrap">
                  <div
                    className="pb-log-box"
                    ref={logBoxRef}
                    onScroll={handleLogScroll}
                    tabIndex={0}
                    role="log"
                    aria-live="off"
                    aria-label={t('本机核心日志')}
                  >
                    {filtered.map((entry) => (
                      <div
                        key={`${entry.index}-${entry.line.slice(0, 24)}`}
                        className={cn('pb-log-line', `pb-log-${entry.level}`)}
                      >
                        <span className="pb-log-no" aria-hidden="true">
                          {String(entry.index + 1).padStart(3, '0')}
                        </span>
                        <span className="pb-log-text">{highlightMatch(entry.line, searchTerm)}</span>
                      </div>
                    ))}
                  </div>
                  {!atBottom && (
                    <button
                      type="button"
                      className="pb-log-jump"
                      onClick={jumpToLatest}
                      title={t('滚动到最新日志')}
                    >
                      <Icon name="arrow-down" size={13} /> {t('跳到最新')}
                    </button>
                  )}
                </div>
              )}

              <div className="pb-log-foot">
                <span>{t('上次刷新 {time}', { time: lastUpdated ? formatClock(lastUpdated) : '—' })}</span>
                <span className="pb-log-foot-sep" aria-hidden="true">
                  ·
                </span>
                <span>{t('已刷新 {n} 次', { n: fetchCount })}</span>
                {hasFilter && (
                  <span className="pb-log-foot-actions">
                    <button type="button" className="pb-inline-link" onClick={clearFilters}>
                      {t('清空筛选')}
                    </button>
                    <button
                      type="button"
                      className="pb-inline-link"
                      onClick={() => void copyVisible()}
                      disabled={filtered.length === 0}
                    >
                      {t('复制筛选结果')}
                    </button>
                  </span>
                )}
              </div>
            </>
          )}
        </Section>

        <Section
          className="pb-logs-side"
          icon="clock-3"
          title={t('最近操作')}
          description={t('本机桌面端里最近发生的连接、切换与设置操作。')}
          actions={<Badge tone="neutral">{t('最近 {n} 条', { n: recentActivities.length })}</Badge>}
        >
          {recentActivities.length === 0 ? (
            <EmptyBlock
              icon="clock-3"
              title={t('暂无操作记录')}
              description={t('连接、断开、切换节点或修改设置后，这里会记下刚才做了什么。')}
            />
          ) : (
            <div className="pb-activity-list" role="list" aria-label={t('最近操作')}>
              {recentActivities.map((item) => (
                <div key={item.id} className={cn('pb-activity-row', `pb-activity-${item.kind}`)} role="listitem">
                  <span className="pb-activity-dot" aria-hidden="true" />
                  <span
                    className="pb-activity-time"
                    title={new Date(item.at).toLocaleString(isEn ? 'en-US' : 'zh-CN')}
                  >
                    {formatClock(item.at)}
                  </span>
                  <Badge tone={ACTIVITY_TONES[item.kind] ?? 'neutral'}>
                    {t(ACTIVITY_LABELS[item.kind] ?? '信息')}
                  </Badge>
                  <span className="pb-activity-text">{activityText(item.text, t)}</span>
                </div>
              ))}
            </div>
          )}
          <p className="pb-logs-side-note">
            <Icon name="shield-check" size={13} />
            <span>{t('仅记录本次运行的本机操作，不会发送到网络；重启应用后清空。')}</span>
          </p>
        </Section>
      </div>

      <div className="pb-footnote">
        <Icon name="info" size={14} />
        <span>
          {t(
            '日志由本机核心与桌面引擎写入内存环形缓冲（约最近 {n} 行），不落盘、不做文件管理，重启应用后清空；内容可能包含节点地址与连接信息，分享或反馈前请留意脱敏。',
            { n: LOG_LIMIT },
          )}
        </span>
      </div>
    </div>
  )
}
