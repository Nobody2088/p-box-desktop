// Keep the requested action visible while the engine changes its running flag.
export function isDisconnectAction(running: boolean | undefined, transition: import('./types').ProxyStatus['transition']) {
  return transition ? transition === 'disconnecting' : !!running
}

export function formatDuration(totalSeconds: number): string {
  const t = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0))
  const h = Math.floor(t / 3600)
  const m = Math.floor(t / 60) % 60
  const s = t % 60
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':')
}

export function formatSpeed(bytesPerSecond: number, digits = 2): string {
  const v = Number.isFinite(bytesPerSecond) ? Math.max(0, bytesPerSecond) : 0
  const mb = v / (1024 * 1024)
  if (mb < 0.005) return (0).toFixed(digits)
  if (mb >= 100) return mb.toFixed(0)
  return mb.toFixed(digits)
}

export function formatSpeedUnit(bytesPerSecond: number): string {
  const v = Number.isFinite(bytesPerSecond) ? Math.max(0, bytesPerSecond) : 0
  if (v > 0 && v < 1024) return 'B/s'
  if (v > 0 && v < 1024 * 1024) return 'KB/s'
  return 'MB/s'
}

export function formatCompactSpeed(bytesPerSecond: number): { value: string; unit: string } {
  const v = Number.isFinite(bytesPerSecond) ? Math.max(0, bytesPerSecond) : 0
  if (v < 1024) return { value: v.toFixed(0), unit: 'B/s' }
  if (v < 1024 * 1024) return { value: (v / 1024).toFixed(1), unit: 'KB/s' }
  const mb = v / (1024 * 1024)
  if (mb >= 100) return { value: mb.toFixed(0), unit: 'MB/s' }
  return { value: mb.toFixed(2), unit: 'MB/s' }
}

export function formatBytes(bytes: number, digits = 2): string {
  const v = Number.isFinite(bytes) ? Math.max(0, bytes) : 0
  if (v < 1024) return `${Math.round(v)} B`
  const units = ['KB', 'MB', 'GB', 'TB', 'PB']
  let n = v / 1024
  let i = 0
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024
    i += 1
  }
  return `${n.toFixed(digits)} ${units[i]}`
}

export function formatRateCompact(bytesPerSecond: number): string {
  const v = Math.max(0, bytesPerSecond || 0)
  if (v < 1) return '0 B'
  if (v >= 1024 * 1024) return `${(v / 1024 / 1024).toFixed(2)} MB`
  if (v >= 1024) return `${(v / 1024).toFixed(1)} KB`
  return `${v.toFixed(0)} B`
}

export function formatClock(at: number | string | Date): string {
  const d = at instanceof Date ? at : new Date(at)
  if (Number.isNaN(d.getTime())) return '--:--:--'
  return d.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function formatDateTime(at: number | string | Date): string {
  const d = at instanceof Date ? at : new Date(at)
  if (Number.isNaN(d.getTime())) return '—'
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${formatClock(d)}`
}

export function formatShortDate(date: string): string {
  if (!date) return ''
  const parts = date.split('-')
  if (parts.length < 3) return date
  return `${Number(parts[1])}/${Number(parts[2])}`
}

// eslint-disable-next-line no-control-regex
const ANSI_RE = /\u001b\[[0-9;?]*[ -/]*[@-~]/g

export function stripAnsi(text: string): string {
  return String(text ?? '').replace(ANSI_RE, '')
}

export function compactNumber(n: number): string {
  const v = Number.isFinite(n) ? n : 0
  if (Math.abs(v) >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`
  if (Math.abs(v) >= 10_000) return `${(v / 1000).toFixed(1)}k`
  return String(Math.round(v))
}

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

export function clampNumber(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError'
}
