import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../../art'
import { ApiError, api } from '../../lib/api'
import type {
  NodeItem,
  RouteGroupCategory,
  RouteGroupCreateInput,
  RouteGroupInput,
  RouteGroupRule,
  RouteGroupView,
  RouteGroupsResponse,
  RouteRuleType,
  RulesetFileView,
} from '../../lib/types'
import { usePbox } from '../../lib/usePbox'
import {
  DEFAULT_LB_STRATEGY,
  DEFAULT_TEST_INTERVAL,
  DEFAULT_TEST_URL,
  DEFAULT_TOLERANCE,
  GROUP_CATEGORIES,
  GROUP_ICONS,
  LB_STRATEGIES,
  LB_STRATEGY_LABEL,
  RULE_TYPES,
  RULE_TYPE_LABEL,
  Toggle,
  URLTEST_INTERVALS,
  boundNodeNames,
  categoryOf,
  friendlyRulesetName,
  isHttpUrl,
  rulesetKindLabel,
  sortRulesetFiles,
  type BindingMode,
} from './shared'

interface GroupEditorProps {
  mode: 'create' | 'edit'
  group: RouteGroupView | null
  nodes: NodeItem[]
  rulesetFiles: RulesetFileView[]
  rulesetsLoading: boolean
  rulesetsError: string
  onReloadRulesets: () => void
  onSaved: (res: RouteGroupsResponse, info: { name: string; created: boolean }) => void
  onClose: () => void
}

type SrsKindFilter = 'all' | 'geosite' | 'geoip' | 'local'

interface DraftRule {
  id?: string
  type: RouteRuleType
  value: string
}

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'

