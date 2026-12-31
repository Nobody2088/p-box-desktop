import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { Icon } from '../../art'
import { Badge } from '../Page'
import { Modal } from '../Modal'
import { api } from '../../lib/api'
import { cn } from '../../lib/format'
import type {
  ToolsMeta,
  ToolsOoklaServer,
  ToolsSpeedTestJob,
  ToolsSpeedTestMode,
  ToolsSpeedTestOptions,
  ToolsSpeedTestPhase,
  ToolsSpeedTestResult,
  ToolsSpeedTestSample,
  ToolsSpeedTestServers,
  ToolsSpeedTestSource,
  ToolsSpeedTestSourceId,
} from '../../lib/types'
import {
  ToolsError,
  ToolsNote,
  ToolsSpinner,
  errorText,
  formatDataSize,
  formatElapsed,
  formatMs,
  formatStamp,
} from './shared'
import { localizeBackendText, translate, useI18n } from '../../i18n'

/* ════════════════════════════════════════════════════════════════════════
   网络测速 — 多源双向测速仪表盘
   • 设置：出口（代理/直连）、测速源、线程、时长、Ookla 服务器
   • 实时：SVG 非线性仪表（rAF 弹簧）、相位步进、指标、SVG 采样曲线
   • 结果：下载/上传主视觉 + 完整指标与元信息
   • 历史：本机记录（删单条 / 清空确认弹窗）
   ════════════════════════════════════════════════════════════════════════ */

type RunState = 'idle' | 'starting' | 'running' | 'complete' | 'error' | 'cancelled'

const POLL_INTERVAL = 160

const SOURCE_LABEL: Record<ToolsSpeedTestSourceId, string> = {
  cloudflare: 'Cloudflare CDN',
  ookla: 'Ookla Speedtest',
  fastcom: 'Netflix Fast.com',
}

const SOURCE_ICON: Record<ToolsSpeedTestSourceId, string> = {
  cloudflare: 'globe',
  ookla: 'gauge',
  fastcom: 'zap',
}

const PHASE_STEPS: Array<{ id: 'ping' | 'download' | 'upload' | 'complete'; label: string; icon: string }> = [
  { id: 'ping', label: '延迟', icon: 'activity' },
  { id: 'download', label: '下载', icon: 'download' },
  { id: 'upload', label: '上传', icon: 'upload' },
  { id: 'complete', label: '完成', icon: 'circle-check' },
]

const PHASE_LABEL: Record<ToolsSpeedTestPhase, string> = {
  idle: '准备就绪',
  ping: '延迟测量中…',
  download: '正在测试下载',
  upload: '正在测试上传',
  complete: '测速完成',
  error: '测速失败',
  cancelled: '已停止',
}

const PHASE_INDEX: Record<ToolsSpeedTestPhase, number> = {
  idle: -1,
  ping: 0,
  download: 1,
  upload: 2,
  complete: 3,
  error: -1,
  cancelled: -1,
}

const EMPTY_SAMPLES: ToolsSpeedTestSample[] = []

/* ───────────────────────────── formatting helpers ───────────────────────────── */

const num = (value: unknown, fallback = 0): number => {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : fallback
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))

const trimNum = (value: number, digits = 2): string => {
  const n = Number.isFinite(value) ? value : 0
  const f = 10 ** digits
  return String(Math.round(n * f) / f)
}

function speedParts(mbps: unknown): { value: string; unit: 'Mbps' | 'Gbps' } {
  const v = Math.max(0, num(mbps))
  if (v >= 1000) return { value: (v / 1000).toFixed(2), unit: 'Gbps' }
  return { value: v.toFixed(2), unit: 'Mbps' }
}

function speedStat(mbps: unknown): string {
  const p = speedParts(mbps)
  return `${p.value} ${p.unit}`
}

const mbytesText = (mbps: unknown): string => `${(Math.max(0, num(mbps)) / 8).toFixed(2)} MB/s`

function modeLabel(mode: ToolsSpeedTestMode | string): string {
  return translate('tools-speedtest', mode === 'proxy' ? '当前代理' : '直连')
}

function sourceLabel(id: ToolsSpeedTestSourceId | string, fallback?: string): string {
  const mapped = SOURCE_LABEL[id as ToolsSpeedTestSourceId]
  if (mapped) return mapped
  if (fallback) return translate('tools-speedtest', fallback)
  return id || translate('tools-speedtest', '测速源')
}

function sourceIcon(id: ToolsSpeedTestSourceId | string): string {
  return SOURCE_ICON[id as ToolsSpeedTestSourceId] || 'globe'
}

