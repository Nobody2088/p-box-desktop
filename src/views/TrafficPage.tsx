import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../lib/api'
import { formatBytes } from '../lib/format'
import { usePbox } from '../lib/usePbox'
import type { TrafficRecord, TrafficSummary } from '../lib/types'
import { Icon } from '../art'
import { ActionButton, Badge, EmptyBlock, MiniStat, PageHeader, Section } from '../components/Page'
import { Speed } from '../components/Speed'
import { TrafficChart } from '../components/TrafficChart'
import '../styles/pages-traffic.css'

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
  const { traffic, status, runtime, isConnected, notify, refresh } = usePbox()

  const [range, setRange] = useState<Range>('7d')
  const [points, setPoints] = useState<DailyPoint[]>([])
  const [rangeSummary, setRangeSummary] = useState<TrafficSummary | null>(null)
  const [weekSummary, setWeekSummary] = useState<TrafficSummary | null>(null)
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
        const [hist, rangeSum, weekSum] = await Promise.all([
          api.trafficHistory(nextRange),
          api.trafficSummary(nextRange),
          nextRange === '7d' ? Promise.resolve(null) : api.trafficSummary('7d').catch(() => null),
        ])
        if (seq !== loadSeq.current) return
        const nextSummary = rangeSum && typeof rangeSum.summary === 'object' ? rangeSum.summary : null
        setPoints(normalizePoints(hist?.records))
        setRangeSummary(nextSummary)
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
        notify('error', '流量历史加载失败', text)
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

  let historyDescription = '本机按日流量记录'
  if (loading) {
    historyDescription = '正在读取本机流量记录…'
  } else if (error) {
    historyDescription = '读取流量历史失败'
  } else if (points.length > 0) {
    const first = points[0]
    const last = points[points.length - 1]
    historyDescription = `${first.date || '—'} 至 ${last.date || '—'} · 共 ${points.length} 天${
      activeRange.scrollHint ? ' · 可横向滚动' : ''
    }`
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
        title="流量统计"
        description="查看本机核心的实时吞吐，以及由本地引擎按日累计的流量历史。数据只保存在这台电脑上。"
        actions={
          <>
            <ActionButton
              icon="refresh-cw"
              onClick={() => void refreshAll()}
              disabled={refreshing || loading}
              title="刷新连接状态与流量历史"
            >
              {refreshing || loading ? '刷新中…' : '刷新'}
            </ActionButton>
            {onOpenLogs && (
              <ActionButton icon="file-text" variant="primary" onClick={onOpenLogs} title="前往查看本机核心的实时日志">
                查看连接日志
              </ActionButton>
            )}
          </>
        }
      />

      <div className="pb-stat-row">
        <MiniStat
          icon="arrow-down"
          label="当前下载"
          value={formatRate(liveDown)}
          hint={isConnected ? '实时采样 · 本机核心' : '代理未连接'}
          tone="accent"
        />
        <MiniStat
          icon="arrow-up"
          label="当前上传"
          value={formatRate(liveUp)}
          hint={isConnected ? '实时采样 · 本机核心' : '代理未连接'}
          tone="good"
        />
        <MiniStat
          icon="download"
          label="近 7 天下载"
          value={weekTotals ? formatBytes(weekTotals.down) : '—'}
          hint={weekTotals ? `上传 ${formatBytes(weekTotals.up)}` : '近 7 天累计'}
        />
        <MiniStat
          icon="upload"
          label="近 7 天上传"
          value={weekTotals ? formatBytes(weekTotals.up) : '—'}
          hint={weekTotals ? `合计 ${formatBytes(weekTotals.down + weekTotals.up)}` : '近 7 天累计'}
        />
      </div>

      <div className="pb-traffic-main">
        <Section
          icon="chart-line"
          title="实时吞吐"
          description="上下行实时速率，曲线保留最近约 60 秒。"
          actions={
            <Badge tone={isConnected ? 'good' : 'neutral'} dot>
              {isConnected ? '实时' : '未连接'}
            </Badge>
          }
        >
          <div className="pb-live-board">
            <div className="pb-live-speeds">
              <Speed value={liveDown} />
              <Speed up value={liveUp} />
            </div>
            <div className={`pb-live-chart${hasLiveSamples ? '' : ' is-empty'}`}>
              <TrafficChart samples={liveSamples} ariaLabel="最近 60 秒实时流量曲线" />
              {!hasLiveSamples && (
                <span className="pb-live-chart-empty">
                  {isConnected ? '等待流量采样…' : '未连接 · 暂无实时采样'}
                </span>
              )}
            </div>
            <div className="pb-live-note">
              <Icon name="info" size={13} />
              <span>最近 60 秒 · 数据来自本机核心 /connections 采样</span>
            </div>
          </div>
        </Section>

        <Section
          icon="chart-no-axes-combined"
          title="历史流量"
          description={historyDescription}
          actions={
            <div className="pb-tabs pb-tabs-small" role="tablist" aria-label="流量统计时间范围">
              {RANGES.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  role="tab"
                  aria-selected={range === item.value}
                  className={range === item.value ? 'is-active' : ''}
                  onClick={() => {
                    if (range !== item.value) setRange(item.value)
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
          }
        >
          {loading ? (
            <div className="pb-hist-skeleton" role="status" aria-label="正在加载流量历史">
              {Array.from({ length: 12 }, (_, index) => (
                <i key={index} />
              ))}
            </div>
          ) : error ? (
            <div className="pb-hist-state">
              <EmptyBlock
                icon="circle-alert"
                title="流量历史加载失败"
                description={error}
                action={
                  <ActionButton icon="refresh-cw" onClick={() => void load(range)}>
                    重试
                  </ActionButton>
                }
              />
            </div>
          ) : !hasData ? (
            <div className="pb-hist-state">
              <EmptyBlock
                icon="chart-no-axes-combined"
                title="还没有流量记录"
                description="连接并开始使用后，每天的本机流量会统计在这里。"
              />
            </div>
          ) : (
            <div className="pb-hist">
              <div className="pb-chart-legend">
                <span>
                  <i className="pb-hist-swatch pb-hist-swatch-down" aria-hidden="true" /> 下载
                </span>
                <span>
                  <i className="pb-hist-swatch pb-hist-swatch-up" aria-hidden="true" /> 上传
                </span>
                <span className="pb-legend-note">单日峰值 {formatBytes(chart.peak ? chart.peak.total : 0)} / 天</span>
              </div>

              <div className="pb-hist-scroll" ref={historyScrollRef}>
                <div className="pb-hist-inner" style={{ minWidth: points.length * activeRange.minCol }}>
                  <div
                    className="pb-hist-bars"
                    style={gridStyle}
                    role="img"
                    aria-label={`${activeRange.chartLabel}每日流量柱状图，下载与上传双柱`}
                  >
                    {points.map((point) => {
                      const downHeight = point.down > 0 ? Math.max(3, (point.down / chart.maxDay) * 100) : 0
                      const upHeight = point.up > 0 ? Math.max(3, (point.up / chart.maxDay) * 100) : 0
                      return (
                        <div
                          key={point.key}
                          className="pb-hist-col"
                          title={`${point.date || '未知日期'}\n下载 ${formatBytes(point.down)}\n上传 ${formatBytes(point.up)}\n合计 ${formatBytes(point.total)}`}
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
                  <small>区间下载</small>
                  <strong>{formatBytes(rangeDown)}</strong>
                </div>
                <div>
                  <small>区间上传</small>
                  <strong>{formatBytes(rangeUp)}</strong>
                </div>
                <div>
                  <small>日均流量</small>
                  <strong>{formatBytes(averageAll)}</strong>
                </div>
                <div>
                  <small>单日峰值{chart.peak ? ` · ${dayLabel(chart.peak.date)}` : ''}</small>
                  <strong>{formatBytes(chart.peak ? chart.peak.total : 0)}</strong>
                </div>
              </div>
            </div>
          )}
        </Section>
      </div>

      <div className="pb-footnote">
        <Icon name="shield-check" size={14} />
        <span>
          流量统计仅保存在本机的应用数据目录，由本地引擎按天累计，不会上传到任何服务器。实时吞吐来自本机核心的
          /connections 采样，历史数据直接读取自本机引擎。
        </span>
      </div>
    </div>
  )
}