export function GroupEditor({
  mode,
  group,
  nodes,
  rulesetFiles,
  rulesetsLoading,
  rulesetsError,
  onReloadRulesets,
  onSaved,
  onClose,
}: GroupEditorProps) {
  const { notify } = usePbox()
  const titleId = useId()
  const nameRef = useRef<HTMLInputElement>(null)
  const urlRef = useRef<HTMLInputElement>(null)
  const tolRef = useRef<HTMLInputElement>(null)
  const ruleInputRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const ruleListRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  const savingRef = useRef(false)

  const initialCategory: RouteGroupCategory = group ? categoryOf(group) : 'proxy'
  const initialLb = !!group?.loadBalanceEnabled && initialCategory === 'proxy'
  const initialUrlTest = !initialLb && !!group?.testUrl && !!group.testUrl.trim() && initialCategory === 'proxy'
  const initialOutbounds = group ? boundNodeNames(group) : []

  const [name, setName] = useState(group?.name || '')
  const [description, setDescription] = useState(group?.description || '')
  const [icon, setIcon] = useState(group?.icon || 'route')
  const [enabled, setEnabled] = useState(group?.enabled !== false)
  const [category, setCategory] = useState<RouteGroupCategory>(initialCategory)
  const [outbounds, setOutbounds] = useState<string[]>(initialOutbounds)
  const [nodeQuery, setNodeQuery] = useState('')
  const [urltestEnabled, setUrltestEnabled] = useState(initialUrlTest)
  const [testUrl, setTestUrl] = useState(group?.testUrl?.trim() || DEFAULT_TEST_URL)
  const [interval, setIntervalValue] = useState(
    URLTEST_INTERVALS.includes((group?.interval || '') as (typeof URLTEST_INTERVALS)[number])
      ? (group?.interval as string)
      : DEFAULT_TEST_INTERVAL,
  )
  const [tolerance, setTolerance] = useState(
    typeof group?.tolerance === 'number' ? String(group.tolerance) : String(DEFAULT_TOLERANCE),
  )
  const [lbEnabled, setLbEnabled] = useState(initialLb)
  const [lbStrategy, setLbStrategy] = useState(group?.loadBalanceStrategy || DEFAULT_LB_STRATEGY)
  const [advancedOpen, setAdvancedOpen] = useState(true)
  const [srs, setSrs] = useState<string[]>(() => [...(group?.srs || [])])
  const [srsQuery, setSrsQuery] = useState('')
  const [srsKind, setSrsKind] = useState<SrsKindFilter>('all')
  const [rules, setRules] = useState<DraftRule[]>(() =>
    (group?.rules || []).map((r: RouteGroupRule) => ({ id: r.id, type: r.type, value: r.value })),
  )
  const [ruleType, setRuleType] = useState<RouteRuleType>('domain_suffix')
  const [ruleValue, setRuleValue] = useState('')
  const [ruleError, setRuleError] = useState('')
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)

  onCloseRef.current = onClose
  savingRef.current = saving

  /* ── modal focus + Escape + Tab trap ─────────────────────────────────── */
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const focusTimer = window.setTimeout(() => {
      nameRef.current?.focus()
    }, 30)
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        if (!savingRef.current) onCloseRef.current()
        return
      }
      if (event.key !== 'Tab' || !panelRef.current) return
      const items = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null && !el.hasAttribute('hidden'),
      )
      if (!items.length) return
      const first = items[0]
      const last = items[items.length - 1]
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      window.clearTimeout(focusTimer)
      document.removeEventListener('keydown', onKey, true)
      if (previous && previous.isConnected) previous.focus?.()
    }
  }, [])

  /* Clear stale validation copy as soon as the user edits anything. */
  useEffect(() => {
    setFormError('')
  }, [name, description, icon, enabled, category, outbounds, urltestEnabled, testUrl, interval, tolerance, lbEnabled, lbStrategy, srs, rules])

  const nodeMap = useMemo(() => {
    const map = new Map<string, NodeItem>()
    for (const n of nodes) map.set(n.name, n)
    return map
  }, [nodes])

  const iconChoices = useMemo(() => {
    const base = [...GROUP_ICONS]
    if (icon && !base.some((i) => i.name === icon)) base.unshift({ name: icon, label: '当前图标' })
    return base
  }, [icon])

  /* ── derived: effective mode ─────────────────────────────────────────── */
  const effective: { mode: BindingMode; label: string; sub: string; icon: string } = useMemo(() => {
    if (category === 'direct') {
      return { mode: 'direct', label: '直连', sub: '匹配流量直接从本机发出，不经过代理节点。', icon: 'arrow-up-right' }
    }
    if (category === 'block') {
      return { mode: 'block', label: '拦截', sub: '匹配流量直接丢弃 / 拒绝，不建立连接。', icon: 'shield' }
    }
    const count = outbounds.length
    if (count === 0) {
      return { mode: 'main', label: '主代理 · 默认出口', sub: '未绑定节点时，使用主代理当前选中的节点。', icon: 'arrow-up-right' }
    }
    if (count === 1) {
      return {
        mode: 'manual',
        label: '指定节点',
        sub: `匹配流量固定从「${outbounds[0]}」发出。`,
        icon: 'circle-dot',
      }
    }
    if (lbEnabled) {
      return {
        mode: 'loadbalance',
        label: '负载均衡',
        sub: `在 ${count} 个节点间按「${LB_STRATEGY_LABEL[lbStrategy] || lbStrategy}」策略分配连接。`,
        icon: 'gauge',
      }
    }
    if (urltestEnabled) {
      return {
        mode: 'urltest',
        label: '自动测速',
        sub: `按测速地址定期探测 ${count} 个节点，自动选择延迟更低的节点。`,
        icon: 'zap',
      }
    }
    return {
      mode: 'failover',
      label: '故障转移',
      sub: `按绑定顺序依次尝试 ${count} 个节点，当前节点不可用时自动切换下一个。`,
      icon: 'shuffle',
    }
  }, [category, outbounds, lbEnabled, urltestEnabled, lbStrategy])

  /* ── node list ───────────────────────────────────────────────────────── */
  const visibleNodes = useMemo(() => {
    const q = nodeQuery.trim().toLowerCase()
    const list = nodes
      .map((n, idx) => ({ n, idx }))
      .filter(({ n }) => {
        if (!q) return true
        return `${n.name} ${n.type || ''} ${n.server || ''}`.toLowerCase().includes(q)
      })
      .sort((a, b) => {
        const sa = outbounds.includes(a.n.name) ? 0 : 1
        const sb = outbounds.includes(b.n.name) ? 0 : 1
        if (sa !== sb) return sa - sb
        const ea = a.n.enabled === false ? 1 : 0
        const eb = b.n.enabled === false ? 1 : 0
        if (ea !== eb) return ea - eb
        return a.idx - b.idx
      })
      .map(({ n }) => n)
    return list
  }, [nodes, nodeQuery, outbounds])

  const enabledNodeCount = useMemo(() => nodes.filter((n) => n.enabled !== false).length, [nodes])

  const toggleNode = (nodeName: string) => {
    setOutbounds((prev) => (prev.includes(nodeName) ? prev.filter((n) => n !== nodeName) : [...prev, nodeName]))
  }

  const selectVisibleNodes = () => {
    const add = visibleNodes.filter((n) => n.enabled !== false).map((n) => n.name)
    setOutbounds((prev) => {
      const next = [...prev]
      for (const name of add) if (!next.includes(name)) next.push(name)
      return next
    })
  }

  /* ── ruleset list ────────────────────────────────────────────────────── */
  const sortedFiles = useMemo(() => sortRulesetFiles(rulesetFiles || []), [rulesetFiles])
  const filesByKind = useMemo(() => {
    const q = srsQuery.trim().toLowerCase()
    const match = (f: RulesetFileView) => {
      if (srsKind !== 'all' && f.category !== srsKind) return false
      if (!q) return true
      return `${f.tag} ${friendlyRulesetName(f.tag)} ${f.category}`.toLowerCase().includes(q)
    }
    const out: { kind: SrsKindFilter; label: string; files: RulesetFileView[] }[] = []
    for (const kind of ['geosite', 'geoip', 'local'] as SrsKindFilter[]) {
      const files = sortedFiles.filter((f) => (f.category || 'local') === kind && match(f))
      if (files.length) {
        out.push({
          kind,
          label: kind === 'geosite' ? '域名规则集' : kind === 'geoip' ? 'IP 规则集' : '本地规则集',
          files,
        })
      }
    }
    // Unknown categories should never be silently dropped.
    const known = new Set(['geosite', 'geoip', 'local'])
    const rest = sortedFiles.filter((f) => !known.has(f.category || 'local') && match(f))
    if (rest.length) out.push({ kind: 'local', label: '其他规则集', files: rest })
    return out
  }, [sortedFiles, srsQuery, srsKind])

  const visibleSrsTags = useMemo(() => filesByKind.flatMap((g) => g.files.map((f) => f.tag)), [filesByKind])

  const toggleSrs = (tag: string) => {
    setSrs((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]))
  }

  const selectVisibleSrs = () => {
    setSrs((prev) => {
      const next = [...prev]
      for (const tag of visibleSrsTags) if (!next.includes(tag)) next.push(tag)
      return next
    })
  }

  /* ── group rules ─────────────────────────────────────────────────────── */
  const addGroupRule = () => {
    const value = ruleValue.trim()
    if (!value) {
      setRuleError('请输入规则内容，例如 example.com 或 10.0.0.0/8')
      ruleInputRef.current?.focus()
      return
    }
    setRules((prev) => [...prev, { type: ruleType, value }])
    setRuleValue('')
    setRuleError('')
    ruleInputRef.current?.focus()
  }

  const removeGroupRule = (index: number) => {
    setRules((prev) => prev.filter((_, i) => i !== index))
  }

  /* ── save ────────────────────────────────────────────────────────────── */
  const validate = (): { msg: string; focus?: HTMLElement | null } => {
    const nm = name.trim()
    if (!nm) return { msg: '请填写分组名称', focus: nameRef.current }
    if (nm.length > 40) return { msg: '分组名称不能超过 40 个字符', focus: nameRef.current }
    if (!GROUP_CATEGORIES.some((c) => c.value === category)) return { msg: '请选择分组用途' }
    for (const r of rules) {
      if (!r.value.trim()) return { msg: '组内规则内容不能为空' }
    }
    if (category === 'proxy') {
      if (urltestEnabled && lbEnabled) return { msg: '自动测速与负载均衡不能同时开启，请保留其中一项' }
      if (urltestEnabled) {
        if (!testUrl.trim()) {
          return { msg: '请填写自动测速地址（需以 http:// 或 https:// 开头）', focus: urlRef.current }
        }
        if (!isHttpUrl(testUrl)) {
          return {
            msg: '自动测速地址需为有效的 http(s) URL，例如 https://www.gstatic.com/generate_204',
            focus: urlRef.current,
          }
        }
        if (!URLTEST_INTERVALS.includes(interval as (typeof URLTEST_INTERVALS)[number])) {
          return { msg: '测速间隔无效，请选择 1m / 3m / 5m / 10m' }
        }
        const rawTol = tolerance.trim()
        const tol = Number(rawTol)
        if (!/^\d+$/.test(rawTol) || !Number.isInteger(tol) || tol < 0 || tol > 500) {
          return { msg: '容差需为 0–500 之间的整数（毫秒）', focus: tolRef.current }
        }
      }
      if (lbEnabled && !LB_STRATEGIES.some((s) => s.value === lbStrategy)) {
        return { msg: '请选择有效的负载均衡策略' }
      }
    }
    return { msg: '' }
  }

  const handleSave = async () => {
    if (saving) return
    const check = validate()
    if (check.msg) {
      setFormError(check.msg)
      check.focus?.focus()
      return
    }
    setSaving(true)
    setFormError('')
    const cat = category
    const isProxy = cat === 'proxy'
    const trimmedName = name.trim()
    const payload: RouteGroupInput = {
      name: trimmedName,
      description: description.trim(),
      icon,
      enabled,
      category: cat,
      srs: [...srs],
      rules: rules.map((r) => ({ type: r.type, value: r.value.trim() })).filter((r) => r.value),
      outbounds: isProxy ? [...outbounds] : [],
      testUrl: isProxy && urltestEnabled ? testUrl.trim() : '',
      interval: isProxy && urltestEnabled ? interval : DEFAULT_TEST_INTERVAL,
      tolerance: isProxy && urltestEnabled ? Number(tolerance) : DEFAULT_TOLERANCE,
      loadBalanceEnabled: isProxy ? lbEnabled : false,
      loadBalanceStrategy: isProxy && lbEnabled ? lbStrategy : DEFAULT_LB_STRATEGY,
    }
    try {
      let res: RouteGroupsResponse
      if (mode === 'edit' && group) {
        res = await api.updateRouteGroup(group.id, payload)
      } else {
        res = await api.createRouteGroup({ ...payload, name: trimmedName, category: cat } as RouteGroupCreateInput)
      }
      notify(
        'success',
        mode === 'edit' ? '分组已保存' : '分组已创建',
        mode === 'edit' ? `「${trimmedName}」的配置已更新` : `「${trimmedName}」已加入分流分组`,
      )
      onSaved(res, { name: trimmedName, created: mode === 'create' })
      setSaving(false)
    } catch (err) {
      const fallback = err instanceof Error ? err.message : String(err)
      let message = fallback
      if (err instanceof ApiError && err.status === 404 && mode === 'edit') {
        message = `分组不存在或已被删除：${fallback}`
      } else if (err instanceof ApiError && err.status === 409) {
        message = fallback || '分组名称冲突，请换一个名称后重试'
      }
      setFormError(message)
      notify('error', mode === 'edit' ? '保存分组失败' : '创建分组失败', message)
      setSaving(false)
    }
  }

  const chooseCategory = (next: RouteGroupCategory) => {
    if (next === category) return
    setCategory(next)
    if (next !== 'proxy') {
      // direct / block groups never bind nodes; clear so a switch back starts clean.
      setOutbounds([])
      setUrltestEnabled(false)
      setLbEnabled(false)
    }
  }

  const close = () => {
    if (!saving) onClose()
  }

  const nameLen = name.trim().length
  const totalRules = srs.length + rules.length
  const effectiveTone =
    effective.mode === 'direct'
      ? 'direct'
      : effective.mode === 'block'
        ? 'block'
        : effective.mode === 'urltest'
          ? 'urltest'
          : effective.mode === 'loadbalance'
            ? 'loadbalance'
            : effective.mode === 'failover'
              ? 'failover'
              : 'main'

  return createPortal(
    <div
      className="pb-rg-layer"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) close()
      }}
    >
      <div
        ref={panelRef}
        id="pb-rg-editor"
        className="pb-rg-editor"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className="pb-rge-head">
          <div className="pb-rge-head-main">
            <span className="pb-rge-head-icon" aria-hidden="true">
              <Icon name={icon || 'route'} size={20} />
            </span>
            <div>
              <div className="pb-rge-eyebrow">{mode === 'edit' ? 'EDIT ROUTE GROUP' : 'NEW ROUTE GROUP'}</div>
              <h2 id={titleId}>{mode === 'edit' ? '编辑分流分组' : '新建分流分组'}</h2>
              <p>
                {mode === 'edit'
                  ? `调整「${group?.name || name || '分组'}」的节点绑定、匹配规则与生效方式。`
                  : '把一个分类交给指定节点、故障转移、自动测速或负载均衡；也可以设为直连 / 拦截。'}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="pb-rge-close"
            aria-label="关闭分组编辑器"
            title="关闭"
            disabled={saving}
            onClick={close}
          >
            <Icon name="x" size={18} />
          </button>
        </header>

        <div className="pb-rge-body">
          {/* 01 基础信息 */}
          <section className="pb-rge-sec">
            <div className="pb-rge-sechead">
              <span className="pb-rge-secnum" aria-hidden="true">
                01
              </span>
              <div>
                <h3>基础信息</h3>
                <p>名称会显示在分流分组列表与自定义规则目标里。</p>
              </div>
            </div>
            <div className="pb-rge-secbody">
              <div className="pb-rge-field">
                <div className="pb-rge-labelrow">
                  <label htmlFor="pb-rg-name">
                    分组名称 <em>*</em>
                  </label>
                  <span className={`pb-rge-counter${nameLen > 40 ? ' is-over' : ''}`}>{nameLen} / 40</span>
                </div>
                <input
                  ref={nameRef}
                  id="pb-rg-name"
                  className={`pb-rge-input${nameLen > 40 ? ' is-invalid' : ''}`}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="例如：AI 服务、流媒体、办公协作"
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={nameLen > 40}
                  aria-describedby="pb-rg-name-hint"
                />
                <span id="pb-rg-name-hint" className="pb-rge-hint">
                  1–40 个字符；建议使用一眼能认出用途的名字。
                </span>
              </div>

              <div className="pb-rge-field">
                <label htmlFor="pb-rg-description">描述（可选）</label>
                <textarea
                  id="pb-rg-description"
                  className="pb-rge-textarea"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="说明这个分组会接管哪些流量，例如：OpenAI、Claude 等 AI 服务走日本节点。"
                  rows={2}
                  spellCheck={false}
                />
              </div>

              <div className="pb-rge-enable-row">
                <div>
                  <strong>启用此分组</strong>
                  <p>停用后不参与匹配，配置会完整保留，可随时重新启用。</p>
                </div>
                <Toggle
                  id="pb-rg-enabled"
                  checked={enabled}
                  onChange={() => setEnabled((v) => !v)}
                  label={enabled ? '停用此分组' : '启用此分组'}
                  disabled={saving}
                />
              </div>

              <div className="pb-rge-field">
                <span className="pb-rge-fieldlabel">图标</span>
                <div className="pb-rge-iconrow" role="group" aria-label="选择分组图标">
                  <span className={`pb-rge-iconpreview pb-rge-iconpreview-${category}`} aria-hidden="true">
                    <Icon name={icon} size={20} />
                  </span>
                  <div className="pb-rge-icongrid">
                    {iconChoices.map((item) => (
                      <button
                        key={item.name}
                        type="button"
                        className={`pb-rge-iconbtn${icon === item.name ? ' is-active' : ''}`}
                        aria-label={`图标 ${item.label}`}
                        aria-pressed={icon === item.name}
                        title={item.label}
                        data-icon={item.name}
                        onClick={() => setIcon(item.name)}
                      >
                        <Icon name={item.name} size={16} />
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* 02 分组用途 */}
          <section className="pb-rge-sec">
            <div className="pb-rge-sechead">
              <span className="pb-rge-secnum" aria-hidden="true">
                02
              </span>
              <div>
                <h3>分组用途</h3>
                <p>决定命中规则后的动作：走节点、直连，还是拦截。预设分组也可以改用途。</p>
              </div>
            </div>
            <div className="pb-rge-secbody">
              <div className="pb-rge-cats" role="group" aria-label="分组用途">
                {GROUP_CATEGORIES.map((cat) => (
                  <button
                    key={cat.value}
                    id={`pb-rg-cat-${cat.value}`}
                    type="button"
                    className={`pb-rge-cat pb-rge-cat-${cat.value}${category === cat.value ? ' is-active' : ''}`}
                    aria-pressed={category === cat.value}
                    onClick={() => chooseCategory(cat.value)}
                  >
                    <span className="pb-rge-cat-icon" aria-hidden="true">
                      <Icon name={cat.icon} size={17} />
                    </span>
                    <span className="pb-rge-cat-text">
                      <strong>{cat.label}</strong>
                      <small>{cat.desc}</small>
                    </span>
                    <span className="pb-rge-cat-check" aria-hidden="true">
                      {category === cat.value && <Icon name="check" size={12} />}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* 03 节点与出口 */}
          <section className="pb-rge-sec">
            <div className="pb-rge-sechead">
              <span className="pb-rge-secnum" aria-hidden="true">
                03
              </span>
              <div>
                <h3>{category === 'proxy' ? '节点绑定' : '出口方式'}</h3>
                <p>
                  {category === 'proxy'
                    ? '按节点名称绑定；不选 = 主代理，1 个 = 指定节点，2 个及以上可故障转移 / 自动测速 / 负载均衡。'
                    : category === 'direct'
                      ? '直连分组不需要绑定节点或配置测速策略。'
                      : '拦截分组不需要绑定节点或配置测速策略。'}
                </p>
              </div>
            </div>
            <div className="pb-rge-secbody">
              {category !== 'proxy' ? (
                <div className={`pb-rge-catnotice pb-rge-catnotice-${category}`}>
                  <span aria-hidden="true">
                    <Icon name={category === 'direct' ? 'arrow-up-right' : 'shield'} size={18} />
                  </span>
                  <div>
                    <strong>{category === 'direct' ? '直连分组不需要绑定节点' : '拦截分组不需要绑定节点'}</strong>
                    <p>
                      {category === 'direct'
                        ? '命中该分组的流量会直接由本机发出，不经过代理节点。保存时会清空节点绑定与测速 / 负载均衡设置。'
                        : '命中该分组的流量会被直接拒绝，不建立连接。保存时会清空节点绑定与测速 / 负载均衡设置。'}
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  <div className="pb-rg-selrow">
                    <div className="pb-rg-selrow-head">
                      <span className="pb-rg-fieldlabel">已选节点</span>
                      <span className="pb-rg-selmeta">
                        {outbounds.length === 0
                          ? '未绑定 · 跟随主代理'
                          : `已选 ${outbounds.length} 个 · 可用节点 ${enabledNodeCount} 个`}
                      </span>
                    </div>
                    <div id="pb-rg-selected-nodes" className="pb-rg-selchips">
                      {outbounds.length === 0 && (
                        <span className="pb-rg-sel-empty">
                          <Icon name="arrow-up-right" size={13} /> 未绑定节点，使用主代理（默认出口）
                        </span>
                      )}
                      {outbounds.map((nodeName) => {
                        const node = nodeMap.get(nodeName)
                        const missing = !node
                        const disabled = !!node && node.enabled === false
                        return (
                          <span
                            key={nodeName}
                            className={`pb-rg-selchip${missing || disabled ? ' is-warn' : ''}`}
                            data-chip-node={nodeName}
                            data-missing={missing ? 'true' : undefined}
                            title={missing ? '节点不存在（可能已被删除）' : disabled ? '节点已停用' : nodeName}
                          >
                            <Icon name="server" size={12} />
                            <span className="pb-rg-selchip-name">{nodeName}</span>
                            {missing && <em>节点不存在</em>}
                            {disabled && <em>已停用</em>}
                            <button
                              type="button"
                              className="pb-rg-selchip-x"
                              aria-label={`移除节点 ${nodeName}`}
                              title={`移除节点 ${nodeName}`}
                              onClick={() => toggleNode(nodeName)}
                            >
                              <Icon name="x" size={11} />
                            </button>
                          </span>
                        )
                      })}
                    </div>
                  </div>

                  <div
                    id="pb-rg-mode-hint"
                    className={`pb-rg-effective pb-rg-effective-${effectiveTone}`}
                    data-mode={effective.mode}
                    aria-live="polite"
                  >
                    <span className="pb-rg-effective-ico" aria-hidden="true">
                      <Icon name={effective.icon} size={16} />
                    </span>
                    <div className="pb-rg-effective-text">
                      <small>生效方式 · 只读预览</small>
                      <strong>{effective.label}</strong>
                      <p>{effective.sub}</p>
                    </div>
                  </div>

                  <div className="pb-rg-nodepanel">
                    <div className="pb-rg-node-toolbar">
                      <div className="pb-rg-searchbox">
                        <Icon name="search" size={14} />
                        <input
                          id="pb-rg-node-search"
                          value={nodeQuery}
                          onChange={(event) => setNodeQuery(event.target.value)}
                          placeholder="搜索节点名称、协议或服务器…"
                          aria-label="搜索节点"
                          spellCheck={false}
                        />
                        {nodeQuery && (
                          <button
                            type="button"
                            className="pb-rg-searchclear"
                            aria-label="清空节点搜索"
                            onClick={() => setNodeQuery('')}
                          >
                            <Icon name="x" size={12} />
                          </button>
                        )}
                      </div>
                      <div className="pb-rg-miniactions">
                        <button type="button" className="pb-rg-minibtn" onClick={selectVisibleNodes} disabled={!visibleNodes.length}>
                          全选
                        </button>
                        <button
                          type="button"
                          className="pb-rg-minibtn"
                          onClick={() => setOutbounds([])}
                          disabled={outbounds.length === 0}
                        >
                          清空
                        </button>
                      </div>
                    </div>
                    <div id="pb-rg-node-list" className="pb-rg-nodelist" role="group" aria-label="可选节点">
                      {visibleNodes.map((node) => {
                        const selected = outbounds.includes(node.name)
                        const off = node.enabled === false
                        return (
                          <button
                            key={node.id || node.name}
                            type="button"
                            className={`pb-rg-node-option${selected ? ' is-selected' : ''}${off ? ' is-off' : ''}`}
                            data-node-name={node.name}
                            data-selected={selected ? 'true' : 'false'}
                            aria-pressed={selected}
                            title={selected ? `取消选择 ${node.name}` : `选择 ${node.name}`}
                            onClick={() => toggleNode(node.name)}
                          >
                            <span className="pb-rg-checkbox" aria-hidden="true">
                              {selected && <Icon name="check" size={11} />}
                            </span>
                            <span className="pb-rg-nodeinfo">
                              <span className="pb-rg-nodename">{node.name}</span>
                              <span className="pb-rg-nodemeta">
                                {(node.type || 'node').toUpperCase()}
                                {node.server ? ` · ${node.server}${node.serverPort ? `:${node.serverPort}` : ''}` : ''}
                              </span>
                            </span>
                            {off && <span className="pb-rg-nodeoff">已停用</span>}
                          </button>
                        )
                      })}
                      {visibleNodes.length === 0 && (
                        <div className="pb-rg-nonodes">
                          <Icon name="search" size={16} />
                          <span>
                            {nodes.length === 0
                              ? '还没有可用节点；保持不选将使用主代理。'
                              : '没有匹配的节点，换个关键词试试。'}
                          </span>
                        </div>
                      )}
                    </div>
                    <div className="pb-rg-nodefoot">
                      <span>
                        <Icon name="info" size={12} /> 点选节点即可多选；已选节点优先显示。已停用 / 不存在的节点会标黄提示。
                      </span>
                      <span>共 {nodes.length} 个节点</span>
                    </div>
                  </div>

                  <div className="pb-rg-adv">
                    <button
                      type="button"
                      id="pb-rg-advanced-toggle"
                      className="pb-rg-adv-toggle"
                      aria-expanded={advancedOpen}
                      aria-controls="pb-rg-advanced"
                      onClick={() => setAdvancedOpen((v) => !v)}
                    >
                      <span className="pb-rg-adv-toggle-main">
                        <Icon name="sliders-horizontal" size={15} />
                        <strong>高级选项</strong>
                        <em>自动测速 / 负载均衡 · 未开启时多节点默认故障转移</em>
                      </span>
                      <Icon name={advancedOpen ? 'chevron-down' : 'chevron-right'} size={15} />
                    </button>
                    {advancedOpen && (
                      <div id="pb-rg-advanced" className="pb-rg-adv-body">
                        <div className={`pb-rg-advcard${urltestEnabled ? ' is-on' : ''}`}>
                          <div className="pb-rg-advcard-head">
                            <div>
                              <strong>
                                自动测速 <em>urltest</em>
                              </strong>
                              <p>定时测速并自动选择延迟更低的节点；对 2 个及以上已绑定节点生效。</p>
                            </div>
                            <Toggle
                              id="pb-rg-urltest-enabled"
                              checked={urltestEnabled}
                              onChange={() => {
                                const next = !urltestEnabled
                                setUrltestEnabled(next)
                                if (next) setLbEnabled(false)
                              }}
                              label="自动测速"
                              disabled={saving}
                            />
                          </div>
                          <div className={`pb-rg-advfields${urltestEnabled ? '' : ' is-off'}`}>
                            <div className="pb-rge-field pb-rg-adv-url">
                              <label htmlFor="pb-rg-urltest-url">测速地址</label>
                              <input
                                ref={urlRef}
                                id="pb-rg-urltest-url"
                                className="pb-rge-input pb-rge-mono"
                                value={testUrl}
                                onChange={(event) => setTestUrl(event.target.value)}
                                placeholder={DEFAULT_TEST_URL}
                                disabled={!urltestEnabled || saving}
                                spellCheck={false}
                                aria-invalid={formError.includes('测速地址') || undefined}
                              />
                            </div>
                            <div className="pb-rge-field">
                              <label htmlFor="pb-rg-urltest-interval">测速间隔</label>
                              <select
                                id="pb-rg-urltest-interval"
                                className="pb-rge-select"
                                value={interval}
                                onChange={(event) => setIntervalValue(event.target.value)}
                                disabled={!urltestEnabled || saving}
                              >
                                {URLTEST_INTERVALS.map((v) => (
                                  <option key={v} value={v}>
                                    {v === '1m' ? '每 1 分钟' : v === '3m' ? '每 3 分钟' : v === '5m' ? '每 5 分钟' : '每 10 分钟'}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className="pb-rge-field">
                              <label htmlFor="pb-rg-urltest-tolerance">容差（ms）</label>
                              <input
                                ref={tolRef}
                                id="pb-rg-urltest-tolerance"
                                className="pb-rge-input"
                                type="number"
                                inputMode="numeric"
                                min={0}
                                max={500}
                                step={1}
                                value={tolerance}
                                onChange={(event) => setTolerance(event.target.value)}
                                disabled={!urltestEnabled || saving}
                                aria-invalid={formError.includes('容差') || undefined}
                              />
                            </div>
                            <p className="pb-rg-advhint">
                              默认 <code>{DEFAULT_TEST_URL}</code>，间隔 3 分钟、容差 50ms；容差范围 0–500。
                            </p>
                          </div>
                        </div>

                        <div className={`pb-rg-advcard${lbEnabled ? ' is-on' : ''}`}>
                          <div className="pb-rg-advcard-head">
                            <div>
                              <strong>
                                负载均衡 <em>loadbalance</em>
                              </strong>
                              <p>把连接按策略分配到多个节点；与自动测速互斥，开启一项会自动关闭另一项。</p>
                            </div>
                            <Toggle
                              id="pb-rg-lb-enabled"
                              checked={lbEnabled}
                              onChange={() => {
                                const next = !lbEnabled
                                setLbEnabled(next)
                                if (next) setUrltestEnabled(false)
                              }}
                              label="负载均衡"
                              disabled={saving}
                            />
                          </div>
                          <div className={`pb-rg-advfields${lbEnabled ? '' : ' is-off'}`}>
                            <div className="pb-rge-field pb-rg-adv-url">
                              <label htmlFor="pb-rg-lb-strategy">均衡策略</label>
                              <select
                                id="pb-rg-lb-strategy"
                                className="pb-rge-select"
                                value={lbStrategy}
                                onChange={(event) => setLbStrategy(event.target.value)}
                                disabled={saving}
                              >
                                {LB_STRATEGIES.map((s) => (
                                  <option key={s.value} value={s.value}>
                                    {s.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <p className="pb-rg-advhint">
                              默认轮询（round-robin）。单节点绑定不会启用均衡；开启后生效方式会切换为「负载均衡」。
                            </p>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </section>

          {/* 04 匹配规则集 */}
          <section className="pb-rge-sec">
            <div className="pb-rge-sechead">
              <span className="pb-rge-secnum" aria-hidden="true">
                04
              </span>
              <div>
                <h3>匹配规则集</h3>
                <p>来自打包的本地规则集和可更新的远程规则集；同一分组内可同时选择多个。</p>
              </div>
            </div>
            <div className="pb-rge-secbody">
              {rulesetsLoading && rulesetFiles.length === 0 ? (
                <div className="pb-rg-srs-loading" role="status">
                  <span className="pb-rules-spin" /> 正在读取规则集列表…
                </div>
              ) : rulesetsError && rulesetFiles.length === 0 ? (
                <div className="pb-rg-inline-error" role="alert">
                  <Icon name="circle-alert" size={15} />
                  <span>读取规则集失败：{rulesetsError}</span>
                  <button type="button" className="pb-btn pb-btn-ghost" onClick={onReloadRulesets}>
                    重试
                  </button>
                </div>
              ) : (
                <>
                  <div className="pb-rg-srs-selected">
                    <div className="pb-rg-selrow-head">
                      <span className="pb-rg-fieldlabel">已选规则集</span>
                      <span className="pb-rg-selmeta">已选 {srs.length} 个 · 可选 {rulesetFiles.length} 个</span>
                    </div>
                    <div id="pb-rg-selected-srs" className="pb-rg-selchips">
                      {srs.length === 0 && <span className="pb-rg-sel-empty">暂未选择规则集</span>}
                      {srs.map((tag) => (
                        <span key={tag} className="pb-rg-selchip pb-rg-selchip-srs" data-selected-srs={tag} title={tag}>
                          <Icon name="layers" size={12} />
                          <span className="pb-rg-selchip-name">{friendlyRulesetName(tag)}</span>
                          <button
                            type="button"
                            className="pb-rg-selchip-x"
                            aria-label={`移除规则集 ${tag}`}
                            title={`移除规则集 ${tag}`}
                            onClick={() => toggleSrs(tag)}
                          >
                            <Icon name="x" size={11} />
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="pb-rg-srs-toolbar">
                    <div className="pb-rg-searchbox">
                      <Icon name="search" size={14} />
                      <input
                        id="pb-rg-srs-search"
                        value={srsQuery}
                        onChange={(event) => setSrsQuery(event.target.value)}
                        placeholder="搜索规则集，例如 openai、cn、private…"
                        aria-label="搜索规则集"
                        spellCheck={false}
                      />
                      {srsQuery && (
                        <button
                          type="button"
                          className="pb-rg-searchclear"
                          aria-label="清空规则集搜索"
                          onClick={() => setSrsQuery('')}
                        >
                          <Icon name="x" size={12} />
                        </button>
                      )}
                    </div>
                    <div className="pb-rg-kindfilter" role="group" aria-label="规则集类型">
                      {(
                        [
                          ['all', '全部'],
                          ['geosite', '域名'],
                          ['geoip', 'IP'],
                          ['local', '本地'],
                        ] as [SrsKindFilter, string][]
                      ).map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          className={`pb-rg-kindchip${srsKind === value ? ' is-active' : ''}`}
                          aria-pressed={srsKind === value}
                          data-srs-kind={value}
                          onClick={() => setSrsKind(value)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <div className="pb-rg-miniactions">
                      <button
                        type="button"
                        id="pb-rg-srs-select-all"
                        className="pb-rg-minibtn"
                        onClick={selectVisibleSrs}
                        disabled={visibleSrsTags.length === 0}
                        title="全选当前筛选结果"
                      >
                        全选
                      </button>
                      <button
                        type="button"
                        id="pb-rg-srs-clear"
                        className="pb-rg-minibtn"
                        onClick={() => setSrs([])}
                        disabled={srs.length === 0}
                      >
                        清空
                      </button>
                    </div>
                  </div>

                  <div className="pb-rg-srs-list">
                    {filesByKind.length === 0 && (
                      <div className="pb-rg-nonodes">
                        <Icon name="search" size={16} />
                        <span>{rulesetFiles.length === 0 ? '暂无可选规则集' : '没有匹配的规则集，换个关键词试试。'}</span>
                      </div>
                    )}
                    {filesByKind.map((groupItem) => (
                      <div key={groupItem.kind} className="pb-rg-srs-group">
                        <div className="pb-rg-srs-grouphead">
                          <span>{groupItem.label}</span>
                          <em>{groupItem.files.length}</em>
                        </div>
                        <div className="pb-rg-srs-grid">
                          {groupItem.files.map((file) => {
                            const selected = srs.includes(file.tag)
                            return (
                              <button
                                key={file.tag}
                                type="button"
                                className={`pb-rg-srs-option${selected ? ' is-selected' : ''}`}
                                data-srs-tag={file.tag}
                                data-selected={selected ? 'true' : 'false'}
                                aria-pressed={selected}
                                title={`${friendlyRulesetName(file.tag)} · ${file.tag}`}
                                onClick={() => toggleSrs(file.tag)}
                              >
                                <span className="pb-rg-checkbox" aria-hidden="true">
                                  {selected && <Icon name="check" size={11} />}
                                </span>
                                <span className="pb-rg-srs-option-text">
                                  <strong>{friendlyRulesetName(file.tag)}</strong>
                                  <code>{file.tag}</code>
                                </span>
                                <span className={`pb-rg-kind pb-rg-kind-${file.category}`}>
                                  {rulesetKindLabel(file.category)}
                                </span>
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    ))}
                  </div>

                  {totalRules === 0 && (
                    <div className="pb-rg-warnline" id="pb-rg-no-rules">
                      <Icon name="info" size={14} />
                      <span>未选择规则集时该分组不会生成匹配规则，仅可被自定义规则引用。</span>
                    </div>
                  )}
                  {rules.length > 0 && srs.length === 0 && (
                    <div className="pb-rg-hintline">
                      <Icon name="info" size={13} />
                      当前仅使用 {rules.length} 条组内规则生成匹配；也可以继续勾选规则集。
                    </div>
                  )}
                </>
              )}
            </div>
          </section>

          {/* 05 组内自定义规则 */}
          <section className="pb-rge-sec">
            <div className="pb-rge-sechead">
              <span className="pb-rge-secnum" aria-hidden="true">
                05
              </span>
              <div>
                <h3>组内自定义规则</h3>
                <p>仅对本分组生效，与规则集一起匹配；全局「自定义规则」优先级更高，可覆盖这里。</p>
              </div>
            </div>
            <div className="pb-rge-secbody">
              <div className="pb-rg-ruleform">
                <div className="pb-rge-field pb-rg-ruleform-type">
                  <label htmlFor="pb-rg-rule-type">匹配类型</label>
                  <select
                    id="pb-rg-rule-type"
                    className="pb-rge-select"
                    value={ruleType}
                    onChange={(event) => {
                      setRuleType(event.target.value as RouteRuleType)
                      setRuleError('')
                    }}
                    disabled={saving}
                  >
                    {RULE_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="pb-rge-field pb-rg-ruleform-value">
                  <label htmlFor="pb-rg-rule-value">匹配内容</label>
                  <input
                    ref={ruleInputRef}
                    id="pb-rg-rule-value"
                    className={`pb-rge-input pb-rge-mono${ruleError ? ' is-invalid' : ''}`}
                    value={ruleValue}
                    onChange={(event) => {
                      setRuleValue(event.target.value)
                      if (ruleError) setRuleError('')
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        addGroupRule()
                      }
                    }}
                    placeholder={RULE_TYPES.find((t) => t.value === ruleType)?.hint || '输入规则内容'}
                    spellCheck={false}
                    autoComplete="off"
                    aria-invalid={!!ruleError || undefined}
                    aria-describedby="pb-rg-rule-error"
                  />
                </div>
                <button
                  type="button"
                  id="pb-rg-rule-add"
                  className="pb-btn pb-btn-soft pb-rg-ruleadd"
                  onClick={addGroupRule}
                  disabled={saving}
                >
                  <Icon name="plus" size={14} />
                  添加规则
                </button>
              </div>
              <div id="pb-rg-rule-error" className="pb-rg-ruleerror" role="alert" aria-live="polite">
                {ruleError && (
                  <>
                    <Icon name="circle-alert" size={13} /> {ruleError}
                  </>
                )}
              </div>
              <div ref={ruleListRef} className="pb-rg-rulelist">
                {rules.length === 0 ? (
                  <div className="pb-rg-ruleempty">
                    <Icon name="list" size={15} />
                    <span>还没有组内规则。填写类型与内容后点击「添加规则」，或直接按 Enter。</span>
                  </div>
                ) : (
                  rules.map((r, index) => (
                    <div className="pb-rg-rule" key={r.id || `new-${index}`} data-rule-type={r.type}>
                      <span className="pb-rg-rule-num" aria-hidden="true">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <span className="pb-rg-rule-type">{RULE_TYPE_LABEL[r.type] || r.type}</span>
                      <code className="pb-rg-rule-value" title={r.value}>
                        {r.value}
                      </code>
                      <button
                        type="button"
                        className="pb-rg-rule-del"
                        aria-label={`删除组内规则 ${r.value}`}
                        title={`删除组内规则 ${r.value}`}
                        onClick={() => removeGroupRule(index)}
                      >
                        <Icon name="x" size={13} />
                      </button>
                    </div>
                  ))
                )}
              </div>
              <p className="pb-rg-rulehint">
                <Icon name="info" size={12} /> 示例：域名后缀 <code>example.com</code> 匹配其全部子域名；IP 网段使用 CIDR（如{' '}
                <code>10.0.0.0/8</code>）。进程请填本机确切名称或绝对路径，域名正则仅支持 RE2。
              </p>
            </div>
          </section>
        </div>

        <footer className="pb-rge-foot">
          <div className="pb-rge-footmsg">
            {formError ? (
              <div id="pb-rg-error" className="pb-rge-error" role="alert">
                <Icon name="circle-alert" size={15} />
                <span>{formError}</span>
              </div>
            ) : (
              <span className="pb-rge-footnote">
                <Icon name="shield-check" size={13} /> 保存后如果核心已连接，会自动重载配置。
              </span>
            )}
          </div>
          <div className="pb-rge-footbtns">
            <button
              type="button"
              id="pb-rg-cancel"
              className="pb-btn pb-btn-ghost no-drag"
              onClick={close}
              disabled={saving}
            >
              取消
            </button>
            <button
              type="button"
              id="pb-rg-save"
              className="pb-btn pb-btn-primary no-drag"
              onClick={() => void handleSave()}
              disabled={saving}
            >
              {saving ? <span className="pb-rules-spin pb-rules-spin-ink" aria-hidden="true" /> : <Icon name="check" size={15} />}
              {saving ? '保存中…' : '保存'}
            </button>
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  )
}
