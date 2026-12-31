import { NodeAddressModal } from '../components/NodeAddress'
import { NodeDetailText } from '../components/NodeDetailText'
import { getPrefs, setPrefs } from '../lib/prefs'
import { VisibleRows } from '../components/VisibleRows'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { subscriptionSources, groupNodesBySource, mieruFrontChoices, isSingBoxSubscription, needsSubscriptionConfirmation, PRESET_HOURS, scheduleDraft, scheduleHours, subscriptionHost, hideSubscriptionUrls } from '../lib/subscriptionSchedule'
import { runDownloads } from '../lib/nodeTests'
import { api } from '../lib/api'
import { cn } from '../lib/format'
import { delayFailureText, importIssues, latencyText, protocolLabel, protocolSearch, resolveLatency } from '../lib/nodeUtils'
import {
  buildDownloadSpeedTitle,
  formatDownloadBroadband,
  formatDownloadSpeed,
  normalizeDownloadMbps,
} from '../lib/speed'
import { usePbox } from '../lib/usePbox'
import { localizeBackendText, translate, useI18n, useT } from '../i18n'
import type {
  NodeDeleteBatchResponse,
  NodeDownloadSpeedResult,
  NodeSpeedProgress,
  NodeItem,
  NodeMutationResponse,
  SubscriptionView,
} from '../lib/types'
import { Icon } from '../art'
import { ActionButton, Badge, EmptyBlock, PageHeader, Section } from '../components/Page'
import { EgressPanel } from '../components/EgressPanel'
import { NodeEditor } from '../components/NodeEditor'
import { Modal } from '../components/Modal'
import { RegionFlag } from '../components/RegionFlag'
import { SwitchControl } from '../components/controls'
import '../styles/pages-nodes.css'
import '../styles/i18n-nodes.css'

// VisibleRows mounts only near-screen rows. Never resolve the entire subscription on import.
function NodeFlag({ node }: { node: NodeItem }) {
  const { nodeLabels, resolveNodeCountry } = usePbox()
  useEffect(() => {
    if (node.countryCode === undefined && node.server.includes('.') && !/^[0-9.]+$/.test(node.server) && !node.server.includes(':')) {
      void resolveNodeCountry(node.id)
    }
  }, [node.countryCode, node.id, node.server, resolveNodeCountry])
  return <RegionFlag code={nodeLabels[node.id]?.code || 'UNKNOWN'} />
}

type NodesTab = 'nodes' | 'subscriptions'
type NodeFilter = 'all' | 'enabled' | 'favorite'

type PendingAction =
  | { scope: 'node'; id: string; action: 'toggle' }
  | { scope: 'subscription'; id: string; action: 'refresh' | 'toggle' }

/** A source group of nodes (manual, one per subscription, or removed-subscription leftovers). */
interface NodeSourceGroup {
  /** Stable DOM id: `manual` or `sub:<subscriptionId>` (also used for removed subscriptions). */
  id: string
  label: string
  nodes: NodeItem[]
  isManual: boolean
  subscription?: SubscriptionView
  unknownSubscriptionId?: string
}

type ModalState =
  | { type: 'add-node' }
  | { type: 'node-ip'; id: string }
  | { type: 'edit-node'; node: NodeItem }
  | { type: 'add-subscription'; subscription?: SubscriptionView; initialUrl?: string }
  | { type: 'disable-subscription'; subscription: SubscriptionView }
  | { type: 'mieru-front'; subscription: SubscriptionView }
  | { type: 'add-manual-node' }
  | { type: 'delete-node'; node: NodeItem; subscriptionName?: string }
  | { type: 'delete-subscription'; subscription: SubscriptionView }
  | { type: 'delete-batch'; nodes: NodeItem[] }
  | { type: 'delete-group'; group: NodeSourceGroup }
  | null

const IMPORT_PROTOCOLS = [
  'VLESS', 'VMess', 'Trojan', 'Shadowsocks', 'ShadowsocksR (SSR)', 'Hysteria 1', 'Hysteria2',
  'TUIC', 'AnyTLS', 'SOCKS5', 'HTTP(S) / HTTP2', 'SSH', 'ShadowTLS', 'Juicity', 'Mieru',
  'QuantumVeil (qv)', 'StarPass', 'Snell v4/v6 (JSON / Clash)',
] as const

const NODE_FILTERS: { value: NodeFilter; label: string }[] = [
  { value: 'enabled', label: '已启用' },
  { value: 'favorite', label: '收藏' },
]

function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message.trim()) return localizeBackendText(err.message.trim())
  if (typeof err === 'string' && err.trim()) return localizeBackendText(err.trim())
  return translate('nodes', '操作失败，请稍后重试')
}

