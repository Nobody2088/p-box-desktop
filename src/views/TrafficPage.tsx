import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../lib/api'
import { formatBytes } from '../lib/format'
import { usePbox } from '../lib/usePbox'
import type { TrafficNodeUsageResponse, TrafficRecord, TrafficSummary } from '../lib/types'
import { Icon } from '../art'
import { ActionButton, Badge, EmptyBlock, MiniStat, PageHeader, Section } from '../components/Page'
import { Speed } from '../components/Speed'
import { TrafficChart } from '../components/TrafficChart'
import { translate, useI18n } from '../i18n'
import '../styles/pages-traffic.css'
import '../styles/i18n-traffic-logs.css'

type Range = '7d' | '30d' | '90d' | '365d'

interface RangeMeta {
  value: Range
  label: string
  chartLabel: string
  /** Minimum column width in px; widths below the card width let the chart stretch. */
  minCol: number
  /** Show an x-axis label every N days (1 = every day). */
  labelEvery: number
  /** Long ranges always scroll horizontally on desktop and get a hint in the description. */
  scrollHint: boolean
}

const RANGES: RangeMeta[] = [
  { value: '7d', label: '7 天', chartLabel: '近 7 天', minCol: 28, labelEvery: 1, scrollHint: false },
  { value: '30d', label: '30 天', chartLabel: '近 30 天', minCol: 16, labelEvery: 5, scrollHint: false },
  { value: '90d', label: '90 天', chartLabel: '近 90 天', minCol: 12, labelEvery: 15, scrollHint: true },
  { value: '365d', label: '1 年', chartLabel: '近 1 年', minCol: 9, labelEvery: 30, scrollHint: true },
]

interface DailyPoint {
  key: string
  date: string
  down: number
  up: number
  total: number
}

function toBytes(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

function formatRate(bytesPerSecond: number): string {
  return `${formatBytes(bytesPerSecond)}/s`
}

function byteShare(part: number, total: number): number {
  if (!(part > 0) || !(total > 0)) return 0
  return Math.min(100, (part / total) * 100)
}

function formatShare(part: number, total: number): string {
  const pct = byteShare(part, total)
  if (!pct) return '0%'
  if (pct >= 100) return '100%'
  return `${pct.toFixed(pct >= 10 ? 1 : 2)}%`
}

/** YYYY-MM-DD → padded MM/DD; falls back to the raw date for unexpected shapes. */
function dayLabel(date: string): string {
  const parts = date.split('-')
  if (parts.length >= 3) {
    const month = Number(parts[1])
    const day = Number(parts[2])
    if (Number.isFinite(month) && Number.isFinite(day) && month > 0 && day > 0) {
      return `${String(month).padStart(2, '0')}/${String(day).padStart(2, '0')}`
    }
  }
  return date || '—'
}

function rangeMeta(value: Range): RangeMeta {
  return RANGES.find((item) => item.value === value) ?? RANGES[0]
}

/** Sparse axis labels: first day, every Nth day, and the last day unless it would crowd the previous tick. */
function tickVisible(index: number, total: number, every: number): boolean {
  if (every <= 1) return true
  if (index === 0) return true
  if (index === total - 1) return index % every >= every / 2
  return index % every === 0
}

/** History records are daily byte totals. Sort ascending so the newest day sits at the right edge. */
function normalizePoints(records: TrafficRecord[] | null | undefined): DailyPoint[] {
  if (!Array.isArray(records)) return []
  const points = records
    .filter((record): record is TrafficRecord => !!record && typeof record === 'object')
    .map((record, index) => {
      const date = typeof record.date === 'string' ? record.date.slice(0, 10) : ''
      const down = toBytes(record.download)
      const up = toBytes(record.upload)
      return { key: `${date || 'day'}-${index}`, date, down, up, total: down + up }
    })
  points.sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? -1 : 1))
  return points
}

/** Engine summaries are authoritative, but tolerate missing fields and fall back to the records. */
function readSummary(summary: TrafficSummary | null | undefined): { down: number; up: number } | null {
  if (!summary || typeof summary !== 'object') return null
  const rawDown = Number(summary.totalDownload)
  const rawUp = Number(summary.totalUpload)
  if (!Number.isFinite(rawDown) && !Number.isFinite(rawUp)) return null
  return {
    down: Number.isFinite(rawDown) ? Math.max(0, rawDown) : 0,
    up: Number.isFinite(rawUp) ? Math.max(0, rawUp) : 0,
  }
}

