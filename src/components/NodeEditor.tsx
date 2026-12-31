import { useCallback, useEffect, useState } from 'react'
import { protocolLabel } from '../lib/nodeUtils'
import { api } from '../lib/api'
import { usePbox } from '../lib/usePbox'
import type { NodeItem, NodeMutationResponse } from '../lib/types'
import { useI18n, localizeBackendText } from '../i18n'
import { Modal } from './Modal'

type Details = Awaited<ReturnType<typeof api.nodeDetails>>

export function NodeEditor({ node, locked, onClose, onSynced }: {
  node: NodeItem
  locked: boolean
  onClose: () => void
  onSynced: (res: NodeMutationResponse) => Promise<void>
}) {
  const { isEn, t } = useI18n('nodes')
  const { notify } = usePbox()
  const [draft, setDraft] = useState<Details>()
  const [raw, setRaw] = useState<string | null>(null)
  const [reveal, setReveal] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const close = useCallback(() => { if (!pending) onClose() }, [pending, onClose])

  useEffect(() => {
    let current = true
    api.nodeDetails(node.id).then(value => {
      if (current) setDraft(value)
    }).catch(() => {
      if (current) setError(isEn ? 'Failed to load node. Reopen to retry.' : '读取节点失败，请重新打开')
    })
    return () => { current = false }
  }, [node.id, isEn])

  function readConfig() {
    if (!draft) return
    if (raw === null) return draft.config
    try {
      const value = JSON.parse(raw)
      if (value && typeof value === 'object' && !Array.isArray(value) && value.type === draft.config.type) {
        return value as Details['config']
      }
    } catch { /* JSON parser messages may contain credentials. */ }
    setError(isEn ? 'Enter a valid outbound JSON object with the original protocol.' : '请填写有效的出站 JSON 对象，并保留原协议类型')
  }

  function switchView() {
    const config = readConfig()
    if (!draft || !config) return
    setError('')
    setDraft({ ...draft, config })
    setRaw(raw === null ? JSON.stringify(config, null, 2) : null)
  }

  async function save() {
    if (!draft || pending || locked) return
    const config = readConfig()
    if (!config) return
    if (config.type === 'ssh') {
      const keys = Array.isArray(config.host_key) ? config.host_key : [config.host_key]
      if (!keys.length || keys.some(key => typeof key !== 'string' || !key.trim())) {
        setError(t('SSH 需要 host_key，请在完整配置中填写服务器主机公钥。'))
        return
      }
    }
    setPending(true)
    setError('')
    try {
      const res = await api.updateNode(node.id, { ...draft, config })
      notify('success', isEn ? 'Node saved' : '节点已保存', draft.name)
      await onSynced(res)
    } catch (err) {
      setError(err instanceof Error ? localizeBackendText(err.message) : t('操作失败，请稍后重试'))
    } finally { setPending(false) }
  }

  function field(key: string, label: string, secret = false) {
    if (!draft) return null
    const port = key === 'server_port'
    return <label className="pb-nodes-field">
      <span className="pb-nodes-field-label">{label}</span>
      <input type={port ? 'number' : secret && !reveal ? 'password' : 'text'} spellCheck={false}
        autoComplete="off" required={port || key === 'server'} min={port ? 1 : undefined} max={port ? 65535 : undefined}
        value={String(draft.config[key] ?? '')} disabled={pending}
        onChange={event => {
          const input = event.target.value
          const config = { ...draft.config, [key]: port && input ? Number(input) : input }
          if (!input && (key === 'username' || key === 'password') && ['http', 'socks'].includes(node.type)) delete config[key]
          setDraft({ ...draft, config })
        }} />
    </label>
  }

  const proxy = ['http', 'socks'].includes(node.type)
  return <Modal title={(isEn ? 'View and edit node' : '查看和编辑节点') + ' · ' + protocolLabel(node)}
    subtitle={node.subscriptionId
      ? isEn ? 'Local connection edits survive subscription refreshes. An upstream address change may add another node.'
        : '本地修改的连接参数会保留，订阅刷新不会覆盖。上游更换地址时可能新增一个节点。'
      : isEn ? 'Manual node · Changes apply on save.' : '手动节点 · 保存后生效'}
    className="pb-nodes-modal" onClose={close} size="md"
    footer={<div className="pb-nodes-modal-actions">
      <button type="button" className="btn ghost" onClick={close} disabled={pending}>{t('取消')}</button>
      <button type="submit" className="btn primary" form="node-editor" disabled={!draft || pending || locked}>
        {pending ? t('正在保存…') : t('保存节点')}
      </button>
    </div>}>
    <form className="pb-nodes-form" id="node-editor" autoComplete="off" onSubmit={e => { e.preventDefault(); void save() }}>
      {draft ? <>
        <label className="pb-nodes-field">
          <span className="pb-nodes-field-label">{t('节点名称')}</span>
          <input required className="pb-nodes-text-input" disabled={pending} value={draft.name}
            onChange={event => setDraft({ ...draft, name: event.target.value })} />
        </label>
        {raw === null ? <div className="pb-nodes-grid-2">
          {field('server', isEn ? 'Server' : '服务器地址')}
          {field('server_port', isEn ? 'Port' : '端口')}
          {draft.config.uuid !== undefined && field('uuid', 'UUID', true)}
          {draft.config.method !== undefined && field('method', isEn ? 'Cipher' : '加密方法')}
          {(proxy || draft.config.username !== undefined) && field('username', isEn ? 'Username' : '用户名', true)}
          {node.type === 'ssh' && field('user', isEn ? 'Username' : '用户名', true)}
          {draft.config.auth_str !== undefined && field('auth_str', isEn ? 'Authentication' : '认证信息', true)}
          {draft.config.psk !== undefined && field('psk', isEn ? 'Pre-shared key' : '预共享密钥', true)}
          {(proxy || draft.config.password !== undefined) && field('password', isEn ? 'Password' : '密码', true)}
        </div> : <label className="pb-nodes-field">
          <span className="pb-nodes-field-label">{isEn ? 'Full configuration · Includes credentials' : '完整配置 · 含明文凭据'}</span>
          <textarea spellCheck={false} rows={11} disabled={pending} value={raw} onChange={event => setRaw(event.target.value)} />
        </label>}
        <div className="pb-node-editor-options">
          {raw === null && <label><input type="checkbox" checked={reveal} onChange={e => setReveal(e.target.checked)} />
            {isEn ? 'Show credentials' : '显示凭据'}</label>}
          <button type="button" disabled={pending} className="btn ghost" onClick={switchView}>
            {raw === null ? isEn ? 'View JSON (reveals credentials)' : '查看 JSON（显示凭据）' : isEn ? 'Edit JSON (reveals credentials)' : '编辑 JSON（显示凭据）'}
          </button>
        </div>
      </> : !error && <span className="pb-nodes-spinner" />}
      {locked && <div role="status">{isEn ? 'Wait for the current operation before saving.' : '请等待当前操作结束后再保存'}</div>}
      {error && <div role="alert" style={{ color: 'var(--bad)' }}>{error}</div>}
    </form>
  </Modal>
}