function threadsText(result: Pick<ToolsSpeedTestResult, 'source' | 'threads'>): string {
  if (result.source === 'ookla') {
    return translate('tools-speedtest', '自动 {n} 连接', { n: result.threads || 4 })
  }
  return translate('tools-speedtest', '{n} 线程', { n: result.threads || 1 })
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return document.body.classList.contains('still') || window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

/** Build a result-shaped record from a complete job when `job.result` is absent. */
function synthesizeResult(job: ToolsSpeedTestJob): ToolsSpeedTestResult {
  return {
    id: job.test_id || `local-${Date.now()}`,
    source: job.source,
    source_name: job.source_name,
    mode: job.mode,
    ping: num(job.latency_ms),
    jitter: num(job.jitter_ms),
    download_mbps: num(job.download_mbps),
    upload_mbps: num(job.upload_mbps),
    threads: num(job.threads),
    duration_sec: num(job.duration_sec),
    download_bytes: num(job.download_bytes),
    upload_bytes: num(job.upload_bytes),
    peak_download_mbps: num(job.peak_download_mbps),
    peak_upload_mbps: num(job.peak_upload_mbps),
    server: job.server || '',
    server_location: job.server_location || '',
    timestamp: job.started_at || job.updated_at || new Date().toISOString(),
  }
}

function normalizeThreads(recommended: number, threadOptions: number[]): number {
  if (!Array.isArray(threadOptions) || threadOptions.length === 0) return recommended || 4
  if (threadOptions.includes(recommended)) return recommended
  let best = threadOptions[0]
  let bestDiff = Math.abs(best - recommended)
  for (const option of threadOptions) {
    const diff = Math.abs(option - recommended)
    if (diff < bestDiff) {
      best = option
      bestDiff = diff
    }
  }
  return best
}

function pickSourceId(
  options: ToolsSpeedTestOptions,
  preferred: ToolsSpeedTestSourceId | null | undefined,
  mode: ToolsSpeedTestMode,
): ToolsSpeedTestSourceId {
  const allowed = (source: ToolsSpeedTestSource) => mode === 'proxy' || source.direct_supported
  const preferredSource = options.sources.find((s) => s.id === preferred)
  if (preferredSource && allowed(preferredSource)) return preferredSource.id
  const defaultSource = options.sources.find((s) => s.id === options.default_source)
  if (defaultSource && allowed(defaultSource)) return defaultSource.id
  return (options.sources.find(allowed) ?? options.sources[0])?.id ?? 'cloudflare'
}

/* ───────────────────────────── gauge geometry ───────────────────────────── */

const GAUGE_CX = 150
const GAUGE_CY = 150
const GAUGE_R = 110
const GAUGE_START = 135
const GAUGE_SWEEP = 270

/** Nonlinear piecewise scale: 20–300 Mbps lives across ~12%–59% of the arc. */
const GAUGE_TICKS = [
  { value: 0, frac: 0, label: '0' },
  { value: 10, frac: 0.08, label: '10' },
  { value: 50, frac: 0.25, label: '50' },
  { value: 100, frac: 0.4, label: '100' },
  { value: 500, frac: 0.78, label: '500' },
  { value: 1000, frac: 1, label: '1000+' },
] as const

const GAUGE_MINOR_TICKS: number[] = (() => {
  const fractions: number[] = []
  for (let i = 1; i < GAUGE_TICKS.length; i += 1) {
    const a = GAUGE_TICKS[i - 1]
    const b = GAUGE_TICKS[i]
    const steps = b.value <= 10 ? 1 : b.value <= 50 ? 4 : b.value <= 100 ? 5 : b.value <= 500 ? 4 : 5
    for (let k = 1; k < steps; k += 1) fractions.push(a.frac + ((b.frac - a.frac) * k) / steps)
  }
  return fractions
})()

function gaugeFraction(mbps: number): number {
  if (!Number.isFinite(mbps) || mbps <= 0) return 0
  for (let i = 1; i < GAUGE_TICKS.length; i += 1) {
    const a = GAUGE_TICKS[i - 1]
    const b = GAUGE_TICKS[i]
    if (mbps <= b.value) return a.frac + ((mbps - a.value) / (b.value - a.value)) * (b.frac - a.frac)
  }
  return 1
}

function polar(radius: number, angleDeg: number): { x: number; y: number } {
  const rad = (angleDeg * Math.PI) / 180
  return { x: GAUGE_CX + radius * Math.cos(rad), y: GAUGE_CY + radius * Math.sin(rad) }
}

function arcPath(radius: number): string {
  const start = polar(radius, GAUGE_START)
  const end = polar(radius, GAUGE_START + GAUGE_SWEEP)
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${radius} ${radius} 0 1 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`
}

/* ───────────────────────────── chart helpers ───────────────────────────── */

const CHART_HEIGHT = 236
const CHART_PAD = { left: 46, right: 14, top: 24, bottom: 26 }
const CHART_X_FRACTIONS = [0, 0.25, 0.5, 0.75, 1]
const CHART_Y_FRACTIONS = [0, 0.25, 0.5, 0.75, 1]

function niceCeil(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 10
  const exp = Math.floor(Math.log10(value))
  const base = 10 ** exp
  const n = value / base
  const steps = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]
  const step = steps.find((s) => n <= s + 1e-9) ?? 10
  return step * base
}

function axisSpeedLabel(value: number): string {
  if (value >= 1000) return `${trimNum(value / 1000, 1)}k`
  if (value >= 100) return trimNum(value, 0)
  return trimNum(value, 1)
}

/* ───────────────────────────── animated number ───────────────────────────── */

function AnimatedNumber({
  value,
  format,
  duration = 280,
  startFromZero = false,
  className,
}: {
  value: number
  format: (n: number) => string
  duration?: number
  startFromZero?: boolean
  className?: string
}) {
  const safe = Number.isFinite(value) ? value : 0
  const [display, setDisplay] = useState(startFromZero ? 0 : safe)
  const currentRef = useRef(startFromZero ? 0 : safe)

  useEffect(() => {
    if (prefersReducedMotion()) {
      currentRef.current = safe
      setDisplay(safe)
      return
    }
    const from = currentRef.current
    if (from === safe) {
      setDisplay(safe)
      return
    }
    let raf = 0
    let cancelled = false
    const started = performance.now()
    const tick = (now: number) => {
      if (cancelled) return
      const p = Math.min(1, (now - started) / duration)
      const eased = 1 - (1 - p) ** 3
      const v = from + (safe - from) * eased
      currentRef.current = v
      setDisplay(v)
      if (p < 1) raf = requestAnimationFrame(tick)
      else currentRef.current = safe
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelled = true
      cancelAnimationFrame(raf)
    }
  }, [safe, duration, startFromZero])

  return <span className={className}>{format(display)}</span>
}

/* ───────────────────────────── gauge ───────────────────────────── */

function SpeedGauge({
  target,
  phase,
  runState,
  label,
}: {
  target: number
  phase: ToolsSpeedTestPhase
  runState: RunState
  label: string
}) {
  const { t } = useI18n('tools-speedtest')
  const [display, setDisplay] = useState(0)
  const valueRef = useRef(0)
  const velocityRef = useRef(0)

  // Critically damped spring toward the live target — stops once settled.
  useEffect(() => {
    const to = Number.isFinite(target) ? Math.max(0, target) : 0
    if (prefersReducedMotion()) {
      valueRef.current = to
      velocityRef.current = 0
      setDisplay(to)
      return
    }
    let raf = 0
    let cancelled = false
    let last = performance.now()
    const step = (now: number) => {
      if (cancelled) return
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000))
      last = now
      const x = valueRef.current
      const v = velocityRef.current
      const k = 140
      const c = 24
      let nv = v + ((to - x) * k - v * c) * dt
      let nx = x + nv * dt
      if (nx < 0) {
        nx = 0
        nv = 0
      }
      const settled = Math.abs(to - nx) < 0.02 && Math.abs(nv) < 0.06
      if (settled) {
        valueRef.current = to
        velocityRef.current = 0
        setDisplay(to)
        return
      }
      valueRef.current = nx
      velocityRef.current = nv
      setDisplay(nx)
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => {
      cancelled = true
      cancelAnimationFrame(raf)
    }
  }, [target])

  const live = runState === 'starting' || runState === 'running'
  const fraction = gaugeFraction(display)
  const angle = GAUGE_START + fraction * GAUGE_SWEEP
  const tip = polar(GAUGE_R, angle)
  const innerTip = polar(GAUGE_R - 22, angle)
  const parts = speedParts(display)
  const liveStatus = runState === 'starting' ? 'running' : runState

  return (
    <div
      id="pb-tools-speed-gauge"
      className={cn('pb-speed-gauge', live && 'is-live')}
      data-phase={phase}
      data-speed={display.toFixed(2)}
      data-status={liveStatus}
      role="img"
      aria-label={t('测速仪表：{value} {unit}，{label}', { value: parts.value, unit: parts.unit, label })}
    >
      <span className="pb-speed-gauge-aura" aria-hidden="true" />
      {live && (
        <>
          <span className="pb-speed-gauge-rings" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span className="pb-speed-gauge-orbit" aria-hidden="true">
            <i />
            <i />
            <b />
          </span>
        </>
      )}

      <svg className="pb-speed-gauge-svg" viewBox="0 0 300 300" aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id="pb-speed-gauge-arc" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" style={{ stopColor: 'var(--sp-accent)' }} />
            <stop offset="55%" style={{ stopColor: 'var(--sp-accent)' }} />
            <stop offset="100%" style={{ stopColor: 'var(--sp-accent-2)' }} />
          </linearGradient>
          <linearGradient id="pb-speed-gauge-inner" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" style={{ stopColor: 'var(--sp-accent-2)' }} />
            <stop offset="100%" style={{ stopColor: 'var(--sp-accent)' }} />
          </linearGradient>
          <radialGradient id="pb-speed-gauge-tipglow">
            <stop offset="0%" style={{ stopColor: 'var(--sp-accent-2)', stopOpacity: 0.85 }} />
            <stop offset="55%" style={{ stopColor: 'var(--sp-accent)', stopOpacity: 0.28 }} />
            <stop offset="100%" style={{ stopColor: 'var(--sp-accent)', stopOpacity: 0 }} />
          </radialGradient>
        </defs>

        {/* minor + major tick marks */}
        {GAUGE_MINOR_TICKS.map((fractionValue, index) => {
          const a = polar(GAUGE_R + 11, GAUGE_START + fractionValue * GAUGE_SWEEP)
          const b = polar(GAUGE_R + 15, GAUGE_START + fractionValue * GAUGE_SWEEP)
          return (
            <line
              key={`minor-${index}`}
              className="pb-speed-gauge-minor"
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
            />
          )
        })}
        {GAUGE_TICKS.map((tick) => {
          const tickAngle = GAUGE_START + tick.frac * GAUGE_SWEEP
          const a = polar(GAUGE_R + 9, tickAngle)
          const b = polar(GAUGE_R + 17, tickAngle)
          const labelPos = polar(GAUGE_R + 28, tickAngle)
          return (
            <g key={`tick-${tick.value}`}>
              <line
                className="pb-speed-gauge-tick"
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                style={{ opacity: tick.frac <= fraction + 0.0001 ? 0.9 : 0.42 }}
              />
              <text
                className="pb-speed-gauge-ticklabel"
                x={labelPos.x}
                y={labelPos.y}
                textAnchor="middle"
                dominantBaseline="middle"
              >
                {tick.label}
              </text>
            </g>
          )
        })}

        {/* track + progress arcs */}
        <path className="pb-speed-gauge-track" d={arcPath(GAUGE_R)} />
        <path
          className="pb-speed-gauge-arc"
          d={arcPath(GAUGE_R)}
          pathLength={100}
          strokeDasharray="100 100"
          strokeDashoffset={100 - fraction * 100}
          stroke="url(#pb-speed-gauge-arc)"
        />
        <path
          className="pb-speed-gauge-inner"
          d={arcPath(GAUGE_R - 22)}
          pathLength={100}
          strokeDasharray="100 100"
          strokeDashoffset={100 - fraction * 100}
          stroke="url(#pb-speed-gauge-inner)"
        />

        {/* glowing endpoint + radial pointer */}
        <g className="pb-speed-gauge-tip-group" style={{ opacity: display > 0.04 ? 1 : 0 }}>
          <line
            className="pb-speed-gauge-pointer"
            x1={innerTip.x}
            y1={innerTip.y}
            x2={tip.x}
            y2={tip.y}
          />
          <circle className="pb-speed-gauge-tip-glow" cx={tip.x} cy={tip.y} r={17} fill="url(#pb-speed-gauge-tipglow)" />
          <circle className="pb-speed-gauge-tip-core" cx={tip.x} cy={tip.y} r={4} />
          <circle className="pb-speed-gauge-tip-inner" cx={tip.x} cy={tip.y} r={1.5} />
        </g>

        {/* center hub */}
        <circle className="pb-speed-gauge-hub" cx={GAUGE_CX} cy={GAUGE_CY} r={29} />
        <circle className="pb-speed-gauge-hub-dot" cx={GAUGE_CX} cy={GAUGE_CY} r={2} />
      </svg>

      <div className="pb-speed-gauge-center">
        <span className="pb-speed-gauge-kicker">
          <i aria-hidden="true" />
          {t('实时速率')}
        </span>
        <div className="pb-speed-gauge-readout">
          <span className="pb-tools-speed-gauge-value">{parts.value}</span>
          <span className="pb-speed-gauge-unit">{parts.unit}</span>
        </div>
        <span className="pb-speed-gauge-mbs">≈ {mbytesText(display)}</span>
        <span className="pb-speed-gauge-phase" role="status" aria-live="polite">
          {label}
        </span>
      </div>
    </div>
  )
}

/* ───────────────────────────── phase stepper ───────────────────────────── */

function PhaseStepper({
  phase,
  runState,
  progress,
}: {
  phase: ToolsSpeedTestPhase
  runState: RunState
  progress: number
}) {
  const { t } = useI18n('tools-speedtest')
  const activeIndex = PHASE_INDEX[phase] ?? -1
  const pct = clamp(progress, 0, 100)

  return (
    <ol className="pb-speed-steps" aria-label={t('测速阶段')}>
      {PHASE_STEPS.map((step, index) => {
        let state: 'done' | 'active' | 'pending' | 'stopped' | 'failed' = 'pending'
        if (runState === 'complete') state = 'done'
        else if (index < activeIndex) state = 'done'
        else if (index === activeIndex) {
          state = runState === 'cancelled' ? 'stopped' : runState === 'error' ? 'failed' : 'active'
        }
        const stepProgress = state === 'done' ? 100 : state === 'active' || state === 'stopped' || state === 'failed' ? pct : 0
        return (
          <li
            key={step.id}
            className={cn('pb-speed-step', `is-${state}`)}
            aria-current={state === 'active' ? 'step' : undefined}
            data-step={step.id}
            data-state={state}
          >
            <span className="pb-speed-step-icon" aria-hidden="true">
              {state === 'active' ? (
                <span className="pb-speed-step-spinner" />
              ) : state === 'done' ? (
                <Icon name="circle-check" size={14} />
              ) : state === 'failed' ? (
                <Icon name="x" size={14} />
              ) : state === 'stopped' ? (
                <Icon name="square" size={12} />
              ) : (
                <Icon name={step.icon} size={14} />
              )}
            </span>
            <span className="pb-speed-step-body">
              <span className="pb-speed-step-line">
                <span className="pb-speed-step-title">{t(step.label)}</span>
                <span className="pb-speed-step-pct">{Math.round(stepProgress)}%</span>
              </span>
              <span className="pb-speed-step-bar" aria-hidden="true">
                <i style={{ width: `${clamp(stepProgress, 0, 100)}%` }} />
              </span>
            </span>
          </li>
        )
      })}
    </ol>
  )
}

/* ───────────────────────────── speed chart ───────────────────────────── */

function ChartEmpty({ runState, phase }: { runState: RunState; phase: ToolsSpeedTestPhase }) {
  const { t } = useI18n('tools-speedtest')
  let title = '速度曲线待命中'
  let hint = '点击「开始测速」，下载 / 上传的实时采样会在这里逐点绘制。'
  let tone = 'idle'
  if (runState === 'starting' || (runState === 'running' && phase === 'ping')) {
    title = '正在测量延迟…'
    hint = '延迟测量完成后，将开始下载采样并绘制速度曲线。'
    tone = 'live'
  } else if (runState === 'running') {
    title = '等待首个采样点…'
    hint = '下载采样约每 200 ms 到达一个点，曲线会实时生长。'
    tone = 'live'
  } else if (runState === 'cancelled') {
    title = '测速已停止'
    hint = '重新开始后会生成新的采样曲线，本次结果不会写入历史。'
    tone = 'stopped'
  } else if (runState === 'error') {
    title = '未能生成速度曲线'
    hint = '请查看上方错误信息，修正后重新测速。'
    tone = 'error'
  } else if (runState === 'complete') {
    title = '本次测速没有采样点'
    hint = '请查看测速结果与历史记录，或重新测速获取曲线。'
    tone = 'idle'
  }
  return (
    <div className={cn('pb-speed-chart-empty', `is-${tone}`)}>
      <span className="pb-speed-radar" aria-hidden="true">
        <i />
        <i />
        <i />
        <b />
      </span>
      <div>
        <strong>{t(title)}</strong>
        <small>{t(hint)}</small>
      </div>
    </div>
  )
}

function SpeedChart({
  samples,
  elapsedMs,
  phase,
  runState,
}: {
  samples: ToolsSpeedTestSample[]
  elapsedMs: number
  phase: ToolsSpeedTestPhase
  runState: RunState
}) {
  const { t } = useI18n('tools-speedtest')
  const wrapRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 620, h: CHART_HEIGHT })

  // The chart card is stretched to the height of the setup card. Measure BOTH axes so
  // the viewBox always matches the rendered pixel box (1:1 mapping — text, ticks and
  // curves never get stretched) and the chart fills whatever height the row provides.
  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const apply = () => {
      const nextW = Math.max(260, Math.round(el.clientWidth || 0))
      const nextH = Math.max(180, Math.round(el.clientHeight || 0))
      setSize((prev) => (prev.w === nextW && prev.h === nextH ? prev : { w: nextW, h: nextH }))
    }
    apply()
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(apply)
      observer.observe(el)
      return () => observer.disconnect()
    }
    window.addEventListener('resize', apply)
    return () => window.removeEventListener('resize', apply)
  }, [])

  const { left: padL, right: padR, top: padT, bottom: padB } = CHART_PAD
  const w = Math.max(260, size.w)
  const h = Math.max(180, size.h)
  const plotW = Math.max(60, w - padL - padR)
  const plotH = h - padT - padB

  const ordered = [...samples].sort((a, b) => num(a.t) - num(b.t))
  const download = ordered.filter((sample) => sample.phase === 'download')
  const upload = ordered.filter((sample) => sample.phase === 'upload')
  const latest = ordered.length ? ordered[ordered.length - 1] : null

  const rawMax = ordered.reduce((max, sample) => Math.max(max, num(sample.mbps)), 0)
  const yMax = Math.max(5, niceCeil(Math.max(rawMax * 1.14, 1)))
  const maxT = ordered.reduce((max, sample) => Math.max(max, num(sample.t)), 0)
  const minSpanSec = Math.max(3, Math.ceil(Math.max(maxT, num(elapsedMs)) / 100) / 10)
  const xMaxSec = niceCeil(minSpanSec)
  const xMax = xMaxSec * 1000

  const toX = (t: number) => padL + clamp(num(t) / xMax, 0, 1) * plotW
  const toY = (value: number) => padT + plotH - clamp(num(value) / yMax, 0, 1) * plotH
  const baseY = padT + plotH

  const toPoints = (list: ToolsSpeedTestSample[]) =>
    list.map((sample) => ({ x: toX(sample.t), y: toY(sample.mbps) }))

  const linePath = (points: Array<{ x: number; y: number }>): string => {
    if (!points.length) return ''
    if (points.length === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)} L ${(points[0].x + 0.4).toFixed(1)} ${points[0].y.toFixed(1)}`
    return points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
  }

  const areaPath = (points: Array<{ x: number; y: number }>): string => {
    if (!points.length) return ''
    const line = linePath(points)
    const first = points[0]
    const last = points[points.length - 1]
    return `${line} L ${last.x.toFixed(1)} ${baseY.toFixed(1)} L ${first.x.toFixed(1)} ${baseY.toFixed(1)} Z`
  }

  const dlPoints = toPoints(download)
  const ulPoints = toPoints(upload)
  const dlLast = dlPoints.length ? dlPoints[dlPoints.length - 1] : null
  const ulLast = ulPoints.length ? ulPoints[ulPoints.length - 1] : null
  const live = runState === 'starting' || runState === 'running'
  const hasSamples = ordered.length > 0

  return (
    <div
      ref={wrapRef}
      id="pb-tools-speed-chart"
      className={cn('pb-speed-chart-canvas', live && 'is-live')}
      data-points={samples.length}
      data-download-points={download.length}
      data-upload-points={upload.length}
      data-phase={phase}
    >
      <svg
        className="pb-speed-chart-svg"
        viewBox={`0 0 ${w} ${h}`}
        width={w}
        height={h}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={t('实时速度曲线：下载 {dl} 个采样点，上传 {ul} 个采样点', {
          dl: download.length,
          ul: upload.length,
        })}
      >
        <defs>
          <linearGradient id="pb-speed-chart-dl-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" style={{ stopColor: 'var(--sp-dl)', stopOpacity: 0.34 }} />
            <stop offset="100%" style={{ stopColor: 'var(--sp-dl)', stopOpacity: 0 }} />
          </linearGradient>
          <linearGradient id="pb-speed-chart-ul-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" style={{ stopColor: 'var(--sp-ul)', stopOpacity: 0.3 }} />
            <stop offset="100%" style={{ stopColor: 'var(--sp-ul)', stopOpacity: 0 }} />
          </linearGradient>
        </defs>

        {/* horizontal grid + y labels */}
        {CHART_Y_FRACTIONS.map((frac) => {
          const value = yMax * frac
          const y = toY(value)
          return (
            <g key={`gy-${frac}`}>
              <line
                className={cn('pb-speed-chart-grid', frac === 0 && 'is-base')}
                x1={padL}
                y1={y}
                x2={padL + plotW}
                y2={y}
                vectorEffect="non-scaling-stroke"
              />
              <text className="pb-speed-chart-axis" x={padL - 7} y={y + 3} textAnchor="end">
                {axisSpeedLabel(value)}
              </text>
            </g>
          )
        })}

        {/* vertical grid + x labels */}
        {CHART_X_FRACTIONS.map((frac) => {
          const x = padL + plotW * frac
          return (
            <g key={`gx-${frac}`}>
              <line
                className="pb-speed-chart-grid is-vertical"
                x1={x}
                y1={padT}
                x2={x}
                y2={baseY}
                vectorEffect="non-scaling-stroke"
              />
              <text
                className="pb-speed-chart-axis"
                x={x}
                y={h - 6}
                textAnchor={frac === 0 ? 'start' : frac === 1 ? 'end' : 'middle'}
              >
                {trimNum(xMaxSec * frac, 1)}s
              </text>
            </g>
          )
        })}
        <text className="pb-speed-chart-unit" x={padL + plotW} y={padT - 9} textAnchor="end">
          Mbps
        </text>

        {/* series areas */}
        {ulPoints.length > 0 && (
          <path
            className="pb-speed-chart-area is-upload"
            d={areaPath(ulPoints)}
            fill="url(#pb-speed-chart-ul-fill)"
          />
        )}
        {dlPoints.length > 0 && (
          <path
            className="pb-speed-chart-area is-download"
            d={areaPath(dlPoints)}
            fill="url(#pb-speed-chart-dl-fill)"
          />
        )}

        {/* latest-sample cursor */}
        {latest && live && (
          <line
            className="pb-speed-chart-cursor"
            x1={toX(latest.t)}
            y1={padT}
            x2={toX(latest.t)}
            y2={baseY}
            vectorEffect="non-scaling-stroke"
          />
        )}

        {/* series strokes */}
        {ulPoints.length > 0 && (
          <path
            className="pb-speed-chart-line is-upload"
            d={linePath(ulPoints)}
            vectorEffect="non-scaling-stroke"
          />
        )}
        {dlPoints.length > 0 && (
          <path
            className="pb-speed-chart-line is-download"
            d={linePath(dlPoints)}
            vectorEffect="non-scaling-stroke"
          />
        )}

        {/* latest point pulses */}
        {dlLast && (
          <g className={cn('pb-speed-chart-point is-download', live && 'is-pulsing')}>
            <circle className="pb-speed-chart-halo" cx={dlLast.x} cy={dlLast.y} r={7} />
            <circle className="pb-speed-chart-dot" cx={dlLast.x} cy={dlLast.y} r={2.9} />
          </g>
        )}
        {ulLast && (
          <g className={cn('pb-speed-chart-point is-upload', live && 'is-pulsing')}>
            <circle className="pb-speed-chart-halo" cx={ulLast.x} cy={ulLast.y} r={7} />
            <circle className="pb-speed-chart-dot" cx={ulLast.x} cy={ulLast.y} r={2.9} />
          </g>
        )}
      </svg>

      {!hasSamples && <ChartEmpty runState={runState} phase={phase} />}
    </div>
  )
}