/**
 * Standalone traffic page. Everything shown here is sampled or persisted by the
 * bundled local PBox engine; there are no Web-console / remote-backend links.
 */
export function TrafficPage({ onOpenLogs }: { onOpenLogs?: () => void }) {
  const { traffic, status, runtime, isConnected, refresh, nodes, currentNode, nodeLabels, notify } = usePbox()
  const { t } = useI18n('traffic')

  const [range, setRange] = useState<Range>('7d')
  const [points, setPoints] = useState<DailyPoint[]>([])
  const [rangeSummary, setRangeSummary] = useState<TrafficSummary | null>(null)
  const [weekSummary, setWeekSummary] = useState<TrafficSummary | null>(null)
  const [nodeUsage, setNodeUsage] = useState<TrafficNodeUsageResponse | null>(null)
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  const loadSeq = useRef(0)
  const refreshingRef = useRef(false)
  const historyScrollRef = useRef<HTMLDivElement>(null)
  const rangeRef = useRef(range)
  rangeRef.current = range

  // Invalidate any in-flight request when the page unmounts.
  useEffect(() => {
    return () => {
      loadSeq.current += 1
    }
  }, [])

  const load = useCallback(
    async (nextRange: Range) => {
      const seq = loadSeq.current + 1
      loadSeq.current = seq
      setLoading(true)
      setError(null)
      try {
        const [hist, rangeSum, weekSum, nodeUsageRes] = await Promise.all([
          api.trafficHistory(nextRange),
          api.trafficSummary(nextRange),
          nextRange === '7d' ? Promise.resolve(null) : api.trafficSummary('7d').catch(() => null),
          api.trafficNodes(nextRange),
        ])
        if (seq !== loadSeq.current) return
        const nextSummary = rangeSum && typeof rangeSum.summary === 'object' ? rangeSum.summary : null
        setPoints(normalizePoints(hist?.records))
        setRangeSummary(nextSummary)
        setNodeUsage(nodeUsageRes && Array.isArray(nodeUsageRes.items) ? nodeUsageRes : null)
        if (nextRange === '7d') {
          setWeekSummary(nextSummary)
        } else if (weekSum && typeof weekSum.summary === 'object') {
          setWeekSummary(weekSum.summary)
        }
      } catch (err) {
        if (seq !== loadSeq.current) return
        const message = err instanceof Error ? err.message : String(err)
        const text = message || '读取本机流量记录失败'
        setError(text)
        setNodeUsage(null)
        notify('error', translate('traffic', '流量历史加载失败'), translate('traffic', text))
      } finally {
        if (seq === loadSeq.current) setLoading(false)
      }
    },
    [notify],
  )

  // Reload whenever the selected range changes (and once on mount).
  useEffect(() => {
    void load(range)
  }, [load, range])

  /** Header refresh: resync hook state (status/core/runtime) and then the traffic history. */
  const refreshAll = useCallback(async () => {
    if (refreshingRef.current) return
    refreshingRef.current = true
    setRefreshing(true)
    const startRange = range
    try {
      await refresh()
      // If the user picked another range while the hook was resyncing, that
      // range change already triggered its own history request; don't clobber it.
      if (rangeRef.current === startRange) await load(startRange)
    } finally {
      refreshingRef.current = false
      setRefreshing(false)
    }
  }, [load, range, refresh])

  const activeRange = rangeMeta(range)

  const chart = useMemo(() => {
    let totalDown = 0
    let totalUp = 0
    let maxDay = 1
    let peak: DailyPoint | null = null
    for (const point of points) {
      totalDown += point.down
      totalUp += point.up
      maxDay = Math.max(maxDay, point.down, point.up)
      if (!peak || point.total > peak.total) peak = point
    }
    return { totalDown, totalUp, totalAll: totalDown + totalUp, maxDay, peak }
  }, [points])

  const hasData = chart.totalAll > 0
  const weekTotals = readSummary(weekSummary)
  const rangeTotals = readSummary(rangeSummary)
  const rangeDown = rangeTotals ? rangeTotals.down : chart.totalDown
  const rangeUp = rangeTotals ? rangeTotals.up : chart.totalUp
  const averageAll = hasData ? chart.totalAll / Math.max(1, points.length) : 0

  const liveDown = isConnected ? toBytes(traffic.down) : 0
  const liveUp = isConnected ? toBytes(traffic.up) : 0
  const liveSamples = useMemo(
    () =>
      isConnected
        ? traffic.samples.map((sample) => ({ up: toBytes(sample.up), down: toBytes(sample.down) }))
        : [],
    [isConnected, traffic.samples],
  )
  const hasLiveSamples = liveSamples.some((sample) => sample.up > 0 || sample.down > 0)

  const nodeById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes])
  const usageItems = nodeUsage && Array.isArray(nodeUsage.items) ? nodeUsage.items : []
  const usageTotal = nodeUsage ? toBytes(nodeUsage.totalUpload) + toBytes(nodeUsage.totalDownload) : 0
  let usageNodeTotal = 0
  let usageDirectTotal = 0
  let usageUnattributedTotal = 0
  let usageNodeCount = 0
  for (const item of usageItems) {
    const total = toBytes(item.total) || toBytes(item.upload) + toBytes(item.download)
    if (item.kind === 'node') {
      usageNodeTotal += total
      usageNodeCount += 1
    } else if (item.kind === 'direct') {
      usageDirectTotal += total
    } else if (item.kind === 'unattributed') {
      usageUnattributedTotal += total
    }
  }
  const currentExitId = isConnected ? currentNode?.id ?? null : null
  const legacyDays = nodeUsage && Array.isArray(nodeUsage.legacyDays) ? nodeUsage.legacyDays : []

  const toggleExpanded = (key: string) => {
    setExpandedKeys((previous) => {
      const next = new Set(previous)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  let historyDescription = t('本机按日流量记录')
  if (loading) {
    historyDescription = t('正在读取本机流量记录…')
  } else if (error) {
    historyDescription = t('读取流量历史失败')
  } else if (points.length > 0) {
    const first = points[0]
    const last = points[points.length - 1]
    historyDescription =
      t('{start} 至 {end} · 共 {n} 天', {
        start: first.date || '—',
        end: last.date || '—',
        n: points.length,
      }) + (activeRange.scrollHint ? t(' · 可横向滚动') : '')
  }

  // Show the most recent days first for long ranges (the series grows left → right).
  useEffect(() => {
    if (loading || error || !hasData) return undefined
    const el = historyScrollRef.current
    if (!el) return undefined
    const frame = window.requestAnimationFrame(() => {
      el.scrollLeft = el.scrollWidth
    })
    return () => window.cancelAnimationFrame(frame)
  }, [points, range, loading, error, hasData])

  const gridStyle = { gridTemplateColumns: `repeat(${Math.max(1, points.length)}, minmax(0, 1fr))` }

  return (
    <div className="pb-page pb-page-traffic">
      <PageHeader
        eyebrow="TRAFFIC"
        icon="activity"
        title={t('流量统计')}
        description={t('查看本机核心的实时吞吐、按日累计的流量历史，以及按实际出口节点统计的上传、下载和占比。数据只保存在这台电脑上。')}
        actions={
          <>
            <ActionButton
              icon="refresh-cw"
              onClick={() => void refreshAll()}
              disabled={refreshing || loading}
              title={t('刷新连接状态与流量历史')}
            >
              {refreshing || loading ? t('刷新中…') : t('刷新')}
            </ActionButton>
            {onOpenLogs && (
              <ActionButton icon="file-text" variant="primary" onClick={onOpenLogs} title={t('前往查看本机核心的实时日志')}>
                {t('查看连接日志')}
              </ActionButton>
            )}
          </>
        }
      />

      <div className="pb-stat-row">
        <MiniStat
          icon="arrow-down"
          label={t('当前下载')}
          value={formatRate(liveDown)}
          hint={isConnected ? t('实时采样 · 本机核心') : t('代理未连接')}
          tone="accent"
        />
        <MiniStat
          icon="arrow-up"
          label={t('当前上传')}
          value={formatRate(liveUp)}
          hint={isConnected ? t('实时采样 · 本机核心') : t('代理未连接')}
          tone="good"
        />
        <MiniStat
          icon="download"
          label={t('近 7 天下载')}
          value={weekTotals ? formatBytes(weekTotals.down) : '—'}
          hint={weekTotals ? t('上传 {size}', { size: formatBytes(weekTotals.up) }) : t('近 7 天累计')}
        />
        <MiniStat
          icon="upload"
          label={t('近 7 天上传')}
          value={weekTotals ? formatBytes(weekTotals.up) : '—'}
          hint={
            weekTotals
              ? t('合计 {size}', { size: formatBytes(weekTotals.down + weekTotals.up) })
              : t('近 7 天累计')
          }
        />
      </div>

      <div className="pb-traffic-main">
        <Section
          icon="chart-line"
          title={t('实时吞吐')}
          description={t('上下行实时速率，曲线保留最近约 60 秒。')}
          actions={
            <Badge tone={isConnected ? 'good' : 'neutral'} dot>
              {isConnected ? t('实时') : t('未连接')}
            </Badge>
          }
        >
          <div className="pb-live-board">
            <div className="pb-live-speeds">
              <Speed value={liveDown} />
              <Speed up value={liveUp} />
            </div>
            <div className={`pb-live-chart${hasLiveSamples ? '' : ' is-empty'}`}>
              <TrafficChart samples={liveSamples} ariaLabel={t('最近 60 秒实时流量曲线')} />
              {!hasLiveSamples && (
                <span className="pb-live-chart-empty">
                  {isConnected ? t('等待流量采样…') : t('未连接 · 暂无实时采样')}
                </span>
              )}
            </div>
            <div className="pb-live-note">
              <Icon name="info" size={13} />
              <span>{t('最近 60 秒 · 数据来自本机核心 /connections 采样')}</span>
            </div>
          </div>
        </Section>

        <Section
          icon="chart-no-axes-combined"
          title={t('历史流量')}
          description={historyDescription}
          actions={
            <div className="pb-tabs pb-tabs-small" role="tablist" aria-label={t('流量统计时间范围')}>
              {RANGES.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  role="tab"
                  aria-selected={range === item.value}
                  className={range === item.value ? 'is-active' : ''}
                  onClick={() => {
                    if (range !== item.value) {
                      setExpandedKeys(new Set())
                      setRange(item.value)
                    }
                  }}
                >
                  {t(item.label)}
                </button>
              ))}
            </div>
          }
        >
          {loading ? (
            <div className="pb-hist-skeleton" role="status" aria-label={t('正在加载流量历史')}>
              {Array.from({ length: 12 }, (_, index) => (
                <i key={index} />
              ))}
            </div>
          ) : error ? (
            <div className="pb-hist-state">
              <EmptyBlock
                icon="circle-alert"
                title={t('流量历史加载失败')}
                description={t(error)}
                action={
                  <ActionButton icon="refresh-cw" onClick={() => void load(range)}>
                    {t('重试')}
                  </ActionButton>
                }
              />
            </div>
          ) : !hasData ? (
            <div className="pb-hist-state">
              <EmptyBlock
                icon="chart-no-axes-combined"
                title={t('还没有流量记录')}
                description={t('连接并开始使用后，每天的本机流量会统计在这里。')}
              />
            </div>
          ) : (
            <div className="pb-hist">
              <div className="pb-chart-legend">
                <span>
                  <i className="pb-hist-swatch pb-hist-swatch-down" aria-hidden="true" /> {t('下载')}
                </span>
                <span>
                  <i className="pb-hist-swatch pb-hist-swatch-up" aria-hidden="true" /> {t('上传')}
                </span>
                <span className="pb-legend-note">
                  {t('单日峰值 {size} / 天', { size: formatBytes(chart.peak ? chart.peak.total : 0) })}
                </span>
              </div>

              <div className="pb-hist-scroll" ref={historyScrollRef}>
                <div className="pb-hist-inner" style={{ minWidth: points.length * activeRange.minCol }}>
                  <div
                    className="pb-hist-bars"
                    style={gridStyle}
                    role="img"
                    aria-label={t('{range}每日流量柱状图，下载与上传双柱', { range: t(activeRange.chartLabel) })}
                  >
                    {points.map((point) => {
                      const downHeight = point.down > 0 ? Math.max(3, (point.down / chart.maxDay) * 100) : 0
                      const upHeight = point.up > 0 ? Math.max(3, (point.up / chart.maxDay) * 100) : 0
                      return (
                        <div
                          key={point.key}
                          className="pb-hist-col"
                          title={t('{date} 下载 {down} 上传 {up} 合计 {total}', {
                            date: point.date || t('未知日期'),
                            down: formatBytes(point.down),
                            up: formatBytes(point.up),
                            total: formatBytes(point.total),
                          })}
                        >
                          <div className="pb-hist-pair">
                            <i className="pb-hist-bar pb-hist-bar-down" style={{ height: `${downHeight}%` }} />
                            <i className="pb-hist-bar pb-hist-bar-up" style={{ height: `${upHeight}%` }} />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                  <div className="pb-hist-axis" style={gridStyle} aria-hidden="true">
                    {points.map((point, index) => {
                      const visible = tickVisible(index, points.length, activeRange.labelEvery)
                      const align =
                        points.length === 1
                          ? 'center'
                          : index === 0
                            ? 'start'
                            : index === points.length - 1
                              ? 'end'
                              : 'center'
                      return (
                        <span key={point.key} className={`pb-hist-tick is-${align}`}>
                          {visible ? dayLabel(point.date) : ''}
                        </span>
                      )
                    })}
                  </div>
                </div>
              </div>

              <div className="pb-kv-row pb-hist-summary">
                <div>
                  <small>{t('区间下载')}</small>
                  <strong>{formatBytes(rangeDown)}</strong>
                </div>
                <div>
                  <small>{t('区间上传')}</small>
                  <strong>{formatBytes(rangeUp)}</strong>
                </div>
                <div>
                  <small>{t('日均流量')}</small>
                  <strong>{formatBytes(averageAll)}</strong>
                </div>
                <div>
                  <small>
                    {t('单日峰值')}
                    {chart.peak ? ` · ${dayLabel(chart.peak.date)}` : ''}
                  </small>
                  <strong>{formatBytes(chart.peak ? chart.peak.total : 0)}</strong>
                </div>
              </div>
            </div>
          )}
        </Section>
      </div>

      <Section
        className="pb-node-usage-card"
        icon="chart-no-axes-combined"
        title={t('节点流量明细')}
        description={t('按实际使用的出口节点汇总所选时间范围的上传与下载；展开可查看每日明细。')}
      >
        {loading ? (
          <div className="pb-node-skeleton" role="status" aria-label={t('正在加载节点流量明细')}>
            {Array.from({ length: 4 }, (_, index) => (
              <i key={index} />
            ))}
          </div>
        ) : error ? (
          <EmptyBlock
            icon="circle-alert"
            title={t('节点流量明细加载失败')}
            description={t(error)}
            action={
              <ActionButton icon="refresh-cw" onClick={() => void load(range)}>
                {t('重试')}
              </ActionButton>
            }
          />
        ) : !nodeUsage || usageItems.length === 0 ? (
          <EmptyBlock
            icon="chart-no-axes-combined"
            title={t('还没有节点流量明细')}
            description={t(
              '从当前版本开始连接并产生流量后，这里会按实际出口节点分别统计上传、下载和合计。旧版本只保存总流量，无法补回节点归属。',
            )}
          />
        ) : (
          <>
            {legacyDays.length > 0 && (
              <div className="pb-node-legacy" role="note">
                <Icon name="info" size={15} />
                <div>
                  <strong>{t('包含旧版汇总记录')}</strong>
                  <span>
                    {t('{n} 天包含旧版汇总流量，无法还原到具体节点，已计入“未归属流量”。新产生的流量会按实际出口节点统计。', {
                      n: legacyDays.length,
                    })}
                  </span>
                </div>
              </div>
            )}

            <div className="pb-node-summary">
              <div className="pb-node-summary-item">
                <small>{t('节点流量')}</small>
                <strong>{formatBytes(usageNodeTotal)}</strong>
                <span>{t('{n} 个节点', { n: usageNodeCount })}</span>
              </div>
              <div className="pb-node-summary-item">
                <small>{t('直连流量')}</small>
                <strong>{formatBytes(usageDirectTotal)}</strong>
                <span>{t('不经代理节点')}</span>
              </div>
              <div className="pb-node-summary-item">
                <small>{t('未归属流量')}</small>
                <strong>{formatBytes(usageUnattributedTotal)}</strong>
                <span>{t('旧版总量或采样间隙')}</span>
              </div>
              <div className="pb-node-summary-item">
                <small>{t('已用节点')}</small>
                <strong>{usageNodeCount}</strong>
                <span>{t('区间内有流量')}</span>
              </div>
            </div>

            <div className="pb-node-table" role="table" aria-label={t('节点流量明细表')}>
              <div className="pb-node-usage-group" role="rowgroup">
                <div className="pb-node-usage-row pb-node-usage-row-head" role="row">
                  <span role="columnheader">{t('出口节点')}</span>
                  <span role="columnheader">{t('上传')}</span>
                  <span role="columnheader">{t('下载')}</span>
                  <span role="columnheader">{t('合计')}</span>
                  <span role="columnheader">{t('占比')}</span>
                  <span role="columnheader" aria-hidden="true" />
                </div>
              </div>
              <div className="pb-node-usage-group" role="rowgroup">
                {usageItems.map((item, index) => {
                  const node = item.nodeId ? nodeById.get(item.nodeId) : undefined
                  const displayName =
                    item.kind === 'direct'
                      ? t('直连')
                      : item.kind === 'unattributed'
                        ? t('未归属流量')
                        : node
                          ? nodeLabels[node.id]?.label || node.displayName || node.name || item.name || t('未知节点')
                          : item.name || t('未知节点')
                  const isCurrentExit = item.kind === 'node' && !!currentExitId && item.nodeId === currentExitId
                  const removedNode = item.kind === 'node' && !node
                  const subtitle =
                    item.kind === 'direct'
                      ? t('直连（不经代理节点）')
                      : item.kind === 'unattributed'
                        ? t('旧版汇总记录或采样间隙')
                        : null
                  const itemUpload = toBytes(item.upload)
                  const itemDownload = toBytes(item.download)
                  const itemTotal = toBytes(item.total) || itemUpload + itemDownload
                  const shareWidth = byteShare(itemTotal, usageTotal)
                  const expanded = expandedKeys.has(item.key)
                  const daysId = `pb-node-days-${index}-${item.key.replace(/[^a-zA-Z0-9_-]/g, '-')}`
                  const itemDays = Array.isArray(item.days)
                    ? [...item.days].sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? 1 : -1))
                    : []
                  const toggleLabel = expanded
                    ? t('收起 {name} 的按日明细', { name: displayName })
                    : t('展开 {name} 的按日明细', { name: displayName })
                  return (
                    <Fragment key={item.key}>
                      <div className="pb-node-usage-row" role="row">
                        <div className="pb-node-usage-name" role="cell">
                          <div className="pb-node-usage-name-line">
                            <strong>{displayName}</strong>
                            {isCurrentExit && (
                              <Badge tone="good" dot>
                                {t('当前出口')}
                              </Badge>
                            )}
                            {removedNode && <Badge tone="warn">{t('已移除节点')}</Badge>}
                          </div>
                          {subtitle && <small>{subtitle}</small>}
                        </div>
                        <div className="pb-node-cell pb-node-num pb-node-up" role="cell">
                          <span className="pb-node-col-label">{t('上传')}</span>
                          <strong>{formatBytes(itemUpload)}</strong>
                        </div>
                        <div className="pb-node-cell pb-node-num pb-node-down" role="cell">
                          <span className="pb-node-col-label">{t('下载')}</span>
                          <strong>{formatBytes(itemDownload)}</strong>
                        </div>
                        <div className="pb-node-cell pb-node-num pb-node-total" role="cell">
                          <span className="pb-node-col-label">{t('合计')}</span>
                          <strong>{formatBytes(itemTotal)}</strong>
                        </div>
                        <div className="pb-node-cell pb-node-share" role="cell">
                          <span className="pb-node-col-label">{t('占比')}</span>
                          <div className="pb-node-share-main">
                            <div className="pb-node-share-track" aria-hidden="true">
                              <i
                                className={`is-${item.kind}`}
                                style={{
                                  width: `${shareWidth}%`,
                                  minWidth: shareWidth > 0 ? 2 : 0,
                                }}
                              />
                            </div>
                            <strong>{formatShare(itemTotal, usageTotal)}</strong>
                          </div>
                        </div>
                        <div className="pb-node-expand-cell" role="cell">
                          <button
                            type="button"
                            className="pb-node-expand"
                            aria-expanded={expanded}
                            aria-controls={daysId}
                            aria-label={toggleLabel}
                            title={toggleLabel}
                            onClick={() => toggleExpanded(item.key)}
                          >
                            <Icon name="chevron-down" size={16} />
                          </button>
                        </div>
                      </div>
                      {expanded && (
                        <div className="pb-node-days" id={daysId} role="row">
                          <div className="pb-node-days-inner" role="cell">
                            <div className="pb-node-days-title">
                              {t('按日明细')} · {displayName}
                            </div>
                            <div className="pb-node-day pb-node-day-head" aria-hidden="true">
                              <span>{t('日期')}</span>
                              <span>{t('上传')}</span>
                              <span>{t('下载')}</span>
                              <span>{t('合计')}</span>
                            </div>
                            <div className="pb-node-days-list" role="list">
                              {itemDays.map((day) => {
                                const dayUpload = toBytes(day.upload)
                                const dayDownload = toBytes(day.download)
                                const dayTotal = toBytes(day.total) || dayUpload + dayDownload
                                return (
                                  <div className="pb-node-day" key={day.date} role="listitem">
                                    <span className="pb-node-day-date">{day.date || '—'}</span>
                                    <span className="pb-node-day-value">
                                      <span className="pb-node-day-label">{t('上传')}</span>
                                      <strong>{formatBytes(dayUpload)}</strong>
                                    </span>
                                    <span className="pb-node-day-value">
                                      <span className="pb-node-day-label">{t('下载')}</span>
                                      <strong>{formatBytes(dayDownload)}</strong>
                                    </span>
                                    <span className="pb-node-day-value">
                                      <span className="pb-node-day-label">{t('合计')}</span>
                                      <strong>{formatBytes(dayTotal)}</strong>
                                    </span>
                                  </div>
                                )
                              })}
                            </div>
                          </div>
                        </div>
                      )}
                    </Fragment>
                  )
                })}
              </div>
              <div className="pb-node-usage-group" role="rowgroup">
                <div className="pb-node-usage-row pb-node-usage-row-total" role="row">
                  <div className="pb-node-usage-name" role="cell">
                    <div className="pb-node-usage-name-line">
                      <strong>{t('合计')}</strong>
                    </div>
                  </div>
                  <div className="pb-node-cell pb-node-num pb-node-up" role="cell">
                    <span className="pb-node-col-label">{t('上传')}</span>
                    <strong>{formatBytes(toBytes(nodeUsage.totalUpload))}</strong>
                  </div>
                  <div className="pb-node-cell pb-node-num pb-node-down" role="cell">
                    <span className="pb-node-col-label">{t('下载')}</span>
                    <strong>{formatBytes(toBytes(nodeUsage.totalDownload))}</strong>
                  </div>
                  <div className="pb-node-cell pb-node-num pb-node-total" role="cell">
                    <span className="pb-node-col-label">{t('合计')}</span>
                    <strong>{formatBytes(usageTotal)}</strong>
                  </div>
                  <div className="pb-node-cell pb-node-share" role="cell">
                    <span className="pb-node-col-label">{t('占比')}</span>
                    <div className="pb-node-share-main">
                      <div className="pb-node-share-track" aria-hidden="true">
                        <i className="is-total" style={{ width: '100%' }} />
                      </div>
                      <strong>{usageTotal > 0 ? '100%' : '0%'}</strong>
                    </div>
                  </div>
                  <div className="pb-node-expand-cell" role="cell" aria-hidden="true" />
                </div>
              </div>
            </div>

            <div className="pb-node-note">
              <Icon name="info" size={13} />
              <span>
                {t(
                  '统计来自本机核心 /connections 的连接计数增量，按实际出口节点归属；采样间隙和旧版汇总记录计入“未归属流量”。',
                )}
              </span>
            </div>
          </>
        )}
      </Section>

      <div className="pb-footnote">
        <Icon name="shield-check" size={14} />
        <span>
          {t(
            '流量统计仅保存在本机的应用数据目录，由本地引擎按天累计，不会上传到任何服务器。实时吞吐来自本机核心的 /connections 采样，历史数据直接读取自本机引擎。',
          )}
        </span>
      </div>
    </div>
  )
}