/** Wrap the `token` inside a translated sentence with <strong>, keeping zh/en word order. */
function emphasize(text: string, token: string): ReactNode {
  const at = token ? text.lastIndexOf(token) : -1
  if (at < 0) return text
  return (
    <>
      {text.slice(0, at)}
      <strong>{token}</strong>
      {text.slice(at + token.length)}
    </>
  )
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

/** Engine marks subscription nodes with `subscriptionId`; every other node is manual. */
function nodeSource(node: NodeItem): '订阅' | '手动' {
  return node.subscriptionId ? '订阅' : '手动'
}

function formatSubscriptionTime(value?: string): string | null {
  if (!value) return null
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
  const t = useT('nodes')
  const list = (details ?? []).filter(Boolean)
  if (!message && list.length === 0) return null
  return (
    <div className="pb-nodes-form-error" role="alert">
      <Icon name="circle-alert" size={15} />
      <div>
        {message && (list.length > 0 ? <strong>{t(message)}</strong> : <span>{t(message)}</span>)}
        {list.length > 0 && (
          <ul>
            {list.map((item, index) => (
              <li key={`${index}-${item}`}>{t(item)}</li>
            ))}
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
  onSubscription,
  onClose,
  onSynced,
}: {
  onClose: () => void
  onSynced: (res: NodeMutationResponse) => Promise<void>
  onSubscription: (url: string) => void
}) {
  const { nodes, notify } = usePbox()
  const { t } = useI18n('nodes')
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

    if (needsSubscriptionConfirmation(value)) return onSubscription(value)
    const beforeIds = new Set(nodes.map((node) => node.id))
    pendingRef.current = true
    setPending(true)
    setError(null)
    setDetails([])
    try {
      const res = await api.importNodeLinks(value)
      const failures = importIssues(res.errors).map(issue => localizeBackendText(issue))
      const returned = Array.isArray(res.nodes) ? res.nodes : []
      const added = typeof res.added === 'number' ? res.added : returned.filter((node) => !beforeIds.has(node.id)).length
      const skipped = typeof res.skipped === 'number' ? res.skipped : 0

      if (added <= 0 && failures.length > 0) {
        setError(
          skipped > 0
            ? t('没有导入任何节点（已跳过 {n} 条），请检查以下链接：', { n: skipped })
            : t('没有导入任何节点，请检查以下链接：'),
        )
        setDetails(failures)
        notify('error', t('导入失败'), failures[0])
        return
      }
      if (added <= 0) {
        await onSynced(res)
        notify(
          'info',
          t(skipped > 0 ? '没有新增节点' : '没有可导入的节点'),
          skipped > 0 ? t('已跳过 {n} 条重复或无效链接', { n: skipped }) : t('请检查分享链接后重试'),
        )
        return
      }

      await onSynced(res)
      const parts: string[] = []
      if (skipped > 0) parts.push(t('跳过 {n} 条', { n: skipped }))
      if (failures.length) parts.push(clipText(failures[0], 100))
      notify(
        skipped || failures.length ? 'info' : 'success',
        t('已导入 {n} 个节点', { n: added }),
        parts.length > 0 ? parts.join(' · ') : t('节点已保存到本机，可直接测速与切换'),
      )
    } catch (err) {
      const issues = importIssues(errorMessage(err).split('；')).map(issue => localizeBackendText(issue))
      const message = issues[0] || t('导入失败')
      setError(issues.length > 1 ? t('导入节点失败') : message)
      setDetails(issues.length > 1 ? issues : [])
      notify('error', t('导入节点失败'), message)
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }

  return (
    <Modal
      title={t('添加节点')}
      subtitle={t('粘贴分享链接、sing-box JSON 或 Clash 配置。单个订阅地址会先请你确认。')}
      onClose={handleClose}
      size="md"
      className="pb-nodes-modal"
      footer={
        <div className="pb-nodes-modal-actions">
          <button type="button" className="btn ghost" onClick={handleClose} disabled={pending}>
            {t('取消')}
          </button>
          <button
            type="submit"
            form="pb-import-nodes-form"
            className="btn primary pb-nodes-submit"
            disabled={pending}
            aria-busy={pending || undefined}
          >
            {pending ? <span className="pb-nodes-spinner" aria-hidden="true" /> : <Icon name="plus" size={15} />}
            <span>{pending ? t('正在导入…') : t('导入节点')}</span>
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
            <span>{t('分享链接或配置')}</span>
            <em>{t('链接每行一条')}</em>
          </label>
          <textarea
            ref={textareaRef}
            id="pb-import-links"
            onPaste={event => {
              const value = event.clipboardData.getData('text').trim()
              if (needsSubscriptionConfirmation(value) && (!text || event.currentTarget.selectionEnd - event.currentTarget.selectionStart === text.length)) {
                event.preventDefault()
                onSubscription(value)
              }
            }}
            value={text}
            rows={7}
            spellCheck={false}
            disabled={pending}
            aria-invalid={Boolean(error) && !text.trim() ? true : undefined}
            aria-describedby="pb-import-hint"
            placeholder={'vless://…\nss://…\nssr://…\nhysteria2://…\nanytls://…\nhttp-proxy://…'}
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
            <span>{t('节点名称取自链接中的备注；重复或无法解析的链接会跳过并提示。按 ⌘/Ctrl + Enter 可快速导入。')}</span>
          </div>
        </div>

        <div className="pb-nodes-protocols">
          <span className="pb-nodes-protocols-label">{t('支持协议')}</span>
          <div className="pb-nodes-proto-chips">
            {IMPORT_PROTOCOLS.map((name) => (
              <span key={name} className="pb-nodes-proto-chip">
                {name}
              </span>
            ))}
          </div>
        </div>

        <div className="pb-nodes-hint">
          <Icon name="info" size={13} />
          <span>{t('SSH 需要 host_key。无认证的 HTTP(S) 代理请用 http-proxy:// 或 https-proxy://。')}</span>
        </div>
        <div className="pb-nodes-hint">
          <Icon name="circle-alert" size={13} />
          <span>{t('当前版本缺少 Naive 所需的 Cronet。WireGuard 需要独立端点，不能作为普通节点导入。不支持加密的 QuantumVeil 链接。')}</span>
        </div>
        <FormError message={error} details={details} />
      </form>
    </Modal>
  )
}

/* ───────────────────────── add subscription modal ───────────────────────── */

function MieruFrontModal({ subscription, onUpdated, onClose, locked }: {
  subscription: SubscriptionView
  onUpdated: (next: SubscriptionView[]) => void
  onClose: () => void
  locked: boolean
}) {
  const { t } = useI18n('nodes')
  const { nodes, notify, refreshNodes } = usePbox()
  const current = subscription.frontNeedsSetup ? '__unresolved__' : subscription.mieruFrontId || ''
  const [choice, setChoice] = useState(current)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pending = useRef(false)
  const { options, hasMieru, invalid } = mieruFrontChoices(nodes, subscription.id, current)
  const blocked = locked || saving || current === choice || (!!choice && (!hasMieru || !options.some(n => n.id === choice)))
  const close = () => { if (!pending.current) onClose() }
  const save = async () => {
    if (pending.current || blocked) return
    pending.current = true
    setSaving(true)
    setError(null)
    try {
      const res = await api.updateSubscription(subscription.id, { mieruFrontId: choice })
      onUpdated(res.subscriptions)
      notify('success', t('Mieru 前置设置已保存'))
      onClose()
      void refreshNodes().catch(() => undefined)
    } catch (err) {
      setChoice(current)
      setError(hideSubscriptionUrls(errorMessage(err)))
    } finally {
      pending.current = false
      setSaving(false)
    }
  }
  return (
    <Modal title={t('仅 Mieru 前置')} subtitle={hideSubscriptionUrls(subscription.name)} onClose={close}
      size="md" className="pb-nodes-modal"
      footer={<div className="pb-nodes-modal-actions">
        <button type="button" className="btn ghost" disabled={saving} onClick={close}>{t('取消')}</button>
        <button type="button" className="btn primary" disabled={blocked} onClick={() => void save()}>
          {saving ? t('保存中…') : t('确认更改')}
        </button>
      </div>}>
      <div className="pb-nodes-form">
        <div className="pb-nodes-field">
          <label className="pb-nodes-field-label" htmlFor="pb-mieru-front">{t('本订阅的 VLESS 前置节点')}</label>
          <div className="pb-sub-schedule-fields">
            <select id="pb-mieru-front" value={choice} disabled={saving || (!current && (!hasMieru || !options.length))}
              onChange={e => { setChoice(e.target.value); setError(null) }}>
              <option value="">{t('关闭前置')}</option>
              {invalid && <option disabled value={current}>{t('前置已失效')}</option>}
              {hasMieru && options.map((n,i) => <option key={n.id} value={n.id}>
                {i + 1}. {hideSubscriptionUrls(n.displayName || n.name)}
              </option>)}
            </select>
          </div>
        </div>
        <div>{t('更改只影响此订阅的 Mieru 连接、延迟和下载测速。使用中的连接可能因重载而短暂中断。')}</div>
        {invalid && <FormError message={t('前置已失效，请重新选择或关闭。Mieru 不会自动改为直连。')} />}
        {!hasMieru ? <div>{t('该订阅没有 Mieru 节点')}</div> : !options.length && <div>{t('本订阅没有已启用的 VLESS 节点。')}</div>}
        <FormError message={error} />
      </div>
    </Modal>
  )
}

function SubscriptionModal({
  initialUrl,
  subscription,
  onUpdated,
  onClose,
  onSynced,
}: {
  subscription?: SubscriptionView
  initialUrl?: string
  onUpdated: (next: SubscriptionView[]) => void
  onClose: () => void
  onSynced: (res: NodeMutationResponse) => Promise<void>
}) {
  const { notify } = usePbox()
  const { t } = useI18n('nodes')
  const [schedule, setSchedule] = useState(() => scheduleDraft(subscription?.autoUpdateHours))
  const autoUpdateHours = scheduleHours(schedule)
  const [url, setUrl] = useState(initialUrl ?? '')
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
    if (pendingRef.current || autoUpdateHours === null) return
    if (subscription) {
      pendingRef.current = true
      setPending(true)
      setError(null)
      try {
        const res = await api.updateSubscription(subscription.id, { autoUpdateHours })
        onUpdated(res.subscriptions)
        notify('success', t('订阅更新计划已保存'))
        onClose()
      } catch (err) {
        setError(hideSubscriptionUrls(errorMessage(err)))
      } finally {
        pendingRef.current = false
        setPending(false)
      }
      return
    }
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
      const res = await api.addSubscription({ url: candidate, name: cleanName || undefined, autoUpdateHours })
      const created =
        res.subscription ??
        (Array.isArray(res.subscriptions) ? res.subscriptions.find((item) => item.url === candidate) : undefined)
      const failure = created?.lastError ? String(created.lastError) : ''
      const count = created?.nodeCount ?? res.added ?? 0
      const label = hideSubscriptionUrls(created?.name || cleanName || t('新订阅'))
      await onSynced(res)
      if (failure) {
        notify('error', t('订阅已保存，但拉取失败'), clipText(hideSubscriptionUrls(localizeBackendText(failure)), 120))
        return
      }
      notify(
        res.errors?.length || res.skipped || !count ? 'info' : 'success',
        t('订阅已添加'),
        count > 0
          ? t('{name} · 获取到 {n} 个节点', { name: label, n: count })
          : t('{name} · 订阅已保存，暂未发现可用节点', { name: label }),
      )
    } catch (err) {
      const message = hideSubscriptionUrls(errorMessage(err))
      setError(message)
      setUrlInvalid(false)
      notify('error', t('添加订阅失败'), message)
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }

  return (
    <Modal
      title={subscription ? t('设置自动更新') : t('添加订阅')}
      subtitle={subscription ? hideSubscriptionUrls(subscription.name) : initialUrl
        ? isSingBoxSubscription(initialUrl)
          ? t('已识别来自 {host} 的 sing-box 订阅，点击「拉取并添加」后才会联网。', {host: subscriptionHost(initialUrl)})
          : t('将来自 {host} 的地址作为订阅？点击「拉取并添加」后才会联网。', {host: subscriptionHost(initialUrl)})
        : t('订阅地址导入：由本机直接拉取订阅地址并解析节点，保存到本地节点列表。')}
      onClose={handleClose}
      size="md"
      className="pb-nodes-modal"
      footer={
        <div className="pb-nodes-modal-actions">
          <button type="button" className="btn ghost" onClick={handleClose} disabled={pending}>
            {t('取消')}
          </button>
          <button
            type="submit"
            form="pb-add-sub-form"
            className="btn primary pb-nodes-submit"
            disabled={pending || autoUpdateHours === null}
            aria-busy={pending || undefined}
          >
            {pending ? <span className="pb-nodes-spinner" aria-hidden="true" /> : <Icon name={subscription ? 'check' : 'download'} size={15} />}
            <span>{subscription ? (pending ? t('保存中…') : t('保存')) : (pending ? t('正在拉取…') : t('拉取并添加'))}</span>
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
        {!subscription && (
          <>
            <div className="pb-nodes-field">
              <label className="pb-nodes-field-label" htmlFor="pb-sub-url">
                <span>{t('订阅地址')}</span>
                <em>{t('必填')}</em>
              </label>
              <input
                ref={urlRef}
                id="pb-sub-url"
                type="password"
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
                <span>{t('支持 http(s) 订阅地址，本机会直接拉取并解析其中的节点，可能需要几秒钟。')}</span>
              </div>
            </div>

            <div className="pb-nodes-field">
              <label className="pb-nodes-field-label" htmlFor="pb-sub-name">
                <span>{t('名称')}</span>
                <em>{t('可选')}</em>
              </label>
              <input
                id="pb-sub-name"
                className="pb-nodes-text-input"
                type="text"
                autoComplete="off"
                maxLength={60}
                value={name}
                disabled={pending}
                placeholder={t('给订阅起个名字，便于识别')}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
          </>
        )}
        <div className="pb-nodes-field">
          <label className="pb-nodes-field-label" htmlFor="pb-sub-schedule">{t('自动更新')}</label>
          <div className="pb-sub-schedule-fields">
            <select
              id="pb-sub-schedule"
              value={schedule.mode}
              disabled={pending}
              onChange={event => setSchedule({ ...schedule, mode: event.target.value })}
            >
              {PRESET_HOURS.map(n => <option key={n} value={n}>{t('每 {n} 小时', { n })}</option>)}
              <option value="custom">{t('自定义间隔')}</option>
              <option value="0">{t('关闭自动更新')}</option>
            </select>
            {schedule.mode === 'custom' && (
              <div className="pb-sub-interval">
                <input
                  id="pb-sub-amount" type="text" inputMode="numeric" autoComplete="off"
                  aria-label={t('更新间隔')} aria-invalid={autoUpdateHours === null}
                  value={schedule.amount} disabled={pending}
                  onChange={event => setSchedule({ ...schedule, amount: event.target.value })}
                />
                <select
                  id="pb-sub-unit" value={schedule.unit} aria-label={t('时间单位')} disabled={pending}
                  onChange={event => setSchedule({ ...schedule, unit: event.target.value === 'days' ? 'days' : 'hours' })}
                >
                  <option value="hours">{t('小时')}</option>
                  <option value="days">{t('天')}</option>
                </select>
              </div>
            )}
          </div>
          <div className="pb-nodes-hint">
            {subscription?.enabled === false ? t('订阅已关闭，重新开启后按此计划更新。') : autoUpdateHours === 0 ? t('关闭后仍可手动刷新。') : t('应用运行时按此间隔自动拉取订阅，也可随时手动刷新。')}
          </div>
        </div>
        <FormError message={autoUpdateHours === null ? t('请输入 1 至 87600 的整数小时数或 1 至 3650 的整数天数。') : error} />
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
  const { t } = useI18n('nodes')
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
      const label = created?.displayName || created?.name || name || `${server}:${serverPort}`
      notify(
        'success',
        t('已添加节点'),
        t('{name} 已保存到本机，可直接测速与切换', { name: label }),
      )
      await onSynced(res)
    } catch (err) {
      const message = errorMessage(err)
      setError(message)
      setInvalidField(null)
      notify('error', t('添加节点失败'), message)
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }

  return (
    <Modal
      title={t('手动添加节点')}
      subtitle={t('不粘贴分享链接，直接填写协议、服务器与凭证；由本机引擎校验后保存为手动节点。')}
      onClose={handleClose}
      size="lg"
      className="pb-nodes-modal pb-nodes-manual-modal"
      footer={
        <div className="pb-nodes-modal-actions">
          <button type="button" className="btn ghost" onClick={handleClose} disabled={pending}>
            {t('取消')}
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
            <span>{pending ? t('正在保存…') : t('保存节点')}</span>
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
          <ManualField id="pb-manual-name" label={t('节点名称')} note={t('可选')}>
            <input
              id="pb-manual-name"
              className="pb-nodes-text-input"
              type="text"
              autoComplete="off"
              maxLength={60}
              value={form.name}
              disabled={pending}
              placeholder={t('如：美国节点 01')}
              onChange={(event) => updateField('name', event.target.value)}
            />
          </ManualField>
          <ManualField id="pb-manual-type" label={t('协议类型')}>
            <ManualSelectWrap>
              <select
                id="pb-manual-type"
                value={form.type}
                disabled={pending}
                onChange={(event) => handleTypeChange(event.target.value as ManualProtocol)}
              >
                {MANUAL_PROTOCOL_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {t(option.label)}
                  </option>
                ))}
              </select>
            </ManualSelectWrap>
          </ManualField>
        </div>

        <div className="pb-nodes-grid-server">
          <ManualField id="pb-manual-server" label={t('服务器地址')} note={t('必填')}>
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
              placeholder={t('example.com 或 1.2.3.4')}
              aria-invalid={invalidField === 'pb-manual-server' || undefined}
              onChange={(event) => updateField('server', event.target.value)}
            />
          </ManualField>
          <ManualField id="pb-manual-port" label={t('端口')} note={t('必填')}>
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
            <span>{t('协议凭证')}</span>
            <em>{protocolLabel}</em>
          </div>

          {type === 'vless' && (
            <div className="pb-nodes-grid-2">
              <ManualField id="pb-manual-uuid" label="UUID" note={t('必填')}>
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
              <ManualField id="pb-manual-flow" label={t('流控 Flow')}>
                <ManualSelectWrap>
                  <select
                    id="pb-manual-flow"
                    value={form.flow}
                    disabled={pending}
                    onChange={(event) => updateField('flow', event.target.value as ManualFlow)}
                  >
                    {MANUAL_FLOW_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {t(option.label)}
                      </option>
                    ))}
                  </select>
                </ManualSelectWrap>
              </ManualField>
            </div>
          )}

          {type === 'vmess' && (
            <div className="pb-nodes-grid-2">
              <ManualField id="pb-manual-uuid" label="UUID" note={t('必填')} className="pb-nodes-span-all">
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
              <ManualField id="pb-manual-alter-id" label="Alter ID" note={t('默认 0')}>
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
              <ManualField id="pb-manual-security" label={t('加密方式')}>
                <ManualSelectWrap>
                  <select
                    id="pb-manual-security"
                    value={form.security}
                    disabled={pending}
                    onChange={(event) => updateField('security', event.target.value as ManualSecurity)}
                  >
                    {MANUAL_SECURITY_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {t(option.label)}
                      </option>
                    ))}
                  </select>
                </ManualSelectWrap>
              </ManualField>
            </div>
          )}

          {type === 'trojan' && (
            <ManualField id="pb-manual-password" label={t('密码')} note={t('必填')}>
              <input
                id="pb-manual-password"
                type="password"
                autoComplete="off"
                spellCheck={false}
                required
                value={form.password}
                disabled={pending}
                placeholder={t('Trojan 密码')}
                aria-invalid={invalidField === 'pb-manual-password' || undefined}
                onChange={(event) => updateField('password', event.target.value)}
              />
            </ManualField>
          )}

          {type === 'ss' && (
            <div className="pb-nodes-grid-2">
              <ManualField id="pb-manual-method" label={t('加密方法')} note={t('必填')}>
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
                        {t(option.label)}
                      </option>
                    ))}
                  </select>
                </ManualSelectWrap>
              </ManualField>
              <ManualField id="pb-manual-password" label={t('密码')} note={t('必填')}>
                <input
                  id="pb-manual-password"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  required
                  value={form.password}
                  disabled={pending}
                  placeholder={t('Shadowsocks 密码')}
                  aria-invalid={invalidField === 'pb-manual-password' || undefined}
                  onChange={(event) => updateField('password', event.target.value)}
                />
              </ManualField>
            </div>
          )}

          {type === 'hysteria2' && (
            <div className="pb-nodes-grid-2">
              <ManualField id="pb-manual-password" label={t('密码')} note={t('必填')}>
                <input
                  id="pb-manual-password"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  required
                  value={form.password}
                  disabled={pending}
                  placeholder={t('Hysteria2 密码')}
                  aria-invalid={invalidField === 'pb-manual-password' || undefined}
                  onChange={(event) => updateField('password', event.target.value)}
                />
              </ManualField>
              <ManualField id="pb-manual-obfs" label={t('混淆')}>
                <ManualSelectWrap>
                  <select
                    id="pb-manual-obfs"
                    value={form.obfs}
                    disabled={pending}
                    onChange={(event) => updateField('obfs', event.target.value as ManualObfs)}
                  >
                    {MANUAL_OBFS_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {t(option.label)}
                      </option>
                    ))}
                  </select>
                </ManualSelectWrap>
              </ManualField>
              {form.obfs === 'salamander' && (
                <ManualField id="pb-manual-obfs-password" label={t('混淆密码')} note={t('必填')} className="pb-nodes-span-all">
                  <input
                    id="pb-manual-obfs-password"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    required
                    value={form.obfsPassword}
                    disabled={pending}
                    placeholder={t('salamander 混淆密码')}
                    aria-invalid={invalidField === 'pb-manual-obfs-password' || undefined}
                    onChange={(event) => updateField('obfsPassword', event.target.value)}
                  />
                </ManualField>
              )}
            </div>
          )}

          {type === 'tuic' && (
            <div className="pb-nodes-grid-2">
              <ManualField id="pb-manual-uuid" label="UUID" note={t('必填')}>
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
              <ManualField id="pb-manual-password" label={t('密码')} note={t('必填')}>
                <input
                  id="pb-manual-password"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  required
                  value={form.password}
                  disabled={pending}
                  placeholder={t('TUIC 密码')}
                  aria-invalid={invalidField === 'pb-manual-password' || undefined}
                  onChange={(event) => updateField('password', event.target.value)}
                />
              </ManualField>
              <ManualField id="pb-manual-congestion" label={t('拥塞控制')}>
                <ManualSelectWrap>
                  <select
                    id="pb-manual-congestion"
                    value={form.congestion}
                    disabled={pending}
                    onChange={(event) => updateField('congestion', event.target.value as ManualCongestion)}
                  >
                    {MANUAL_CONGESTION_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {t(option.label)}
                      </option>
                    ))}
                  </select>
                </ManualSelectWrap>
              </ManualField>
              <ManualField id="pb-manual-udp-relay" label={t('UDP 中继模式')}>
                <ManualSelectWrap>
                  <select
                    id="pb-manual-udp-relay"
                    value={form.udpRelay}
                    disabled={pending}
                    onChange={(event) => updateField('udpRelay', event.target.value as ManualUdpRelay)}
                  >
                    {MANUAL_UDP_RELAY_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {t(option.label)}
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
              <span>{t('传输设置')}</span>
              <em>{networkLabel}</em>
            </div>
            <div className="pb-nodes-grid-2">
              <ManualField
                id="pb-manual-network"
                label={t('传输协议')}
                hint={form.network === 'tcp' ? t('TCP 直连，无需额外传输参数。') : undefined}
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
                        {t(option.label)}
                      </option>
                    ))}
                  </select>
                </ManualSelectWrap>
              </ManualField>

              {form.network === 'ws' && (
                <>
                  <ManualField id="pb-manual-ws-path" label={t('WebSocket 路径')} note={t('可选')} hint={t('路径支持 ?ed=2048 早数据')}>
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
                  <ManualField id="pb-manual-ws-host" label="WebSocket Host" note={t('可选')}>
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
                <ManualField id="pb-manual-grpc-service" label={t('gRPC 服务名')} note={t('可选')}>
                  <input
                    id="pb-manual-grpc-service"
                    className="pb-nodes-text-input"
                    type="text"
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    value={form.grpcService}
                    disabled={pending}
                    placeholder={t('如：my-service')}
                    onChange={(event) => updateField('grpcService', event.target.value)}
                  />
                </ManualField>
              )}

              {form.network === 'http' && (
                <>
                  <ManualField id="pb-manual-http-path" label={t('HTTP/2 路径')} note={t('可选')}>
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
                  <ManualField id="pb-manual-http-host" label="HTTP/2 Host" note={t('可选')} hint={t('多个 Host 用逗号分隔')}>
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
                  <ManualField id="pb-manual-httpupgrade-path" label={t('HTTPUpgrade 路径')} note={t('可选')}>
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
                  <ManualField id="pb-manual-httpupgrade-host" label="HTTPUpgrade Host" note={t('可选')}>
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
                  <ManualField id="pb-manual-xhttp-path" label={t('XHTTP 路径')} note={t('可选')}>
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
                  <ManualField id="pb-manual-xhttp-host" label="XHTTP Host" note={t('可选')}>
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
              <span>{t('TLS 与安全')}</span>
              <em>{t(tlsLocked ? 'TLS 强制开启' : tlsOn ? 'TLS 已开启' : 'TLS 未开启')}</em>
            </div>
            <div className="pb-nodes-toggle-row">
              <ManualToggle
                id="pb-manual-tls-enabled"
                label={t('启用 TLS')}
                checked={tlsOn}
                disabled={pending || tlsLocked}
                onChange={handleTlsToggle}
              />
              <span className="pb-nodes-toggle-note">
                {t(
                  tlsLocked
                    ? 'Hysteria2 / TUIC 基于 TLS，始终开启'
                    : '关闭后不发送 SNI、ALPN 等 TLS 参数，由协议与引擎决定最终连接方式',
                )}
              </span>
            </div>
            {tlsOn && (
              <>
                <div className="pb-nodes-grid-3">
                  <ManualField id="pb-manual-tls-sni" label="TLS SNI" note={t('可选')}>
                    <input
                      id="pb-manual-tls-sni"
                      className="pb-nodes-text-input"
                      type="text"
                      autoComplete="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      value={form.tlsSni}
                      disabled={pending}
                      placeholder={t('如 example.com')}
                      onChange={(event) => updateField('tlsSni', event.target.value)}
                    />
                  </ManualField>
                  <ManualField id="pb-manual-alpn" label="ALPN" note={t('可选')} hint={t('多个值用逗号分隔')}>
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
                  <ManualField id="pb-manual-fingerprint" label={t('uTLS 指纹')} note={t('可选')}>
                    <ManualSelectWrap>
                      <select
                        id="pb-manual-fingerprint"
                        value={form.fingerprint}
                        disabled={pending}
                        onChange={(event) => updateField('fingerprint', event.target.value as ManualFingerprint)}
                      >
                        {MANUAL_FINGERPRINT_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {t(option.label)}
                          </option>
                        ))}
                      </select>
                    </ManualSelectWrap>
                  </ManualField>
                </div>

                <div className="pb-nodes-toggle-row">
                  <ManualToggle
                    id="pb-manual-tls-insecure"
                    label={t('跳过证书验证')}
                    checked={form.tlsInsecure}
                    disabled={pending}
                    onChange={(checked) => updateField('tlsInsecure', checked)}
                  />
                  <span className="pb-nodes-toggle-note">{t('跳过服务器证书校验，仅建议在自签证书测试时使用')}</span>
                </div>

                {isVless && (
                  <div className={cn('pb-nodes-reality', form.realityEnabled && 'is-on')}>
                    <div className="pb-nodes-toggle-row">
                      <ManualToggle
                        id="pb-manual-reality-enabled"
                        label={t('启用 REALITY')}
                        checked={form.realityEnabled}
                        disabled={pending}
                        onChange={(checked) => updateField('realityEnabled', checked)}
                      />
                      <span className="pb-nodes-toggle-note">{t('VLESS 专属：借用真实站点证书伪装 TLS 握手')}</span>
                    </div>
                    {form.realityEnabled && (
                      <div className="pb-nodes-reality-body">
                        <div className="pb-nodes-grid-2">
                          <ManualField id="pb-manual-reality-public-key" label={t('REALITY 公钥')} note={t('必填')}>
                            <input
                              id="pb-manual-reality-public-key"
                              type="text"
                              autoComplete="off"
                              autoCapitalize="off"
                              spellCheck={false}
                              required
                              value={form.realityPublicKey}
                              disabled={pending}
                              placeholder={t('粘贴服务端 REALITY 公钥')}
                              aria-invalid={invalidField === 'pb-manual-reality-public-key' || undefined}
                              onChange={(event) => updateField('realityPublicKey', event.target.value)}
                            />
                          </ManualField>
                          <ManualField id="pb-manual-reality-short-id" label="Short ID" note={t('可选')}>
                            <input
                              id="pb-manual-reality-short-id"
                              type="text"
                              autoComplete="off"
                              autoCapitalize="off"
                              spellCheck={false}
                              value={form.realityShortId}
                              disabled={pending}
                              placeholder={t('可留空，如 abcd')}
                              onChange={(event) => updateField('realityShortId', event.target.value)}
                            />
                          </ManualField>
                          <ManualField
                            id="pb-manual-reality-pqv"
                            label={t('REALITY 后量子验证 (pqv)')}
                            note={t('可选')}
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
                              placeholder={t('ML-DSA-65 verify key，可留空')}
                              onChange={(event) => updateField('realityPqv', event.target.value)}
                            />
                          </ManualField>
                        </div>
                        <div className="pb-nodes-hint">
                          <Icon name="info" size={13} />
                          <span>{t('公钥必填，指纹建议 Chrome（若留空引擎会自动用 chrome）。')}</span>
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
            {t('手动节点只保存在本机，不会上传；保存后可在节点列表测速、启用、切换。支持 VLESS / VMess / Trojan / Shadowsocks / Hysteria2 / TUIC。')}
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
  const { t } = useI18n('nodes')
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
        t('节点已删除'),
        subscriptionName
          ? t('{name} 已移除；对应订阅下次刷新时可能重新导入', { name: label })
          : t('{name} 已从本机移除', { name: label }),
      )
    } catch (err) {
      const message = errorMessage(err)
      setError(message)
      notify('error', t('删除节点失败'), message)
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }

  return (
    <Modal
      title={t('删除节点')}
      subtitle={t('删除后无法恢复，并会立即刷新当前核心配置。')}
      onClose={handleClose}
      size="sm"
      className="pb-nodes-modal"
      footer={
        <div className="pb-nodes-modal-actions">
          <button type="button" className="btn ghost" onClick={handleClose} disabled={pending}>
            {t('取消')}
          </button>
          <button
            type="submit"
            form="pb-delete-node-form"
            className="btn pb-nodes-danger pb-nodes-submit"
            disabled={pending}
            aria-busy={pending || undefined}
          >
            {pending ? <span className="pb-nodes-spinner" aria-hidden="true" /> : <Icon name="trash-2" size={15} />}
            <span>{pending ? t('删除中…') : t('删除节点')}</span>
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
          {emphasize(t('确定要删除节点 {name} 吗？', { name: label }), label)}
        </p>
        <div className="pb-nodes-confirm-target">
          <RegionFlag code={code} />
          <span>
            <strong>{label}</strong>
            {node.server && <small>{node.server}:{node.serverPort}</small>}
          </span>
        </div>
        <div className="pb-nodes-confirm-note">
          <Icon name="info" size={14} />
          <span>{t('节点将从本机节点列表和当前核心配置中移除，无法恢复；已测得的延迟记录也会一并清除。')}</span>
        </div>
        {subscriptionName && (
          <div className="pb-nodes-confirm-note pb-nodes-confirm-note-warn">
            <Icon name="link-2" size={14} />
            <span>{t('该节点来自订阅「{name}」，下次刷新该订阅时可能会重新出现；如需彻底移除，请删除对应订阅。', { name: subscriptionName })}</span>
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
  const { t } = useI18n('nodes')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pendingRef = useRef(false)

  const label = hideSubscriptionUrls(subscription.name) || t('未命名订阅')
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
        t('订阅已删除'),
        count > 0
          ? t('{name} 及其 {n} 个节点已从本机移除', { name: label, n: count })
          : t('{name} 已从本机移除', { name: label }),
      )
    } catch (err) {
      const message = hideSubscriptionUrls(errorMessage(err))
      setError(message)
      notify('error', t('删除订阅失败'), message)
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }

  return (
    <Modal
      title={t('删除订阅')}
      subtitle={t('删除订阅会一并移除它导入的节点，操作无法恢复。')}
      onClose={handleClose}
      size="sm"
      className="pb-nodes-modal"
      footer={
        <div className="pb-nodes-modal-actions">
          <button type="button" className="btn ghost" onClick={handleClose} disabled={pending}>
            {t('取消')}
          </button>
          <button
            type="submit"
            form="pb-delete-sub-form"
            className="btn pb-nodes-danger pb-nodes-submit"
            disabled={pending}
            aria-busy={pending || undefined}
          >
            {pending ? <span className="pb-nodes-spinner" aria-hidden="true" /> : <Icon name="trash-2" size={15} />}
            <span>{pending ? t('删除中…') : t('删除订阅')}</span>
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
          {emphasize(t('确定要删除订阅 {name} 吗？', { name: label }), label)}
        </p>
        <div className="pb-nodes-confirm-target">
          <span className="pb-nodes-confirm-sub-icon" aria-hidden="true">
            <Icon name="link-2" size={17} />
          </span>
          <span>
            <strong>{label}</strong>
            <small>{subscriptionHost(subscription.url)}</small>
          </span>
        </div>
        <div className="pb-nodes-confirm-note pb-nodes-confirm-note-danger">
          <Icon name="circle-alert" size={14} />
          <span>
            {t('将同时移除该订阅导入的 {n} 个节点，无法恢复；其他订阅和手动添加的节点不受影响。', { n: count })}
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
  const { t } = useI18n('nodes')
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
        t('已删除 {n} 个节点', { n: deleted }),
        subscriptionCount > 0
          ? t('订阅记录未改变，刷新对应订阅时可能重新导入')
          : t('所选节点已从本机移除'),
      )
    } catch (err) {
      const message = errorMessage(err)
      setError(message)
      notify('error', t('删除所选节点失败'), message)
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }

  return (
    <Modal
      title={t('删除所选节点')}
      subtitle={t('将删除选中的 {n} 个节点，删除后无法恢复。', { n: count })}
      onClose={handleClose}
      size="sm"
      className="pb-nodes-modal"
      footer={
        <div className="pb-nodes-modal-actions">
          <button type="button" className="btn ghost" onClick={handleClose} disabled={pending}>
            {t('取消')}
          </button>
          <button
            type="submit"
            form="pb-delete-batch-form"
            className="btn pb-nodes-danger pb-nodes-submit"
            disabled={pending || count === 0}
            aria-busy={pending || undefined}
          >
            {pending ? <span className="pb-nodes-spinner" aria-hidden="true" /> : <Icon name="trash-2" size={15} />}
            <span>{pending ? t('删除中…') : t('删除 {n} 个节点', { n: count })}</span>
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
          {emphasize(t('确定要删除选中的 {n} 个节点吗？', { n: count }), String(count))}
        </p>
        <ul className="pb-nodes-delete-list" aria-label={t('将删除的节点')}>
          {preview.map((node) => {
            const label = nodeLabels[node.id]?.label || node.name
            return (
              <li key={node.id} title={label}>
                <span>{clipText(label, 32)}</span>
              </li>
            )
          })}
          {hiddenCount > 0 && <li className="pb-nodes-delete-more">{t('另有 {n} 个节点未显示', { n: hiddenCount })}</li>}
        </ul>
        {subscriptionCount > 0 && (
          <div className="pb-nodes-confirm-note pb-nodes-confirm-note-warn">
            <Icon name="circle-alert" size={14} />
            <span>
              {t(
                '其中 {n} 个节点来自订阅，删除后刷新对应订阅时可能重新导入；如需彻底移除整个订阅组，请使用分组上的「删除本组节点」并同时删除订阅。',
                { n: subscriptionCount },
              )}
            </span>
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
  const { t } = useI18n('nodes')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Keep the subscription by default: deleting its nodes is reversible by the
  // next subscription refresh, while deleting the record is irreversible.
  const [deleteSubscription, setDeleteSubscription] = useState(false)
  const pendingRef = useRef(false)

  const count = group.nodes.length
  const ids = useMemo(() => group.nodes.map((node) => node.id), [group.nodes])
  const subscription = group.subscription
  const isSubscriptionGroup = !!subscription
  const deleteSubscriptionSelected = isSubscriptionGroup && deleteSubscription
  const title = isSubscriptionGroup
    ? t('删除分组「{name}」', { name: group.label })
    : group.isManual
      ? t('删除手动节点分组')
      : t('删除分组「{name}」', { name: group.label })
  const subtitle = isSubscriptionGroup
    ? t('可只删除当前分组的节点，或同时移除订阅记录；删除后无法恢复。')
    : t('删除后无法恢复，并会立即刷新当前核心配置。')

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
            t('订阅已删除'),
            t('订阅「{name}」及其 {n} 个节点已移除，刷新或重新拉取不会恢复', {
              name: group.label,
              n: removed,
            }),
          )
        } else {
          notify(
            'success',
            t('已删除 {n} 个节点', { n: removed }),
            t('订阅「{name}」保留，下次刷新订阅时会重新导入', { name: group.label }),
          )
        }
      } else if (group.isManual) {
        notify('success', t('已删除 {n} 个节点', { n: removed }), t('手动添加分组中的节点已从本机移除'))
      } else {
        notify(
          'success',
          t('已删除 {n} 个节点', { n: removed }),
          t('分组「{name}」中的节点已从本机移除', { name: group.label }),
        )
      }
    } catch (err) {
      const message = errorMessage(err)
      setError(message)
      notify('error', t('删除分组失败'), message)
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
            {t('取消')}
          </button>
          <button
            type="submit"
            form="pb-delete-group-form"
            className="btn pb-nodes-danger pb-nodes-submit"
            disabled={pending || count === 0}
            aria-busy={pending || undefined}
          >
            {pending ? <span className="pb-nodes-spinner" aria-hidden="true" /> : <Icon name="trash-2" size={15} />}
            <span>
              {pending
                ? t('删除中…')
                : deleteSubscriptionSelected
                  ? t('删除 {n} 个节点并移除订阅', { n: count })
                  : t('删除 {n} 个节点', { n: count })}
            </span>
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
            ? t('该分组包含 {n} 个节点，来自订阅「{name}」。', { n: count, name: group.label })
            : group.isManual
              ? t('确定要删除手动添加分组中的 {n} 个节点吗？', { n: count })
              : t('该分组包含 {n} 个节点，来自已移除的订阅。', { n: count })}
        </p>
        <div className="pb-nodes-confirm-target">
          <span className="pb-nodes-confirm-sub-icon" aria-hidden="true">
            <Icon name={group.isManual ? 'edit-3' : 'link-2'} size={17} />
          </span>
          <span>
            <strong>{group.label}</strong>
            <small title={subscription ? subscriptionHost(subscription.url) : group.unknownSubscriptionId}>
              {subscription
                ? subscriptionHost(subscription.url)
                : group.isManual
                  ? t('手动添加 · {n} 个节点', { n: count })
                  : `${t('已移除订阅')}${group.unknownSubscriptionId ? ` · ${group.unknownSubscriptionId}` : ''}`}
            </small>
          </span>
          <Badge tone="accent">{t('{n} 个节点', { n: count })}</Badge>
        </div>
        {isSubscriptionGroup ? (
          <div className="pb-nodes-group-delete-option">
            <ManualToggle
              id="pb-delete-subscription-toggle"
              label={t('同时删除订阅记录')}
              checked={deleteSubscription}
              onChange={(checked) => {
                if (!pendingRef.current) setDeleteSubscription(checked)
              }}
              disabled={pending}
            />
            <p className="pb-nodes-group-delete-hint" aria-live="polite">
              {deleteSubscription
                ? t('将同时删除订阅及其节点，刷新或重新拉取不会恢复。')
                : t('仅删除当前 {n} 个节点；订阅记录保留，下次刷新订阅时会重新导入。', { n: count })}
            </p>
          </div>
        ) : (
          <div className="pb-nodes-confirm-note">
            <Icon name="info" size={14} />
            <span>
              {group.isManual
                ? t('仅删除手动添加分组中的这些节点，不影响订阅节点。')
                : t('本组的来源订阅记录已不存在，删除时只移除这些节点。')}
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
    nodes: allNodes,
    nodeLabels,
    proxies,
    delays,
    testing,
    testingAll,
    testKind, stoppingTests, beginTests, cancelTests, finishTests,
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
  const { t, isEn, lang } = useI18n('nodes')

  const [tab, setTab] = useState<NodesTab>('nodes')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<NodeFilter>('all')
  const [subscriptions, setSubscriptions] = useState<SubscriptionView[]>([])
  const { sources, nodes } = useMemo(() => subscriptionSources(allNodes, subscriptions), [allNodes, subscriptions])
  const protocols = useMemo(() => [...new Set(nodes.map(protocolLabel))].sort(), [nodes])
  const [protocol, setProtocol] = useState('')
  useEffect(() => {
    if (protocol && !protocols.includes(protocol)) setProtocol('')
  }, [protocol, protocols])
  const [importReport, setImportReport] = useState<{ added: number; skipped: number; issues: string[] } | null>(null)
  const [subsLoading, setSubsLoading] = useState(true)
  const [subsError, setSubsError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [pending, setPending] = useState<PendingAction | null>(null)
  const [modal, setModal] = useState<ModalState>(null)
  const [sourceId, setSourceId] = useState('all')
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set())
  const [toggleError, setToggleError] = useState<string | null>(null)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const copiedTimer = useRef<number | null>(null)
  const sourceBar = useRef<HTMLDivElement>(null)
  const [sourceNav, setSourceNav] = useState({ overflow: false, canLeft: false, canRight: false })
  useEffect(() => {
    return () => {
      if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current)
    }
  }, [])
  const updateSourceNav = useCallback(() => {
    const bar = sourceBar.current
    if (!bar) return
    const max = Math.max(0, bar.scrollWidth - bar.clientWidth)
    const next = {
      overflow: max > 2,
      canLeft: bar.scrollLeft > 2,
      canRight: bar.scrollLeft < max - 2,
    }
    setSourceNav(prev =>
      prev.overflow === next.overflow && prev.canLeft === next.canLeft && prev.canRight === next.canRight ? prev : next,
    )
  }, [])
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [speedResults, setSpeedResults] = useState<Record<string, NodeDownloadSpeedResult>>({})
  const [speedErrors, setSpeedErrors] = useState<Record<string, string>>({})
  const [speedBusyIds, setSpeedBusyIds] = useState<Set<string>>(new Set())
  const [liveSpeeds, setLiveSpeeds] = useState<Record<string, NodeSpeedProgress>>({})
  const speedRunning = testKind === 'download'
  useEffect(() => {
    if (!speedRunning) return
    let stopped = false
    let polling = false
    const timer = window.setInterval(async () => {
      if (polling) return
      polling = true
      const progress = await api.nodeSpeedProgress().catch(() => null)
      polling = false
      if (stopped || !progress) return
      const items = progress.items ?? (progress.id ? [{ ...progress, id: progress.id }] : [])
      setLiveSpeeds(Object.fromEntries(items.map(item => [item.id, item])))
    }, 1000)
    return () => { stopped = true; window.clearInterval(timer) }
  }, [speedRunning])
  const [speedBatch, setSpeedBatch] = useState<{ total: number; done: number } | null>(null)

  const subsReqRef = useRef(0)
  const pendingRef = useRef<PendingAction | null>(null)
  pendingRef.current = pending
  const mountedRef = useRef(true)
  const ownDownload = useRef(false)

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
      setSubsError(hideSubscriptionUrls(errorMessage(err)))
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
      if (ownDownload.current) cancelTests()
    }
  }, [cancelTests])

  // Selection and temporary speed-test state must never outlive the nodes they refer to.
  useEffect(() => {
    const valid = new Set(nodes.map((node) => node.id))
    setSelectedIds((prev) => pruneIdSet(prev, valid))
    setSpeedResults((prev) => pruneIdRecord(prev, valid))
    setSpeedErrors((prev) => pruneIdRecord(prev, valid))
  }, [nodes])

  const syncAfterMutation = useCallback(
    async (res?: NodeMutationResponse | NodeDeleteBatchResponse) => {
      if (res && ('added' in res || 'skipped' in res || 'errors' in res)) {
        const issues = importIssues(res.errors)
        const skipped = res.skipped ?? 0
        setImportReport(skipped || issues.length ? { added: res.added ?? res.subscription?.nodeCount ?? 0, skipped, issues } : null)
      }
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
  const anyLatencyTesting = testKind === 'delay'
  const rowLocked = locked || anyLatencyTesting || refreshing || speedRunning
  const headerLocked = locked || anyLatencyTesting || speedRunning

  useEffect(() => {
    // Never start a network subscription fetch here. Only read the engine's local snapshot.
    if (subsLoading || rowLocked || modal || !subscriptions.length) return
    let stopped = false
    let polling = false
    const check = async () => {
      if (stopped || polling || document.hidden) return
      polling = true
      const requestId = subsReqRef.current
      try {
        const { subscriptions: next } = await api.subscriptions()
        if (stopped || requestId !== subsReqRef.current || !Array.isArray(next)) return
        if (JSON.stringify(next) === JSON.stringify(subscriptions)) return
        applySubscriptions(next)
        await refreshNodes()
      } catch {
        // Keep the last valid snapshot through brief engine restarts.
      } finally {
        polling = false
      }
    }
    const timer = window.setInterval(check, 15_000)
    document.addEventListener('visibilitychange', check)
    return () => {
      stopped = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [applySubscriptions, modal, refreshNodes, rowLocked, subscriptions, subsLoading])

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

  const groups = useMemo<NodeSourceGroup[]>(() => {
    const byId = new Map(subscriptions.map(sub => [sub.id, sub]))
    return [...sources].map(([id, members]) => {
      const isManual = id === 'manual'
      const sid = id.slice(4)
      const subscription = id.startsWith('sub:') ? byId.get(sid) : undefined
      return {
        id, nodes: members, isManual, subscription,
        label: isManual ? t('手动') : subscription ? hideSubscriptionUrls(subscription.name) || t('未命名订阅') : t('已移除订阅'),
        unknownSubscriptionId: id.startsWith("sub:") && !subscription ? sid : undefined,
      }
    })
  }, [sources, subscriptions, t])
  const groupById = useMemo(() => new Map(groups.map(group => [group.id, group])), [groups])
  const activeGroup = groupById.get(sourceId)
  useEffect(() => {
    if (sourceId === 'all' || activeGroup) return
    setSourceId('all')
    setSelectedIds(new Set())
    setQuery('')
    setFilter('all')
    setProtocol('')
  }, [sourceId, activeGroup])
  useEffect(() => {
    if (tab !== 'nodes') return
    const bar = sourceBar.current
    const active = bar?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (bar && active) {
      const diff = active.getBoundingClientRect().left - bar.getBoundingClientRect().left
      if (diff < 0 || diff + active.offsetWidth > bar.clientWidth) bar.scrollLeft += diff - 12
    }
    const frame = window.requestAnimationFrame(updateSourceNav)
    return () => window.cancelAnimationFrame(frame)
  }, [sourceId, tab, updateSourceNav])
  useEffect(() => {
    const bar = sourceBar.current
    if (tab !== 'nodes' || !bar) return
    updateSourceNav()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateSourceNav) : null
    observer?.observe(bar)
    bar.addEventListener('scroll', updateSourceNav, { passive: true })
    window.addEventListener('resize', updateSourceNav)
    return () => {
      observer?.disconnect()
      bar.removeEventListener('scroll', updateSourceNav)
      window.removeEventListener('resize', updateSourceNav)
    }
  }, [groups, lang, tab, updateSourceNav])
  const scrollSourceGroups = (direction: -1 | 1) => {
    const bar = sourceBar.current
    if (!bar) return
    bar.scrollLeft += direction * Math.max(140, Math.round(bar.clientWidth * 0.72))
    window.requestAnimationFrame(updateSourceNav)
  }
  const openSource = (id: string) => {
    setSourceId(id)
    setSelectedIds(new Set())
    // Selecting a group tab always reveals its rows, even if it was collapsed
    // in the combined view.
    setCollapsedGroups(prev => {
      if (!prev.has(id)) return prev
      const next = new Set(prev)
      next.delete(id)
      return next
    })
    if (tab === 'subscriptions' || sourceId !== id) {
      setTab('nodes')
      setQuery('')
      setFilter('all')
      setProtocol('')
    }
  }
  const list = useMemo(() => {
    const q = query.trim().toLowerCase()
    return [...(activeGroup?.nodes ?? nodes)]
      .sort(
        (a, b) =>
          (a.displayName ?? a.name).localeCompare(b.displayName ?? b.name, lang === 'en' ? 'en' : 'zh-CN'),
      )
      .filter((node) => {
        if (protocol && protocolLabel(node) !== protocol) return false
        if (filter === 'favorite' && !prefs.favorites.includes(node.name)) return false
        if (filter === 'enabled' && !node.enabled) return false
        if (!q) return true
        const hay = `${(node.subscriptionId && groupById.get('sub:' + node.subscriptionId)?.label) || ''} ${nodeLabels[node.id]?.detail || ''} ${node.displayName ?? node.name} ${protocolSearch(node)} ${node.server} ${node.serverPort} ${nodeSource(node)} ${t(nodeSource(node))}`
        return hay.toLowerCase().includes(q)
      })
  }, [activeGroup, groupById, filter, lang, nodeLabels, nodes, prefs.favorites, protocol, query, t])

  const groupedList = useMemo(() => {
    const order = groups.map(group => group.id)
    return groupNodesBySource(list, order).flatMap(entry => {
      const group = groupById.get(entry.id)
      return group ? [{ group, nodes: entry.nodes }] : []
    })
  }, [groupById, groups, list])

  useEffect(() => {
    const visible = new Set(list.map(node => node.id))
    setSelectedIds(prev => pruneIdSet(prev, visible))
  }, [list])
  const selectedNodes = useMemo(() => list.filter(node => selectedIds.has(node.id)), [list, selectedIds])
  const selectedCount = selectedNodes.length
  const enabledListCount = useMemo(
    () => list.reduce((sum, node) => sum + (node.enabled ? 1 : 0), 0),
    [list],
  )
  // Checked rows scope every list-level test, including download and mixed
  // tests. Disabled selected nodes are listed in the bulk bar, but cannot be
  // probed; never fall back to the full list when selected rows are present.
  const selectionScoped = selectedCount > 0
  const selectedEnabledNodes = useMemo(
    () => selectedNodes.filter(node => node.enabled),
    [selectedNodes],
  )
  const selectedEnabledCount = selectedEnabledNodes.length
  const testTargets = useMemo(
    () => selectionScoped ? selectedEnabledNodes : list.filter(node => node.enabled),
    [list, selectedEnabledNodes, selectionScoped],
  )
  const testTargetCount = testTargets.length
  const allVisibleSelected = selectedCount > 0 && selectedCount === list.length
  const someVisibleSelected = selectedCount > 0 && !allVisibleSelected
  const selectionLabel = allVisibleSelected ? t('取消选择全部可见节点') : t('选择全部可见节点')

  const subNodeCount = useMemo(
    () => subscriptions.reduce((sum, sub) => sum + (Number.isFinite(sub.nodeCount) ? Math.max(0, sub.nodeCount) : 0), 0),
    [subscriptions],
  )
  const enabledSubCount = useMemo(() => subscriptions.filter((sub) => sub.enabled !== false).length, [subscriptions])
  const hasSubError = !!subsError || subscriptions.some((sub) => !!sub.lastError)

  const trimmedQuery = query.trim()
  const noFavorites = nodes.length > 0 && !trimmedQuery && filter === 'favorite' && favCount === 0
  const noEnabled = nodes.length > 0 && !trimmedQuery && filter === 'enabled' && enabledCount === 0

  const connectionState = isConnected ? t('已连接') : t('未连接')
  const currentText = currentNodeName
    ? t('{kind}：{name}（{state}）', {
        kind: isConnected ? t('当前出口') : t('上次节点'),
        name: currentLabel.label,
        state: connectionState,
      })
    : t('尚未选择节点（{state}）', { state: connectionState })
  const nodesDescription =
    nodes.length === 0
      ? ''
      : `${t('{n} 个已启用', { n: enabledCount })} · ${t('可用节点')} ${latencyStats.measured ? latencyStats.alive : '—'} · ${currentText}`
  const subsDescription =
    subsLoading && subscriptions.length === 0
      ? t('正在读取本机订阅…')
      : subsError && subscriptions.length === 0
        ? t('订阅列表读取失败')
        : subscriptions.length === 0
          ? t('尚未添加订阅；添加地址后，拉取到的节点会自动保存到本机并加入节点列表。')
          : `${t('{n} 个已启用', { n: enabledSubCount })} · ${t('{n} 个节点来自订阅', { n: subNodeCount })}${subsError ? ` · ${t('列表可能不是最新')}` : ''}`

  const refreshPage = async () => {
    if (rowLocked || pendingRef.current || subsLoading) return
    setRefreshing(true)
    try {
      const nodesRead = await refreshNodes()
      if (nodesRead === undefined) return
      await loadSubscriptions({ silent: true })
      if (!nodesRead) {
        notify('error', t('刷新节点列表失败'), t('请稍后重试'))
        return
      }
      notify('success', t('已刷新'), t('节点与订阅列表已同步'))
    } catch (err) {
      notify('error', t('刷新失败'), t('订阅列表读取失败：{message}', { message: hideSubscriptionUrls(errorMessage(err)) }))
    } finally {
      setRefreshing(false)
    }
  }

  const retrySubscriptions = async () => {
    if (subsLoading) return
    try {
      await loadSubscriptions()
    } catch (err) {
      notify('error', t('读取订阅失败'), hideSubscriptionUrls(errorMessage(err)))
    }
  }

  const runTestAll = async () => {
    if (rowLocked || pendingRef.current) return
    if (testTargetCount === 0) {
      if (selectionScoped) {
        notify('info', t('所选节点均未启用'), t('请启用所选节点后再测速'))
      } else {
        notify('info', t('没有可测速的节点'), t('先启用至少一个节点'))
      }
      return
    }
    await testAll(new Set(testTargets.map(node => node.id)))
  }

  const testOne = async (node: NodeItem) => {
    if (rowLocked || pendingRef.current || testing.has(node.name) || !node.enabled) return
    const label = nodeLabels[node.id]?.label || node.name
    let reason: NodeItem['delayFailure']
    const delay = await testNode(node.name, failure => { reason = failure })
    if (delay === null) return
    if (delay > 0) notify('success', t('测速完成'), `${label} · ${delay} ms`)
    else notify('error', t('测速失败'), label + ' · ' + delayFailureText(reason))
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
        next ? t('节点已启用') : t('节点已停用'),
        next
          ? t('{name} 现在可用于测速与切换', { name: label })
          : t('{name} 已从代理与节点选择器中隐藏', { name: label }),
      )
    } catch (err) {
      notify('error', next ? t('启用节点失败') : t('停用节点失败'), errorMessage(err))
    } finally {
      pendingRef.current = null
      setPending(null)
    }
  }

  const changeSubscriptionEnabled = async (sub: SubscriptionView, enabled: boolean) => {
    if (rowLocked || pendingRef.current) return
    const action: PendingAction = { scope: 'subscription', id: sub.id, action: 'toggle' }
    pendingRef.current = action
    setPending(action)
    setToggleError(null)
    try {
      const result = await api.updateSubscription(sub.id, { enabled })
      applySubscriptions(result.subscriptions)
      if (!enabled) {
        const members = nodes.filter(node => node.subscriptionId === sub.id)
        clearDeletedNodes(members.map(node => node.id))
        const removed = new Set(members.map(node => node.name))
        const current = getPrefs()
        setPrefs({
          favorites: current.favorites.filter(name => !removed.has(name)),
          ...(current.lastNode && removed.has(current.lastNode) ? { lastNode: undefined } : {}),
        })
      }
      closeModal()
      notify(result.frontNeedsSetup ? 'info' : 'success', enabled ? t('订阅已开启') : t('订阅已关闭'),
        result.frontNeedsSetup ? t('原前置已变化，请重新设置 Mieru 前置后再使用') : hideSubscriptionUrls(sub.name))
      try { await refreshNodes() }
      catch (err) { notify('error', t('刷新节点列表失败'), hideSubscriptionUrls(errorMessage(err))) }
    } catch (err) {
      const message = hideSubscriptionUrls(errorMessage(err))
      if (!enabled) setToggleError(message)
      else notify('error', t('订阅开启失败，已保持关闭'), message)
    } finally {
      pendingRef.current = null
      setPending(null)
    }
  }

  const refreshSubscriptionRow = async (sub: SubscriptionView) => {
    if (sub.enabled === false) return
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
        notify('error', t('订阅刷新失败'), clipText(hideSubscriptionUrls(localizeBackendText(String(latest.lastError))), 140))
      } else {
        const count = latest?.nodeCount
        const subscriptionName = hideSubscriptionUrls(latest?.name || sub.name)
        notify(
          res.errors?.length || res.skipped || !count ? 'info' : 'success',
          t('订阅已刷新'),
          typeof count === 'number'
            ? t('{name} · {n} 个节点', { name: subscriptionName, n: count })
            : subscriptionName,
        )
      }
    } catch (err) {
      notify('error', t('刷新订阅失败'), hideSubscriptionUrls(errorMessage(err)))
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

  async function copyUrl(node: NodeItem) {
    try {
      const { link } = await api.shareNode(node.id)
      try {
        await navigator.clipboard.writeText(link)
      } catch {
        notify('error', t('复制失败'), t('无法写入剪贴板，请检查权限'))
        return
      }
      markCopied(`url:${node.id}`)
      notify('success', t('已复制节点 URL'), t('链接包含凭据，请妥善保管'))
    } catch (err) {
      notify('error', t('无法导出节点 URL'), errorMessage(err))
    }
  }

  function markCopied(key: string) {
    setCopiedKey(key)
    if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current)
    copiedTimer.current = window.setTimeout(() => {
      copiedTimer.current = null
      setCopiedKey(null)
    }, 1800)
  }

  async function copyText(key: string, value: string, successTitle: string) {
    try {
      await navigator.clipboard.writeText(value)
    } catch {
      notify('error', t('复制失败'), t('无法写入剪贴板，请检查权限'))
      return
    }
    markCopied(key)
    notify('success', successTitle, t('已复制到剪贴板'))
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
    setModal({ type: 'delete-node', node, subscriptionName: subscriptionName && hideSubscriptionUrls(subscriptionName) })
  }

  const openDeleteSubscription = (sub: SubscriptionView) => {
    if (rowLocked) return
    setModal({ type: 'delete-subscription', subscription: sub })
  }

  const setNodeSelected = (id: string, checked: boolean) => {
    if (rowLocked) return
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  const setNodesSelected = (ids: string[], checked: boolean) => {
    if (rowLocked) return
    setSelectedIds(prev => {
      const next = new Set(prev)
      for (const id of ids) {
        if (checked) next.add(id)
        else next.delete(id)
      }
      return next
    })
  }

  const toggleGroupCollapsed = (id: string) => {
    setCollapsedGroups(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleVisibleSelection = () => {
    if (rowLocked || !list.length) return
    setSelectedIds(allVisibleSelected ? new Set() : new Set(list.map(node => node.id)))
  }

  const openDeleteSelected = () => {
    if (rowLocked || selectedNodes.length === 0) return
    setModal({ type: 'delete-batch', nodes: selectedNodes })
  }

  const runDownloadSpeedTest = async (single?: NodeItem, mixed = false) => {
    if (!mountedRef.current || rowLocked || pendingRef.current) return
    const targets = single ? [single].filter(node => node.enabled) : testTargets
    if (!targets.length) {
      if (selectionScoped && !single) {
        notify('info', t('所选节点均未启用'), t('请启用所选节点后再测速'))
      } else {
        notify('info', t('没有可测速的节点'), t('当前列表没有已启用的节点'))
      }
      return
    }
    const test = beginTests('download')
    if (!test) return
    const { signal } = test.controller
    const options = { batchId: test.batchId, pingUrl: prefs.delayTestUrl, ...(mixed ? { mixed: true } : {}) }
    ownDownload.current = true
    setLiveSpeeds({})
    setSpeedResults({})
    if (!single) setSpeedBatch({ total: targets.length, done: 0 })
    let success = 0
    let failed = 0
    const failures: string[] = []
    try {
      await runDownloads(targets, mixed, signal, async target => {
        const id = target.id
        const label = nodeLabels[id]?.label || target.displayName || target.name
        setSpeedBusyIds(prev => new Set(prev).add(id))
        setSpeedErrors(prev => withoutId(prev, id))
        setSpeedResults(prev => withoutId(prev, id))
        try {
          const result = await api.testNodeDownloadSpeed(id, options)
          if (!mountedRef.current || signal.aborted) return
          success += 1
          setSpeedResults(prev => ({ ...prev, [id]: result }))
          if (single) {
            const speedText = formatDownloadSpeed(result.downloadMbps) ?? '—'
            const broadband = formatDownloadBroadband(result.downloadMbps)
            notify('success', t('下载测速完成'), `${label} · ${speedText}${broadband ? ` · ${broadband}` : ''}`)
          }
        } catch (err) {
          if (!mountedRef.current || signal.aborted) return
          failed += 1
          const message = errorMessage(err)
          if (failures.length < 2) failures.push(t('{name}：{message}', { name: label, message }))
          setSpeedErrors(prev => ({ ...prev, [id]: message }))
          if (single) notify('error', t('下载测速失败'), `${label} · ${message}`)
        } finally {
          if (mountedRef.current) {
            if (!single) setSpeedBatch({ total: targets.length, done: success + failed })
            setSpeedBusyIds(prev => {
              const next = new Set(prev)
              next.delete(id)
              return next
            })
          }
        }
      })
    } finally {
      await refreshNodes().catch(() => undefined)
      ownDownload.current = false
      finishTests(test)
      if (mountedRef.current) {
        setSpeedBatch(null)
        setLiveSpeeds({})
      }
    }
    if (!single && mountedRef.current) {
      notify(
        failed || signal.aborted ? 'info' : 'success',
        signal.aborted
          ? t('下载测速已停止：成功 {success}，失败 {failed}', { success, failed })
          : t('下载测速完成：成功 {success}，失败 {failed}', { success, failed }),
        failed
          ? clipText(failures.join(isEn ? '; ' : '；'), 160) || t('部分节点下载测速失败')
          : t('已更新 {n} 个节点的下载速度', { n: success }),
      )
    }
  }

  const showStopInHeader = anyLatencyTesting || (speedRunning && tab !== 'nodes')
  const testAllTitle =
    testTargetCount === 0
      ? selectionScoped
        ? t('所选节点均已停用，启用后可测速')
        : t('启用至少一个节点后可测速')
      : testingAll
        ? selectionScoped
          ? t('正在测试所选节点…')
          : t('正在测试全部已启用节点…')
        : speedRunning
          ? t('下载测速进行中，请稍候')
          : selectionScoped
            ? t('依次测试所选 {n} 个已启用节点，未勾选的节点不参与测速', { n: selectedEnabledCount })
            : t('测试当前列表中已启用节点的延迟')

  const downloadAllTitle = speedRunning
    ? t('停止测速') + ' (Esc)'
    : testTargetCount === 0
      ? selectionScoped
        ? t('所选节点均已停用，启用后可下载测速')
        : t('当前列表没有已启用的节点')
      : anyLatencyTesting
        ? t('其他测速进行中，请稍候')
        : rowLocked
          ? t('当前操作进行中，请稍候')
          : selectionScoped
            ? t('依次下载测速所选 {n} 个已启用节点，离开节点页将停止测速', { n: selectedEnabledCount })
            : t('依次测试当前列表中的 {n} 个已启用节点，离开节点页将停止测速', { n: enabledListCount })
  const mixedTestTitle =
    testTargetCount === 0
      ? selectionScoped
        ? t('所选节点均已停用，启用后可测速')
        : t('当前列表没有已启用的节点')
      : selectionScoped
        ? t('同时测试所选 {n} 个已启用节点（最多 10 个并发）的延迟和下载速度', { n: selectedEnabledCount })
        : t('同时测试最多 10 个节点的延迟和下载速度')
  const testAllLabel = selectionScoped
    ? t('测速所选 ({n})', { n: selectedEnabledCount })
    : t('列表延迟')
  const downloadAllLabel = selectionScoped
    ? t('下载所选 ({n})', { n: selectedEnabledCount })
    : t('下载测速')
  const mixedTestLabel = selectionScoped
    ? t('混合所选 ({n})', { n: selectedEnabledCount })
    : t('混合测速')

  const renderNodeRow = (node: NodeItem) => {
    const label = nodeLabels[node.id]
    const displayName = node.displayName ?? node.name
    const active = node.name === currentNodeName
    const inUse = active && isConnected
    const fav = prefs.favorites.includes(node.name)
    const live = speedBusyIds.has(node.id) ? liveSpeeds[node.id] : undefined
    const delay = live?.delay ?? (speedRunning ? speedResults[node.id]?.delay : undefined) ?? resolveLatency({ node, name: node.name, proxies, nodes, delays })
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
      ? t('节点已停用，启用后可测速')
      : isTesting
        ? t('正在测速…')
        : testingAll
          ? t('全部测速进行中')
          : t('测试该节点延迟')
    const useDisabled = rowLocked || isTesting || !node.enabled || active
    const useTitle = !node.enabled
      ? t('节点已停用，启用后可切换')
      : active
        ? isConnected
          ? t('当前正在使用')
          : t('已选为下次连接使用的节点')
        : isTesting
          ? t('测速进行中')
          : testingAll
            ? t('全部测速进行中')
            : isConnected
              ? t('切换到 {name}', { name: label?.label || node.name })
              : t('设为下次连接使用的节点（{name}）', { name: label?.label || node.name })

    // Resolve the speed cell: in-flight test → local error → local session result →
    // persisted engine value → never tested. An error never falls back to a
    // stale engine value.
    const speedLocal = speedResults[node.id]
    const speedError = speedErrors[node.id]
    const isSpeedTesting = speedBusyIds.has(node.id)
    let speedState: 'idle' | 'testing' | 'success' | 'error' = 'idle'
    let speedMbps: number | null = null
    let speedTip = ''
    if (isSpeedTesting) {
      speedState = 'testing'
      speedTip = t('正在下载测速…')
    } else if (speedError) {
      speedState = 'error'
      speedTip = t('下载测速失败：{message}', { message: speedError })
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
    } else if (node.downloadFailed) {
      speedState = 'error'
      speedTip = t('下载测速失败')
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
      ? t('节点已停用，启用后可测速')
      : isSpeedTesting
        ? t('正在测速…')
        : speedBatch
          ? t('批量下载测速进行中')
          : speedRunning
            ? t('下载测速进行中，请稍候')
            : anyLatencyTesting
              ? t('延迟测速进行中，请稍候')
              : rowLocked
                ? t('当前操作进行中，请稍候')
                : t('下载测速')
    const serverAddress = `${node.server}:${node.serverPort}`
    const copiedName = copiedKey === `name:${node.id}`
    const copiedServer = copiedKey === `server:${node.id}`
    const copiedUrl = copiedKey === `url:${node.id}`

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
            label={t('选择节点 {name}', { name: displayName })}
            checked={selected}
            disabled={rowLocked}
            onChange={(checked) => setNodeSelected(node.id, checked)}
            title={selected ? t('取消选择 {name}', { name: displayName }) : t('选择 {name}', { name: displayName })}
          />
        </div>

        <div className="pb-nodes-star">
          <button
            type="button"
            className={cn('pb-star', fav && 'is-on')}
            onClick={() => toggleFavorite(node.name)}
            aria-label={
              fav
                ? t('取消收藏 {name}', { name: displayName })
                : t('收藏节点 {name}', { name: displayName })
            }
            aria-pressed={fav}
            title={fav ? t('取消收藏') : t('收藏节点')}
          >
            <Icon name="star" size={16} />
          </button>
        </div>

        <div className="pb-node-name">
          <NodeFlag node={node} />
          <div className="pb-nodes-id">
            <div className="pb-nodes-title">
              <NodeDetailText
                as="button"
                className="pb-node-open pb-node-name-text"
                text={displayName}
                label={t('节点名称')}
                ariaLabel={(isEn ? 'View node ' : '查看节点 ') + displayName}
                onClick={() => setModal({ type: 'edit-node', node })}
                copyLabel={t('复制')}
                copiedLabel={t('已复制')}
                copied={copiedName}
                onCopy={() => void copyText(`name:${node.id}`, displayName, t('已复制节点名称'))}
              />
              <button type="button" className="pb-node-ip" disabled={node.enabled === false}
                aria-label={(isEn ? 'Check node IPs: ' : '检测节点 IP：') + displayName}
                title={isEn ? 'Check entry and exit IPs' : '查看入口 IP 与落地 IP'}
                onClick={() => setModal({type:'node-ip',id:node.id})}><Icon name="globe" size={14}/></button>
              <button
                type="button"
                className={cn('pb-node-copy-mini', copiedName && 'is-copied')}
                onClick={() => void copyText(`name:${node.id}`, displayName, t('已复制节点名称'))}
                aria-label={(copiedName ? t('已复制节点名称') : t('复制节点名称')) + ' ' + displayName}
                title={copiedName ? t('已复制节点名称') : t('复制节点名称')}
              >
                <Icon name={copiedName ? 'check' : 'copy'} size={13} />
              </button>
            </div>
            <div className="pb-nodes-meta">
              <span className="pb-node-proto-tag" title={protocolLabel(node)}>{protocolLabel(node)}</span>
              {active && (
                <Badge tone={inUse ? 'accent' : 'neutral'}>
                  {inUse ? t('当前') : t('已选节点')}
                </Badge>
              )}
              {!node.enabled && <Badge tone="warn">{t('已停用')}</Badge>}
              {node.localOverride && <span className="pb-nodes-source">{isEn ? 'Edited' : '本地编辑'}</span>}
              {label && (
                <NodeDetailText
                  as="span"
                  className="pb-nodes-raw"
                  text={label.detail}
                  label={t('节点标签')}
                  copyLabel={t('复制')}
                  copiedLabel={t('已复制')}
                >
                  {label.conflict && '⚠ '}{label.detail}
                </NodeDetailText>
              )}
            </div>
          </div>
        </div>

        <div className="pb-node-server">
          <div className="pb-node-server-main">
            <NodeDetailText
              as="span"
              className="pb-node-server-host"
              text={serverAddress}
              label={t('服务器地址')}
              copyLabel={t('复制')}
              copiedLabel={t('已复制')}
              copied={copiedServer}
              onCopy={() => void copyText(`server:${node.id}`, serverAddress, t('已复制服务器地址'))}
            >
              {node.server}
            </NodeDetailText>
            <button
              type="button"
              className={cn('pb-node-copy-mini', copiedServer && 'is-copied')}
              onClick={() => void copyText(`server:${node.id}`, serverAddress, t('已复制服务器地址'))}
              aria-label={(copiedServer ? t('已复制服务器地址') : t('复制服务器地址')) + ' ' + serverAddress}
              title={copiedServer ? t('已复制服务器地址') : t('复制服务器地址')}
            >
              <Icon name={copiedServer ? 'check' : 'copy'} size={13} />
            </button>
          </div>
          <small className="pb-node-server-port">:{node.serverPort}</small>
        </div>

        <div className="pb-node-delay">
          <span className={cn('pb-latency', latencyClass)} title={delay === 0 ? delayFailureText(node.delayFailure) : undefined}>
            {latencyText(delay, { testing: isTesting, failure: node.delayFailure, placeholder: t('未测速') })}
          </span>
          <button
            type="button"
            className="pb-icon-link"
            onClick={() => void testOne(node)}
            disabled={testDisabled}
            title={testTitle}
            aria-label={t('测试 {name} 延迟', { name: displayName })}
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
                <span>{formatDownloadSpeed(live?.mbps) ?? t('测速中…')}</span>
              </span>
            ) : speedState === 'error' ? (
              <span className="pb-download-main is-error">{isEn ? t('Test failed') : t('测速失败')}</span>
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
            aria-label={t('下载测速 {name}', { name: displayName })}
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
            <span className="pb-nodes-spinner" role="status" aria-label={t('正在更新节点状态')} />
          ) : (
            <SwitchControl
              checked={node.enabled}
              onChange={() => void toggleNodeEnabled(node)}
              label={t('启用节点 {name}', { name: displayName })}
              disabled={rowLocked || isTesting}
              title={
                isTesting
                  ? t('测速进行中，暂不能修改启用状态')
                  : node.enabled
                    ? t('停用节点，停用后不参与代理与切换')
                    : t('启用节点，启用后可测速与切换')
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
            {inUse ? t('使用中') : active ? t('已选节点') : t('使用')}
          </ActionButton>
          <button type="button" className="pb-nodes-icon-btn pb-node-manage"
            onClick={() => setModal({ type: 'edit-node', node })}
            aria-label={(isEn ? 'Edit node ' : '编辑节点 ') + displayName}
            title={isEn ? 'View and edit node' : '查看和编辑节点'}>
            <Icon name="edit-3" size={14} />
          </button>
          <button type="button" className={cn('pb-nodes-icon-btn pb-node-manage', copiedUrl && 'is-copied')}
            onClick={() => void copyUrl(node)} aria-label={(isEn ? 'Copy node URL ' : '复制节点 URL ') + displayName}
            title={copiedUrl ? t('已复制节点 URL') : (isEn ? 'Copy node URL (includes credentials)' : '复制节点 URL（含凭据）')}>
            <Icon name={copiedUrl ? 'check' : 'copy'} size={14} />
          </button>
          <button
            type="button"
            className="pb-nodes-icon-btn"
            onClick={() => openDeleteNode(node)}
            disabled={rowLocked || isTesting}
            aria-label={t('删除节点 {name}', { name: displayName })}
            title={t('删除节点')}
          >
            <Icon name="trash-2" size={15} />
          </button>
        </div>
      </div>
    )
  }

  const manualAddLabel = isEn ? t('Add manually') : t('手动添加')

  return (
    <div className="pb-page pb-page-nodes">
      <PageHeader
        eyebrow="NODES"
        icon="globe"
        title={t('节点列表')}
        actions={
          <>
            {(tab === 'nodes' || showStopInHeader) && <button
              type="button"
              className="pb-btn pb-btn-ghost no-drag"
              onClick={() => showStopInHeader ? cancelTests() : void runTestAll()}
              disabled={showStopInHeader ? stoppingTests : rowLocked || testTargetCount === 0}
              title={showStopInHeader ? t('停止测速') + ' (Esc)' : testAllTitle}
            >
              {showStopInHeader ? (
                <span className="pb-nodes-spinner" aria-hidden="true" />
              ) : (
                <Icon name="gauge" size={15} />
              )}
              {showStopInHeader ? (stoppingTests ? t('正在停止') : t('停止测速')) : testAllLabel}
            </button>}
            <ActionButton
              icon="link-2"
              onClick={openAddSubscription}
              disabled={headerLocked}
              title={testingAll ? t('测速进行中，请稍候') : t('通过订阅地址批量导入节点')}
            >
              {t('添加订阅')}
            </ActionButton>
            <ActionButton
              icon="edit-3"
              variant="soft"
              onClick={openAddManualNode}
              disabled={headerLocked}
              title={t('手动填写协议参数添加节点')}
            >
              {manualAddLabel}
            </ActionButton>
            <ActionButton
              icon="plus"
              variant="primary"
              onClick={openAddNode}
              disabled={headerLocked}
              title={testingAll ? t('测速进行中，请稍候') : t('粘贴分享链接添加节点')}
            >
              {t('添加节点')}
            </ActionButton>
          </>
        }
      />

      <EgressPanel disabled={rowLocked}/>
      <Section
        className="pb-nodes-card"
        icon="server"
        title={t('节点与订阅')}
        description={tab === 'nodes' ? nodesDescription : subsDescription}
        actions={
          <div className="pb-nodes-head-actions">
            <div className="pb-tabs pb-nodes-tabs" role="tablist" aria-label={t('节点与订阅视图')}>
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
                {t('节点列表')}
              </button>
              <button
                type="button"
                role="tab"
                id="pb-nodes-tab-subs"
                aria-selected={tab === 'subscriptions'}
                aria-controls="pb-nodes-panel-subs"
                className={tab === 'subscriptions' ? 'is-active' : ''}
                title={hasSubError ? t('有订阅刷新失败或列表读取失败') : undefined}
                onClick={() => setTab('subscriptions')}
              >
                <Icon name="link-2" size={14} />
                {t('订阅管理')}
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
                  ? t('正在刷新…')
                  : testingAll
                    ? t('测速进行中，暂不能刷新')
                    : speedRunning
                      ? t('下载测速进行中，暂不能刷新')
                      : t('刷新节点与订阅列表')
              }
            >
              <Icon name="refresh-cw" size={15} className={refreshing ? 'pb-nodes-spin-icon' : undefined} />
              <span>{refreshing ? t('刷新中…') : t('刷新')}</span>
            </button>
          </div>
        }
      >
        {importReport && (
          <div className="pb-nodes-banner pb-import-report" role="status" id="pb-import-report">
            <Icon name="circle-alert" size={15} />
            <span>
              <strong>{t('本次导入 {added} 个节点，跳过 {skipped} 条', { added: importReport.added, skipped: importReport.skipped })}</strong>
              {importReport.issues.map(issue => <span key={issue}>{localizeBackendText(issue)}</span>)}
            </span>
            <button type="button" className="pb-btn pb-btn-ghost pb-nodes-banner-btn" onClick={() => setImportReport(null)}>
              {t('关闭')}
            </button>
          </div>
        )}
        <div
          id="pb-nodes-panel-nodes"
          role="tabpanel"
          aria-labelledby="pb-nodes-tab-nodes"
          className="pb-nodes-panel"
          hidden={tab !== 'nodes'}
        >
          <div className="pb-source-line">
            <div className="pb-source-strip">
              {sourceNav.overflow && (
                <button type="button" className="pb-source-nav" disabled={!sourceNav.canLeft}
                  aria-label={t('向左滚动分组')} title={t('向左滚动分组')}
                  onClick={() => scrollSourceGroups(-1)}>
                  <Icon name="chevron-left" size={14} />
                </button>
              )}
              <div className="pb-source-bar" ref={sourceBar} role="group" aria-label={t('节点来源')}>
                {[{ id: 'all', label: t('全部'), nodes, subscription: undefined }, ...groups].map(group => (
                  <button type="button" key={group.id} data-source={group.id} aria-pressed={sourceId === group.id}
                    title={group.label} disabled={rowLocked} onClick={() => openSource(group.id)}>
                    <span>{group.label}</span><b>{group.nodes.length}</b>
                  </button>
                ))}
              </div>
              {sourceNav.overflow && (
                <button type="button" className="pb-source-nav" disabled={!sourceNav.canRight}
                  aria-label={t('向右滚动分组')} title={t('向右滚动分组')}
                  onClick={() => scrollSourceGroups(1)}>
                  <Icon name="chevron-right" size={14} />
                </button>
              )}
            </div>
          </div>
          <div className="pb-nodes-toolbar">
            <div className="pb-search">
              <Icon name="search" size={15} />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('搜索名称、地区、协议或服务器…')}
                aria-label={t('搜索节点')}
              />
              {query && (
                <button type="button" onClick={() => setQuery('')} aria-label={t('清空搜索')} title={t('清空搜索')}>
                  <Icon name="x" size={14} />
                </button>
              )}
            </div>
            <div className="pb-tabs pb-nodes-filters" role="group" aria-label={t('节点筛选')}>
              {NODE_FILTERS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={filter === item.value}
                  className={filter === item.value ? 'is-active' : ''}
                  onClick={() => setFilter(filter === item.value ? 'all' : item.value)}
                >
                  {t(item.label)}
                </button>
              ))}
            </div>
            {protocols.length > 1 && (
              <label className="pb-nodes-groupby" htmlFor="pb-nodes-protocol">
                <span className="pb-nodes-groupby-control">
                  <select id="pb-nodes-protocol" aria-label={t('按协议筛选')} value={protocol}
                    disabled={rowLocked} onChange={event => setProtocol(event.target.value)}>
                    <option value="">{t('全部协议')}</option>
                    {protocols.map(name => <option key={name} value={name}>{name}</option>)}
                  </select>
                  <Icon name="chevron-down" size={13} className="pb-nodes-groupby-chevron" />
                </span>
              </label>
            )}
            {(trimmedQuery || filter !== 'all' || protocol) && (
              <span className="pb-nodes-count" aria-live="polite">
                {t('显示 {shown} / {total}', { shown: list.length, total: (activeGroup?.nodes ?? nodes).length })}
              </span>
            )}
            <button
              type="button"
              id="pb-nodes-download-all"
              className="pb-btn pb-btn-ghost pb-nodes-download-all"
              onClick={() => speedRunning ? cancelTests() : void runDownloadSpeedTest()}
              disabled={speedRunning ? stoppingTests : rowLocked || testTargetCount === 0}
              aria-busy={speedRunning || undefined}
              title={downloadAllTitle}
            >
              {speedRunning ? (
                <span className="pb-nodes-spinner" aria-hidden="true" />
              ) : (
                <Icon name="download" size={15} />
              )}
              <span>
                {speedRunning ? (stoppingTests ? t('正在停止') : t('停止测速')) : downloadAllLabel}
                {speedBatch && ` (${speedBatch.done}/${speedBatch.total})`}
              </span>
            </button>
            {!speedRunning && (
              <button
                type="button"
                id="pb-nodes-mixed"
                className="pb-btn pb-btn-ghost pb-nodes-download-all"
                onClick={() => void runDownloadSpeedTest(undefined, true)}
                disabled={rowLocked || testTargetCount === 0}
                title={mixedTestTitle}
              >
                {mixedTestLabel} ×10
              </button>
            )}
          </div>

          {activeGroup && !activeGroup.nodes.length ? (
            <EmptyBlock icon={activeGroup.isManual ? 'edit-3' : 'link-2'}
              title={t('本组暂无节点')}
              description={activeGroup.label}
              action={activeGroup.subscription
                ? <ActionButton icon="link-2" onClick={() => setTab('subscriptions')}>{t('订阅管理')}</ActionButton>
                : <ActionButton icon="plus" onClick={openAddNode}>{t('添加节点')}</ActionButton>} />
          ) : nodes.length === 0 ? (
            <EmptyBlock
              icon="server"
              title={t('还没有代理节点')}
              description={t('可粘贴分享链接、订阅地址批量导入，或手动填写协议参数添加节点。')}
              action={
                <div className="pb-nodes-empty-actions">
                  <ActionButton icon="plus" variant="primary" onClick={openAddNode} disabled={headerLocked}>
                    {t('添加节点')}
                  </ActionButton>
                  <ActionButton
                    icon="edit-3"
                    variant="soft"
                    onClick={openAddManualNode}
                    disabled={headerLocked}
                    title={t('手动填写协议参数添加节点')}
                  >
                    {manualAddLabel}
                  </ActionButton>
                  <ActionButton icon="link-2" onClick={openAddSubscription} disabled={headerLocked}>
                    {t('添加订阅')}
                  </ActionButton>
                </div>
              }
            />
          ) : list.length === 0 ? (
            <EmptyBlock
              icon={noFavorites ? 'star' : noEnabled ? 'shield' : 'search'}
              title={
                noFavorites
                  ? t('还没有收藏节点')
                  : noEnabled
                    ? t('没有已启用的节点')
                    : t('没有匹配的节点')
              }
              description={
                noFavorites
                  ? t('点击节点左侧的星标即可收藏，常用节点会集中显示在这里。')
                  : noEnabled
                    ? t('打开节点右侧的开关即可启用；停用的节点不会进入代理核心，也不能测速或切换。')
                    : trimmedQuery
                      ? t('没有找到与 “{query}” 匹配的节点，换个关键词或清空筛选再试。', {
                          query: clipText(trimmedQuery, 24),
                        })
                      : t('当前筛选条件下没有节点，清空筛选查看全部节点。')
              }
              action={
                <ActionButton
                  icon={noFavorites || noEnabled ? 'list' : 'rotate-ccw'}
                  onClick={() => {
                    setQuery('')
                    setFilter('all')
                    setProtocol('')
                  }}
                >
                  {noFavorites || noEnabled ? t('查看全部节点') : t('清空筛选')}
                </ActionButton>
              }
            />
          ) : (
            <div className="pb-nodes-table">
              <div className="pb-nodes-head">
                <div className="pb-nodes-head-check">
                  <NodeSelectionCheckbox
                    label={selectionLabel}
                    checked={allVisibleSelected}
                    indeterminate={someVisibleSelected}
                    disabled={rowLocked || list.length === 0}
                    onChange={toggleVisibleSelection}
                    title={selectionLabel}
                  />
                </div>
                {selectedCount > 0 ? (
                  <div className="pb-nodes-bulk" role="region" aria-label={t('已选节点批量操作')}>
                    <span className="pb-nodes-bulk-count" aria-live="polite">
                      {t('已选 {n} 个节点', { n: selectedCount })}
                    </span>
                    <button type="button" className="pb-btn pb-btn-danger pb-nodes-bulk-delete"
                      onClick={openDeleteSelected} disabled={rowLocked}>
                      <Icon name="trash-2" size={13} />
                      <span>{t('删除所选')}</span>
                    </button>
                  </div>
                ) : (
                  <>
                    <span />
                    <span>{t('节点')}</span>
                    <span>{t('服务器')}</span>
                    <span>{t('延迟')}</span>
                    <span>{t('下载')}</span>
                    <span className="pb-nodes-head-center">{t('启用')}</span>
                    <span className="pb-nodes-head-end">{t('操作')}</span>
                    <div className="pb-nodes-select-label">{selectionLabel}</div>
                  </>
                )}
              </div>
              <div className="pb-node-groups">
                {groupedList.map(({ group, nodes: groupNodes }, index) => {
                  const groupIds = groupNodes.map(node => node.id)
                  const selectedInGroup = groupNodes.reduce(
                    (sum, node) => sum + (selectedIds.has(node.id) ? 1 : 0),
                    0,
                  )
                  const allGroupSelected = groupNodes.length > 0 && selectedInGroup === groupNodes.length
                  const someGroupSelected = selectedInGroup > 0 && !allGroupSelected
                  const collapsed = collapsedGroups.has(group.id)
                  const rowsId = `pb-node-group-rows-${index}`
                  const countLabel = groupNodes.length === group.nodes.length
                    ? t('{n} 个节点', { n: groupNodes.length })
                    : t('显示 {shown} / {total}', { shown: groupNodes.length, total: group.nodes.length })
                  return (
                    <section
                      key={group.id}
                      className={cn('pb-node-group', collapsed && 'is-collapsed')}
                      data-group-id={group.id}
                      aria-label={t('{name} 分组', { name: group.label })}
                    >
                      <div className="pb-node-group-head">
                        <span className="pb-node-group-check">
                          <NodeSelectionCheckbox
                            label={t('选择分组 {name}', { name: group.label })}
                            checked={allGroupSelected}
                            indeterminate={someGroupSelected}
                            disabled={rowLocked || groupNodes.length === 0}
                            onChange={(checked) => setNodesSelected(groupIds, checked)}
                            title={
                              allGroupSelected
                                ? t('取消选择「{name}」分组', { name: group.label })
                                : t('选择「{name}」分组', { name: group.label })
                            }
                          />
                        </span>
                        <button
                          type="button"
                          className="pb-node-group-toggle"
                          aria-expanded={!collapsed}
                          aria-controls={rowsId}
                          aria-label={t(collapsed ? '展开分组 {name}' : '折叠分组 {name}', { name: group.label })}
                          title={collapsed ? t('展开分组') : t('收起分组')}
                          onClick={() => toggleGroupCollapsed(group.id)}
                        >
                          <Icon name={collapsed ? 'chevron-right' : 'chevron-down'} size={14} />
                        </button>
                        <span className={cn('pb-node-group-icon', group.isManual && 'is-manual')} aria-hidden="true">
                          <Icon name={group.isManual ? 'edit-3' : 'link-2'} size={14} />
                        </span>
                        <strong className="pb-node-group-label" title={group.label}>
                          {group.label}
                        </strong>
                        {group.subscription && <Badge tone="accent">{t('订阅')}</Badge>}
                        {!group.isManual && !group.subscription && <Badge tone="warn">{t('来源已移除')}</Badge>}
                        <span className="pb-node-group-count">{countLabel}</span>
                        {group.unknownSubscriptionId && (
                          <code
                            className="pb-node-group-raw"
                            title={t('原始订阅 ID：{id}', { id: group.unknownSubscriptionId })}
                          >
                            {clipText(group.unknownSubscriptionId, 18)}
                          </code>
                        )}
                        <span className="pb-node-group-grow" />
                        <button
                          type="button"
                          className="pb-btn pb-btn-ghost pb-node-group-delete"
                          disabled={rowLocked || group.nodes.length === 0}
                          aria-label={t('删除分组 {name}', { name: group.label })}
                          title={t('删除本组节点')}
                          onClick={() => setModal({ type: 'delete-group', group })}
                        >
                          <Icon name="trash-2" size={14} />
                          <span>{t('删除本组')}</span>
                        </button>
                      </div>
                      {!collapsed && (
                        <div
                          id={rowsId}
                          className="pb-node-list pb-nodes-rows"
                          role="list"
                          aria-label={t('{name} 节点列表', { name: group.label })}
                        >
                          <VisibleRows items={groupNodes} height={62}>{renderNodeRow}</VisibleRows>
                        </div>
                      )}
                    </section>
                  )
                })}
              </div>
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
                <span>{t('订阅由本机直接拉取并保存；刷新会重新获取远程节点，并同步更新节点列表。')}</span>
              </div>
            </div>
          )}

          {subsError && subscriptions.length > 0 && (
            <div className="pb-nodes-banner" role="alert">
              <Icon name="circle-alert" size={15} />
              <span>{t('读取订阅列表失败：{message}。下方显示的是上次读取结果。', { message: subsError })}</span>
              <button
                type="button"
                className="pb-btn pb-btn-ghost pb-nodes-banner-btn"
                onClick={() => void retrySubscriptions()}
                disabled={subsLoading}
              >
                {t('重试')}
              </button>
            </div>
          )}

          {subsLoading && subscriptions.length === 0 ? (
            <div className="pb-nodes-subs-loading" role="status" aria-live="polite">
              <span className="pb-nodes-spinner" aria-hidden="true" />
              <span>{t('正在读取本机订阅…')}</span>
            </div>
          ) : subsError && subscriptions.length === 0 ? (
            <EmptyBlock
              icon="circle-alert"
              title={t('无法读取订阅列表')}
              description={subsError}
              action={
                <ActionButton icon="rotate-ccw" onClick={() => void retrySubscriptions()} disabled={subsLoading}>
                  {t('重新加载')}
                </ActionButton>
              }
            />
          ) : subscriptions.length === 0 ? (
            <EmptyBlock
              icon="link-2"
              title={t('还没有订阅')}
              description={t('添加订阅地址后，本机会拉取并保存其中的节点；订阅节点会直接出现在节点列表中，并可随时手动刷新。')}
              action={
                <div className="pb-nodes-empty-actions">
                  <ActionButton icon="plus" variant="primary" onClick={openAddSubscription} disabled={headerLocked}>
                    {t('添加订阅')}
                  </ActionButton>
                  <ActionButton icon="server" onClick={() => setTab('nodes')}>
                    {t('查看节点列表')}
                  </ActionButton>
                </div>
              }
            />
          ) : (
            <div className="pb-sub-list" role="list" aria-label={t('订阅列表')}>
              {subscriptions.map((sub) => {
                const disabled = sub.enabled === false
                const working = pending?.scope === 'subscription' && pending.id === sub.id
                const refreshingThis = working && pending.action === 'refresh'
                const toggling = working && pending.action === 'toggle'
                const count = Number.isFinite(sub.nodeCount) ? Math.max(0, sub.nodeCount) : 0
                const front = mieruFrontChoices(nodes, sub.id, sub.mieruFrontId)
                const frontLabel = front.invalid || sub.frontNeedsSetup ? t('前置已失效') : front.selected
                  ? hideSubscriptionUrls(front.selected.displayName || front.selected.name) : t('关闭前置')
                const hours = sub.autoUpdateHours ?? 6
                const interval = hours === 0 ? t('自动更新已关闭')
                  : hours > 24 && hours % 24 === 0 ? t('每 {n} 天', { n: hours / 24 }) : t('每 {n} 小时', { n: hours })
                const name = hideSubscriptionUrls(sub.name) || t('未命名订阅')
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
                        {disabled ? <strong title={name}>{name}</strong> : (
                          <button type="button" className="pb-sub-open" onClick={() => openSource('sub:' + sub.id)}
                            aria-label={t('查看 {name} 的节点', {name})} title={name}>
                            <strong>{name}</strong><Icon name="chevron-right" size={13} />
                          </button>
                        )}
                        <Badge tone="accent">{t('{n} 个节点', { n: count })}</Badge>
                        <span className="pb-sub-url">{subscriptionHost(sub.url)}</span>
                      </div>
                      <div className="pb-sub-meta">
                        <button
                          type="button" className="pb-sub-schedule-btn" disabled={rowLocked}
                          onClick={() => setModal({ type: 'add-subscription', subscription: sub })}
                          title={t('设置自动更新')} aria-label={t('设置 {name} 的自动更新', { name })}
                        >
                          <Icon name="refresh-cw" size={12} />
                          {interval}
                          <Icon name="edit-3" size={11} />
                        </button>
                        {!disabled && (front.hasMieru || front.invalid || sub.frontNeedsSetup) && <button type="button" className="pb-sub-schedule-btn pb-sub-mieru" disabled={rowLocked}
                          title={frontLabel} onClick={() => setModal({ type: 'mieru-front', subscription: sub })}>
                          {t('仅 Mieru 前置')} · <span>{frontLabel}</span><Icon name="edit-3" size={11} />
                        </button>}
                        {disabled ? <span>{t('已暂停更新')}</span> : <span>
                          <Icon name="clock" size={12} />
                          {sub.updatedAt ? t('更新于 {time}', { time: formatSubscriptionTime(sub.updatedAt) || '—' }) : t('尚未同步')}
                        </span>}
                        {hours > 0 && sub.enabled !== false && sub.nextUpdateAt && (
                          <span>{t('下次更新 {time}', { time: formatSubscriptionTime(sub.nextUpdateAt) || '—' })}</span>
                        )}
                      </div>
                      {!disabled && sub.frontNeedsSetup && (
                        <div role="alert" className="pb-sub-error">{t('原前置已变化，请重新设置 Mieru 前置后再使用')}</div>
                      )}
                      {!disabled && sub.lastError && (
                        <div
                          className="pb-sub-error"
                          role="alert"
                          title={hideSubscriptionUrls(localizeBackendText(sub.lastError))}
                        >
                          <Icon name="circle-alert" size={13} />
                          <span>{hideSubscriptionUrls(localizeBackendText(sub.lastError))}</span>
                        </div>
                      )}
                    </div>
                    <div className="pb-sub-actions">
                      <span className="pb-sub-state">{toggling ? <span className="pb-nodes-spinner" /> : disabled ? t('已停用') : t('已启用')}</span>
                      <SwitchControl label={t('启用订阅 {name}', {name})} checked={!disabled} disabled={rowLocked}
                        onChange={() => {
                          if (disabled) return void changeSubscriptionEnabled(sub, true)
                          setToggleError(null)
                          setModal({type: 'disable-subscription', subscription: sub})
                        }} />
                      <button
                        type="button"
                        className="pb-btn pb-btn-ghost pb-sub-refresh"
                        onClick={() => void refreshSubscriptionRow(sub)}
                        disabled={rowLocked || disabled}
                        aria-busy={refreshingThis || undefined}
                        title={disabled ? t('订阅已关闭，请先开启') : refreshingThis ? t('正在刷新订阅…') : t('重新拉取订阅并同步节点')}
                      >
                        {refreshingThis ? (
                          <span className="pb-nodes-spinner" aria-hidden="true" />
                        ) : (
                          <Icon name="refresh-cw" size={14} />
                        )}
                        <span>{refreshingThis ? t('刷新中…') : t('刷新')}</span>
                      </button>
                      <button
                        type="button"
                        className="pb-nodes-icon-btn pb-sub-delete"
                        onClick={() => openDeleteSubscription(sub)}
                        disabled={rowLocked}
                        aria-label={t('删除订阅 {name}', { name })}
                        title={t('删除订阅')}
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

      {modal?.type === 'node-ip' && <NodeAddressModal id={modal.id} onClose={closeModal} />}
      {modal?.type === 'edit-node' && <NodeEditor node={modal.node} locked={rowLocked} onClose={closeModal} onSynced={handleSynced} />}
      {modal?.type === 'add-node' && <AddNodeModal onSubscription={initialUrl => setModal({type: 'add-subscription', initialUrl})} onClose={closeModal} onSynced={handleSynced} />}
      {modal?.type === 'disable-subscription' && (
        <Modal title={t('关闭订阅「{name}」？', {name: hideSubscriptionUrls(modal.subscription.name)})}
          size="md" className="pb-nodes-modal"
          onClose={() => { if (!pendingRef.current) closeModal() }}
          footer={<div className="pb-nodes-modal-actions">
            <button type="button" className="btn ghost" onClick={closeModal} disabled={!!pending}>{t('取消')}</button>
            <button type="button" className="btn pb-nodes-danger pb-nodes-submit" disabled={rowLocked}
              onClick={() => void changeSubscriptionEnabled(modal.subscription, false)}>
              {pending && <span className="pb-nodes-spinner" />}{t('关闭并清理')}
            </button>
          </div>}>
          <div className="pb-nodes-confirm pb-sub-confirm">
            <strong>{t('将删除本组全部 {n} 个节点，清除手动编辑、收藏、测速记录和组内 Mieru 前置。', {n: modal.subscription.nodeCount})}</strong>
            <p>{t('保留订阅名称、地址和更新间隔，暂停自动更新。重新开启时会重新拉取节点。')}</p>
            <p>{t('开启时仅恢复完全匹配的 Mieru 前置，匹配失败须重新设置。')}</p>
            <p>{t('断开时若已选中本组，将改选其他可用节点。连接中关闭其他组可能短时重载核心。')}</p>
            <FormError message={toggleError} />
          </div>
        </Modal>
      )}
      {modal?.type === 'mieru-front' && <MieruFrontModal subscription={modal.subscription} onUpdated={applySubscriptions} onClose={closeModal} locked={rowLocked} />}
      {modal?.type === 'add-subscription' && <SubscriptionModal initialUrl={modal.initialUrl} subscription={modal.subscription} onUpdated={applySubscriptions} onClose={closeModal} onSynced={handleSynced} />}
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
