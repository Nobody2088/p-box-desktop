import { VisibleRows } from '../components/VisibleRows'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api } from '../lib/api'
import { cn } from '../lib/format'
import { latencyText, protocolLabel, resolveLatency } from '../lib/nodeUtils'
import {
  buildDownloadSpeedTitle,
  formatDownloadBroadband,
  formatDownloadSpeed,
  normalizeDownloadMbps,
} from '../lib/speed'
import { usePbox } from '../lib/usePbox'
import type {
  NodeDeleteBatchResponse,
  NodeDownloadSpeedResult,
  NodeItem,
  NodeMutationResponse,
  SubscriptionView,
} from '../lib/types'
import { Icon } from '../art'
import { ActionButton, Badge, EmptyBlock, MiniStat, PageHeader, Section } from '../components/Page'
import { EgressPanel } from '../components/EgressPanel'
import { Modal } from '../components/Modal'
import { RegionFlag } from '../components/RegionFlag'
import { SwitchControl } from '../components/controls'
import '../styles/pages-nodes.css'

type NodesTab = 'nodes' | 'subscriptions'
type NodeFilter = 'all' | 'enabled' | 'favorite'
type NodeGrouping = 'source' | 'none'

type PendingAction =
  | { scope: 'node'; id: string; action: 'toggle' }
  | { scope: 'subscription'; id: string; action: 'refresh' }

/** A first-seen group of the currently filtered node list (manual or one per subscription). */
interface NodeSourceGroup {
  /** Stable DOM id: `manual`, or `sub:<subscriptionId>` (also used for removed subscriptions). */
  id: string
  label: string
  nodes: NodeItem[]
  isManual: boolean
  subscription?: SubscriptionView
  unknownSubscriptionId?: string
}

type ModalState =
  | { type: 'add-node' }
  | { type: 'add-subscription' }
  | { type: 'add-manual-node' }
  | { type: 'delete-node'; node: NodeItem; subscriptionName?: string }
  | { type: 'delete-subscription'; subscription: SubscriptionView }
  | { type: 'delete-batch'; nodes: NodeItem[] }
  | { type: 'delete-group'; group: NodeSourceGroup }
  | null

const IMPORT_PROTOCOLS = ['VLESS', 'VMess', 'Trojan', 'Shadowsocks', 'Hysteria2', 'TUIC'] as const

const NODE_FILTERS: { value: NodeFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'enabled', label: '已启用' },
  { value: 'favorite', label: '收藏' },
]

function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message.trim()) return err.message.trim()
  if (typeof err === 'string' && err.trim()) return err.trim()
  return '操作失败，请稍后重试'
}

function clipText(value: string, max: number): string {
  const flat = value.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

function withoutId<T>(record: Record<string, T>, id: string): Record<string, T> {
  if (!Object.prototype.hasOwnProperty.call(record, id)) return record
  const next = { ...record }
  delete next[id]
  return next
}

function pruneIdSet(ids: Set<string>, valid: Set<string>): Set<string> {
  let changed = false
  for (const id of ids) {
    if (!valid.has(id)) {
      changed = true
      break
    }
  }
  if (!changed) return ids
  const next = new Set<string>()
  for (const id of ids) if (valid.has(id)) next.add(id)
  return next
}

function removeIdSet(ids: Set<string>, removed: Set<string>): Set<string> {
  let changed = false
  for (const id of removed) {
    if (ids.has(id)) {
      changed = true
      break
    }
  }
  if (!changed) return ids
  const next = new Set<string>()
  for (const id of ids) if (!removed.has(id)) next.add(id)
  return next
}

function pruneIdRecord<T>(record: Record<string, T>, valid: Set<string>): Record<string, T> {
  let changed = false
  for (const key of Object.keys(record)) {
    if (!valid.has(key)) {
      changed = true
      break
    }
  }
  if (!changed) return record
  const next: Record<string, T> = {}
  for (const [key, value] of Object.entries(record)) if (valid.has(key)) next[key] = value
  return next
}

function removeIdRecord<T>(record: Record<string, T>, removed: Set<string>): Record<string, T> {
  let changed = false
  for (const id of removed) {
    if (Object.prototype.hasOwnProperty.call(record, id)) {
      changed = true
      break
    }
  }
  if (!changed) return record
  const next: Record<string, T> = {}
  for (const [key, value] of Object.entries(record)) if (!removed.has(key)) next[key] = value
  return next
}

/** Engine marks subscription nodes with `subscriptionId`; manual imports have `isManual: true`. */
function nodeSource(node: NodeItem): '订阅' | '手动' {
  return node.subscriptionId || node.isManual === false ? '订阅' : '手动'
}

function formatSubscriptionTime(value?: string): string {
  if (!value) return '尚未同步'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const pad = (part: number) => String(part).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function validateSubscriptionUrl(raw: string): string | null {
  const value = raw.trim()
  if (!value) return '请输入订阅地址。'
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return '订阅地址格式不正确，请输入完整的 http:// 或 https:// 地址。'
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return '仅支持 http:// 或 https:// 开头的订阅地址。'
  }
  if (!parsed.hostname) return '订阅地址缺少域名或主机名。'
  return null
}

function FormError({ message, details }: { message?: string | null; details?: string[] }) {
  const list = (details ?? []).filter(Boolean)
  if (!message && list.length === 0) return null
  return (
    <div className="pb-nodes-form-error" role="alert">
      <Icon name="circle-alert" size={15} />
      <div>
        {message && (list.length > 0 ? <strong>{message}</strong> : <span>{message}</span>)}
        {list.length > 0 && (
          <ul>
            {list.slice(0, 6).map((item, index) => (
              <li key={`${index}-${item}`}>{item}</li>
            ))}
            {list.length > 6 && <li>另有 {list.length - 6} 条错误未显示</li>}
          </ul>
        )}
      </div>
    </div>
  )
}

/* ───────────────────────────── selection checkbox ───────────────────────── */

/** Real (focusable) checkbox with the page's custom visual; supports an indeterminate state. */
function NodeSelectionCheckbox({
  label,
  checked,
  indeterminate = false,
  disabled = false,
  onChange,
  title,
}: {
  label: string
  checked: boolean
  indeterminate?: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
  title?: string
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (inputRef.current) inputRef.current.indeterminate = indeterminate
  }, [indeterminate, checked])
  return (
    <label className={cn('pb-nodes-check', disabled && 'is-disabled')} title={title}>
      <input
        ref={inputRef}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        aria-label={label}
        aria-checked={indeterminate ? 'mixed' : checked}
      />
      <span className="pb-nodes-check-box" aria-hidden="true">
        <Icon name="check" size={12} strokeWidth={2.8} className="pb-nodes-check-mark" />
        <Icon name="minus" size={12} strokeWidth={2.8} className="pb-nodes-check-dash" />
      </span>
    </label>
  )
}

/* ───────────────────────────── add node modal ───────────────────────────── */

function AddNodeModal({
  onClose,
  onSynced,
}: {
  onClose: () => void
  onSynced: (res: NodeMutationResponse) => Promise<void>
}) {
  const { nodes, notify } = usePbox()
  const [text, setText] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [details, setDetails] = useState<string[]>([])
  const pendingRef = useRef(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const handleClose = useCallback(() => {
    if (!pendingRef.current) onClose()
  }, [onClose])

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => textareaRef.current?.focus())
    return () => window.cancelAnimationFrame(frame)
  }, [])

  const submit = async () => {
    if (pendingRef.current) return
    const value = text.trim()
    if (!value) {
      setError('请粘贴至少一条分享链接。')
      setDetails([])
      textareaRef.current?.focus()
      return
    }

    const beforeIds = new Set(nodes.map((node) => node.id))
    pendingRef.current = true
    setPending(true)
    setError(null)
    setDetails([])
    try {
      const res = await api.importNodeLinks(value)
      const failures = Array.isArray(res.errors)
        ? res.errors.map((item) => String(item || '').trim()).filter(Boolean)
        : []
      const returned = Array.isArray(res.nodes) ? res.nodes : []
      const added = typeof res.added === 'number' ? res.added : returned.filter((node) => !beforeIds.has(node.id)).length
      const skipped = typeof res.skipped === 'number' ? res.skipped : 0

      if (added <= 0 && failures.length > 0) {
        setError(`没有导入任何节点${skipped > 0 ? `（已跳过 ${skipped} 条）` : ''}，请检查以下链接：`)
        setDetails(failures)
        notify('error', '导入失败', failures[0])
        return
      }
      if (added <= 0) {
        await onSynced(res)
        notify('info', skipped > 0 ? '没有新增节点' : '没有可导入的节点', skipped > 0 ? `已跳过 ${skipped} 条重复或无效链接` : '请检查分享链接后重试')
        return
      }

      await onSynced(res)
      const parts: string[] = []
      if (skipped > 0) parts.push(`跳过 ${skipped} 条`)
      if (failures.length > 0) parts.push(`${failures.length} 条失败：${clipText(failures[0], 64)}`)
      notify('success', `已导入 ${added} 个节点`, parts.length > 0 ? parts.join(' · ') : '节点已保存到本机，可直接测速与切换')
    } catch (err) {
      const message = errorMessage(err)
      setError(message)
      setDetails([])
      notify('error', '导入节点失败', message)
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }

  return (
    <Modal
      title="添加节点"
      subtitle="协议链接导入：粘贴一条或多条协议分享链接，由本机引擎解析并保存到本地节点列表。"
      onClose={handleClose}
      size="md"
      className="pb-nodes-modal"
      footer={
        <div className="pb-nodes-modal-actions">
          <button type="button" className="btn ghost" onClick={handleClose} disabled={pending}>
            取消
          </button>
          <button
            type="submit"
            form="pb-import-nodes-form"
            className="btn primary pb-nodes-submit"
            disabled={pending}
            aria-busy={pending || undefined}
          >
            {pending ? <span className="pb-nodes-spinner" aria-hidden="true" /> : <Icon name="plus" size={15} />}
            <span>{pending ? '正在导入…' : '导入节点'}</span>
          </button>
        </div>
      }
    >
      <form
        id="pb-import-nodes-form"
        className="pb-nodes-form"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <div className="pb-nodes-field">
          <label className="pb-nodes-field-label" htmlFor="pb-import-links">
            <span>分享链接</span>
            <em>每行一条 · 可一次粘贴多条</em>
          </label>
          <textarea
            ref={textareaRef}
            id="pb-import-links"
            value={text}
            rows={7}
            spellCheck={false}
            disabled={pending}
            aria-invalid={Boolean(error) && !text.trim() ? true : undefined}
            aria-describedby="pb-import-hint"
            placeholder={'vless://…\nvmess://…\ntrojan://…\nss://…\nhysteria2://…\ntuic://…'}
            onChange={(event) => {
              setText(event.target.value)
              if (error) setError(null)
              if (details.length > 0) setDetails([])
            }}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                event.preventDefault()
                event.currentTarget.form?.requestSubmit()
              }
            }}
          />
          <div className="pb-nodes-hint" id="pb-import-hint">
            <Icon name="info" size={13} />
            <span>节点名称取自链接中的备注；重复或无法解析的链接会跳过并提示。按 ⌘/Ctrl + Enter 可快速导入。</span>
          </div>
        </div>

        <div className="pb-nodes-protocols">
          <span className="pb-nodes-protocols-label">支持协议</span>
          <div className="pb-nodes-proto-chips">
            {IMPORT_PROTOCOLS.map((name) => (
              <span key={name} className="pb-nodes-proto-chip">
                {name}
              </span>
            ))}
          </div>
        </div>

        <FormError message={error} details={details} />
      </form>
    </Modal>
  )
}

/* ───────────────────────── add subscription modal ───────────────────────── */

function AddSubscriptionModal({
  onClose,
  onSynced,
}: {
  onClose: () => void
  onSynced: (res: NodeMutationResponse) => Promise<void>
}) {
  const { notify } = usePbox()
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [urlInvalid, setUrlInvalid] = useState(false)
  const pendingRef = useRef(false)
  const urlRef = useRef<HTMLInputElement>(null)

  const handleClose = useCallback(() => {
    if (!pendingRef.current) onClose()
  }, [onClose])

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => urlRef.current?.focus())
    return () => window.cancelAnimationFrame(frame)
  }, [])

  const submit = async () => {
    if (pendingRef.current) return
    const candidate = url.trim()
    const invalid = validateSubscriptionUrl(candidate)
    if (invalid) {
      setError(invalid)
      setUrlInvalid(true)
      urlRef.current?.focus()
      return
    }

    const cleanName = name.trim().slice(0, 60)
    pendingRef.current = true
    setPending(true)
    setError(null)
    setUrlInvalid(false)
    try {
      const res = await api.addSubscription({ url: candidate, name: cleanName || undefined })
      const created =
        res.subscription ??
        (Array.isArray(res.subscriptions) ? res.subscriptions.find((item) => item.url === candidate) : undefined)
      const failure = created?.lastError ? String(created.lastError) : ''
      const count =
        typeof created?.nodeCount === 'number' ? created.nodeCount : Array.isArray(res.nodes) ? res.nodes.length : 0
      const label = created?.name || cleanName || '新订阅'
      await onSynced(res)
      if (failure) {
        notify('error', '订阅已保存，但拉取失败', clipText(failure, 120))
        return
      }
      notify('success', '订阅已添加', count > 0 ? `${label} · 获取到 ${count} 个节点` : `${label} · 订阅已保存，暂未发现可用节点`)
    } catch (err) {
      const message = errorMessage(err)
      setError(message)
      setUrlInvalid(false)
      notify('error', '添加订阅失败', message)
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }

  return (
    <Modal
      title="添加订阅"
      subtitle="订阅地址导入：由本机直接拉取订阅地址并解析节点，保存到本地节点列表。"
      onClose={handleClose}
      size="md"
      className="pb-nodes-modal"
      footer={
        <div className="pb-nodes-modal-actions">
          <button type="button" className="btn ghost" onClick={handleClose} disabled={pending}>
            取消
          </button>
          <button
            type="submit"
            form="pb-add-sub-form"
            className="btn primary pb-nodes-submit"
            disabled={pending}
            aria-busy={pending || undefined}
          >
            {pending ? <span className="pb-nodes-spinner" aria-hidden="true" /> : <Icon name="download" size={15} />}
            <span>{pending ? '正在拉取…' : '拉取并添加'}</span>
          </button>
        </div>
      }
    >
      <form
        id="pb-add-sub-form"
        className="pb-nodes-form"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <div className="pb-nodes-field">
          <label className="pb-nodes-field-label" htmlFor="pb-sub-url">
            <span>订阅地址</span>
            <em>必填</em>
          </label>
          <input
            ref={urlRef}
            id="pb-sub-url"
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={url}
            disabled={pending}
            placeholder="https://example.com/subscription"
            aria-invalid={urlInvalid || undefined}
            aria-describedby="pb-sub-url-hint"
            onChange={(event) => {
              setUrl(event.target.value)
              if (error) setError(null)
              if (urlInvalid) setUrlInvalid(false)
            }}
          />
          <div className="pb-nodes-hint" id="pb-sub-url-hint">
            <Icon name="info" size={13} />
            <span>支持 http(s) 订阅地址，本机会直接拉取并解析其中的节点，可能需要几秒钟。</span>
          </div>
        </div>

        <div className="pb-nodes-field">
          <label className="pb-nodes-field-label" htmlFor="pb-sub-name">
            <span>名称</span>
            <em>可选</em>
          </label>
          <input
            id="pb-sub-name"
            className="pb-nodes-text-input"
            type="text"
            autoComplete="off"
            maxLength={60}
            value={name}
            disabled={pending}
            placeholder="给订阅起个名字，便于识别"
            onChange={(event) => setName(event.target.value)}
          />
        </div>

        <FormError message={error} />
      </form>
    </Modal>
  )
}