/* ───────────────────────────── final result ───────────────────────────── */

function ResultCard({ result, elapsedMs }: { result: ToolsSpeedTestResult; elapsedMs: number | null | undefined }) {
  const { t } = useI18n('tools-speedtest')
  const download = Math.max(0, num(result.download_mbps))
  const upload = Math.max(0, num(result.upload_mbps))
  const dlParts = speedParts(download)
  const ulParts = speedParts(upload)
  const mode = result.mode === 'proxy' ? 'proxy' : 'direct'
  const serverText = result.server
    ? `${result.server}${result.server_location ? ` · ${result.server_location}` : ''}`
    : t('自动选择')
  const totalBytes = Math.max(0, num(result.download_bytes)) + Math.max(0, num(result.upload_bytes))
  const elapsedText = elapsedMs !== null && elapsedMs !== undefined && Number.isFinite(Number(elapsedMs)) ? formatElapsed(elapsedMs) : '—'

  return (
    <section
      key={result.id}
      id="pb-tools-speed-result"
      className="pb-card pb-speed-result"
      data-speed-result="complete"
      data-mode={mode}
      data-source={result.source}
      data-download-mbps={trimNum(download)}
      data-upload-mbps={trimNum(upload)}
      data-ping-ms={trimNum(num(result.ping))}
      data-jitter-ms={trimNum(num(result.jitter))}
      data-overall-progress="100"
      aria-live="polite"
      aria-labelledby="pb-speed-result-title"
    >
      <span className="pb-speed-result-glow" aria-hidden="true" />
      <div className="pb-speed-result-head">
        <div className="pb-speed-result-title">
          <span className="pb-speed-result-icon" aria-hidden="true">
            <Icon name="circle-check" size={19} />
          </span>
          <div className="pb-speed-result-title-copy">
            <span className="pb-speed-result-kicker">SPEEDTEST REPORT</span>
            <h3 id="pb-speed-result-title">{t('测速完成')}</h3>
            <p>
              {sourceLabel(result.source, result.source_name)} · {modeLabel(mode)} · {formatStamp(result.timestamp)}
            </p>
          </div>
        </div>
        <div className="pb-speed-result-head-side">
          <Badge tone="good" dot>
            {t('完成')}
          </Badge>
          <span className="pb-speed-result-stamp">
            <Icon name="shield-check" size={12} /> {t('已保存至本机')}
          </span>
        </div>
      </div>

      <div className="pb-speed-result-body">
        <div className="pb-speed-result-hero">
          <div className="pb-speed-result-speed is-download">
            <span className="pb-speed-result-speed-label">
              <span className="pb-speed-result-speed-ico" aria-hidden="true">
                <Icon name="download" size={14} />
              </span>
              {t('下载')}
              <em>DOWNLOAD</em>
            </span>
            <div className="pb-speed-result-speed-value">
              <AnimatedNumber
                value={dlParts.unit === 'Gbps' ? download / 1000 : download}
                startFromZero
                duration={720}
                format={(n) => n.toFixed(2)}
              />
              <em>{dlParts.unit}</em>
            </div>
            <div className="pb-speed-result-speed-foot">
              <span className="pb-speed-result-speed-mbs">≈ {mbytesText(download)}</span>
              <span className="pb-speed-result-peak">
                {t('峰值 {speed}', { speed: speedStat(result.peak_download_mbps) })}
              </span>
            </div>
          </div>
          <div className="pb-speed-result-speed is-upload">
            <span className="pb-speed-result-speed-label">
              <span className="pb-speed-result-speed-ico" aria-hidden="true">
                <Icon name="upload" size={14} />
              </span>
              {t('上传')}
              <em>UPLOAD</em>
            </span>
            <div className="pb-speed-result-speed-value">
              <AnimatedNumber
                value={ulParts.unit === 'Gbps' ? upload / 1000 : upload}
                startFromZero
                duration={720}
                format={(n) => n.toFixed(2)}
              />
              <em>{ulParts.unit}</em>
            </div>
            <div className="pb-speed-result-speed-foot">
              <span className="pb-speed-result-speed-mbs">≈ {mbytesText(upload)}</span>
              <span className="pb-speed-result-peak">
                {t('峰值 {speed}', { speed: speedStat(result.peak_upload_mbps) })}
              </span>
            </div>
          </div>
        </div>

        <div className="pb-speed-result-side">
          <div className="pb-speed-result-metrics">
            <div className="pb-speed-result-metric">
              <small>
                <Icon name="clock" size={11} /> {t('延迟')}
              </small>
              <strong>
                <AnimatedNumber value={num(result.ping)} startFromZero duration={620} format={(n) => n.toFixed(1)} />
                <em>ms</em>
              </strong>
            </div>
            <div className="pb-speed-result-metric">
              <small>
                <Icon name="activity" size={11} /> {t('抖动')}
              </small>
              <strong>
                <AnimatedNumber value={num(result.jitter)} startFromZero duration={620} format={(n) => n.toFixed(1)} />
                <em>ms</em>
              </strong>
            </div>
            <div className="pb-speed-result-metric is-download">
              <small>
                <Icon name="zap" size={11} /> {t('峰值下载')}
              </small>
              <strong>
                <AnimatedNumber value={num(result.peak_download_mbps)} startFromZero duration={620} format={(n) => n.toFixed(1)} />
                <em>Mbps</em>
              </strong>
            </div>
            <div className="pb-speed-result-metric is-upload">
              <small>
                <Icon name="zap" size={11} /> {t('峰值上传')}
              </small>
              <strong>
                <AnimatedNumber value={num(result.peak_upload_mbps)} startFromZero duration={620} format={(n) => n.toFixed(1)} />
                <em>Mbps</em>
              </strong>
            </div>
          </div>
        </div>

        <dl className="pb-speed-result-meta">
            <div className="is-wide">
              <dt>
                <Icon name="server" size={12} /> {t('服务器')}
              </dt>
              <dd>{serverText}</dd>
            </div>
            <div className="is-wide">
              <dt>
                <Icon name="activity" size={12} /> {t('流量')}
              </dt>
              <dd>
                ↓ {formatDataSize(result.download_bytes)} · ↑ {formatDataSize(result.upload_bytes)}
                <span className="pb-speed-result-meta-sub">
                  {t('共 {size}', { size: formatDataSize(totalBytes) })}
                </span>
              </dd>
            </div>
            <div>
              <dt>
                <Icon name="clock" size={12} /> {t('耗时')}
              </dt>
              <dd>{elapsedText}</dd>
            </div>
            <div>
              <dt>
                <Icon name="zap" size={12} /> {t('线程')}
              </dt>
              <dd>{threadsText(result)}</dd>
            </div>
            <div>
              <dt>
                <Icon name="clock" size={12} /> {t('时长')}
              </dt>
              <dd>{t('{n} 秒 / 阶段', { n: num(result.duration_sec) })}</dd>
            </div>
            <div>
              <dt>
                <Icon name="globe" size={12} /> {t('测速源')}
              </dt>
              <dd>{sourceLabel(result.source, result.source_name)}</dd>
            </div>
            <div>
              <dt>
                <Icon name="route" size={12} /> {t('模式')}
              </dt>
              <dd>{modeLabel(mode)}</dd>
            </div>
            <div>
              <dt>
                <Icon name="clock" size={12} /> {t('时间')}
              </dt>
              <dd>{formatStamp(result.timestamp)}</dd>
            </div>
        </dl>
      </div>

      <div className="pb-speed-result-foot">
        <Icon name="shield-check" size={13} /> {t('结果已保存在本机历史记录中')}
      </div>
    </section>
  )
}

