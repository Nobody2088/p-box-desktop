import { formatBytes, formatDateTime } from './format'

/** A download throughput in Mbps is only meaningful when it is a positive finite number. */
export function normalizeDownloadMbps(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null
  return value
}

/**
 * Mbps → MB/s (`/ 8`). Speeds at or above 10 MB/s keep one decimal,
 * slower links keep two so the compact node cell stays informative.
 */
export function formatDownloadSpeed(mbps: number | null | undefined): string | null {
  const value = normalizeDownloadMbps(mbps)
  if (value === null) return null
  const mbPerSec = value / 8
  return `${mbPerSec >= 10 ? mbPerSec.toFixed(1) : mbPerSec.toFixed(2)} MB/s`
}

/**
 * Broadband-equivalent label, e.g. 100 Mbps → `≈100M 宽带`.
 * Very slow links are rendered as `<1M 宽带` instead of rounding up to 1M.
 */
export function formatDownloadBroadband(mbps: number | null | undefined): string | null {
  const value = normalizeDownloadMbps(mbps)
  if (value === null) return null
  if (value < 1) return '<1M 宽带'
  return `≈${Math.round(value)}M 宽带`
}

export function formatDownloadMbps(mbps: number | null | undefined): string | null {
  const value = normalizeDownloadMbps(mbps)
  if (value === null) return null
  return `${Math.round(value * 100) / 100} Mbps`
}

export interface DownloadSpeedTitleInput {
  mbps?: number | null
  bytes?: number | null
  durationMs?: number | null
  testedAt?: string | null
  url?: string | null
}

/**
 * Long-form tooltip content: exact throughput, transferred bytes and elapsed time.
 * Example: `100 Mbps · 125 MB（131072000 字节）· 用时 10.0 秒（10000 ms）`.
 */
export function buildDownloadSpeedTitle(input: DownloadSpeedTitleInput): string {
  const parts: string[] = []
  const mbps = formatDownloadMbps(input.mbps)
  if (mbps) parts.push(mbps)

  const rawBytes =
    typeof input.bytes === 'number' && Number.isFinite(input.bytes) && input.bytes > 0
      ? Math.round(input.bytes)
      : null
  if (rawBytes !== null) parts.push(`${formatBytes(rawBytes)}（${rawBytes} 字节）`)

  const durationMs =
    typeof input.durationMs === 'number' && Number.isFinite(input.durationMs) && input.durationMs > 0
      ? input.durationMs
      : null
  if (durationMs !== null) {
    parts.push(`用时 ${(durationMs / 1000).toFixed(1)} 秒（${Math.round(durationMs)} ms）`)
  }

  if (input.testedAt) {
    const at = new Date(input.testedAt)
    if (!Number.isNaN(at.getTime())) parts.push(`测于 ${formatDateTime(at)}`)
  }

  if (input.url) parts.push(input.url)

  return parts.join(' · ')
}