/* ─────────────────────── manual add node modal ──────────────────────── */

type ManualProtocol = 'vless' | 'vmess' | 'trojan' | 'ss' | 'hysteria2' | 'tuic'
type ManualNetwork = 'tcp' | 'ws' | 'grpc' | 'http' | 'httpupgrade' | 'xhttp'
type ManualFlow = '' | 'xtls-rprx-vision' | 'xtls-rprx-vision-udp443'
type ManualSecurity = 'auto' | 'aes-128-gcm' | 'chacha20-poly1305' | 'none'
type ManualSsMethod =
  | 'aes-128-gcm'
  | 'aes-192-gcm'
  | 'aes-256-gcm'
  | 'chacha20-ietf-poly1305'
  | 'xchacha20-ietf-poly1305'
  | '2022-blake3-aes-128-gcm'
  | '2022-blake3-aes-256-gcm'
  | '2022-blake3-chacha20-poly1305'
type ManualObfs = 'none' | 'salamander'
type ManualCongestion = 'bbr' | 'cubic' | 'new_reno'
type ManualUdpRelay = 'native' | 'quic'
type ManualFingerprint = '' | 'chrome' | 'firefox' | 'safari' | 'edge' | 'ios' | 'android' | 'randomized'

interface ManualNodeForm {
  name: string
  type: ManualProtocol
  server: string
  port: string
  uuid: string
  password: string
  flow: ManualFlow
  alterId: string
  security: ManualSecurity
  method: ManualSsMethod
  obfs: ManualObfs
  obfsPassword: string
  congestion: ManualCongestion
  udpRelay: ManualUdpRelay
  network: ManualNetwork
  wsPath: string
  wsHost: string
  grpcService: string
  httpPath: string
  httpHost: string
  httpupgradePath: string
  httpupgradeHost: string
  xhttpPath: string
  xhttpHost: string
  tlsEnabled: boolean
  tlsSni: string
  alpn: string
  fingerprint: ManualFingerprint
  tlsInsecure: boolean
  realityEnabled: boolean
  realityPublicKey: string
  realityShortId: string
  realityPqv: string
}

type ManualOption<T extends string> = { value: T; label: string }

const MANUAL_PROTOCOL_OPTIONS: ManualOption<ManualProtocol>[] = [
  { value: 'vless', label: 'VLESS' },
  { value: 'vmess', label: 'VMess' },
  { value: 'trojan', label: 'Trojan' },
  { value: 'ss', label: 'Shadowsocks' },
  { value: 'hysteria2', label: 'Hysteria2' },
  { value: 'tuic', label: 'TUIC' },
]

const MANUAL_NETWORK_OPTIONS: ManualOption<ManualNetwork>[] = [
  { value: 'tcp', label: 'TCP' },
  { value: 'ws', label: 'WebSocket' },
  { value: 'grpc', label: 'gRPC' },
  { value: 'http', label: 'HTTP/2' },
  { value: 'httpupgrade', label: 'HTTPUpgrade' },
  { value: 'xhttp', label: 'XHTTP' },
]

const MANUAL_FLOW_OPTIONS: ManualOption<ManualFlow>[] = [
  { value: '', label: 'None' },
  { value: 'xtls-rprx-vision', label: 'xtls-rprx-vision' },
  { value: 'xtls-rprx-vision-udp443', label: 'xtls-rprx-vision-udp443' },
]

const MANUAL_SECURITY_OPTIONS: ManualOption<ManualSecurity>[] = [
  { value: 'auto', label: 'auto' },
  { value: 'aes-128-gcm', label: 'aes-128-gcm' },
  { value: 'chacha20-poly1305', label: 'chacha20-poly1305' },
  { value: 'none', label: 'none' },
]

const MANUAL_SS_METHOD_OPTIONS: ManualOption<ManualSsMethod>[] = [
  { value: 'aes-128-gcm', label: 'aes-128-gcm' },
  { value: 'aes-192-gcm', label: 'aes-192-gcm' },
  { value: 'aes-256-gcm', label: 'aes-256-gcm' },
  { value: 'chacha20-ietf-poly1305', label: 'chacha20-ietf-poly1305' },
  { value: 'xchacha20-ietf-poly1305', label: 'xchacha20-ietf-poly1305' },
  { value: '2022-blake3-aes-128-gcm', label: '2022-blake3-aes-128-gcm' },
  { value: '2022-blake3-aes-256-gcm', label: '2022-blake3-aes-256-gcm' },
  { value: '2022-blake3-chacha20-poly1305', label: '2022-blake3-chacha20-poly1305' },
]

const MANUAL_OBFS_OPTIONS: ManualOption<ManualObfs>[] = [
  { value: 'none', label: 'none' },
  { value: 'salamander', label: 'salamander' },
]

const MANUAL_CONGESTION_OPTIONS: ManualOption<ManualCongestion>[] = [
  { value: 'bbr', label: 'bbr' },
  { value: 'cubic', label: 'cubic' },
  { value: 'new_reno', label: 'new_reno' },
]

const MANUAL_UDP_RELAY_OPTIONS: ManualOption<ManualUdpRelay>[] = [
  { value: 'native', label: 'native' },
  { value: 'quic', label: 'quic' },
]

const MANUAL_FINGERPRINT_OPTIONS: ManualOption<ManualFingerprint>[] = [
  { value: '', label: '默认（不设置）' },
  { value: 'chrome', label: 'chrome' },
  { value: 'firefox', label: 'firefox' },
  { value: 'safari', label: 'safari' },
  { value: 'edge', label: 'edge' },
  { value: 'ios', label: 'ios' },
  { value: 'android', label: 'android' },
  { value: 'randomized', label: 'randomized' },
]

const MANUAL_PROTOCOL_DEFAULTS: Record<
  ManualProtocol,
  { tlsEnabled: boolean; fingerprint: ManualFingerprint; alpn: string }
> = {
  vless: { tlsEnabled: true, fingerprint: 'chrome', alpn: '' },
  vmess: { tlsEnabled: false, fingerprint: '', alpn: '' },
  trojan: { tlsEnabled: true, fingerprint: '', alpn: '' },
  ss: { tlsEnabled: false, fingerprint: '', alpn: '' },
  hysteria2: { tlsEnabled: true, fingerprint: '', alpn: '' },
  tuic: { tlsEnabled: true, fingerprint: '', alpn: 'h3' },
}

function manualFormDefaults(type: ManualProtocol): ManualNodeForm {
  const protocolDefaults = MANUAL_PROTOCOL_DEFAULTS[type]
  return {
    name: '',
    type,
    server: '',
    port: '443',
    uuid: '',
    password: '',
    flow: '',
    alterId: '0',
    security: 'auto',
    method: 'aes-256-gcm',
    obfs: 'none',
    obfsPassword: '',
    congestion: 'bbr',
    udpRelay: 'native',
    network: 'tcp',
    wsPath: '/',
    wsHost: '',
    grpcService: '',
    httpPath: '/',
    httpHost: '',
    httpupgradePath: '/',
    httpupgradeHost: '',
    xhttpPath: '/',
    xhttpHost: '',
    tlsEnabled: protocolDefaults.tlsEnabled,
    tlsSni: '',
    alpn: protocolDefaults.alpn,
    fingerprint: protocolDefaults.fingerprint,
    tlsInsecure: false,
    realityEnabled: false,
    realityPublicKey: '',
    realityShortId: '',
    realityPqv: '',
  }
}

function manualOptionLabel<T extends string>(options: ManualOption<T>[], value: T): string {
  return options.find((option) => option.value === value)?.label || value
}

function putManualText(target: Record<string, unknown>, key: string, value: string): void {
  const text = value.trim()
  if (text) target[key] = text
}

/**
 * Convert the manual form into the flat, web-compatible config fields accepted
 * by `POST /api/desktop/nodes`. The engine owns sing-box normalization; the UI
 * only sends the fields that belong to the selected protocol / transport.
 */
function buildManualNodeConfig(form: ManualNodeForm): Record<string, unknown> {
  const config: Record<string, unknown> = {}
  const { type } = form

  if (type === 'vless' || type === 'vmess' || type === 'tuic') putManualText(config, 'uuid', form.uuid)
  if (type === 'trojan' || type === 'ss' || type === 'hysteria2' || type === 'tuic') {
    putManualText(config, 'password', form.password)
  }

  if (type === 'vless') {
    putManualText(config, 'flow', form.flow)
  } else if (type === 'vmess') {
    const alterText = form.alterId.trim()
    const alterId = alterText === '' ? 0 : Number(alterText)
    config.alter_id = Number.isFinite(alterId) ? alterId : 0
    config.security = form.security || 'auto'
  } else if (type === 'ss') {
    config.method = form.method
  } else if (type === 'hysteria2') {
    if (form.obfs !== 'none') {
      config.obfs = form.obfs
      putManualText(config, 'obfs_password', form.obfsPassword)
    }
  } else if (type === 'tuic') {
    config.congestion_control = form.congestion || 'bbr'
    config.udp_relay_mode = form.udpRelay || 'native'
  }

  if (type === 'vless' || type === 'vmess' || type === 'trojan') {
    config.network = form.network
    if (form.network === 'ws') {
      putManualText(config, 'ws_path', form.wsPath)
      putManualText(config, 'ws_host', form.wsHost)
    } else if (form.network === 'grpc') {
      putManualText(config, 'grpc_service_name', form.grpcService)
    } else if (form.network === 'http') {
      putManualText(config, 'http_path', form.httpPath)
      putManualText(config, 'http_host', form.httpHost)
    } else if (form.network === 'httpupgrade') {
      putManualText(config, 'httpupgrade_path', form.httpupgradePath)
      putManualText(config, 'httpupgrade_host', form.httpupgradeHost)
    } else if (form.network === 'xhttp') {
      putManualText(config, 'xhttp_path', form.xhttpPath)
      putManualText(config, 'xhttp_host', form.xhttpHost)
    }
  }

  if (type !== 'ss') {
    const tlsLocked = type === 'hysteria2' || type === 'tuic'
    const tlsOn = tlsLocked ? true : form.tlsEnabled
    config.tls_enabled = tlsOn
    if (tlsOn) {
      putManualText(config, 'tls_server_name', form.tlsSni)
      putManualText(config, 'alpn', form.alpn)
      if (type === 'tuic' && !config.alpn) config.alpn = 'h3'
      config.tls_insecure = Boolean(form.tlsInsecure)
      putManualText(config, 'fingerprint', form.fingerprint)
      if (type === 'vless' && form.realityEnabled) {
        config.reality_enabled = true
        putManualText(config, 'reality_public_key', form.realityPublicKey)
        putManualText(config, 'reality_short_id', form.realityShortId)
        putManualText(config, 'reality_mldsa65_verify', form.realityPqv)
      }
    }
  }

  return config
}

function ManualField({
  id,
  label,
  note,
  hint,
  className,
  children,
}: {
  id: string
  label: string
  note?: string
  hint?: string
  className?: string
  children: ReactNode
}) {
  return (
    <div className={cn('pb-nodes-field', className)}>
      <div className="pb-nodes-field-head">
        <label className="pb-nodes-field-label" htmlFor={id}>
          {label}
        </label>
        {note && <span className="pb-nodes-field-note">{note}</span>}
      </div>
      {children}
      {hint && (
        <div className="pb-nodes-hint" id={`${id}-hint`}>
          <Icon name="info" size={13} />
          <span>{hint}</span>
        </div>
      )}
    </div>
  )
}

function ManualSelectWrap({ children }: { children: ReactNode }) {
  return (
    <span className="pb-nodes-select-wrap">
      {children}
      <Icon name="chevron-down" size={14} className="pb-nodes-select-chevron" />
    </span>
  )
}

function ManualToggle({
  id,
  label,
  checked,
  onChange,
  disabled,
}: {
  id: string
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
}) {
  return (
    <label className={cn('pb-nodes-toggle-label', disabled && 'is-disabled')} htmlFor={id}>
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="pb-nodes-checkbox" aria-hidden="true">
        <Icon name="check" size={11} strokeWidth={2.6} />
      </span>
      <span>{label}</span>
    </label>
  )
}