/* ───────────────────────────── history item ───────────────────────────── */

function HistoryItem({
  item,
  highlighted,
  deleting,
  onDelete,
}: {
  item: ToolsSpeedTestResult
  highlighted: boolean
  deleting: boolean
  onDelete: (id: string) => void
}) {
  const { t } = useI18n('tools-speedtest')
  const dlParts = speedParts(item.download_mbps)
  const ulParts = speedParts(item.upload_mbps)
  const source = item.source
  const mode = item.mode === 'proxy' ? 'proxy' : 'direct'
  const serverText = item.server
    ? `${item.server}${item.server_location ? ` · ${item.server_location}` : ''}`
    : t('自动选择')
  return (
    <article
      className={cn('pb-tools-speed-history-item pb-speed-history-item', highlighted && 'is-new', deleting && 'is-deleting')}
      data-history-id={item.id}
      data-source={item.source}
      data-mode={mode}
      data-download-mbps={trimNum(item.download_mbps)}
      data-upload-mbps={trimNum(item.upload_mbps)}
    >
      <div className="pb-speed-history-top">
        <div className="pb-speed-history-badges">
          <span className={cn('pb-speed-source-badge', `is-${source}`)}>
            <Icon name={sourceIcon(source)} size={12} />
            {sourceLabel(source, item.source_name)}
          </span>
          <span className={cn('pb-speed-mode-badge', `is-${mode}`)}>
            <Icon name={mode === 'proxy' ? 'route' : 'zap'} size={11} />
            {modeLabel(mode)}
          </span>
          {highlighted && <span className="pb-speed-new-badge">{t('最新')}</span>}
        </div>
        <div className="pb-speed-history-top-right">
          <span className="pb-speed-history-time">
            <Icon name="clock" size={11} /> {formatStamp(item.timestamp)}
          </span>
          <button
            type="button"
            className="pb-speed-history-del"
            aria-label={t('删除测速记录 {id}', { id: item.id })}
            title={t('删除这条测速记录')}
            disabled={deleting}
            onClick={() => onDelete(item.id)}
          >
            {deleting ? <ToolsSpinner small /> : <Icon name="trash-2" size={14} />}
          </button>
        </div>
      </div>

      <div className="pb-speed-history-main">
        <div className="pb-speed-history-speed is-download">
          <small>
            <span className="pb-speed-history-speed-ico is-download" aria-hidden="true">
              <Icon name="download" size={11} />
            </span>
            {t('下载')}
          </small>
          <strong>
            {dlParts.value}
            <em>{dlParts.unit}</em>
          </strong>
          <span>≈ {mbytesText(item.download_mbps)}</span>
        </div>
        <span className="pb-speed-history-divider" aria-hidden="true" />
        <div className="pb-speed-history-speed is-upload">
          <small>
            <span className="pb-speed-history-speed-ico is-upload" aria-hidden="true">
              <Icon name="upload" size={11} />
            </span>
            {t('上传')}
          </small>
          <strong>
            {ulParts.value}
            <em>{ulParts.unit}</em>
          </strong>
          <span>≈ {mbytesText(item.upload_mbps)}</span>
        </div>
      </div>

      <div className="pb-speed-history-meta">
        <span>
          <Icon name="activity" size={11} />{' '}
          {t('延迟 {ping} · 抖动 {jitter}', {
            ping: formatMs(item.ping, 1),
            jitter: formatMs(item.jitter, 1),
          })}
        </span>
        <span className="is-threads">
          <Icon name="zap" size={11} /> {threadsText(item)} ·{' '}
          {t('{n} 秒 / 阶段', { n: num(item.duration_sec) })}
        </span>
        <span className="is-server">
          <Icon name="server" size={11} /> {serverText}
        </span>
      </div>
    </article>
  )
}

/* ───────────────────────────── main tab ───────────────────────────── */

