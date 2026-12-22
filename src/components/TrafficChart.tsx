import { useId, useMemo } from 'react'
import type { TrafficSample } from '../lib/usePbox'
import { useI18n } from '../i18n'

const W = 610
const H = 112
const GRID = [11, 42, 73, 104]

function smoothPath(points: Array<[number, number]>): string {
  if (!points.length) return ''
  let d = `M${points[0][0]} ${points[0][1]}`
  for (let i = 1; i < points.length; i += 1) {
    const [x0, y0] = points[i - 1]
    const [x1, y1] = points[i]
    const cx = (x0 + x1) / 2
    d += ` C${cx} ${y0} ${cx} ${y1} ${x1} ${y1}`
  }
  return d
}

interface TrafficChartProps {
  samples: TrafficSample[]
  className?: string
  ariaLabel?: string
}

/**
 * Live 60-second throughput chart. When real samples exist it plots exactly those
 * bytes/sec values; before any traffic arrives it shows a flat baseline.
 */
export function TrafficChart({ samples, className, ariaLabel }: TrafficChartProps) {
  const { t } = useI18n('traffic')
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '')
  // Callers may pass a Chinese source label (e.g. the skin home charts) or an
  // already-translated string; `t()` handles both and stays reactive to the
  // current language. The default is owned here so every consumer localises.
  const resolvedAriaLabel = t(ariaLabel || '最近 60 秒实时流量')
  const data = useMemo(() => {
    const downs = samples.map((s) => Math.max(0, s.down || 0))
    const ups = samples.map((s) => Math.max(0, s.up || 0))
    const pad = Math.max(0, 60 - samples.length)
    const dSeries = [...Array(pad).fill(0), ...downs].slice(-60)
    const uSeries = [...Array(pad).fill(0), ...ups].slice(-60)
    const peak = Math.max(1, ...dSeries, ...uSeries)
    const toPoints = (series: number[]): Array<[number, number]> =>
      series.map((value, index) => [
        (W * index) / Math.max(1, series.length - 1),
        H - 9 - (Math.max(0, value) / peak) * (H - 30),
      ])
    return { down: toPoints(dSeries), up: toPoints(uSeries) }
  }, [samples])

  const downPath = smoothPath(data.down)
  const upPath = smoothPath(data.up)
  const downArea = `${downPath} L${W} ${H} L0 ${H} Z`
  const upArea = `${upPath} L${W} ${H} L0 ${H} Z`

  return (
    <svg
      className={['chart', 'traffic-svg', className].filter(Boolean).join(' ')}
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={resolvedAriaLabel}
    >
      <defs>
        <linearGradient id={`dn-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--chart-down)', stopOpacity: 0.24 }} />
          <stop offset="1" style={{ stopColor: 'var(--chart-down)', stopOpacity: 0 }} />
        </linearGradient>
        <linearGradient id={`up-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--chart-up)', stopOpacity: 0.2 }} />
          <stop offset="1" style={{ stopColor: 'var(--chart-up)', stopOpacity: 0 }} />
        </linearGradient>
      </defs>
      {GRID.map((y) => (
        <path key={y} d={`M0 ${y} H${W}`} stroke="currentColor" opacity="0.09" strokeDasharray="3 5" strokeWidth="1" />
      ))}
      <path d={downArea} fill={`url(#dn-${uid})`} />
      <path d={upArea} fill={`url(#up-${uid})`} />
      <path d={downPath} className="chart-line down" strokeWidth="2.1" fill="none" strokeLinecap="round" />
      <path d={upPath} className="chart-line up" strokeWidth="2.1" fill="none" strokeLinecap="round" />
    </svg>
  )
}