function ManualAddNodeModal({
  onClose,
  onSynced,
}: {
  onClose: () => void
  onSynced: (res: NodeMutationResponse) => Promise<void>
}) {
  const { notify } = usePbox()
  const [form, setForm] = useState<ManualNodeForm>(() => manualFormDefaults('vless'))
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [invalidField, setInvalidField] = useState<string | null>(null)
  const pendingRef = useRef(false)
  const serverRef = useRef<HTMLInputElement>(null)

  const handleClose = useCallback(() => {
    if (!pendingRef.current) onClose()
  }, [onClose])

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => serverRef.current?.focus())
    return () => window.cancelAnimationFrame(frame)
  }, [])

  const clearError = () => {
    setError(null)
    setInvalidField(null)
  }

  function updateField<K extends keyof ManualNodeForm>(key: K, value: ManualNodeForm[K]) {
    setForm((prev) => ({ ...prev, [key]: value }))
    clearError()
  }

  const type = form.type
  const isVless = type === 'vless'
  const supportsTransport = type === 'vless' || type === 'vmess' || type === 'trojan'
  const supportsTls = type !== 'ss'
  const tlsLocked = type === 'hysteria2' || type === 'tuic'
  const tlsOn = supportsTls && (tlsLocked || form.tlsEnabled)
  const protocolLabel = manualOptionLabel(MANUAL_PROTOCOL_OPTIONS, type)
  const networkLabel = manualOptionLabel(MANUAL_NETWORK_OPTIONS, form.network)

  const handleTypeChange = (next: ManualProtocol) => {
    setForm((prev) => {
      const fresh = manualFormDefaults(next)
      return { ...fresh, name: prev.name, server: prev.server, port: prev.port }
    })
    clearError()
  }

  const handleTlsToggle = (enabled: boolean) => {
    setForm((prev) => {
      if (prev.type === 'hysteria2' || prev.type === 'tuic') return prev
      if (enabled) return { ...prev, tlsEnabled: true }
      return {
        ...prev,
        tlsEnabled: false,
        realityEnabled: false,
        realityPublicKey: '',
        realityShortId: '',
        realityPqv: '',
      }
    })
    clearError()
  }

  const focusInvalid = (field: string) => {
    window.requestAnimationFrame(() => {
      const element = document.getElementById(field)
      if (!(element instanceof HTMLElement)) return
      element.focus({ preventScroll: true })
      element.scrollIntoView({ block: 'center', inline: 'nearest' })
    })
  }

  const validate = (): { message: string; field: string } | null => {
    if (!form.server.trim()) return { message: '请填写服务器地址。', field: 'pb-manual-server' }
    const portText = form.port.trim()
    const portNumber = Number(portText)
    if (!/^\d+$/.test(portText) || !Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) {
      return { message: '端口必须是 1–65535 的整数。', field: 'pb-manual-port' }
    }
    if (type === 'vless' || type === 'vmess' || type === 'tuic') {
      if (!form.uuid.trim()) return { message: '请填写 UUID。', field: 'pb-manual-uuid' }
    }
    if (type === 'trojan' || type === 'ss' || type === 'hysteria2' || type === 'tuic') {
      if (!form.password.trim()) return { message: '请填写密码。', field: 'pb-manual-password' }
    }
    if (type === 'ss' && !form.method) return { message: '请选择加密方法。', field: 'pb-manual-method' }
    if (type === 'hysteria2' && form.obfs === 'salamander' && !form.obfsPassword.trim()) {
      return { message: '启用 salamander 混淆时请填写混淆密码。', field: 'pb-manual-obfs-password' }
    }
    if (type === 'vmess') {
      const alterText = form.alterId.trim()
      const alterId = alterText === '' ? 0 : Number(alterText)
      if (!Number.isInteger(alterId) || alterId < 0) {
        return { message: 'Alter ID 必须是不小于 0 的整数。', field: 'pb-manual-alter-id' }
      }
    }
    if (type === 'vless' && form.tlsEnabled && form.realityEnabled && !form.realityPublicKey.trim()) {
      return { message: '请填写 REALITY 公钥。', field: 'pb-manual-reality-public-key' }
    }
    return null
  }

  const submit = async () => {
    if (pendingRef.current) return
    const invalid = validate()
    if (invalid) {
      setError(invalid.message)
      setInvalidField(invalid.field)
      focusInvalid(invalid.field)
      return
    }

    const name = form.name.trim()
    const server = form.server.trim()
    const serverPort = Number(form.port.trim())
    const config = buildManualNodeConfig(form)
    pendingRef.current = true
    setPending(true)
    setError(null)
    setInvalidField(null)
    try {
      const res = await api.addNode({
        name: name || undefined,
        type: form.type,
        server,
        serverPort,
        config,
      })
      const created = res?.node
      const label = created?.name || name || `${server}:${serverPort}`
      notify('success', '已添加节点', `${clipText(label, 40)} 已保存到本机，可直接测速与切换`)
      await onSynced(res)
    } catch (err) {
      const message = errorMessage(err)
      setError(message)
      setInvalidField(null)
      notify('error', '添加节点失败', message)
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }

  return (
    <Modal
      title="手动添加节点"
      subtitle="不粘贴分享链接，直接填写协议、服务器与凭证；由本机引擎校验后保存为手动节点。"
      onClose={handleClose}
      size="lg"
      className="pb-nodes-modal pb-nodes-manual-modal"
      footer={
        <div className="pb-nodes-modal-actions">
          <button type="button" className="btn ghost" onClick={handleClose} disabled={pending}>
            取消
          </button>
          <button
            type="submit"
            id="pb-manual-submit"
            form="pb-manual-node-form"
            className="btn primary pb-nodes-submit"
            disabled={pending}
            aria-busy={pending || undefined}
          >
            {pending ? <span className="pb-nodes-spinner" aria-hidden="true" /> : <Icon name="check" size={15} />}
            <span>{pending ? '正在保存…' : '保存节点'}</span>
          </button>
        </div>
      }
    >
      <form
        id="pb-manual-node-form"
        className="pb-nodes-form pb-nodes-manual-form"
        noValidate
        aria-busy={pending || undefined}
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <FormError message={error} />

        <div className="pb-nodes-grid-2">
          <ManualField id="pb-manual-name" label="节点名称" note="可选">
            <input
              id="pb-manual-name"
              className="pb-nodes-text-input"
              type="text"
              autoComplete="off"
              maxLength={60}
              value={form.name}
              disabled={pending}
              placeholder="如：美国节点 01"
              onChange={(event) => updateField('name', event.target.value)}
            />
          </ManualField>
          <ManualField id="pb-manual-type" label="协议类型">
            <ManualSelectWrap>
              <select
                id="pb-manual-type"
                value={form.type}
                disabled={pending}
                onChange={(event) => handleTypeChange(event.target.value as ManualProtocol)}
              >
                {MANUAL_PROTOCOL_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </ManualSelectWrap>
          </ManualField>
        </div>

        <div className="pb-nodes-grid-server">
          <ManualField id="pb-manual-server" label="服务器地址" note="必填">
            <input
              ref={serverRef}
              id="pb-manual-server"
              className="pb-nodes-text-input"
              type="text"
              inputMode="url"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              required
              value={form.server}
              disabled={pending}
              placeholder="example.com 或 1.2.3.4"
              aria-invalid={invalidField === 'pb-manual-server' || undefined}
              onChange={(event) => updateField('server', event.target.value)}
            />
          </ManualField>
          <ManualField id="pb-manual-port" label="端口" note="必填">
            <input
              id="pb-manual-port"
              type="number"
              inputMode="numeric"
              min={1}
              max={65535}
              step={1}
              required
              value={form.port}
              disabled={pending}
              placeholder="443"
              aria-invalid={invalidField === 'pb-manual-port' || undefined}
              onChange={(event) => updateField('port', event.target.value)}
            />
          </ManualField>
        </div>

        <div className="pb-nodes-section">
          <div className="pb-nodes-section-title">
            <Icon name="key" size={13} />
            <span>协议凭证</span>
            <em>{protocolLabel}</em>
          </div>

          {type === 'vless' && (
            <div className="pb-nodes-grid-2">
              <ManualField id="pb-manual-uuid" label="UUID" note="必填">
                <input
                  id="pb-manual-uuid"
                  type="text"
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  required
                  value={form.uuid}
                  disabled={pending}
                  placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                  aria-invalid={invalidField === 'pb-manual-uuid' || undefined}
                  onChange={(event) => updateField('uuid', event.target.value)}
                />
              </ManualField>
              <ManualField id="pb-manual-flow" label="流控 Flow">
                <ManualSelectWrap>
                  <select
                    id="pb-manual-flow"
                    value={form.flow}
                    disabled={pending}
                    onChange={(event) => updateField('flow', event.target.value as ManualFlow)}
                  >
                    {MANUAL_FLOW_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </ManualSelectWrap>
              </ManualField>
            </div>
          )}

          {type === 'vmess' && (
            <div className="pb-nodes-grid-2">
              <ManualField id="pb-manual-uuid" label="UUID" note="必填" className="pb-nodes-span-all">
                <input
                  id="pb-manual-uuid"
                  type="text"
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  required
                  value={form.uuid}
                  disabled={pending}
                  placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                  aria-invalid={invalidField === 'pb-manual-uuid' || undefined}
                  onChange={(event) => updateField('uuid', event.target.value)}
                />
              </ManualField>
              <ManualField id="pb-manual-alter-id" label="Alter ID" note="默认 0">
                <input
                  id="pb-manual-alter-id"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  value={form.alterId}
                  disabled={pending}
                  placeholder="0"
                  aria-invalid={invalidField === 'pb-manual-alter-id' || undefined}
                  onChange={(event) => updateField('alterId', event.target.value)}
                />
              </ManualField>
              <ManualField id="pb-manual-security" label="加密方式">
                <ManualSelectWrap>
                  <select
                    id="pb-manual-security"
                    value={form.security}
                    disabled={pending}
                    onChange={(event) => updateField('security', event.target.value as ManualSecurity)}
                  >
                    {MANUAL_SECURITY_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </ManualSelectWrap>
              </ManualField>
            </div>
          )}

          {type === 'trojan' && (
            <ManualField id="pb-manual-password" label="密码" note="必填">
              <input
                id="pb-manual-password"
                type="password"
                autoComplete="off"
                spellCheck={false}
                required
                value={form.password}
                disabled={pending}
                placeholder="Trojan 密码"
                aria-invalid={invalidField === 'pb-manual-password' || undefined}
                onChange={(event) => updateField('password', event.target.value)}
              />
            </ManualField>
          )}

          {type === 'ss' && (
            <div className="pb-nodes-grid-2">
              <ManualField id="pb-manual-method" label="加密方法" note="必填">
                <ManualSelectWrap>
                  <select
                    id="pb-manual-method"
                    value={form.method}
                    disabled={pending}
                    aria-invalid={invalidField === 'pb-manual-method' || undefined}
                    onChange={(event) => updateField('method', event.target.value as ManualSsMethod)}
                  >
                    {MANUAL_SS_METHOD_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </ManualSelectWrap>
              </ManualField>
              <ManualField id="pb-manual-password" label="密码" note="必填">
                <input
                  id="pb-manual-password"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  required
                  value={form.password}
                  disabled={pending}
                  placeholder="Shadowsocks 密码"
                  aria-invalid={invalidField === 'pb-manual-password' || undefined}
                  onChange={(event) => updateField('password', event.target.value)}
                />
              </ManualField>
            </div>
          )}

          {type === 'hysteria2' && (
            <div className="pb-nodes-grid-2">
              <ManualField id="pb-manual-password" label="密码" note="必填">
                <input
                  id="pb-manual-password"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  required
                  value={form.password}
                  disabled={pending}
                  placeholder="Hysteria2 密码"
                  aria-invalid={invalidField === 'pb-manual-password' || undefined}
                  onChange={(event) => updateField('password', event.target.value)}
                />
              </ManualField>
              <ManualField id="pb-manual-obfs" label="混淆">
                <ManualSelectWrap>
                  <select
                    id="pb-manual-obfs"
                    value={form.obfs}
                    disabled={pending}
                    onChange={(event) => updateField('obfs', event.target.value as ManualObfs)}
                  >
                    {MANUAL_OBFS_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </ManualSelectWrap>
              </ManualField>
              {form.obfs === 'salamander' && (
                <ManualField id="pb-manual-obfs-password" label="混淆密码" note="必填" className="pb-nodes-span-all">
                  <input
                    id="pb-manual-obfs-password"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    required
                    value={form.obfsPassword}
                    disabled={pending}
                    placeholder="salamander 混淆密码"
                    aria-invalid={invalidField === 'pb-manual-obfs-password' || undefined}
                    onChange={(event) => updateField('obfsPassword', event.target.value)}
                  />
                </ManualField>
              )}
            </div>
          )}

          {type === 'tuic' && (
            <div className="pb-nodes-grid-2">
              <ManualField id="pb-manual-uuid" label="UUID" note="必填">
                <input
                  id="pb-manual-uuid"
                  type="text"
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  required
                  value={form.uuid}
                  disabled={pending}
                  placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                  aria-invalid={invalidField === 'pb-manual-uuid' || undefined}
                  onChange={(event) => updateField('uuid', event.target.value)}
                />
              </ManualField>
              <ManualField id="pb-manual-password" label="密码" note="必填">
                <input
                  id="pb-manual-password"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  required
                  value={form.password}
                  disabled={pending}
                  placeholder="TUIC 密码"
                  aria-invalid={invalidField === 'pb-manual-password' || undefined}
                  onChange={(event) => updateField('password', event.target.value)}
                />
              </ManualField>
              <ManualField id="pb-manual-congestion" label="拥塞控制">
                <ManualSelectWrap>
                  <select
                    id="pb-manual-congestion"
                    value={form.congestion}
                    disabled={pending}
                    onChange={(event) => updateField('congestion', event.target.value as ManualCongestion)}
                  >
                    {MANUAL_CONGESTION_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </ManualSelectWrap>
              </ManualField>
              <ManualField id="pb-manual-udp-relay" label="UDP 中继模式">
                <ManualSelectWrap>
                  <select
                    id="pb-manual-udp-relay"
                    value={form.udpRelay}
                    disabled={pending}
                    onChange={(event) => updateField('udpRelay', event.target.value as ManualUdpRelay)}
                  >
                    {MANUAL_UDP_RELAY_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </ManualSelectWrap>
              </ManualField>
            </div>
          )}
        </div>

        {supportsTransport && (
          <div className="pb-nodes-section">
            <div className="pb-nodes-section-title">
              <Icon name="network" size={13} />
              <span>传输设置</span>
              <em>{networkLabel}</em>
            </div>
            <div className="pb-nodes-grid-2">
              <ManualField
                id="pb-manual-network"
                label="传输协议"
                hint={form.network === 'tcp' ? 'TCP 直连，无需额外传输参数。' : undefined}
              >
                <ManualSelectWrap>
                  <select
                    id="pb-manual-network"
                    value={form.network}
                    disabled={pending}
                    onChange={(event) => updateField('network', event.target.value as ManualNetwork)}
                  >
                    {MANUAL_NETWORK_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </ManualSelectWrap>
              </ManualField>

              {form.network === 'ws' && (
                <>
                  <ManualField id="pb-manual-ws-path" label="WebSocket 路径" note="可选" hint="路径支持 ?ed=2048 早数据">
                    <input
                      id="pb-manual-ws-path"
                      className="pb-nodes-text-input"
                      type="text"
                      autoComplete="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      value={form.wsPath}
                      disabled={pending}
                      placeholder="/"
                      aria-describedby="pb-manual-ws-path-hint"
                      onChange={(event) => updateField('wsPath', event.target.value)}
                    />
                  </ManualField>
                  <ManualField id="pb-manual-ws-host" label="WebSocket Host" note="可选">
                    <input
                      id="pb-manual-ws-host"
                      className="pb-nodes-text-input"
                      type="text"
                      autoComplete="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      value={form.wsHost}
                      disabled={pending}
                      placeholder="cdn.example.com"
                      onChange={(event) => updateField('wsHost', event.target.value)}
                    />
                  </ManualField>
                </>
              )}

              {form.network === 'grpc' && (
                <ManualField id="pb-manual-grpc-service" label="gRPC 服务名" note="可选">
                  <input
                    id="pb-manual-grpc-service"
                    className="pb-nodes-text-input"
                    type="text"
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    value={form.grpcService}
                    disabled={pending}
                    placeholder="如：my-service"
                    onChange={(event) => updateField('grpcService', event.target.value)}
                  />
                </ManualField>
              )}

              {form.network === 'http' && (
                <>
                  <ManualField id="pb-manual-http-path" label="HTTP/2 路径" note="可选">
                    <input
                      id="pb-manual-http-path"
                      className="pb-nodes-text-input"
                      type="text"
                      autoComplete="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      value={form.httpPath}
                      disabled={pending}
                      placeholder="/"
                      onChange={(event) => updateField('httpPath', event.target.value)}
                    />
                  </ManualField>
                  <ManualField id="pb-manual-http-host" label="HTTP/2 Host" note="可选" hint="多个 Host 用逗号分隔">
                    <input
                      id="pb-manual-http-host"
                      className="pb-nodes-text-input"
                      type="text"
                      autoComplete="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      value={form.httpHost}
                      disabled={pending}
                      placeholder="h.example.com,www.example.com"
                      aria-describedby="pb-manual-http-host-hint"
                      onChange={(event) => updateField('httpHost', event.target.value)}
                    />
                  </ManualField>
                </>
              )}

              {form.network === 'httpupgrade' && (
                <>
                  <ManualField id="pb-manual-httpupgrade-path" label="HTTPUpgrade 路径" note="可选">
                    <input
                      id="pb-manual-httpupgrade-path"
                      className="pb-nodes-text-input"
                      type="text"
                      autoComplete="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      value={form.httpupgradePath}
                      disabled={pending}
                      placeholder="/"
                      onChange={(event) => updateField('httpupgradePath', event.target.value)}
                    />
                  </ManualField>
                  <ManualField id="pb-manual-httpupgrade-host" label="HTTPUpgrade Host" note="可选">
                    <input
                      id="pb-manual-httpupgrade-host"
                      className="pb-nodes-text-input"
                      type="text"
                      autoComplete="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      value={form.httpupgradeHost}
                      disabled={pending}
                      placeholder="u.example.com"
                      onChange={(event) => updateField('httpupgradeHost', event.target.value)}
                    />
                  </ManualField>
                </>
              )}

              {form.network === 'xhttp' && (
                <>
                  <ManualField id="pb-manual-xhttp-path" label="XHTTP 路径" note="可选">
                    <input
                      id="pb-manual-xhttp-path"
                      className="pb-nodes-text-input"
                      type="text"
                      autoComplete="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      value={form.xhttpPath}
                      disabled={pending}
                      placeholder="/"
                      onChange={(event) => updateField('xhttpPath', event.target.value)}
                    />
                  </ManualField>
                  <ManualField id="pb-manual-xhttp-host" label="XHTTP Host" note="可选">
                    <input
                      id="pb-manual-xhttp-host"
                      className="pb-nodes-text-input"
                      type="text"
                      autoComplete="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      value={form.xhttpHost}
                      disabled={pending}
                      placeholder="x.example.com"
                      onChange={(event) => updateField('xhttpHost', event.target.value)}
                    />
                  </ManualField>
                </>
              )}
            </div>
          </div>
        )}

        {supportsTls && (
          <div className="pb-nodes-section">
            <div className="pb-nodes-section-title">
              <Icon name="shield-check" size={13} />
              <span>TLS 与安全</span>
              <em>{tlsLocked ? 'TLS 强制开启' : tlsOn ? 'TLS 已开启' : 'TLS 未开启'}</em>
            </div>
            <div className="pb-nodes-toggle-row">
              <ManualToggle
                id="pb-manual-tls-enabled"
                label="启用 TLS"
                checked={tlsOn}
                disabled={pending || tlsLocked}
                onChange={handleTlsToggle}
              />
              <span className="pb-nodes-toggle-note">
                {tlsLocked
                  ? 'Hysteria2 / TUIC 基于 TLS，始终开启'
                  : '关闭后不发送 SNI、ALPN 等 TLS 参数，由协议与引擎决定最终连接方式'}
              </span>
            </div>
            {tlsOn && (
              <>
                <div className="pb-nodes-grid-3">
                  <ManualField id="pb-manual-tls-sni" label="TLS SNI" note="可选">
                    <input
                      id="pb-manual-tls-sni"
                      className="pb-nodes-text-input"
                      type="text"
                      autoComplete="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      value={form.tlsSni}
                      disabled={pending}
                      placeholder="如 example.com"
                      onChange={(event) => updateField('tlsSni', event.target.value)}
                    />
                  </ManualField>
                  <ManualField id="pb-manual-alpn" label="ALPN" note="可选" hint="多个值用逗号分隔">
                    <input
                      id="pb-manual-alpn"
                      className="pb-nodes-text-input"
                      type="text"
                      autoComplete="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      value={form.alpn}
                      disabled={pending}
                      placeholder="h2,http/1.1"
                      aria-describedby="pb-manual-alpn-hint"
                      onChange={(event) => updateField('alpn', event.target.value)}
                    />
                  </ManualField>
                  <ManualField id="pb-manual-fingerprint" label="uTLS 指纹" note="可选">
                    <ManualSelectWrap>
                      <select
                        id="pb-manual-fingerprint"
                        value={form.fingerprint}
                        disabled={pending}
                        onChange={(event) => updateField('fingerprint', event.target.value as ManualFingerprint)}
                      >
                        {MANUAL_FINGERPRINT_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </ManualSelectWrap>
                  </ManualField>
                </div>

                <div className="pb-nodes-toggle-row">
                  <ManualToggle
                    id="pb-manual-tls-insecure"
                    label="跳过证书验证"
                    checked={form.tlsInsecure}
                    disabled={pending}
                    onChange={(checked) => updateField('tlsInsecure', checked)}
                  />
                  <span className="pb-nodes-toggle-note">跳过服务器证书校验，仅建议在自签证书测试时使用</span>
                </div>

                {isVless && (
                  <div className={cn('pb-nodes-reality', form.realityEnabled && 'is-on')}>
                    <div className="pb-nodes-toggle-row">
                      <ManualToggle
                        id="pb-manual-reality-enabled"
                        label="启用 REALITY"
                        checked={form.realityEnabled}
                        disabled={pending}
                        onChange={(checked) => updateField('realityEnabled', checked)}
                      />
                      <span className="pb-nodes-toggle-note">VLESS 专属：借用真实站点证书伪装 TLS 握手</span>
                    </div>
                    {form.realityEnabled && (
                      <div className="pb-nodes-reality-body">
                        <div className="pb-nodes-grid-2">
                          <ManualField id="pb-manual-reality-public-key" label="REALITY 公钥" note="必填">
                            <input
                              id="pb-manual-reality-public-key"
                              type="text"
                              autoComplete="off"
                              autoCapitalize="off"
                              spellCheck={false}
                              required
                              value={form.realityPublicKey}
                              disabled={pending}
                              placeholder="粘贴服务端 REALITY 公钥"
                              aria-invalid={invalidField === 'pb-manual-reality-public-key' || undefined}
                              onChange={(event) => updateField('realityPublicKey', event.target.value)}
                            />
                          </ManualField>
                          <ManualField id="pb-manual-reality-short-id" label="Short ID" note="可选">
                            <input
                              id="pb-manual-reality-short-id"
                              type="text"
                              autoComplete="off"
                              autoCapitalize="off"
                              spellCheck={false}
                              value={form.realityShortId}
                              disabled={pending}
                              placeholder="可留空，如 abcd"
                              onChange={(event) => updateField('realityShortId', event.target.value)}
                            />
                          </ManualField>
                          <ManualField
                            id="pb-manual-reality-pqv"
                            label="REALITY 后量子验证 (pqv)"
                            note="可选"
                            className="pb-nodes-span-all"
                          >
                            <input
                              id="pb-manual-reality-pqv"
                              type="text"
                              autoComplete="off"
                              autoCapitalize="off"
                              spellCheck={false}
                              value={form.realityPqv}
                              disabled={pending}
                              placeholder="ML-DSA-65 verify key，可留空"
                              onChange={(event) => updateField('realityPqv', event.target.value)}
                            />
                          </ManualField>
                        </div>
                        <div className="pb-nodes-hint">
                          <Icon name="info" size={13} />
                          <span>公钥必填，指纹建议 Chrome（若留空引擎会自动用 chrome）。</span>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        <div className="pb-nodes-hint pb-nodes-manual-note" id="pb-manual-note">
          <Icon name="shield-check" size={14} />
          <span>
            手动节点只保存在本机，不会上传；保存后可在节点列表测速、启用、切换。支持 VLESS / VMess / Trojan / Shadowsocks / Hysteria2 /
            TUIC。
          </span>
        </div>
      </form>
    </Modal>
  )
}

/* ─────────────────────────── delete node modal ──────────────────────────── */

function DeleteNodeModal({
  node,
  subscriptionName,
  onClose,
  onSynced,
}: {
  node: NodeItem
  subscriptionName?: string
  onClose: () => void
  onSynced: (res: NodeMutationResponse) => Promise<void>
}) {
  const { notify, nodeLabels } = usePbox()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pendingRef = useRef(false)

  const label = nodeLabels[node.id]?.label || node.name
  const code = nodeLabels[node.id]?.code || 'UNKNOWN'
  const handleClose = useCallback(() => {
    if (!pendingRef.current) onClose()
  }, [onClose])

  const submit = async () => {
    if (pendingRef.current) return
    pendingRef.current = true
    setPending(true)
    setError(null)
    try {
      const res = await api.deleteNode(node.id)
      await onSynced(res)
      notify(
        'success',
        '节点已删除',
        subscriptionName ? `${label} 已移除；对应订阅下次刷新时可能重新导入` : `${label} 已从本机移除`,
      )
    } catch (err) {
      const message = errorMessage(err)
      setError(message)
      notify('error', '删除节点失败', message)
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }

  return (
    <Modal
      title="删除节点"
      subtitle="删除后无法恢复，并会立即刷新当前核心配置。"
      onClose={handleClose}
      size="sm"
      className="pb-nodes-modal"
      footer={
        <div className="pb-nodes-modal-actions">
          <button type="button" className="btn ghost" onClick={handleClose} disabled={pending}>
            取消
          </button>
          <button
            type="submit"
            form="pb-delete-node-form"
            className="btn pb-nodes-danger pb-nodes-submit"
            disabled={pending}
            aria-busy={pending || undefined}
          >
            {pending ? <span className="pb-nodes-spinner" aria-hidden="true" /> : <Icon name="trash-2" size={15} />}
            <span>{pending ? '删除中…' : '删除节点'}</span>
          </button>
        </div>
      }
    >
      <form
        id="pb-delete-node-form"
        className="pb-nodes-confirm"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <p className="pb-nodes-confirm-lead">
          确定要删除节点 <strong>{label}</strong> 吗？
        </p>
        <div className="pb-nodes-confirm-target">
          <RegionFlag code={code} />
          <span>
            <strong>{label}</strong>
            <small title={node.name}>
              {node.name}
              {node.server ? ` · ${node.server}:${node.serverPort}` : ''}
            </small>
          </span>
        </div>
        <div className="pb-nodes-confirm-note">
          <Icon name="info" size={14} />
          <span>节点将从本机节点列表和当前核心配置中移除，无法恢复；已测得的延迟记录也会一并清除。</span>
        </div>
        {subscriptionName && (
          <div className="pb-nodes-confirm-note pb-nodes-confirm-note-warn">
            <Icon name="link-2" size={14} />
            <span>该节点来自订阅「{subscriptionName}」，下次刷新该订阅时可能会重新出现；如需彻底移除，请删除对应订阅。</span>
          </div>
        )}
        <FormError message={error} />
      </form>
    </Modal>
  )
}

/* ──────────────────────── delete subscription modal ─────────────────────── */

function DeleteSubscriptionModal({
  subscription,
  onClose,
  onSynced,
}: {
  subscription: SubscriptionView
  onClose: () => void
  onSynced: (res: NodeMutationResponse) => Promise<void>
}) {
  const { notify } = usePbox()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pendingRef = useRef(false)

  const label = subscription.name || '未命名订阅'
  const count = Number.isFinite(subscription.nodeCount) ? Math.max(0, subscription.nodeCount) : 0
  const handleClose = useCallback(() => {
    if (!pendingRef.current) onClose()
  }, [onClose])

  const submit = async () => {
    if (pendingRef.current) return
    pendingRef.current = true
    setPending(true)
    setError(null)
    try {
      const res = await api.deleteSubscription(subscription.id)
      await onSynced(res)
      notify(
        'success',
        '订阅已删除',
        count > 0 ? `${label} 及其 ${count} 个节点已从本机移除` : `${label} 已从本机移除`,
      )
    } catch (err) {
      const message = errorMessage(err)
      setError(message)
      notify('error', '删除订阅失败', message)
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }

  return (
    <Modal
      title="删除订阅"
      subtitle="删除订阅会一并移除它导入的节点，操作无法恢复。"
      onClose={handleClose}
      size="sm"
      className="pb-nodes-modal"
      footer={
        <div className="pb-nodes-modal-actions">
          <button type="button" className="btn ghost" onClick={handleClose} disabled={pending}>
            取消
          </button>
          <button
            type="submit"
            form="pb-delete-sub-form"
            className="btn pb-nodes-danger pb-nodes-submit"
            disabled={pending}
            aria-busy={pending || undefined}
          >
            {pending ? <span className="pb-nodes-spinner" aria-hidden="true" /> : <Icon name="trash-2" size={15} />}
            <span>{pending ? '删除中…' : '删除订阅'}</span>
          </button>
        </div>
      }
    >
      <form
        id="pb-delete-sub-form"
        className="pb-nodes-confirm"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <p className="pb-nodes-confirm-lead">
          确定要删除订阅 <strong>{label}</strong> 吗？
        </p>
        <div className="pb-nodes-confirm-target">
          <span className="pb-nodes-confirm-sub-icon" aria-hidden="true">
            <Icon name="link-2" size={17} />
          </span>
          <span>
            <strong>{label}</strong>
            <small title={subscription.url}>{subscription.url}</small>
          </span>
        </div>
        <div className="pb-nodes-confirm-note pb-nodes-confirm-note-danger">
          <Icon name="circle-alert" size={14} />
          <span>
            将同时移除该订阅导入的 {count} 个节点，无法恢复；其他订阅和手动添加的节点不受影响。
          </span>
        </div>
        <FormError message={error} />
      </form>
    </Modal>
  )
}

/* ─────────────────────── delete selected nodes modal ────────────────────── */

function DeleteBatchNodesModal({
  nodes: targetNodes,
  onClose,
  onSynced,
}: {
  nodes: NodeItem[]
  onClose: () => void
  onSynced: (res: NodeDeleteBatchResponse) => Promise<void>
}) {
  const { notify, nodeLabels } = usePbox()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pendingRef = useRef(false)

  const count = targetNodes.length
  const ids = useMemo(() => targetNodes.map((node) => node.id), [targetNodes])
  const subscriptionCount = useMemo(
    () => targetNodes.filter((node) => !!node.subscriptionId).length,
    [targetNodes],
  )
  const preview = targetNodes.slice(0, 8)
  const hiddenCount = Math.max(0, targetNodes.length - preview.length)

  const handleClose = useCallback(() => {
    if (!pendingRef.current) onClose()
  }, [onClose])

  const submit = async () => {
    if (pendingRef.current || ids.length === 0) return
    pendingRef.current = true
    setPending(true)
    setError(null)
    try {
      const res = await api.deleteNodes({ ids })
      await onSynced(res)
      const deleted = typeof res.deleted === 'number' ? res.deleted : ids.length
      notify(
        'success',
        `已删除 ${deleted} 个节点`,
        subscriptionCount > 0 ? '订阅记录未改变，刷新对应订阅时可能重新导入' : '所选节点已从本机移除',
      )
    } catch (err) {
      const message = errorMessage(err)
      setError(message)
      notify('error', '删除所选节点失败', message)
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }

  return (
    <Modal
      title="删除所选节点"
      subtitle={`将删除选中的 ${count} 个节点，删除后无法恢复。`}
      onClose={handleClose}
      size="sm"
      className="pb-nodes-modal"
      footer={
        <div className="pb-nodes-modal-actions">
          <button type="button" className="btn ghost" onClick={handleClose} disabled={pending}>
            取消
          </button>
          <button
            type="submit"
            form="pb-delete-batch-form"
            className="btn pb-nodes-danger pb-nodes-submit"
            disabled={pending || count === 0}
            aria-busy={pending || undefined}
          >
            {pending ? <span className="pb-nodes-spinner" aria-hidden="true" /> : <Icon name="trash-2" size={15} />}
            <span>{pending ? '删除中…' : `删除 ${count} 个节点`}</span>
          </button>
        </div>
      }
    >
      <form
        id="pb-delete-batch-form"
        className="pb-nodes-confirm"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <p className="pb-nodes-confirm-lead">
          确定要删除选中的 <strong>{count}</strong> 个节点吗？
        </p>
        <ul className="pb-nodes-delete-list" aria-label="将删除的节点">
          {preview.map((node) => {
            const label = nodeLabels[node.id]?.label || node.name
            return (
              <li key={node.id} title={node.name}>
                <span>{clipText(label, 32)}</span>
                {label !== node.name && <small>{clipText(node.name, 32)}</small>}
              </li>
            )
          })}
          {hiddenCount > 0 && <li className="pb-nodes-delete-more">另有 {hiddenCount} 个节点未显示</li>}
        </ul>
        {subscriptionCount > 0 && (
          <div className="pb-nodes-confirm-note pb-nodes-confirm-note-warn">
            <Icon name="circle-alert" size={14} />
            <span>{`其中 ${subscriptionCount} 个节点来自订阅，删除后刷新对应订阅时可能重新导入；如需彻底移除整个订阅组，请使用分组上的「删除本组」并同时删除订阅。`}</span>
          </div>
        )}
        <FormError message={error} />
      </form>
    </Modal>
  )
}

/* ─────────────────────────── delete node group modal ────────────────────── */

function DeleteNodeGroupModal({
  group,
  onClose,
  onSynced,
}: {
  group: NodeSourceGroup
  onClose: () => void
  onSynced: (res: NodeDeleteBatchResponse) => Promise<void>
}) {
  const { notify } = usePbox()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [deleteSubscription, setDeleteSubscription] = useState(true)
  const pendingRef = useRef(false)

  const count = group.nodes.length
  const ids = useMemo(() => group.nodes.map((node) => node.id), [group.nodes])
  const subscription = group.subscription
  const isSubscriptionGroup = !!subscription
  const title = isSubscriptionGroup
    ? `删除分组「${group.label}」`
    : group.isManual
      ? '删除手动节点分组'
      : `删除分组「${group.label}」`
  const subtitle = isSubscriptionGroup
    ? '可只删除当前分组的节点，或同时移除订阅记录；删除后无法恢复。'
    : '删除后无法恢复，并会立即刷新当前核心配置。'

  const handleClose = useCallback(() => {
    if (!pendingRef.current) onClose()
  }, [onClose])

  const submit = async () => {
    if (pendingRef.current || ids.length === 0) return
    pendingRef.current = true
    setPending(true)
    setError(null)
    try {
      const res = isSubscriptionGroup
        ? await api.deleteNodes({ ids, subscriptionId: subscription.id, deleteSubscription })
        : await api.deleteNodes({ ids })
      await onSynced(res)
      const removed = typeof res.deleted === 'number' ? res.deleted : count
      if (isSubscriptionGroup) {
        if (deleteSubscription || res.subscriptionDeleted) {
          notify(
            'success',
            '订阅已删除',
            `订阅「${group.label}」及其 ${removed} 个节点已移除，刷新或重新拉取不会恢复`,
          )
        } else {
          notify('success', `已删除 ${removed} 个节点`, `订阅「${group.label}」保留，下次刷新订阅时会重新导入`)
        }
      } else if (group.isManual) {
        notify('success', `已删除 ${removed} 个节点`, '手动添加分组中的节点已从本机移除')
      } else {
        notify('success', `已删除 ${removed} 个节点`, `分组「${group.label}」中的节点已从本机移除`)
      }
    } catch (err) {
      const message = errorMessage(err)
      setError(message)
      notify('error', '删除分组失败', message)
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }

  return (
    <Modal
      title={title}
      subtitle={subtitle}
      onClose={handleClose}
      size="sm"
      className="pb-nodes-modal"
      footer={
        <div className="pb-nodes-modal-actions">
          <button type="button" className="btn ghost" onClick={handleClose} disabled={pending}>
            取消
          </button>
          <button
            type="submit"
            form="pb-delete-group-form"
            className="btn pb-nodes-danger pb-nodes-submit"
            disabled={pending || count === 0}
            aria-busy={pending || undefined}
          >
            {pending ? <span className="pb-nodes-spinner" aria-hidden="true" /> : <Icon name="trash-2" size={15} />}
            <span>{pending ? '删除中…' : `删除 ${count} 个节点`}</span>
          </button>
        </div>
      }
    >
      <form
        id="pb-delete-group-form"
        className="pb-nodes-confirm"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <p className="pb-nodes-confirm-lead">
          {isSubscriptionGroup
            ? `该分组包含 ${count} 个节点，来自订阅「${group.label}」。`
            : group.isManual
              ? `确定要删除手动添加分组中的 ${count} 个节点吗？`
              : `该分组包含 ${count} 个节点，来自已移除的订阅。`}
        </p>
        <div className="pb-nodes-confirm-target">
          <span className="pb-nodes-confirm-sub-icon" aria-hidden="true">
            <Icon name={group.isManual ? 'edit-3' : 'link-2'} size={17} />
          </span>
          <span>
            <strong>{group.label}</strong>
            <small title={subscription?.url || group.unknownSubscriptionId}>
              {subscription
                ? subscription.url
                : group.isManual
                  ? `手动添加 · ${count} 个节点`
                  : `已移除订阅${group.unknownSubscriptionId ? ` · ${group.unknownSubscriptionId}` : ''}`}
            </small>
          </span>
          <Badge tone="accent">{count} 个节点</Badge>
        </div>
        {isSubscriptionGroup ? (
          <div className="pb-nodes-group-delete-option">
            <ManualToggle
              id="pb-delete-subscription-toggle"
              label="同时删除订阅记录"
              checked={deleteSubscription}
              onChange={(checked) => {
                if (!pendingRef.current) setDeleteSubscription(checked)
              }}
              disabled={pending}
            />
            <p className="pb-nodes-group-delete-hint" aria-live="polite">
              {deleteSubscription
                ? '将同时删除订阅及其节点，刷新或重新拉取不会恢复。'
                : `仅删除当前 ${count} 个节点；订阅记录保留，下次刷新订阅时会重新导入。`}
            </p>
          </div>
        ) : (
          <div className="pb-nodes-confirm-note">
            <Icon name="info" size={14} />
            <span>
              {group.isManual
                ? '仅删除手动添加分组中的这些节点，不影响订阅节点。'
                : '本组的来源订阅记录已不存在，删除时只移除这些节点。'}
            </span>
          </div>
        )}
        <FormError message={error} />
      </form>
    </Modal>
  )
}

/* ────────────────────────────────── page ────────────────────────────────── */

export function NodesPage() {
  const {
    nodes,
    nodeLabels,
    proxies,
    delays,
    testing,
    testingAll,
    busy,
    isConnected,
    prefs,
    currentNodeName,
    currentLabel,
    refreshNodes,
    testNode,
    testAll,
    selectNode,
    toggleFavorite,
    notify,
  } = usePbox()

  const [tab, setTab] = useState<NodesTab>('nodes')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<NodeFilter>('all')
  const [subscriptions, setSubscriptions] = useState<SubscriptionView[]>([])
  const [subsLoading, setSubsLoading] = useState(true)
  const [subsError, setSubsError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [pending, setPending] = useState<PendingAction | null>(null)
  const [modal, setModal] = useState<ModalState>(null)
  const [groupMode, setGroupMode] = useState<NodeGrouping>('source')
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [speedResults, setSpeedResults] = useState<Record<string, NodeDownloadSpeedResult>>({})
  const [speedErrors, setSpeedErrors] = useState<Record<string, string>>({})
  const [speedBusyId, setSpeedBusyId] = useState<string | null>(null)
  const [speedBatch, setSpeedBatch] = useState<{ total: number; done: number } | null>(null)

  const subsReqRef = useRef(0)
  const pendingRef = useRef<PendingAction | null>(null)
  pendingRef.current = pending
  const mountedRef = useRef(true)
  const speedLockRef = useRef(false)
  const speedBatchRef = useRef(false)
  const stopQueued = useRef(false)
  const [stoppingBatch, setStoppingBatch] = useState(false)

  const loadSubscriptions = useCallback(async (opts: { silent?: boolean } = {}): Promise<void> => {
    const requestId = ++subsReqRef.current
    if (!opts.silent) setSubsLoading(true)
    try {
      const res = await api.subscriptions()
      if (requestId !== subsReqRef.current) return
      setSubscriptions(Array.isArray(res?.subscriptions) ? res.subscriptions : [])
      setSubsError(null)
    } catch (err) {
      if (requestId !== subsReqRef.current) return
      setSubsError(errorMessage(err))
      throw err
    } finally {
      if (requestId === subsReqRef.current) setSubsLoading(false)
    }
  }, [])

  const applySubscriptions = useCallback((next: SubscriptionView[]) => {
    // Invalidate any in-flight list read so it cannot overwrite the newer snapshot.
    subsReqRef.current += 1
    setSubscriptions(next)
    setSubsError(null)
    setSubsLoading(false)
  }, [])

  useEffect(() => {
    void loadSubscriptions().catch(() => undefined)
    return () => {
      subsReqRef.current += 1
    }
  }, [loadSubscriptions])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Selection and temporary speed-test state must never outlive the nodes they refer to.
  useEffect(() => {
    const valid = new Set(nodes.map((node) => node.id))
    setSelectedIds((prev) => pruneIdSet(prev, valid))
    setSpeedResults((prev) => pruneIdRecord(prev, valid))
    setSpeedErrors((prev) => pruneIdRecord(prev, valid))
  }, [nodes])

  const syncAfterMutation = useCallback(
    async (res?: NodeMutationResponse | NodeDeleteBatchResponse) => {
      const provided = res && Array.isArray(res.subscriptions) ? res.subscriptions : null
      if (provided) applySubscriptions(provided)
      await refreshNodes()
      if (!provided) {
        try {
          await loadSubscriptions({ silent: true })
        } catch {
          // The subscription panel surfaces subsError with a retry action.
        }
      }
    },
    [applySubscriptions, loadSubscriptions, refreshNodes],
  )

  const closeModal = useCallback(() => setModal(null), [])

  const handleSynced = useCallback(
    async (res: NodeMutationResponse | NodeDeleteBatchResponse) => {
      await syncAfterMutation(res)
      setModal(null)
    },
    [syncAfterMutation],
  )

  const clearDeletedNodes = useCallback((deletedIds: string[]) => {
    if (deletedIds.length === 0) return
    const removed = new Set(deletedIds)
    setSelectedIds((prev) => removeIdSet(prev, removed))
    setSpeedResults((prev) => removeIdRecord(prev, removed))
    setSpeedErrors((prev) => removeIdRecord(prev, removed))
  }, [])

  const handleBatchSynced = useCallback(
    async (res: NodeDeleteBatchResponse) => {
      // The API response lists exactly what the engine removed; clear those ids
      // immediately so the bulk bar does not flash a stale count while syncing.
      clearDeletedNodes(Array.isArray(res.deletedIds) ? res.deletedIds : [])
      await syncAfterMutation(res)
      setModal(null)
    },
    [clearDeletedNodes, syncAfterMutation],
  )

  const locked = !!pending || !!busy
  const speedRunning = speedBusyId !== null || speedBatch !== null
  const anyLatencyTesting = testingAll || testing.size > 0
  const rowLocked = locked || testingAll || refreshing || speedRunning
  const headerLocked = locked || testingAll || speedRunning

  const enabledCount = useMemo(() => nodes.filter((node) => node.enabled).length, [nodes])
  const favCount = useMemo(() => nodes.filter((node) => prefs.favorites.includes(node.name)).length, [nodes, prefs.favorites])

  const latencyStats = useMemo(() => {
    let measured = 0
    let alive = 0
    for (const node of nodes) {
      if (!node.enabled) continue
      const value = resolveLatency({ node, name: node.name, proxies, nodes, delays })
      if (value !== null) {
        measured += 1
        if (value > 0) alive += 1
      }
    }
    return { measured, alive }
  }, [delays, nodes, proxies])

  const list = useMemo(() => {
    const q = query.trim().toLowerCase()
    const labelFor = (node: NodeItem) => nodeLabels[node.id]?.label || node.name
    return [...nodes]
      .sort((a, b) => labelFor(a).localeCompare(labelFor(b), 'zh-CN') || a.name.localeCompare(b.name))
      .filter((node) => {
        if (filter === 'favorite' && !prefs.favorites.includes(node.name)) return false
        if (filter === 'enabled' && !node.enabled) return false
        if (!q) return true
        const hay = `${labelFor(node)} ${node.name} ${node.type} ${protocolLabel(node)} ${node.server} ${node.serverPort} ${nodeSource(node)}`
        return hay.toLowerCase().includes(q)
      })
  }, [filter, nodeLabels, nodes, prefs.favorites, query])

  const selectedCount = useMemo(() => {
    let count = 0
    for (const node of nodes) if (selectedIds.has(node.id)) count += 1
    return count
  }, [nodes, selectedIds])
  const selectedNodes = useMemo(() => nodes.filter((node) => selectedIds.has(node.id)), [nodes, selectedIds])
  const enabledListCount = useMemo(
    () => list.reduce((sum, node) => sum + (node.enabled ? 1 : 0), 0),
    [list],
  )
  const allVisibleSelected = list.length > 0 && list.every((node) => selectedIds.has(node.id))
  const someVisibleSelected = !allVisibleSelected && list.some((node) => selectedIds.has(node.id))

  const groups = useMemo<NodeSourceGroup[]>(() => {
    if (groupMode !== 'source') return []
    const subById = new Map(subscriptions.map((sub) => [sub.id, sub]))
    const byId = new Map<string, NodeSourceGroup>()
    const ordered: NodeSourceGroup[] = []
    // Iterating the (filtered, sorted) list preserves its order inside each group and
    // makes the group order first-seen. Groups with no visible node are never created.
    for (const node of list) {
      const sid = node.subscriptionId
      const groupId = sid ? `sub:${sid}` : 'manual'
      let group = byId.get(groupId)
      if (!group) {
        if (sid) {
          const subscription = subById.get(sid)
          group = {
            id: groupId,
            label: subscription ? subscription.name || '未命名订阅' : '已移除订阅',
            nodes: [],
            isManual: false,
            subscription,
            unknownSubscriptionId: subscription ? undefined : sid,
          }
        } else {
          group = { id: 'manual', label: '手动添加', nodes: [], isManual: true }
        }
        byId.set(groupId, group)
        ordered.push(group)
      }
      group.nodes.push(node)
    }
    return ordered
  }, [groupMode, list, subscriptions])

  const subNodeCount = useMemo(
    () => subscriptions.reduce((sum, sub) => sum + (Number.isFinite(sub.nodeCount) ? Math.max(0, sub.nodeCount) : 0), 0),
    [subscriptions],
  )
  const enabledSubCount = useMemo(() => subscriptions.filter((sub) => sub.enabled !== false).length, [subscriptions])
  const hasSubError = !!subsError || subscriptions.some((sub) => !!sub.lastError)

  const trimmedQuery = query.trim()
  const noFavorites = nodes.length > 0 && !trimmedQuery && filter === 'favorite' && favCount === 0
  const noEnabled = nodes.length > 0 && !trimmedQuery && filter === 'enabled' && enabledCount === 0

  const currentText = currentNodeName
    ? `${isConnected ? '当前出口' : '上次节点'}：${currentLabel.label}（${isConnected ? '已连接' : '未连接'}）`
    : `尚未选择节点（${isConnected ? '已连接' : '未连接'}）`
  const nodesDescription =
    nodes.length === 0
      ? ''
      : `${nodes.length} 个节点 · ${enabledCount} 个已启用 · ${currentText}`
  const subsDescription =
    subsLoading && subscriptions.length === 0
      ? '正在读取本机订阅…'
      : subsError && subscriptions.length === 0
        ? '订阅列表读取失败'
        : subscriptions.length === 0
          ? '尚未添加订阅；添加地址后，拉取到的节点会自动保存到本机并加入节点列表。'
          : `${subscriptions.length} 个订阅 · ${subNodeCount} 个节点来自订阅${subsError ? ' · 列表可能不是最新' : ''}`

  const refreshPage = async () => {
    if (rowLocked || pendingRef.current || subsLoading) return
    setRefreshing(true)
    try {
      await refreshNodes()
      await loadSubscriptions({ silent: true })
      notify('success', '已刷新', '节点与订阅列表已同步')
    } catch (err) {
      notify('error', '刷新失败', `订阅列表读取失败：${errorMessage(err)}`)
    } finally {
      setRefreshing(false)
    }
  }

  const retrySubscriptions = async () => {
    if (subsLoading) return
    try {
      await loadSubscriptions()
    } catch (err) {
      notify('error', '读取订阅失败', errorMessage(err))
    }
  }

  const runTestAll = async () => {
    if (rowLocked || pendingRef.current) return
    if (enabledCount === 0) {
      notify('info', '没有可测速的节点', '先启用至少一个节点')
      return
    }
    await testAll()
  }

  const testOne = async (node: NodeItem) => {
    if (rowLocked || pendingRef.current || testing.has(node.name) || !node.enabled) return
    const label = nodeLabels[node.id]?.label || node.name
    const delay = await testNode(node.name)
    if (delay > 0) notify('success', '测速完成', `${label} · ${delay} ms`)
    else notify('error', '测速失败', `${label} 没有响应或超时`)
  }

  const useNode = async (node: NodeItem) => {
    if (rowLocked || pendingRef.current || !node.enabled || testing.has(node.name)) return
    const active = node.name === currentNodeName
    if (active) return
    // Selecting a node is persisted even while disconnected; the next connect
    // uses it. While connected the local engine switches the selector live.
    await selectNode(node.name)
  }

  const toggleNodeEnabled = async (node: NodeItem) => {
    if (rowLocked || pendingRef.current || testing.has(node.name)) return
    const next = !node.enabled
    const action: PendingAction = { scope: 'node', id: node.id, action: 'toggle' }
    pendingRef.current = action
    setPending(action)
    try {
      const res = await api.updateNode(node.id, { enabled: next })
      await syncAfterMutation(res)
      const label = nodeLabels[node.id]?.label || node.name
      notify(
        'success',
        next ? '节点已启用' : '节点已停用',
        next ? `${label} 现在可用于测速与切换` : `${label} 已从代理与节点选择器中隐藏`,
      )
    } catch (err) {
      notify('error', next ? '启用节点失败' : '停用节点失败', errorMessage(err))
    } finally {
      pendingRef.current = null
      setPending(null)
    }
  }

  const refreshSubscriptionRow = async (sub: SubscriptionView) => {
    if (rowLocked || pendingRef.current) return
    const action: PendingAction = { scope: 'subscription', id: sub.id, action: 'refresh' }
    pendingRef.current = action
    setPending(action)
    try {
      const res = await api.refreshSubscription(sub.id)
      await syncAfterMutation(res)
      const latest =
        res.subscription ?? (Array.isArray(res.subscriptions) ? res.subscriptions.find((item) => item.id === sub.id) : undefined)
      if (latest?.lastError) {
        notify('error', '订阅刷新失败', clipText(String(latest.lastError), 140))
      } else {
        const count = latest?.nodeCount
        notify(
          'success',
          '订阅已刷新',
          `${latest?.name || sub.name}${typeof count === 'number' ? ` · ${count} 个节点` : ''}`,
        )
      }
    } catch (err) {
      notify('error', '刷新订阅失败', errorMessage(err))
      // Engine records lastError on the subscription before failing the request.
      try {
        await loadSubscriptions({ silent: true })
      } catch {
        // The banner above the list reflects the failure.
      }
    } finally {
      pendingRef.current = null
      setPending(null)
    }
  }

  const openAddNode = () => {
    if (headerLocked) return
    setModal({ type: 'add-node' })
  }

  const openAddSubscription = () => {
    if (headerLocked) return
    setModal({ type: 'add-subscription' })
  }

  const openAddManualNode = () => {
    if (headerLocked) return
    setModal({ type: 'add-manual-node' })
  }

  const openDeleteNode = (node: NodeItem) => {
    if (rowLocked) return
    const subscriptionName = node.subscriptionId
      ? subscriptions.find((sub) => sub.id === node.subscriptionId)?.name
      : undefined
    setModal({ type: 'delete-node', node, subscriptionName })
  }

  const openDeleteSubscription = (sub: SubscriptionView) => {
    if (rowLocked) return
    setModal({ type: 'delete-subscription', subscription: sub })
  }

  const setNodesSelected = useCallback(
    (ids: string[], selected: boolean) => {
      if (ids.length === 0 || rowLocked) return
      setSelectedIds((prev) => {
        let changed = false
        const next = new Set(prev)
        for (const id of ids) {
          if (selected) {
            if (!next.has(id)) {
              next.add(id)
              changed = true
            }
          } else if (next.has(id)) {
            next.delete(id)
            changed = true
          }
        }
        return changed ? next : prev
      })
    },
    [rowLocked],
  )

  const clearSelection = useCallback(() => {
    if (rowLocked) return
    setSelectedIds(new Set())
  }, [rowLocked])

  const openDeleteSelected = () => {
    if (rowLocked || selectedNodes.length === 0) return
    setModal({ type: 'delete-batch', nodes: selectedNodes })
  }

  const openDeleteGroup = (group: NodeSourceGroup) => {
    if (rowLocked || group.nodes.length === 0) return
    // "删除本组" targets the whole source group, even while a search/filter hides
    // some of its members. The header count still reflects the visible rows.
    const groupNodeIds = new Set(group.nodes.map((node) => node.id))
    const allGroupNodes = group.isManual
      ? nodes.filter((node) => !node.subscriptionId)
      : nodes.filter(
          (node) =>
            node.subscriptionId === (group.subscription?.id ?? group.unknownSubscriptionId) ||
            groupNodeIds.has(node.id),
        )
    setModal({
      type: 'delete-group',
      group: { ...group, nodes: allGroupNodes.length > 0 ? allGroupNodes : group.nodes },
    })
  }

  /* ── download speed test (single, one at a time) ─────────────────────── */

  const runDownloadSpeedTest = async (node: NodeItem) => {
    if (!mountedRef.current) return
    if (
      rowLocked ||
      anyLatencyTesting ||
      speedLockRef.current ||
      speedBatchRef.current ||
      pendingRef.current ||
      !node.enabled
    ) {
      return
    }
    speedLockRef.current = true
    setSpeedBusyId(node.id)
    setSpeedErrors((prev) => withoutId(prev, node.id))
    const label = nodeLabels[node.id]?.label || node.name
    try {
      const result = await api.testNodeDownloadSpeed(node.id)
      if (!mountedRef.current) return
      setSpeedResults((prev) => ({ ...prev, [node.id]: result }))
      setSpeedErrors((prev) => withoutId(prev, node.id))
      const speedText = formatDownloadSpeed(result.downloadMbps) ?? '—'
      const broadband = formatDownloadBroadband(result.downloadMbps)
      notify('success', '下载测速完成', `${label} · ${speedText}${broadband ? ` · ${broadband}` : ''}`)
    } catch (err) {
      if (!mountedRef.current) return
      const message = errorMessage(err)
      setSpeedResults((prev) => withoutId(prev, node.id))
      setSpeedErrors((prev) => ({ ...prev, [node.id]: message }))
      notify('error', '下载测速失败', `${label} · ${message}`)
    } finally {
      if (mountedRef.current) {
        // Mirror the engine's cleared/saved value; local session state stays authoritative.
        try {
          await refreshNodes()
        } catch {
          // Keep the local result even if this follow-up sync fails.
        }
      }
      speedLockRef.current = false
      if (mountedRef.current) setSpeedBusyId(null)
    }
  }

  /* ── download speed test for every enabled node in the current list ───── */

  const runDownloadSpeedTestAll = async () => {
    if (!mountedRef.current) return
    if (
      rowLocked ||
      anyLatencyTesting ||
      speedLockRef.current ||
      speedBatchRef.current ||
      pendingRef.current
    ) {
      return
    }
    const targets = list.filter((node) => node.enabled)
    if (targets.length === 0) {
      notify('info', '没有可测速的节点', '当前列表没有已启用的节点')
      return
    }
    speedLockRef.current = true
    speedBatchRef.current = true
    stopQueued.current = false
    setStoppingBatch(false)
    notify('info', '依次测速中', '点击停止或离开节点页会取消排队任务，当前节点将测完。')
    setSpeedBatch({ total: targets.length, done: 0 })
    let success = 0
    let failed = 0
    let completed = 0
    const failures: string[] = []
    try {
      for (const target of targets) {
        if (!mountedRef.current || stopQueued.current) break
        setSpeedBusyId(target.id)
        setSpeedErrors((prev) => withoutId(prev, target.id))
        try {
          // Engine rejects concurrent speed tests (409); the loop is strictly sequential.
          const result = await api.testNodeDownloadSpeed(target.id)
          if (!mountedRef.current) break
          success += 1
          setSpeedResults((prev) => ({ ...prev, [target.id]: result }))
          setSpeedErrors((prev) => withoutId(prev, target.id))
        } catch (err) {
          if (!mountedRef.current) break
          failed += 1
          const message = errorMessage(err)
          failures.push(`${nodeLabels[target.id]?.label || target.name}：${message}`)
          setSpeedResults((prev) => withoutId(prev, target.id))
          setSpeedErrors((prev) => ({ ...prev, [target.id]: message }))
        } finally {
          completed += 1
          if (mountedRef.current) {
            setSpeedBatch({ total: targets.length, done: Math.min(completed, targets.length) })
            setSpeedBusyId(null)
          }
        }
      }
      if (mountedRef.current) {
        try {
          await refreshNodes()
        } catch {
          // Local session results remain visible even if the refresh fails.
        }
        if (mountedRef.current) {
          notify(
            failed > 0 || completed < targets.length ? 'info' : 'success',
            `下载测速${completed < targets.length ? '已停止' : '完成'}：成功 ${success}，失败 ${failed}`,
            failed > 0
              ? clipText(failures.slice(0, 2).join('；'), 160) || '部分节点下载测速失败'
              : `已更新 ${success} 个节点的下载速度`,
          )
        }
      }
    } finally {
      speedBatchRef.current = false
      speedLockRef.current = false
      if (mountedRef.current) {
        setSpeedBatch(null)
        setSpeedBusyId(null)
      }
    }
  }

  const testAllTitle =
    enabledCount === 0
      ? '启用至少一个节点后可测速'
      : testingAll
        ? '正在测试全部已启用节点…'
        : speedRunning
          ? '下载测速进行中，请稍候'
          : isConnected
            ? '测试全部已启用节点的延迟'
            : '测试全部已启用节点（未连接时使用 TCP 探测）'

  const downloadAllTitle = speedBatch
    ? stoppingBatch ? '当前节点测完后停止' : '停止后续测速，当前节点将测完'
    : enabledListCount === 0
      ? '当前列表没有已启用的节点'
      : anyLatencyTesting
        ? '其他测速进行中，请稍候'
        : rowLocked
          ? '当前操作进行中，请稍候'
          : `依次测试当前列表中的 ${enabledListCount} 个已启用节点；离开节点页将停止后续测速`

  const renderNodeRow = (node: NodeItem) => {
    const label = nodeLabels[node.id]
    const active = node.name === currentNodeName
    const source = nodeSource(node)
    const fav = prefs.favorites.includes(node.name)
    const delay = resolveLatency({ node, name: node.name, proxies, nodes, delays })
    const isTesting = testing.has(node.name)
    const pendingToggle = pending?.scope === 'node' && pending.id === node.id
    const selected = selectedIds.has(node.id)
    const latencyClass = isTesting
      ? 'is-testing'
      : delay === null
        ? 'is-idle'
        : delay <= 0
          ? 'is-bad'
          : delay > 110
            ? 'is-amber'
            : 'is-good'
    const testDisabled = rowLocked || isTesting || !node.enabled
    const testTitle = !node.enabled
      ? '节点已停用，启用后可测速'
      : isTesting
        ? '正在测速…'
        : testingAll
          ? '全部测速进行中'
          : isConnected
            ? '测试该节点延迟'
            : '测试该节点延迟（未连接时使用 TCP 探测）'
    const useDisabled = rowLocked || isTesting || !node.enabled || active
    const useTitle = !node.enabled
      ? '节点已停用，启用后可切换'
      : active
        ? '当前正在使用'
        : isTesting
          ? '测速进行中'
          : testingAll
            ? '全部测速进行中'
            : isConnected
              ? `切换到 ${label?.label || node.name}`
              : `设为下次连接使用的节点（${label?.label || node.name}）`

    // Resolve the speed cell: in-flight test → local error → local session result →
    // engine value (same app session) → never tested. An error never falls back to a
    // stale engine value.
    const speedLocal = speedResults[node.id]
    const speedError = speedErrors[node.id]
    const isSpeedTesting = speedBusyId === node.id
    let speedState: 'idle' | 'testing' | 'success' | 'error' = 'idle'
    let speedMbps: number | null = null
    let speedTip = ''
    if (isSpeedTesting) {
      speedState = 'testing'
      speedTip = '正在下载测速…'
    } else if (speedError) {
      speedState = 'error'
      speedTip = `下载测速失败：${speedError}`
    } else if (speedLocal) {
      speedMbps = normalizeDownloadMbps(speedLocal.downloadMbps)
      if (speedMbps !== null) {
        speedState = 'success'
        speedTip = buildDownloadSpeedTitle({
          mbps: speedLocal.downloadMbps,
          bytes: speedLocal.downloadBytes,
          durationMs: speedLocal.durationMs,
          testedAt: speedLocal.testedAt,
          url: speedLocal.url,
        })
      }
    } else if (typeof node.downloadSpeed === 'number') {
      speedMbps = normalizeDownloadMbps(node.downloadSpeed)
      if (speedMbps !== null) {
        speedState = 'success'
        speedTip = buildDownloadSpeedTitle({
          mbps: node.downloadSpeed,
          bytes: node.downloadBytes,
          durationMs: node.downloadDurationMs,
          testedAt: node.downloadSpeedAt,
        })
      }
    }
    const speedText = speedState === 'success' ? formatDownloadSpeed(speedMbps) : null
    const speedBroadband = speedState === 'success' ? formatDownloadBroadband(speedMbps) : null
    const downloadDisabled = rowLocked || anyLatencyTesting || !node.enabled
    const downloadTitle = !node.enabled
      ? '节点已停用，启用后可测速'
      : isSpeedTesting
        ? '正在测速…'
        : speedBatch
          ? '批量下载测速进行中'
          : speedRunning
            ? '下载测速进行中，请稍候'
            : anyLatencyTesting
              ? '延迟测速进行中，请稍候'
              : rowLocked
                ? '当前操作进行中，请稍候'
                : '下载测速'

    return (
      <div
        key={node.id}
        className={cn(
          'pb-node-row',
          'pb-nodes-row',
          active && 'is-active',
          !node.enabled && 'is-disabled',
          selected && 'is-selected',
        )}
        role="listitem"
        data-node-id={node.id}
        data-node-name={node.name}
        data-selected={selected ? 'true' : undefined}
      >
        <div className="pb-node-select">
          <NodeSelectionCheckbox
            label={`选择节点 ${node.name}`}
            checked={selected}
            disabled={rowLocked}
            onChange={(checked) => setNodesSelected([node.id], checked)}
            title={selected ? `取消选择 ${node.name}` : `选择 ${node.name}`}
          />
        </div>

        <div className="pb-nodes-star">
          <button
            type="button"
            className={cn('pb-star', fav && 'is-on')}
            onClick={() => toggleFavorite(node.name)}
            aria-label={fav ? `取消收藏 ${node.name}` : `收藏节点 ${node.name}`}
            aria-pressed={fav}
            title={fav ? '取消收藏' : '收藏节点'}
          >
            <Icon name="star" size={16} />
          </button>
        </div>

        <div className="pb-node-name">
          <RegionFlag code={label?.code || 'UNKNOWN'} />
          <div className="pb-nodes-id">
            <div className="pb-nodes-title">
              <strong title={node.name}>{label?.label || node.name}</strong>
              {active && <Badge tone="accent">当前</Badge>}
              {!node.enabled && <Badge tone="warn">已停用</Badge>}
            </div>
            <div className="pb-nodes-meta">
              <span className={cn('pb-nodes-source', source === '订阅' && 'is-sub')}>{source}</span>
              {label && label.label !== node.name && (
                <span className="pb-nodes-raw" title={node.name}>
                  {node.name}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="pb-node-proto">
          <Badge tone="neutral">{protocolLabel(node)}</Badge>
        </div>

        <div className="pb-node-server" title={`${node.server}:${node.serverPort}`}>
          <span>{node.server}</span>
          <small>:{node.serverPort}</small>
        </div>

        <div className="pb-node-delay">
          <span className={cn('pb-latency', latencyClass)}>
            {latencyText(delay, { testing: isTesting, placeholder: '未测速' })}
          </span>
          <button
            type="button"
            className="pb-icon-link"
            onClick={() => void testOne(node)}
            disabled={testDisabled}
            title={testTitle}
            aria-label={`测试 ${node.name} 延迟`}
          >
            {isTesting ? (
              <span className="pb-nodes-spinner" aria-hidden="true" />
            ) : (
              <Icon name="gauge" size={15} />
            )}
          </button>
        </div>

        <div
          className="pb-node-download"
          data-speed-state={speedState}
          data-download-mbps={speedState === 'success' && speedMbps !== null ? String(speedMbps) : undefined}
          title={speedTip || undefined}
        >
          <div className="pb-download-value">
            {speedState === 'testing' ? (
              <span className="pb-download-main is-testing">
                <span className="pb-nodes-spinner" aria-hidden="true" />
                <span>测速中…</span>
              </span>
            ) : speedState === 'error' ? (
              <span className="pb-download-main is-error">测速失败</span>
            ) : speedState === 'success' && speedText ? (
              <>
                <span className="pb-download-main">{speedText}</span>
                {speedBroadband && <small className="pb-download-sub">{speedBroadband}</small>}
              </>
            ) : (
              <span className="pb-download-main is-idle">—</span>
            )}
          </div>
          <button
            type="button"
            className="pb-nodes-icon-btn pb-download-btn"
            onClick={() => void runDownloadSpeedTest(node)}
            disabled={downloadDisabled}
            aria-label={`下载测速 ${node.name}`}
            title={downloadTitle}
          >
            {isSpeedTesting ? (
              <span className="pb-nodes-spinner" aria-hidden="true" />
            ) : (
              <Icon name="download" size={15} />
            )}
          </button>
        </div>

        <div className="pb-nodes-enable" aria-busy={pendingToggle || undefined}>
          {pendingToggle ? (
            <span className="pb-nodes-spinner" role="status" aria-label="正在更新节点状态" />
          ) : (
            <SwitchControl
              checked={node.enabled}
              onChange={() => void toggleNodeEnabled(node)}
              label={`启用节点 ${node.name}`}
              disabled={rowLocked || isTesting}
              title={
                isTesting
                  ? '测速进行中，暂不能修改启用状态'
                  : node.enabled
                    ? '停用节点，停用后不参与代理与切换'
                    : '启用节点，启用后可测速与切换'
              }
            />
          )}
        </div>

        <div className="pb-node-action">
          <ActionButton
            icon={active ? 'check' : 'zap'}
            variant={active ? 'soft' : 'primary'}
            onClick={() => void useNode(node)}
            disabled={useDisabled}
            title={useTitle}
          >
            {active ? '使用中' : '使用'}
          </ActionButton>
          <button
            type="button"
            className="pb-nodes-icon-btn"
            onClick={() => openDeleteNode(node)}
            disabled={rowLocked || isTesting}
            aria-label={`删除节点 ${node.name}`}
            title="删除节点"
          >
            <Icon name="trash-2" size={15} />
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="pb-page pb-page-nodes">
      <PageHeader
        eyebrow="NODES"
        icon="globe"
        title="节点"
        description="管理本机出口、订阅和延迟测试。"
        actions={
          <>
            <button
              type="button"
              className="pb-btn pb-btn-ghost no-drag"
              onClick={() => void runTestAll()}
              disabled={rowLocked || enabledCount === 0}
              title={testAllTitle}
            >
              {testingAll ? (
                <span className="pb-nodes-spinner" aria-hidden="true" />
              ) : (
                <Icon name="gauge" size={15} />
              )}
              {testingAll ? '测速中…' : '全部测速'}
            </button>
            <ActionButton
              icon="link-2"
              onClick={openAddSubscription}
              disabled={headerLocked}
              title={testingAll ? '测速进行中，请稍候' : '通过订阅地址批量导入节点'}
            >
              添加订阅
            </ActionButton>
            <ActionButton
              icon="edit-3"
              variant="soft"
              onClick={openAddManualNode}
              disabled={headerLocked}
              title="手动填写协议参数添加节点"
            >
              手动添加
            </ActionButton>
            <ActionButton
              icon="plus"
              variant="primary"
              onClick={openAddNode}
              disabled={headerLocked}
              title={testingAll ? '测速进行中，请稍候' : '粘贴分享链接添加节点'}
            >
              添加节点
            </ActionButton>
          </>
        }
      />

      <EgressPanel disabled={rowLocked}/>
      <div className="pb-stat-row">
        <MiniStat icon="server" label="节点总数" value={nodes.length} hint={`${enabledCount} 个已启用`} />
        <MiniStat
          icon="shield-check"
          label="已启用"
          value={enabledCount}
          hint={nodes.length === 0 ? '尚未添加节点' : enabledCount === nodes.length ? '全部节点已启用' : `${nodes.length - enabledCount} 个已停用`}
          tone="good"
        />
        <MiniStat
          icon="activity"
          label="可用节点"
          value={latencyStats.measured > 0 ? latencyStats.alive : '—'}
          hint={latencyStats.measured > 0 ? `${latencyStats.measured} 个已测速` : '尚未测速'}
          tone={latencyStats.alive > 0 ? 'good' : undefined}
        />
        <MiniStat
          icon="link-2"
          label="订阅数"
          value={subsLoading && subscriptions.length === 0 ? '—' : subscriptions.length}
          hint={
            subsLoading && subscriptions.length === 0
              ? '正在读取…'
              : subsError && subscriptions.length === 0
                ? '读取失败'
                : subscriptions.length === 0
                  ? '尚未添加订阅'
                  : `${enabledSubCount} 个启用 · ${subNodeCount} 个节点`
          }
          tone="accent"
        />
      </div>

      <Section
        className="pb-nodes-card"
        icon="server"
        title="节点与订阅"
        description={tab === 'nodes' ? nodesDescription : subsDescription}
        actions={
          <div className="pb-nodes-head-actions">
            <div className="pb-tabs pb-nodes-tabs" role="tablist" aria-label="节点与订阅视图">
              <button
                type="button"
                role="tab"
                id="pb-nodes-tab-nodes"
                aria-selected={tab === 'nodes'}
                aria-controls="pb-nodes-panel-nodes"
                className={tab === 'nodes' ? 'is-active' : ''}
                onClick={() => setTab('nodes')}
              >
                <Icon name="server" size={14} />
                节点列表
                <span className="pb-nodes-tab-count" aria-hidden="true">
                  {nodes.length}
                </span>
              </button>
              <button
                type="button"
                role="tab"
                id="pb-nodes-tab-subs"
                aria-selected={tab === 'subscriptions'}
                aria-controls="pb-nodes-panel-subs"
                className={tab === 'subscriptions' ? 'is-active' : ''}
                title={hasSubError ? '有订阅刷新失败或列表读取失败' : undefined}
                onClick={() => setTab('subscriptions')}
              >
                <Icon name="link-2" size={14} />
                订阅管理
                <span className="pb-nodes-tab-count" aria-hidden="true">
                  {subscriptions.length}
                </span>
                {hasSubError && <span className="pb-nodes-tab-dot" aria-hidden="true" />}
              </button>
            </div>
            <button
              type="button"
              className="pb-btn pb-btn-ghost pb-nodes-refresh"
              onClick={() => void refreshPage()}
              disabled={rowLocked || subsLoading}
              aria-busy={refreshing || undefined}
              title={
                refreshing
                  ? '正在刷新…'
                  : testingAll
                    ? '测速进行中，暂不能刷新'
                    : speedRunning
                      ? '下载测速进行中，暂不能刷新'
                      : '刷新节点与订阅列表'
              }
            >
              <Icon name="refresh-cw" size={15} className={refreshing ? 'pb-nodes-spin-icon' : undefined} />
              <span>{refreshing ? '刷新中…' : '刷新'}</span>
            </button>
          </div>
        }
      >
        <div
          id="pb-nodes-panel-nodes"
          role="tabpanel"
          aria-labelledby="pb-nodes-tab-nodes"
          className="pb-nodes-panel"
          hidden={tab !== 'nodes'}
        >
          <div className="pb-nodes-toolbar">
            <div className="pb-search">
              <Icon name="search" size={15} />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索名称、地区、协议或服务器…"
                aria-label="搜索节点"
              />
              {query && (
                <button type="button" onClick={() => setQuery('')} aria-label="清空搜索" title="清空搜索">
                  <Icon name="x" size={14} />
                </button>
              )}
            </div>
            <div className="pb-tabs pb-nodes-filters" role="tablist" aria-label="节点筛选">
              {NODE_FILTERS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  role="tab"
                  aria-selected={filter === item.value}
                  className={filter === item.value ? 'is-active' : ''}
                  onClick={() => setFilter(item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <label className="pb-nodes-groupby" htmlFor="pb-nodes-group" title="切换节点列表的分组方式">
              <Icon name="layers" size={14} />
              <span className="pb-nodes-groupby-label">分组</span>
              <span className="pb-nodes-groupby-control">
                <select
                  id="pb-nodes-group"
                  value={groupMode}
                  onChange={(event) => setGroupMode(event.target.value === 'none' ? 'none' : 'source')}
                  disabled={rowLocked}
                  aria-label="节点分组方式"
                >
                  <option value="source">按来源分组</option>
                  <option value="none">不分组</option>
                </select>
                <Icon name="chevron-down" size={13} className="pb-nodes-groupby-chevron" />
              </span>
            </label>
            <span className="pb-nodes-count" aria-live="polite">
              {list.length === nodes.length ? `共 ${nodes.length} 个` : `显示 ${list.length} / ${nodes.length}`}
            </span>
            <button
              type="button"
              id="pb-nodes-download-all"
              className="pb-btn pb-btn-ghost pb-nodes-download-all"
              onClick={() => {
                if (!speedBatch) { void runDownloadSpeedTestAll(); return }
                stopQueued.current = true
                setStoppingBatch(true)
              }}
              disabled={speedBatch ? stoppingBatch || speedBatch.done >= speedBatch.total : rowLocked || anyLatencyTesting || enabledListCount === 0}
              aria-label={speedBatch ? '停止后续下载测速' : '全部下载测速'}
              aria-busy={speedBatch ? true : undefined}
              title={downloadAllTitle}
            >
              {speedBatch ? (
                <span className="pb-nodes-spinner" aria-hidden="true" />
              ) : (
                <Icon name="download" size={15} />
              )}
              <span>{speedBatch ? `${stoppingBatch ? '正在停止' : '停止测速'} (${speedBatch.done}/${speedBatch.total})` : '全部下载测速'}</span>
            </button>
          </div>

          {selectedCount > 0 && (
            <div className="pb-nodes-bulk" role="region" aria-label="已选节点批量操作">
              <span className="pb-nodes-bulk-icon" aria-hidden="true">
                <Icon name="check" size={13} strokeWidth={2.4} />
              </span>
              <span className="pb-nodes-bulk-count" aria-live="polite">
                已选 {selectedCount} 个节点
              </span>
              <span className="pb-nodes-bulk-hint">可批量删除所选节点，或继续勾选其他节点</span>
              <div className="pb-nodes-bulk-actions">
                <button
                  type="button"
                  className="pb-btn pb-btn-ghost pb-nodes-bulk-clear"
                  onClick={clearSelection}
                  disabled={rowLocked}
                >
                  取消选择
                </button>
                <button
                  type="button"
                  className="pb-btn pb-btn-danger pb-nodes-bulk-delete"
                  onClick={openDeleteSelected}
                  disabled={rowLocked || selectedCount === 0}
                >
                  <Icon name="trash-2" size={14} />
                  <span>删除所选</span>
                </button>
              </div>
            </div>
          )}

          {nodes.length === 0 ? (
            <EmptyBlock
              icon="server"
              title="还没有代理节点"
              description="可粘贴分享链接、订阅地址批量导入，或手动填写协议参数添加节点。"
              action={
                <div className="pb-nodes-empty-actions">
                  <ActionButton icon="plus" variant="primary" onClick={openAddNode} disabled={headerLocked}>
                    添加节点
                  </ActionButton>
                  <ActionButton
                    icon="edit-3"
                    variant="soft"
                    onClick={openAddManualNode}
                    disabled={headerLocked}
                    title="手动填写协议参数添加节点"
                  >
                    手动添加
                  </ActionButton>
                  <ActionButton icon="link-2" onClick={openAddSubscription} disabled={headerLocked}>
                    添加订阅
                  </ActionButton>
                </div>
              }
            />
          ) : list.length === 0 ? (
            <EmptyBlock
              icon={noFavorites ? 'star' : noEnabled ? 'shield' : 'search'}
              title={noFavorites ? '还没有收藏节点' : noEnabled ? '没有已启用的节点' : '没有匹配的节点'}
              description={
                noFavorites
                  ? '点击节点左侧的星标即可收藏，常用节点会集中显示在这里。'
                  : noEnabled
                    ? '打开节点右侧的开关即可启用；停用的节点不会进入代理核心，也不能测速或切换。'
                    : trimmedQuery
                      ? `没有找到与 “${clipText(trimmedQuery, 24)}” 匹配的节点，换个关键词或清空筛选再试。`
                      : '当前筛选条件下没有节点，清空筛选查看全部节点。'
              }
              action={
                <ActionButton
                  icon={noFavorites || noEnabled ? 'list' : 'rotate-ccw'}
                  onClick={() => {
                    setQuery('')
                    setFilter('all')
                  }}
                >
                  {noFavorites || noEnabled ? '查看全部节点' : '清空筛选'}
                </ActionButton>
              }
            />
          ) : (
            <div className="pb-nodes-table">
              <div className="pb-nodes-head">
                <div className="pb-nodes-head-check">
                  <NodeSelectionCheckbox
                    label="选择全部节点"
                    checked={allVisibleSelected}
                    indeterminate={someVisibleSelected}
                    disabled={rowLocked || list.length === 0}
                    onChange={(checked) => setNodesSelected(list.map((node) => node.id), checked)}
                    title={allVisibleSelected ? '取消选择全部可见节点' : '选择全部可见节点'}
                  />
                </div>
                <span />
                <span>节点</span>
                <span>协议</span>
                <span>服务器</span>
                <span>延迟</span>
                <span>下载</span>
                <span className="pb-nodes-head-center">启用</span>
                <span className="pb-nodes-head-end">操作</span>
              </div>
              {groupMode === 'source' ? (
                <div className="pb-node-groups">
                  {groups.map((group) => {
                    const groupIds = group.nodes.map((node) => node.id)
                    const selectedInGroup = group.nodes.reduce(
                      (sum, node) => sum + (selectedIds.has(node.id) ? 1 : 0),
                      0,
                    )
                    const allGroupSelected = group.nodes.length > 0 && selectedInGroup === group.nodes.length
                    const someGroupSelected = selectedInGroup > 0 && !allGroupSelected
                    return (
                      <section
                        key={group.id}
                        className="pb-node-group"
                        data-group-id={group.id}
                        aria-label={`${group.label} 分组`}
                      >
                        <div className="pb-node-group-head">
                          <span className="pb-node-group-check">
                            <NodeSelectionCheckbox
                              label={`选择分组 ${group.label}`}
                              checked={allGroupSelected}
                              indeterminate={someGroupSelected}
                              disabled={rowLocked || group.nodes.length === 0}
                              onChange={(checked) => setNodesSelected(groupIds, checked)}
                              title={
                                allGroupSelected
                                  ? `取消选择「${group.label}」分组`
                                  : `选择「${group.label}」分组`
                              }
                            />
                          </span>
                          <span
                            className={cn('pb-node-group-icon', group.isManual && 'is-manual')}
                            aria-hidden="true"
                          >
                            <Icon name={group.isManual ? 'edit-3' : 'link-2'} size={14} />
                          </span>
                          <strong className="pb-node-group-label" title={group.label}>
                            {group.label}
                          </strong>
                          {group.subscription && <Badge tone="accent">订阅</Badge>}
                          {!group.isManual && !group.subscription && <Badge tone="warn">来源已移除</Badge>}
                          <span className="pb-node-group-count">{group.nodes.length} 个节点</span>
                          {group.unknownSubscriptionId && (
                            <code
                              className="pb-node-group-raw"
                              title={`原始订阅 ID：${group.unknownSubscriptionId}`}
                            >
                              {clipText(group.unknownSubscriptionId, 18)}
                            </code>
                          )}
                          <span className="pb-node-group-grow" />
                          <button
                            type="button"
                            className="pb-btn pb-btn-ghost pb-node-group-delete"
                            onClick={() => openDeleteGroup(group)}
                            disabled={rowLocked || group.nodes.length === 0}
                            aria-label={`删除分组 ${group.label}`}
                            title="删除本组节点"
                          >
                            <Icon name="trash-2" size={14} />
                            <span>删除本组</span>
                          </button>
                        </div>
                        <div
                          className="pb-node-list pb-nodes-rows"
                          role="list"
                          aria-label={`${group.label} 节点列表`}
                        >
                          <VisibleRows items={group.nodes} height={54}>{renderNodeRow}</VisibleRows>
                        </div>
                      </section>
                    )
                  })}
                </div>
              ) : (
                <div className="pb-node-list pb-nodes-rows" role="list" aria-label="节点列表">
                  <VisibleRows items={list} height={54}>{renderNodeRow}</VisibleRows>
                </div>
              )}
            </div>
          )}
        </div>

        <div
          id="pb-nodes-panel-subs"
          role="tabpanel"
          aria-labelledby="pb-nodes-tab-subs"
          className="pb-nodes-panel"
          hidden={tab !== 'subscriptions'}
        >
          {subscriptions.length > 0 && (
            <div className="pb-nodes-subs-toolbar">
              <div className="pb-nodes-subs-hint">
                <Icon name="info" size={14} />
                <span>订阅由本机直接拉取并保存；刷新会重新获取远程节点，并同步更新节点列表。</span>
              </div>
              <ActionButton icon="plus" variant="soft" onClick={openAddSubscription} disabled={headerLocked}>
                添加订阅
              </ActionButton>
            </div>
          )}

          {subsError && subscriptions.length > 0 && (
            <div className="pb-nodes-banner" role="alert">
              <Icon name="circle-alert" size={15} />
              <span>读取订阅列表失败：{subsError}。下方显示的是上次读取结果。</span>
              <button
                type="button"
                className="pb-btn pb-btn-ghost pb-nodes-banner-btn"
                onClick={() => void retrySubscriptions()}
                disabled={subsLoading}
              >
                重试
              </button>
            </div>
          )}

          {subsLoading && subscriptions.length === 0 ? (
            <div className="pb-nodes-subs-loading" role="status" aria-live="polite">
              <span className="pb-nodes-spinner" aria-hidden="true" />
              <span>正在读取本机订阅…</span>
            </div>
          ) : subsError && subscriptions.length === 0 ? (
            <EmptyBlock
              icon="circle-alert"
              title="无法读取订阅列表"
              description={subsError}
              action={
                <ActionButton icon="rotate-ccw" onClick={() => void retrySubscriptions()} disabled={subsLoading}>
                  重新加载
                </ActionButton>
              }
            />
          ) : subscriptions.length === 0 ? (
            <EmptyBlock
              icon="link-2"
              title="还没有订阅"
              description="添加订阅地址后，本机会拉取并保存其中的节点；订阅节点会直接出现在节点列表中，并可随时手动刷新。"
              action={
                <div className="pb-nodes-empty-actions">
                  <ActionButton icon="plus" variant="primary" onClick={openAddSubscription} disabled={headerLocked}>
                    添加订阅
                  </ActionButton>
                  <ActionButton icon="server" onClick={() => setTab('nodes')}>
                    查看节点列表
                  </ActionButton>
                </div>
              }
            />
          ) : (
            <div className="pb-sub-list" role="list" aria-label="订阅列表">
              {subscriptions.map((sub) => {
                const refreshingThis = pending?.scope === 'subscription' && pending.id === sub.id
                const count = Number.isFinite(sub.nodeCount) ? Math.max(0, sub.nodeCount) : 0
                const name = sub.name || '未命名订阅'
                return (
                  <div
                    key={sub.id}
                    className={cn('pb-sub-row', sub.lastError && 'is-error')}
                    role="listitem"
                    data-subscription-id={sub.id}
                  >
                    <div className="pb-sub-icon" aria-hidden="true">
                      <Icon name={sub.lastError ? 'circle-alert' : 'link-2'} size={17} />
                    </div>
                    <div className="pb-sub-main">
                      <div className="pb-sub-title">
                        <strong title={name}>{name}</strong>
                        <Badge tone="accent">{count} 个节点</Badge>
                        <Badge tone={sub.enabled === false ? 'warn' : 'good'} dot>
                          {sub.enabled === false ? '已停用' : '已启用'}
                        </Badge>
                      </div>
                      <span className="pb-sub-url" title={sub.url}>
                        {sub.url}
                      </span>
                      <div className="pb-sub-meta">
                        <span>
                          <Icon name="clock" size={12} />
                          更新于 {formatSubscriptionTime(sub.updatedAt)}
                        </span>
                      </div>
                      {sub.lastError && (
                        <div className="pb-sub-error" role="alert" title={sub.lastError}>
                          <Icon name="circle-alert" size={13} />
                          <span>{sub.lastError}</span>
                        </div>
                      )}
                    </div>
                    <div className="pb-sub-actions">
                      <button
                        type="button"
                        className="pb-btn pb-btn-ghost pb-sub-refresh"
                        onClick={() => void refreshSubscriptionRow(sub)}
                        disabled={rowLocked}
                        aria-busy={refreshingThis || undefined}
                        title={refreshingThis ? '正在刷新订阅…' : '重新拉取订阅并同步节点'}
                      >
                        {refreshingThis ? (
                          <span className="pb-nodes-spinner" aria-hidden="true" />
                        ) : (
                          <Icon name="refresh-cw" size={14} />
                        )}
                        <span>{refreshingThis ? '刷新中…' : '刷新'}</span>
                      </button>
                      <button
                        type="button"
                        className="pb-nodes-icon-btn pb-sub-delete"
                        onClick={() => openDeleteSubscription(sub)}
                        disabled={rowLocked}
                        aria-label={`删除订阅 ${name}`}
                        title="删除订阅"
                      >
                        <Icon name="trash-2" size={15} />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </Section>

      {modal?.type === 'add-node' && <AddNodeModal onClose={closeModal} onSynced={handleSynced} />}
      {modal?.type === 'add-subscription' && <AddSubscriptionModal onClose={closeModal} onSynced={handleSynced} />}
      {modal?.type === 'add-manual-node' && <ManualAddNodeModal onClose={closeModal} onSynced={handleSynced} />}
      {modal?.type === 'delete-node' && (
        <DeleteNodeModal
          node={modal.node}
          subscriptionName={modal.subscriptionName}
          onClose={closeModal}
          onSynced={handleSynced}
        />
      )}
      {modal?.type === 'delete-subscription' && (
        <DeleteSubscriptionModal
          subscription={modal.subscription}
          onClose={closeModal}
          onSynced={handleSynced}
        />
      )}
      {modal?.type === 'delete-batch' && (
        <DeleteBatchNodesModal nodes={modal.nodes} onClose={closeModal} onSynced={handleBatchSynced} />
      )}
      {modal?.type === 'delete-group' && (
        <DeleteNodeGroupModal group={modal.group} onClose={closeModal} onSynced={handleBatchSynced} />
      )}
    </div>
  )
}