export function SpeedTestTab({
  isConnected,
  directMode = false,
}: {
  meta?: ToolsMeta
  isConnected: boolean
  directMode?: boolean
}) {
  const { t } = useI18n('tools-speedtest')
  /* options + setup */
  const [options, setOptions] = useState<ToolsSpeedTestOptions | null>(null)
  const [optionsLoading, setOptionsLoading] = useState(true)
  const [optionsError, setOptionsError] = useState<string | null>(null)
  const [mode, setMode] = useState<ToolsSpeedTestMode>(() => (isConnected && !directMode ? 'proxy' : 'direct'))
  const [source, setSource] = useState<ToolsSpeedTestSourceId | null>(null)
  const [threads, setThreads] = useState(0)
  const [duration, setDuration] = useState(0)
  const [serverHost, setServerHost] = useState('')
  const [servers, setServers] = useState<ToolsSpeedTestServers | null>(null)
  const [serversLoading, setServersLoading] = useState(false)
  const [serversError, setServersError] = useState<string | null>(null)

  /* run state */
  const [runState, setRunState] = useState<RunState>('idle')
  const [job, setJob] = useState<ToolsSpeedTestJob | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [stopping, setStopping] = useState(false)
  const [lastPhase, setLastPhase] = useState<ToolsSpeedTestPhase>('idle')

  /* history */
  const [history, setHistory] = useState<ToolsSpeedTestResult[]>([])
  const [historyLoading, setHistoryLoading] = useState(true)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [historyActionError, setHistoryActionError] = useState<string | null>(null)
  const [highlightId, setHighlightId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [clearOpen, setClearOpen] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [clearError, setClearError] = useState<string | null>(null)

  /* refs */
  const mountedRef = useRef(true)
  const genRef = useRef(0)
  const pollTimerRef = useRef<number | null>(null)
  const activeTestIdRef = useRef<string | null>(null)
  const stopRequestedRef = useRef(false)
  const runStateRef = useRef<RunState>('idle')
  const lastPhaseRef = useRef<ToolsSpeedTestPhase>('idle')
  const modeTouchedRef = useRef(false)
  const historyLimitRef = useRef(20)
  const historyReqRef = useRef(0)
  const serverReqRef = useRef(0)
  const highlightTimerRef = useRef<number | null>(null)

  const setRun = useCallback((next: RunState) => {
    runStateRef.current = next
    setRunState(next)
  }, [])

  const clearPollTimer = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current)
      pollTimerRef.current = null
    }
  }, [])

  /* ── options loading ─────────────────────────────────────────── */

  const loadOptions = useCallback(async () => {
    setOptionsLoading(true)
    setOptionsError(null)
    try {
      const data = await api.toolsSpeedOptions()
      if (!mountedRef.current) return
      if (!data || !Array.isArray(data.sources)) {
        throw new Error(translate('tools-speedtest', '测速配置格式无效'))
      }
      setOptions({
        ...data,
        thread_options: Array.isArray(data.thread_options) ? data.thread_options : [10, 50, 100, 200],
        duration_options: Array.isArray(data.duration_options) && data.duration_options.length ? data.duration_options : [5, 10, 15],
        default_duration: Number(data.default_duration) || 10,
        history_limit: Number(data.history_limit) || 20,
      })
    } catch (err) {
      if (!mountedRef.current) return
      setOptionsError(errorText(err, translate('tools-speedtest', '加载测速配置失败，请稍后重试。')))
    } finally {
      if (mountedRef.current) setOptionsLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadOptions()
  }, [loadOptions])

  useEffect(() => {
    if (options) historyLimitRef.current = options.history_limit || 20
  }, [options])

  /* ── defaults from options / mode ────────────────────────────── */

  const applySourceChoice = useCallback(
    (id: ToolsSpeedTestSourceId, opts: ToolsSpeedTestOptions | null = options) => {
      setSource(id)
      setServerHost('')
      const next = opts?.sources.find((s) => s.id === id)
      if (next && opts && next.supports_threads) {
        setThreads(normalizeThreads(next.recommended_threads, opts.thread_options))
      }
      setError((prev) => (runStateRef.current === 'error' ? null : prev))
    },
    [options],
  )

  useEffect(() => {
    if (!options || options.sources.length === 0) return
    if (!source || !options.sources.some((s) => s.id === source)) {
      const nextId = pickSourceId(options, options.default_source, mode)
      setSource(nextId)
      setServerHost('')
      const next = options.sources.find((s) => s.id === nextId)
      if (next) setThreads(normalizeThreads(next.recommended_threads, options.thread_options))
    }
    if (!duration || !options.duration_options.includes(duration)) {
      const nextDuration = options.duration_options.includes(options.default_duration)
        ? options.default_duration
        : options.duration_options[0] ?? 10
      setDuration(nextDuration)
    }
    const current = options.sources.find((s) => s.id === source)
    if (current && current.supports_threads && !options.thread_options.includes(threads)) {
      setThreads(normalizeThreads(current.recommended_threads, options.thread_options))
    }
  }, [options, source, mode, duration, threads])

  // Follow connection changes until the user touches mode / starts a test.
  useEffect(() => {
    const state = runStateRef.current
    if (state === 'starting' || state === 'running') return
    if (directMode) {
      setMode('direct')
      return
    }
    if (modeTouchedRef.current) return
    setMode(isConnected ? 'proxy' : 'direct')
  }, [directMode, isConnected])

  // Direct mode can never use Fast.com — auto-fall back to Cloudflare.
  useEffect(() => {
    if (!options || !source) return
    const state = runStateRef.current
    if (state === 'starting' || state === 'running' || stopping) return
    const current = options.sources.find((s) => s.id === source)
    if (mode === 'direct' && current && !current.direct_supported) {
      const fallback =
        options.sources.find((s) => s.id === 'cloudflare' && s.direct_supported) ??
        options.sources.find((s) => s.direct_supported)
      if (fallback) applySourceChoice(fallback.id)
    }
  }, [mode, options, source, stopping, applySourceChoice])

  /* ── Ookla servers ───────────────────────────────────────────── */

  const loadServers = useCallback(async (targetMode: ToolsSpeedTestMode, force: boolean, clear = false) => {
    const req = ++serverReqRef.current
    if (clear) {
      setServers(null)
      setServerHost('')
    }
    setServersLoading(true)
    setServersError(null)
    try {
      const data = await api.toolsSpeedServers(targetMode, force)
      if (!mountedRef.current || req !== serverReqRef.current) return
      const list = data && Array.isArray(data.servers) ? data.servers : []
      setServers({ ...data, mode: data.mode || targetMode, servers: list })
      setServerHost((prev) => (prev && list.some((s) => s.host === prev) ? prev : ''))
    } catch (err) {
      if (!mountedRef.current || req !== serverReqRef.current) return
      setServersError(
        errorText(err, translate('tools-speedtest', '无法加载 Ookla 服务器列表，请稍后重试。')),
      )
    } finally {
      if (mountedRef.current && req === serverReqRef.current) setServersLoading(false)
    }
  }, [])

  useEffect(() => {
    if (source !== 'ookla') {
      serverReqRef.current += 1
      setServers(null)
      setServersError(null)
      setServersLoading(false)
      setServerHost('')
      return
    }
    void loadServers(mode, false, true)
    return () => {
      serverReqRef.current += 1
    }
  }, [source, mode, loadServers])

  /* ── history ─────────────────────────────────────────────────── */

  const loadHistory = useCallback(async (kind: 'initial' | 'background' = 'initial', keep?: ToolsSpeedTestResult | null) => {
    const req = ++historyReqRef.current
    if (kind === 'initial') {
      setHistoryLoading(true)
      setHistoryError(null)
    }
    try {
      const data = await api.toolsSpeedHistory()
      if (!mountedRef.current || req !== historyReqRef.current) return
      let items = Array.isArray(data?.items) ? data.items.filter(Boolean) : []
      if (keep && !items.some((item) => item.id === keep.id)) items = [keep, ...items]
      setHistory(items.slice(0, historyLimitRef.current || 20))
      setHistoryError(null)
    } catch (err) {
      if (!mountedRef.current || req !== historyReqRef.current) return
      setHistoryError(errorText(err, translate('tools-speedtest', '加载历史记录失败，请稍后重试。')))
    } finally {
      if (mountedRef.current && req === historyReqRef.current) setHistoryLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadHistory('initial')
  }, [loadHistory])

  /* ── job helpers ─────────────────────────────────────────────── */

  const applyJob = useCallback((next: ToolsSpeedTestJob) => {
    setJob(next)
    if (next.phase === 'ping' || next.phase === 'download' || next.phase === 'upload' || next.phase === 'complete') {
      lastPhaseRef.current = next.phase
      setLastPhase(next.phase)
    }
  }, [])

  const finishJob = useCallback(
    (next: ToolsSpeedTestJob) => {
      clearPollTimer()
      activeTestIdRef.current = null
      stopRequestedRef.current = false
      setStopping(false)
      setJob(next)
      setRun('complete')
      setError(null)
      lastPhaseRef.current = 'complete'
      setLastPhase('complete')
      const result = next.result ?? synthesizeResult(next)
      setHistory((prev) => [result, ...prev.filter((item) => item.id !== result.id)].slice(0, historyLimitRef.current || 20))
      setHighlightId(result.id)
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current)
      highlightTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) highlightTimerRef.current = null
      }, 6000)
      void loadHistory('background', next.result ?? result)
    },
    [clearPollTimer, loadHistory, setRun],
  )

  const failJob = useCallback(
    (next: ToolsSpeedTestJob | null, message?: string) => {
      clearPollTimer()
      activeTestIdRef.current = null
      stopRequestedRef.current = false
      setStopping(false)
      if (next) setJob(next)
      setRun('error')
      setError(
        localizeBackendText(
          message || next?.error || translate('tools-speedtest', '测速失败，请稍后重试。'),
        ),
      )
      void loadHistory('background')
    },
    [clearPollTimer, loadHistory, setRun],
  )

  const cancelJob = useCallback(
    (next: ToolsSpeedTestJob | null) => {
      clearPollTimer()
      activeTestIdRef.current = null
      stopRequestedRef.current = false
      setStopping(false)
      if (next) setJob(next)
      setError(null)
      setRun('cancelled')
      void loadHistory('background')
    },
    [clearPollTimer, loadHistory, setRun],
  )

  const doStop = useCallback(
    async (testId: string) => {
      const gen = ++genRef.current
      clearPollTimer()
      setStopping(true)
      stopRequestedRef.current = true
      try {
        const next = await api.toolsSpeedStop(testId || undefined)
        if (!mountedRef.current || gen !== genRef.current) return
        activeTestIdRef.current = null
        if (next && next.status === 'complete') {
          finishJob(next)
          return
        }
        if (next && next.status === 'error') {
          failJob(next, next.error || translate('tools-speedtest', '测速失败，请稍后重试。'))
          return
        }
        cancelJob(next)
      } catch (err) {
        if (!mountedRef.current || gen !== genRef.current) return
        activeTestIdRef.current = null
        stopRequestedRef.current = false
        setStopping(false)
        setRun('error')
        setError(errorText(err, translate('tools-speedtest', '停止测速失败，请稍后重试。')))
        void loadHistory('background')
      }
    },
    [cancelJob, clearPollTimer, failJob, finishJob, loadHistory, setRun],
  )

  /* ── polling ─────────────────────────────────────────────────── */

  const schedulePoll = useCallback(
    (testId: string, gen: number) => {
      clearPollTimer()
      pollTimerRef.current = window.setTimeout(() => {
        pollTimerRef.current = null
        void (async () => {
          if (!mountedRef.current || gen !== genRef.current) return
          try {
            const next = await api.toolsSpeedStatus(testId || undefined)
            if (!mountedRef.current || gen !== genRef.current) return
            applyJob(next)
            if (next.status === 'running') {
              setRun('running')
              schedulePoll(testId, gen)
              return
            }
            if (next.status === 'complete') {
              finishJob(next)
              return
            }
            if (next.status === 'error') {
              failJob(next, next.error || translate('tools-speedtest', '测速失败，请稍后重试。'))
              return
            }
            if (next.status === 'cancelled') {
              cancelJob(next)
              return
            }
            // idle / unknown — end the run without crashing
            clearPollTimer()
            activeTestIdRef.current = null
            setStopping(false)
            stopRequestedRef.current = false
            setRun('cancelled')
          } catch (err) {
            if (!mountedRef.current || gen !== genRef.current) return
            clearPollTimer()
            activeTestIdRef.current = null
            setStopping(false)
            stopRequestedRef.current = false
            setRun('error')
            const status = (err as { status?: number } | null)?.status
            if (status === 404) {
              setError(
                translate(
                  'tools-speedtest',
                  '测速任务已结束或不存在（404），请查看历史记录或重新测速。',
                ),
              )
            } else {
              setError(errorText(err, translate('tools-speedtest', '获取测速进度失败，请稍后重试。')))
            }
          }
        })()
      }, POLL_INTERVAL)
    },
    [applyJob, cancelJob, clearPollTimer, failJob, finishJob, setRun],
  )

  /* ── start / stop / reset ────────────────────────────────────── */

  const startDisabled =
    optionsLoading || !options || !source || !duration || !!optionsError || runState === 'starting' || runState === 'running' || stopping
  const stopDisabled = !(runState === 'starting' || runState === 'running') || stopping
  const resetDisabled = runState === 'starting' || runState === 'running' || stopping
  const controlsDisabled = runState === 'starting' || runState === 'running' || stopping || optionsLoading

  const startTest = async () => {
    if (runStateRef.current === 'starting' || runStateRef.current === 'running' || stopping) return
    if (!options || !source || !duration) return
    const src = options.sources.find((s) => s.id === source)
    if (!src) return
    if (src.supports_threads && !threads) return
    modeTouchedRef.current = true
    const gen = ++genRef.current
    clearPollTimer()
    activeTestIdRef.current = null
    stopRequestedRef.current = false
    setStopping(false)
    setError(null)
    setJob(null)
    setHighlightId(null)
    setLastPhase('ping')
    lastPhaseRef.current = 'ping'
    setRun('starting')

    const input = {
      mode,
      source,
      threads: src.supports_threads ? threads : src.recommended_threads || 4,
      duration,
      ...(source === 'ookla' ? { server_host: serverHost || '' } : {}),
    }

    try {
      const next = await api.toolsSpeedStart(input)
      if (!mountedRef.current || gen !== genRef.current) return
      activeTestIdRef.current = next.test_id ?? ''
      applyJob(next)
      if (next.status === 'complete') {
        finishJob(next)
        return
      }
      if (next.status === 'error') {
        failJob(next, next.error || translate('tools-speedtest', '测速失败，请稍后重试。'))
        return
      }
      if (next.status === 'cancelled') {
        cancelJob(next)
        return
      }
      if (next.status === 'idle') {
        setRun('idle')
        return
      }
      setRun('running')
      if (stopRequestedRef.current) {
        void doStop(next.test_id ?? '')
        return
      }
      schedulePoll(next.test_id ?? '', gen)
    } catch (err) {
      if (!mountedRef.current || gen !== genRef.current) return
      activeTestIdRef.current = null
      stopRequestedRef.current = false
      setStopping(false)
      setJob(null)
      setRun('error')
      setError(errorText(err, translate('tools-speedtest', '启动测速失败，请稍后重试。')))
    }
  }

  const stopTest = () => {
    if (runStateRef.current !== 'starting' && runStateRef.current !== 'running') return
    if (stopping) return
    stopRequestedRef.current = true
    setStopping(true)
    if (activeTestIdRef.current !== null) {
      void doStop(activeTestIdRef.current)
    }
  }

  const resetTest = () => {
    if (runStateRef.current === 'starting' || runStateRef.current === 'running' || stopping) return
    genRef.current += 1
    clearPollTimer()
    activeTestIdRef.current = null
    stopRequestedRef.current = false
    setStopping(false)
    setJob(null)
    setError(null)
    setHighlightId(null)
    lastPhaseRef.current = 'idle'
    setLastPhase('idle')
    setRun('idle')
  }

  const chooseMode = (next: ToolsSpeedTestMode) => {
    if (runStateRef.current === 'starting' || runStateRef.current === 'running' || stopping) return
    if (directMode && next === 'proxy') return
    modeTouchedRef.current = true
    setMode(next)
    setError(null)
    if (next === 'direct' && options && source) {
      const current = options.sources.find((s) => s.id === source)
      if (current && !current.direct_supported) {
        const fallback =
          options.sources.find((s) => s.id === 'cloudflare' && s.direct_supported) ??
          options.sources.find((s) => s.direct_supported)
        if (fallback) applySourceChoice(fallback.id)
      }
    }
    if (runStateRef.current === 'error') {
      setJob(null)
      setRun('idle')
    }
  }

  const chooseSource = (id: ToolsSpeedTestSourceId) => {
    if (runStateRef.current === 'starting' || runStateRef.current === 'running' || stopping) return
    const next = options?.sources.find((s) => s.id === id)
    if (!next) return
    if (mode === 'direct' && !next.direct_supported) return
    applySourceChoice(id)
    setError(null)
    if (runStateRef.current === 'error') {
      setJob(null)
      setRun('idle')
    }
  }

  /* ── history actions ─────────────────────────────────────────── */

  const deleteHistory = async (id: string) => {
    if (deletingId) return
    setDeletingId(id)
    setHistoryActionError(null)
    try {
      const data = await api.toolsSpeedDeleteHistory(id)
      if (!mountedRef.current) return
      historyReqRef.current += 1
      setHistory((prev) => (Array.isArray(data?.items) ? data.items : prev.filter((item) => item.id !== id)).slice(0, historyLimitRef.current || 20))
      setHighlightId((prev) => (prev === id ? null : prev))
    } catch (err) {
      if (mountedRef.current) {
        setHistoryActionError(
          errorText(err, translate('tools-speedtest', '删除测速记录失败，请稍后重试。')),
        )
      }
    } finally {
      if (mountedRef.current) setDeletingId(null)
    }
  }

  const openClearModal = () => {
    if (!history.length || clearing) return
    setHistoryActionError(null)
    setClearError(null)
    setClearOpen(true)
  }

  const closeClearModal = useCallback(() => {
    if (clearing) return
    setClearOpen(false)
    setClearError(null)
  }, [clearing])

  const confirmClear = async () => {
    if (clearing) return
    setClearing(true)
    setClearError(null)
    try {
      const data = await api.toolsSpeedClearHistory()
      if (!mountedRef.current) return
      historyReqRef.current += 1
      setHistory(Array.isArray(data?.items) ? data.items : [])
      setHighlightId(null)
      setHistoryActionError(null)
      setClearOpen(false)
      setClearError(null)
    } catch (err) {
      if (mountedRef.current) {
        setClearError(errorText(err, translate('tools-speedtest', '清空历史记录失败，请稍后重试。')))
      }
    } finally {
      if (mountedRef.current) setClearing(false)
    }
  }

  /* ── adopt in-progress job on mount (once) ───────────────────── */

  useEffect(() => {
    let cancelled = false
    const adopt = async () => {
      try {
        const next = await api.toolsSpeedStatus()
        if (cancelled || !mountedRef.current) return
        if (runStateRef.current !== 'idle' || activeTestIdRef.current !== null) return
        if (!next || next.status !== 'running') return
        const gen = ++genRef.current
        modeTouchedRef.current = true
        setMode(next.mode === 'direct' ? 'direct' : 'proxy')
        if (next.source) setSource(next.source)
        if (Number(next.threads)) setThreads(Number(next.threads))
        if (Number(next.duration_sec)) setDuration(Number(next.duration_sec))
        setServerHost('')
        applyJob(next)
        setError(null)
        activeTestIdRef.current = next.test_id ?? ''
        setRun('running')
        schedulePoll(next.test_id ?? '', gen)
      } catch {
        // No in-progress job (404) or status unavailable — stay idle silently.
      }
    }
    void adopt()
    return () => {
      cancelled = true
    }
    // Intentionally mount-only: adopt a running job at most once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* ── unmount cleanup ─────────────────────────────────────────── */

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      genRef.current += 1
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current)
        pollTimerRef.current = null
      }
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current)
        highlightTimerRef.current = null
      }
    }
  }, [])

  /* ── derived render state ────────────────────────────────────── */

  const activeSource: ToolsSpeedTestSource | null = options?.sources.find((s) => s.id === source) ?? null
  const sources = options?.sources ?? []
  const threadOptions = options?.thread_options ?? []
  const durationOptions = options?.duration_options ?? []
  const serverList: ToolsOoklaServer[] = servers?.servers ?? []

  const effectivePhase: ToolsSpeedTestPhase =
    runState === 'starting'
      ? 'ping'
      : runState === 'error'
        ? 'error'
        : runState === 'cancelled'
          ? 'cancelled'
          : runState === 'complete'
            ? 'complete'
            : runState === 'idle'
              ? 'idle'
              : job && (job.phase === 'ping' || job.phase === 'download' || job.phase === 'upload')
                ? job.phase
                : 'ping'

  const phaseText = translate('tools-speedtest', PHASE_LABEL[effectivePhase] ?? '准备就绪')
  const stepperPhase: ToolsSpeedTestPhase =
    runState === 'cancelled' || runState === 'error' ? lastPhase : effectivePhase
  const liveStatus = runState === 'starting' ? 'running' : runState

  const completedResult: ToolsSpeedTestResult | null =
    runState === 'complete' && job ? job.result ?? synthesizeResult(job) : null

  const samples = job?.samples ?? EMPTY_SAMPLES
  const overallProgress = runState === 'complete' ? 100 : clamp(num(job?.overall_progress), 0, 100)
  const phaseProgress = runState === 'complete' ? 100 : clamp(num(job?.progress), 0, 100)
  const elapsedMs = num(job?.elapsed_ms)
  const liveCurrentMbps =
    runState === 'complete'
      ? num(completedResult?.download_mbps ?? job?.download_mbps)
      : runState === 'idle' || runState === 'starting'
        ? 0
        : num(job?.current_mbps)
  const gaugeTarget =
    runState === 'complete'
      ? num(completedResult?.download_mbps ?? job?.download_mbps)
      : runState === 'running' || runState === 'starting'
        ? num(job?.current_mbps)
        : runState === 'cancelled'
          ? num(job?.current_mbps)
          : 0

  const latency = job && job.latency_ms !== null && job.latency_ms !== undefined ? num(job.latency_ms) : null
  const jitter = job && job.jitter_ms !== null && job.jitter_ms !== undefined ? num(job.jitter_ms) : null
  const downloadLive = num(job?.download_mbps)
  const uploadLive = num(job?.upload_mbps)
  const peakDownloadLive = num(job?.peak_download_mbps)
  const elapsedSec = elapsedMs / 1000
  const busy = runState === 'starting' || runState === 'running' || stopping
  const showProxyHint = mode === 'proxy' && !isConnected

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void startTest()
  }

  const phaseTone = effectivePhase === 'complete' ? 'good' : effectivePhase === 'error' ? 'bad' : effectivePhase === 'cancelled' ? 'neutral' : effectivePhase === 'idle' ? 'neutral' : 'accent'
  const phaseBadgeText = translate(
    'tools-speedtest',
    effectivePhase === 'complete'
      ? '完成'
      : effectivePhase === 'error'
        ? '失败'
        : effectivePhase === 'cancelled'
          ? '已停止'
          : effectivePhase === 'idle'
            ? '就绪'
            : effectivePhase === 'ping'
              ? '延迟'
              : effectivePhase === 'download'
                ? '下载'
                : '上传',
  )

  /* ── hero / chart presentation helpers ───────────────────────── */

  const statusTitle = translate(
    'tools-speedtest',
    effectivePhase === 'idle'
      ? '准备就绪'
      : effectivePhase === 'ping'
        ? '正在测量延迟'
        : effectivePhase === 'download'
          ? '正在测试下载'
          : effectivePhase === 'upload'
            ? '正在测试上传'
            : effectivePhase === 'complete'
              ? '测速完成'
              : effectivePhase === 'error'
                ? '测速失败'
                : '测速已停止',
  )

  const statusDesc = translate(
    'tools-speedtest',
    effectivePhase === 'idle'
      ? '选择测速源与出口后开始。先测延迟与抖动，再依次采样下载与上传。'
      : effectivePhase === 'ping'
        ? '正在探测出口的延迟与抖动；完成后立即进入下载采样。'
        : effectivePhase === 'download'
          ? '多线程下载采样中，实时速率、仪表与曲线同步刷新。'
          : effectivePhase === 'upload'
            ? '下载采样已完成，正在测量上行带宽并绘制上传曲线。'
            : effectivePhase === 'complete'
              ? '延迟、下载与上传采样全部完成，成绩已整理到下方结果卡。'
              : effectivePhase === 'error'
                ? '本次测速未能完成，请查看下方提示，修正后重新开始。'
                : '本次测速已中止，不会写入历史记录；可调整设置后重新开始。',
  )

  const live = runState === 'starting' || runState === 'running'
  const downloadSamples = samples.filter((sample) => sample.phase === 'download')
  const uploadSamples = samples.filter((sample) => sample.phase === 'upload')
  const chartDownloadPeak = downloadSamples.reduce((peak, sample) => Math.max(peak, num(sample.mbps)), 0)
  const chartUploadPeak = uploadSamples.reduce((peak, sample) => Math.max(peak, num(sample.mbps)), 0)
  const chartDesc = translate(
    'tools-speedtest',
    live
      ? '实时采样中，下载与上传分阶段绘制'
      : samples.length
        ? runState === 'cancelled'
          ? '测速已停止，保留已采集的采样轨迹'
          : '本次测速的完整采样轨迹'
        : runState === 'cancelled'
          ? '测速已停止，未采集到速度样本'
          : runState === 'error'
            ? '本次测速未产生可用的采样轨迹'
            : '开始测速后，速率会随时间逐点绘制',
  )

  const actionHint =
    runState === 'running' || runState === 'starting'
      ? '测速进行中，请保持网络连接；可随时停止。'
      : directMode
        ? '核心运行在直连模式：绕过当前节点，直接使用本机网络测速。'
        : mode === 'proxy'
          ? isConnected
            ? '经当前 P-BOX 节点测速，流量会消耗节点配额。'
            : '代理尚未连接：开始测速时将由引擎返回错误。'
          : '绕过代理节点，直接使用本机网络测速。'

  return (
    <div className="pb-tools-tab pb-tools-tab-speedtest pb-tools-speedtest" data-status={runState}>
      <form className="pb-speed-layout" onSubmit={submit} noValidate>
        {/* ═══════════════ act 1 · main stage ═══════════════ */}
        <section
          id="pb-tools-speed-live"
          className="pb-speed-stage pb-speed-hero"
          data-status={liveStatus}
          data-phase={effectivePhase}
          data-overall-progress={trimNum(overallProgress, 1)}
          data-current-mbps={trimNum(liveCurrentMbps)}
          aria-labelledby="pb-speed-heading"
        >
          <div className="pb-speed-hero-decor" aria-hidden="true">
            <span className="pb-speed-hero-grid" />
            <span className="pb-speed-hero-glow is-a" />
            <span className="pb-speed-hero-glow is-b" />
            <span className="pb-speed-hero-orbit" />
            <span className="pb-speed-hero-orbit is-inner" />
          </div>

          <div className="pb-speed-hero-head">
            <div className="pb-tools-card-title pb-speed-hero-title">
              <span className="pb-tools-card-icon pb-speed-hero-mark" aria-hidden="true">
                <Icon name="gauge" size={18} />
              </span>
              <div>
                <span className="pb-speed-kicker">NETWORK SPEEDTEST</span>
                <h2 id="pb-speed-heading">{t('网络测速')}</h2>
                <p>{t('多源双向测速 · 实时仪表 · 采样曲线 · 本机历史')}</p>
              </div>
            </div>
            <div className="pb-speed-head-badges">
              <span className={cn('pb-speed-phase-pill', `is-${effectivePhase}`)}>
                <i aria-hidden="true" />
                {phaseBadgeText}
              </span>
              <Badge tone={directMode ? 'warn' : isConnected ? 'good' : 'warn'} dot>
                {directMode ? t('直连模式') : isConnected ? t('已连接节点') : t('未连接节点')}
              </Badge>
            </div>
          </div>

          <div className="pb-speed-hero-body">
            <div className="pb-speed-gauge-wrap">
              <SpeedGauge target={gaugeTarget} phase={effectivePhase} runState={runState} label={phaseText} />
            </div>

            <div className="pb-speed-status">
              <div className="pb-speed-status-head">
                <div className="pb-speed-status-copy">
                  <span className="pb-speed-status-kicker">
                    <i aria-hidden="true" />
                    {t('实时状态')}
                  </span>
                  <h3 className="pb-speed-status-title">{statusTitle}</h3>
                  <p className="pb-speed-status-desc">{statusDesc}</p>
                </div>
                <div className="pb-speed-overall-value">
                  <strong>
                    {Math.round(overallProgress)}
                    <em>%</em>
                  </strong>
                  <span>{t('总进度')}</span>
                </div>
              </div>

              <PhaseStepper phase={stepperPhase} runState={runState} progress={phaseProgress} />

              <div className="pb-speed-overall">
                <div
                  className="pb-speed-overall-bar"
                  role="progressbar"
                  aria-label={t('测速总进度')}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(overallProgress)}
                >
                  <i style={{ width: `${clamp(overallProgress, 0, 100)}%` }} />
                </div>
                <div className="pb-speed-overall-foot">
                  <span className="pb-speed-overall-label">
                    <Icon name="activity" size={12} /> {t('阶段进度')}{' '}
                    <b>{Math.round(phaseProgress)}%</b>
                  </span>
                  <span>
                    {t('已用')} <b>{elapsedSec.toFixed(1)} s</b>
                  </span>
                  <span className="pb-speed-overall-mode">
                    <Icon name={mode === 'proxy' ? 'route' : 'zap'} size={11} />
                    {mode === 'proxy' ? t('当前代理') : t('直连')}
                  </span>
                </div>
              </div>

              <div className="pb-speed-actions-row">
                <div className="pb-speed-actions">
                  <button
                    id="pb-tools-speed-start"
                    type="submit"
                    className={cn('pb-btn pb-btn-primary pb-tools-btn pb-speed-start', (runState === 'running' || runState === 'starting') && 'is-running')}
                    disabled={startDisabled}
                    aria-busy={runState === 'starting' || runState === 'running'}
                  >
                    {runState === 'starting' || runState === 'running' ? <ToolsSpinner small /> : <Icon name="play" size={14} />}
                    <span>{t('开始测速')}</span>
                  </button>
                  <button
                    id="pb-tools-speed-stop"
                    type="button"
                    className="pb-btn pb-btn-ghost pb-tools-btn pb-speed-stop"
                    disabled={stopDisabled}
                    aria-busy={stopping}
                    onClick={stopTest}
                  >
                    {stopping ? <ToolsSpinner small /> : <Icon name="circle-stop" size={14} />}
                    <span>{t('停止测速')}</span>
                  </button>
                  <button
                    id="pb-tools-speed-reset"
                    type="button"
                    className="pb-btn pb-btn-ghost pb-tools-btn pb-speed-reset"
                    disabled={resetDisabled}
                    onClick={resetTest}
                  >
                    <Icon name="rotate-cw" size={14} />
                    <span>{t('重置')}</span>
                  </button>
                </div>
                <span className="pb-speed-actions-hint">{t(actionHint)}</span>
              </div>
            </div>

            <div className="pb-speed-metrics" aria-label={t('实时指标')}>
              <div className="pb-speed-metric" data-metric="latency">
                <small>
                  <span className="pb-speed-metric-ico">
                    <Icon name="clock" size={12} />
                  </span>
                  {t('延迟')}
                </small>
                <strong>
                  {latency === null ? (
                    <span className="pb-speed-metric-empty">—</span>
                  ) : (
                    <>
                      <AnimatedNumber value={latency} format={(n) => n.toFixed(1)} />
                      <em>ms</em>
                    </>
                  )}
                </strong>
              </div>
              <div className="pb-speed-metric" data-metric="jitter">
                <small>
                  <span className="pb-speed-metric-ico">
                    <Icon name="activity" size={12} />
                  </span>
                  {t('抖动')}
                </small>
                <strong>
                  {jitter === null ? (
                    <span className="pb-speed-metric-empty">—</span>
                  ) : (
                    <>
                      <AnimatedNumber value={jitter} format={(n) => n.toFixed(1)} />
                      <em>ms</em>
                    </>
                  )}
                </strong>
              </div>
              <div className={cn('pb-speed-metric is-download', effectivePhase === 'download' && 'is-active')} data-metric="download">
                <small>
                  <span className="pb-speed-metric-ico">
                    <Icon name="download" size={12} />
                  </span>
                  {t('下载')}
                </small>
                <strong>
                  <AnimatedNumber value={downloadLive} format={(n) => n.toFixed(2)} />
                  <em>Mbps</em>
                </strong>
              </div>
              <div className={cn('pb-speed-metric is-upload', effectivePhase === 'upload' && 'is-active')} data-metric="upload">
                <small>
                  <span className="pb-speed-metric-ico">
                    <Icon name="upload" size={12} />
                  </span>
                  {t('上传')}
                </small>
                <strong>
                  <AnimatedNumber value={uploadLive} format={(n) => n.toFixed(2)} />
                  <em>Mbps</em>
                </strong>
              </div>
              <div className="pb-speed-metric" data-metric="peak">
                <small>
                  <span className="pb-speed-metric-ico">
                    <Icon name="zap" size={12} />
                  </span>
                  {t('峰值下载')}
                </small>
                <strong>
                  <AnimatedNumber value={peakDownloadLive} format={(n) => n.toFixed(1)} />
                  <em>Mbps</em>
                </strong>
              </div>
              <div className="pb-speed-metric" data-metric="elapsed">
                <small>
                  <span className="pb-speed-metric-ico">
                    <Icon name="clock" size={12} />
                  </span>
                  {t('已用时间')}
                </small>
                <strong>
                  <AnimatedNumber value={elapsedSec} format={(n) => n.toFixed(1)} />
                  <em>s</em>
                </strong>
              </div>
            </div>
          </div>

          {runState === 'cancelled' && (
            <div className="pb-speed-state-note is-cancelled" role="status">
              <span className="pb-speed-state-note-icon" aria-hidden="true">
                <Icon name="circle-stop" size={15} />
              </span>
              <div>
                <strong>{t('测速已停止')}</strong>
                <span>{t('本次测速未完成，不会写入历史记录。可调整设置后重新开始。')}</span>
              </div>
            </div>
          )}

          {error && (
            <ToolsError
              className="pb-speed-hero-alert"
              message={error}
              hint={
                mode === 'proxy' && !isConnected
                  ? t('当前尚未连接节点。请先连接节点，或切换为「直连」后重新测速。')
                  : runState === 'error'
                    ? t('可检查网络或更换测速源后重新开始；历史记录不受影响。')
                    : undefined
              }
            />
          )}
        </section>

        {/* ═══════════════ act 2 · live chart + setup controls ═══════════════ */}
        <div className="pb-speed-grid">
          <section className="pb-card pb-speed-chart-card" aria-labelledby="pb-speed-chart-title">
            <div className="pb-speed-card-head">
              <div className="pb-speed-card-title">
                <span className="pb-speed-card-mark is-chart" aria-hidden="true">
                  <Icon name="activity" size={16} />
                </span>
                <div>
                  <h3 id="pb-speed-chart-title">{t('实时速度曲线')}</h3>
                  <p>{chartDesc}</p>
                </div>
              </div>
              <div className="pb-speed-chart-legend" aria-label={t('曲线图例')}>
                <span className="is-download">
                  <i className="pb-speed-legend-dot is-download" aria-hidden="true" /> {t('下载')}
                </span>
                <span className="is-upload">
                  <i className="pb-speed-legend-dot is-upload" aria-hidden="true" /> {t('上传')}
                </span>
              </div>
            </div>
            <div className="pb-speed-chart-shell">
              <SpeedChart samples={samples} elapsedMs={elapsedMs} phase={effectivePhase} runState={runState} />
            </div>
            <div className="pb-speed-chart-foot">
              <span className="pb-speed-chart-foot-meta">
                <Icon name="circle-dot" size={11} />
                {t('{n} 个采样点 · 下载 {dl} / 上传 {ul}', {
                  n: samples.length,
                  dl: downloadSamples.length,
                  ul: uploadSamples.length,
                })}
                <em>{t(live ? '实时采样' : samples.length ? '历史轨迹' : '等待测速')}</em>
              </span>
              <div className="pb-speed-chart-peaks" aria-label={t('采样峰值')}>
                <span className="is-download">
                  {t('下载峰值')} <b>{downloadSamples.length ? speedStat(chartDownloadPeak) : '—'}</b>
                </span>
                <span className="is-upload">
                  {t('上传峰值')} <b>{uploadSamples.length ? speedStat(chartUploadPeak) : '—'}</b>
                </span>
              </div>
            </div>
          </section>

          <section className="pb-card pb-speed-setup" aria-labelledby="pb-speed-setup-title">
            <div className="pb-speed-card-head">
              <div className="pb-speed-card-title">
                <span className="pb-speed-card-mark" aria-hidden="true">
                  <Icon name="sliders-horizontal" size={16} />
                </span>
                <div>
                  <h3 id="pb-speed-setup-title">{t('测速设置')}</h3>
                  <p>{t('测速源、出口与采样参数')}</p>
                </div>
              </div>
              <span className="pb-speed-setup-note">
                {t(busy ? '测速进行中 · 设置已锁定' : '更改将在下次测速时生效')}
              </span>
            </div>

            <div className="pb-speed-setup-body">
              <div className="pb-speed-field pb-speed-source-field">
                <div className="pb-speed-field-head">
                  <span className="pb-tools-label">{t('测速源')}</span>
                  <span className="pb-tools-label-aside">{t('三选一 · 按需切换')}</span>
                </div>
                {optionsLoading && !options ? (
                  <div className="pb-speed-options-loading" role="status" aria-live="polite">
                    <ToolsSpinner small />
                    <span>{t('正在加载测速配置…')}</span>
                  </div>
                ) : options ? (
                  <div className="pb-speed-source-list" role="group" aria-label={t('测速源')}>
                    {sources.map((s) => {
                      const locked = mode === 'direct' && !s.direct_supported
                      const sourceName = t(s.name)
                      const sourceDesc = s.description ? t(s.description) : t('多线程双向测速')
                      const sourceTitle = locked
                        ? t('{name} 仅支持经代理测速，直连模式不可用', { name: sourceName })
                        : s.description
                          ? sourceDesc
                          : sourceName
                      return (
                        <button
                          key={s.id}
                          id={`pb-tools-speed-source-${s.id}`}
                          type="button"
                          className={cn('pb-speed-source', source === s.id && 'is-active', locked && 'is-locked')}
                          aria-pressed={source === s.id}
                          disabled={controlsDisabled || locked}
                          title={sourceTitle}
                          onClick={() => chooseSource(s.id)}
                        >
                          <span className="pb-speed-source-icon" aria-hidden="true">
                            <Icon name={sourceIcon(s.id)} size={16} />
                          </span>
                          <span className="pb-speed-source-copy">
                            <span className="pb-speed-source-name">{sourceName}</span>
                            <span className="pb-speed-source-sub">
                              {sourceDesc}
                              {locked ? t('（直连不可用）') : ''}
                            </span>
                          </span>
                          {locked ? (
                            <span className="pb-speed-source-lock" aria-hidden="true">
                              {t('仅代理')}
                            </span>
                          ) : source === s.id ? (
                            <span className="pb-speed-source-check" aria-hidden="true">
                              <Icon name="circle-check" size={16} />
                            </span>
                          ) : null}
                        </button>
                      )
                    })}
                  </div>
                ) : null}
              </div>

              <div className="pb-speed-field pb-speed-mode-field">
                <div className="pb-speed-field-head">
                  <span className="pb-tools-label" id="pb-tools-speed-mode-label">
                    {t('测速出口')}
                  </span>
                  <span className="pb-speed-mode-state">
                    {mode === 'proxy' ? (
                      isConnected ? (
                        <Badge tone="accent" dot>
                          {t('经当前节点')}
                        </Badge>
                      ) : (
                        <Badge tone="warn" dot>
                          {t('需先连接节点')}
                        </Badge>
                      )
                    ) : (
                      <Badge tone="neutral">{t('本机直连')}</Badge>
                    )}
                  </span>
                </div>
                <div className="pb-tools-mode-toggle" role="group" aria-labelledby="pb-tools-speed-mode-label">
                  <button
                    id="pb-tools-speed-mode-proxy"
                    type="button"
                    className={cn('pb-tools-mode-btn', mode === 'proxy' && 'is-active')}
                    aria-pressed={mode === 'proxy'}
                    disabled={busy || optionsLoading || directMode}
                    onClick={() => chooseMode('proxy')}
                    title={directMode ? t('核心运行在直连模式；请先切换到规则或全局代理模式，再经当前节点测速。') : undefined}
                  >
                    <Icon name="route" size={15} />
                    <span>{t('当前代理')}</span>
                  </button>
                  <button
                    id="pb-tools-speed-mode-direct"
                    type="button"
                    className={cn('pb-tools-mode-btn', mode === 'direct' && 'is-active')}
                    aria-pressed={mode === 'direct'}
                    disabled={busy || optionsLoading}
                    onClick={() => chooseMode('direct')}
                  >
                    <Icon name="zap" size={15} />
                    <span>{t('直连')}</span>
                  </button>
                </div>
              </div>

              {options && (
                <div className="pb-speed-fields">
                  {activeSource?.supports_threads ? (
                    <div className="pb-speed-field pb-speed-field-select">
                      <div className="pb-speed-field-head">
                        <label className="pb-tools-label" htmlFor="pb-tools-speed-threads">
                          {t('并发线程')}
                        </label>
                        <span className="pb-tools-label-aside">
                          {t('推荐 {n}', { n: activeSource.recommended_threads })}
                        </span>
                      </div>
                      <span className="pb-speed-select-wrap">
                        <select
                          id="pb-tools-speed-threads"
                          className="pb-tools-input pb-speed-select"
                          value={String(threads)}
                          disabled={controlsDisabled}
                          onChange={(event) => setThreads(Number(event.target.value) || threads)}
                        >
                          {!threadOptions.includes(threads) && threads > 0 && (
                            <option value={String(threads)}>{t('{n} 线程', { n: threads })}</option>
                          )}
                          {threadOptions.map((value) => (
                            <option key={value} value={String(value)}>
                              {t('{n} 线程', { n: value })}
                            </option>
                          ))}
                        </select>
                        <Icon name="chevron-down" size={14} />
                      </span>
                    </div>
                  ) : (
                    <div className="pb-speed-field pb-speed-field-auto">
                      <div className="pb-speed-field-head">
                        <span className="pb-tools-label">{t('并发连接')}</span>
                      </div>
                      <span
                        className="pb-speed-auto-chip"
                        title={t('Ookla 由引擎自动管理 4 条连接，线程选择不生效')}
                      >
                        <Icon name="activity" size={13} />{' '}
                        {t('自动 {n} 连接', { n: activeSource?.recommended_threads || 4 })}
                      </span>
                    </div>
                  )}

                  <div className="pb-speed-field pb-speed-field-select">
                    <div className="pb-speed-field-head">
                      <label className="pb-tools-label" htmlFor="pb-tools-speed-duration">
                        {t('每阶段时长')}
                      </label>
                      <span className="pb-tools-label-aside">{t('下载 / 上传各一次')}</span>
                    </div>
                    <span className="pb-speed-select-wrap">
                      <select
                        id="pb-tools-speed-duration"
                        className="pb-tools-input pb-speed-select"
                        value={String(duration)}
                        disabled={controlsDisabled}
                        onChange={(event) => setDuration(Number(event.target.value) || duration)}
                      >
                        {!durationOptions.includes(duration) && duration > 0 && (
                          <option value={String(duration)}>{t('{n} 秒', { n: duration })}</option>
                        )}
                        {durationOptions.map((value) => (
                          <option key={value} value={String(value)}>
                            {t('{n} 秒', { n: value })}
                          </option>
                        ))}
                      </select>
                      <Icon name="chevron-down" size={14} />
                    </span>
                  </div>

                  {source === 'ookla' && (
                    <div className="pb-speed-field pb-speed-field-server">
                      <div className="pb-speed-field-head">
                        <label className="pb-tools-label" htmlFor="pb-tools-speed-server">
                          {t('Ookla 服务器')}
                        </label>
                        <span className="pb-tools-label-aside">
                          {t('自动选择延迟最低的节点')}
                        </span>
                      </div>
                      <div className="pb-speed-server-row">
                        <span className="pb-speed-select-wrap">
                          <select
                            id="pb-tools-speed-server"
                            className="pb-tools-input pb-speed-select"
                            value={serverHost}
                            disabled={controlsDisabled || serversLoading}
                            onChange={(event) => setServerHost(event.target.value)}
                          >
                            <option value="">
                              {serversLoading ? t('正在获取服务器…') : t('自动（推荐）')}
                            </option>
                            {serverList.map((server) => (
                              <option key={String(server.id)} value={server.host}>
                                {`${server.sponsor || server.name} (${server.name}) · ${
                                  server.latency < 0
                                    ? t('✖ 不可达')
                                    : server.latency > 0
                                      ? `${server.latency} ms`
                                      : t('未测延迟')
                                }`}
                              </option>
                            ))}
                          </select>
                          <Icon name="chevron-down" size={14} />
                        </span>
                        <button
                          id="pb-tools-speed-servers-refresh"
                          type="button"
                          className={cn('pb-speed-icon-btn', serversLoading && 'is-loading')}
                          aria-label={t('刷新 Ookla 服务器列表')}
                          title={t('重新探测 Ookla 服务器延迟')}
                          disabled={controlsDisabled || serversLoading}
                          onClick={() => void loadServers(mode, true)}
                        >
                          {serversLoading ? <ToolsSpinner small /> : <Icon name="refresh-cw" size={14} />}
                        </button>
                      </div>
                      {serversLoading && (
                        <span className="pb-speed-server-hint is-loading" role="status">
                          <ToolsSpinner small /> {t('正在获取 Ookla 服务器列表…')}
                        </span>
                      )}
                      {!serversLoading && serversError && (
                        <span className="pb-speed-server-hint is-error" role="alert">
                          <Icon name="circle-alert" size={12} /> {serversError}
                          <button type="button" className="pb-tools-inline-btn" onClick={() => void loadServers(mode, true)}>
                            <Icon name="refresh-cw" size={11} /> {t('重试')}
                          </button>
                        </span>
                      )}
                      {!serversLoading && !serversError && servers && servers.servers.length === 0 && (
                        <span className="pb-speed-server-hint" role="status">
                          <Icon name="info" size={12} /> {t('未找到可用服务器，将使用自动选择。')}
                        </span>
                      )}
                      {!serversLoading && !serversError && servers && servers.servers.length > 0 && (
                        <span className="pb-speed-server-hint" role="status">
                          <Icon name="server" size={12} />{' '}
                          {t('{n} 个服务器', { n: servers.servers.length })} ·{' '}
                          {t(servers.cached ? '缓存结果' : '刚刚探测')}
                          {servers.fetched_at ? ` · ${formatStamp(servers.fetched_at)}` : ''}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {showProxyHint && (
                <ToolsNote tone="warn" icon="circle-alert" className="pb-speed-setup-alert">
                  {t(
                    '当前尚未连接节点：代理测速会通过当前 P-BOX 节点发起，请先连接节点；也可以切换到「直连」使用本机网络。仍然点击「开始测速」时，将由引擎返回明确错误。',
                  )}
                </ToolsNote>
              )}

              {optionsError && (
                <ToolsError
                  message={optionsError}
                  hint={
                    <button type="button" className="pb-tools-inline-btn" onClick={() => void loadOptions()}>
                      <Icon name="refresh-cw" size={11} /> {t('重新加载测速配置')}
                    </button>
                  }
                />
              )}
            </div>
          </section>
        </div>
      </form>

      {/* ═══════════════ act 3 · result + history ═══════════════ */}
      {completedResult && <ResultCard result={completedResult} elapsedMs={job?.elapsed_ms} />}

      <section id="pb-tools-speed-history" className="pb-card pb-speed-history" aria-labelledby="pb-speed-history-title">
        <div className="pb-speed-history-head">
          <div className="pb-speed-history-title">
            <span className="pb-speed-history-icon" aria-hidden="true">
              <Icon name="clock" size={16} />
            </span>
            <div>
              <h3 id="pb-speed-history-title">
                {t('历史记录')}
                <span
                  className="pb-speed-history-count"
                  title={t('最多保留 {n} 条', { n: options?.history_limit || 20 })}
                >
                  {history.length}
                </span>
              </h3>
              <p>
                {t('最近 {n} 条测速结果，新记录置顶显示。', {
                  n: options?.history_limit || 20,
                })}
              </p>
            </div>
          </div>
          <button
            id="pb-tools-speed-history-clear"
            type="button"
            className="pb-speed-clear-btn"
            disabled={history.length === 0 || historyLoading || clearing || !!deletingId}
            onClick={openClearModal}
          >
            <Icon name="trash-2" size={13} />
            <span>{t('清空')}</span>
          </button>
        </div>

        {historyError && (
          <div className="pb-speed-history-error" role="status">
            <Icon name="circle-alert" size={13} />
            <span>{historyError}</span>
            <button
              id="pb-tools-speed-history-retry"
              type="button"
              className="pb-tools-inline-btn"
              onClick={() => void loadHistory(history.length ? 'background' : 'initial')}
            >
              <Icon name="refresh-cw" size={11} /> {t('重试')}
            </button>
          </div>
        )}

        {historyActionError && <ToolsError message={historyActionError} />}

        {historyLoading && history.length === 0 ? (
          <div className="pb-speed-history-loading" role="status" aria-live="polite">
            <ToolsSpinner />
            <div>
              <strong>{t('正在加载历史记录…')}</strong>
              <small>{t('读取保存在本机的测速结果')}</small>
            </div>
          </div>
        ) : history.length === 0 ? (
          <div className="pb-speed-history-empty">
            <span className="pb-speed-history-empty-icon" aria-hidden="true">
              <Icon name="activity" size={22} />
            </span>
            <strong>{t('暂无测速记录')}</strong>
            <p>
              {t('完成一次测速后，下载 / 上传速度、延迟与服务器信息会自动保存在这里（最多 {n} 条）。', {
                n: options?.history_limit || 20,
              })}
            </p>
          </div>
        ) : (
          <div className="pb-speed-history-list" role="list" aria-label={t('测速历史记录')}>
            {history.map((item) => (
              <div role="listitem" key={item.id} className="pb-speed-history-cell">
                <HistoryItem
                  item={item}
                  highlighted={highlightId === item.id}
                  deleting={deletingId === item.id}
                  onDelete={(id) => void deleteHistory(id)}
                />
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="pb-speed-side-note">
        <Icon name="info" size={12} />
        <span>
          {t('测速会消耗流量：下载与上传各持续所选时长，请留意代理节点配额；结果只保存在这台电脑上。')}
        </span>
      </div>

      {clearOpen && (
        <Modal
          title={t('清空全部测速记录')}
          subtitle={t('将删除本机保存的 {n} 条历史记录，此操作无法撤销。', {
            n: history.length,
          })}
          size="sm"
          onClose={closeClearModal}
          footer={
            <>
              <button
                id="pb-tools-speed-clear-cancel"
                type="button"
                className="pb-btn pb-btn-ghost"
                disabled={clearing}
                onClick={closeClearModal}
              >
                {t('取消')}
              </button>
              <button
                id="pb-tools-speed-clear-confirm"
                type="button"
                className="pb-btn pb-btn-danger"
                disabled={clearing}
                aria-busy={clearing}
                onClick={() => void confirmClear()}
              >
                {clearing ? <ToolsSpinner small /> : <Icon name="trash-2" size={14} />}
                {clearing ? t('正在清空…') : t('确认清空')}
              </button>
            </>
          }
        >
          <div className="pb-speed-clear-dialog">
            <span className="pb-speed-clear-dialog-icon" aria-hidden="true">
              <Icon name="trash-2" size={20} />
            </span>
            <div>
              <p>
                {t(
                  '清空后将无法恢复这些测速结果。当前正在显示或进行中的测速不受影响，已下载的测速结果也不会被删除。',
                )}
              </p>
              <p className="pb-speed-clear-dialog-hint">
                {t('共')} <strong>{history.length}</strong> {t('条记录将被移除。')}
              </p>
            </div>
          </div>
          {clearError && <ToolsError message={clearError} />}
        </Modal>
      )}
    </div>
  )
}

export default SpeedTestTab
