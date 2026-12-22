import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../../art'
import { api } from '../../lib/api'
import type { CustomRuleView, NodeItem, RouteGroupView, RouteGroupsResponse, RouteRuleType } from '../../lib/types'
import { usePbox } from '../../lib/usePbox'
import { Toggle, RULE_TYPES, RULE_TYPE_LABEL, targetLabel } from './shared'

interface CustomRulesTabProps {
  data: RouteGroupsResponse
  groups: RouteGroupView[]
  nodes: NodeItem[]
  onDataChange: (res: RouteGroupsResponse) => void
  onResync: () => void
}

const TARGET_ICON: Record<string, string> = {
  proxy: 'route',
  direct: 'arrow-up-right',
  reject: 'shield',
}

function targetGroupOf(target: string, groups: RouteGroupView[]): RouteGroupView | undefined {
  return groups.find((g) => (g.tag && g.tag === target) || g.id === target)
}

export function CustomRulesTab({ data, groups, nodes, onDataChange, onResync }: CustomRulesTabProps) {
  const { notify } = usePbox()
  const rules: CustomRuleView[] = data.customRules || []
  const valueRef = useRef<HTMLInputElement>(null)

  const [ruleType, setRuleType] = useState<RouteRuleType>('domain_suffix')
  const [ruleValue, setRuleValue] = useState('')
  const [ruleTarget, setRuleTarget] = useState('proxy')
  const [adding, setAdding] = useState(false)
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [error, setError] = useState('')

  const targetGroups = useMemo(() => groups.filter((g) => !!g.tag), [groups])
  const targetValues = useMemo(
    () => ['proxy', 'direct', 'reject', ...targetGroups.map((g) => g.tag as string)],
    [targetGroups],
  )

  useEffect(() => {
    if (!targetValues.includes(ruleTarget)) setRuleTarget('proxy')
  }, [targetValues, ruleTarget])

  const typeHint = RULE_TYPES.find((t) => t.value === ruleType)?.hint || '输入规则内容'
  const locked = adding || pendingId !== null
  const enabledCount = rules.filter((r) => r.enabled).length

  const addRule = async () => {
    const value = ruleValue.trim()
    if (!value) {
      setError('请输入规则内容，例如 example.com 或 10.0.0.0/8')
      valueRef.current?.focus()
      return
    }
    if (locked) return
    if (!targetValues.includes(ruleTarget)) {
      setError('目标分组已不存在，请重新选择目标')
      return
    }
    setAdding(true)
    setError('')
    try {
      const res = await api.addCustomRule({ type: ruleType, value, target: ruleTarget })
      onDataChange(res)
      setRuleValue('')
      notify(
        'success',
        '自定义规则已添加',
        `${RULE_TYPE_LABEL[ruleType] || ruleType} · ${value} → ${targetLabel(ruleTarget, res.groups || groups, nodes)}`,
      )
      valueRef.current?.focus()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setError(msg)
      notify('error', '添加自定义规则失败', msg)
    } finally {
      setAdding(false)
    }
  }

  const toggleRule = async (rule: CustomRuleView) => {
    if (locked) return
    setPendingId(rule.id)
    setError('')
    try {
      const res = await api.toggleCustomRule(rule.id, !rule.enabled)
      onDataChange(res)
      notify('success', rule.enabled ? '自定义规则已停用' : '自定义规则已启用', rule.value)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setError(msg)
      notify('error', '更新自定义规则失败', msg)
      onResync()
    } finally {
      setPendingId(null)
    }
  }

  const removeRule = async (rule: CustomRuleView) => {
    if (locked) return
    setPendingId(rule.id)
    setError('')
    try {
      const res = await api.deleteCustomRule(rule.id)
      onDataChange(res)
      notify('success', '自定义规则已删除', rule.value)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setError(msg)
      notify('error', '删除自定义规则失败', msg)
      onResync()
    } finally {
      setPendingId(null)
    }
  }

  return (
    <div id="pb-custom-panel" className="pb-custom-tab" role="tabpanel" aria-labelledby="pb-rules-tab-custom">
      <section className="pb-custom-formcard pb-card">
        <div className="pb-custom-formhead">
          <div className="pb-custom-formtitle">
            <span className="pb-custom-formicon" aria-hidden="true">
              <Icon name="circle-plus" size={18} />
            </span>
            <div>
              <h3>新增自定义规则</h3>
              <p>
                自定义规则<strong>先于分组规则</strong>匹配；命中后可以发往主代理、直连、拦截，或交给任意分流分组决定出口。
              </p>
            </div>
          </div>
          <span className="pb-custom-precedence">
            <Icon name="zap" size={13} /> 最高优先级
          </span>
        </div>

        <div className="pb-cf-grid">
          <div className="pb-cf-field pb-cf-type">
            <label htmlFor="pb-custom-rule-type">规则类型</label>
            <select
              id="pb-custom-rule-type"
              className="pb-rge-select"
              value={ruleType}
              onChange={(event) => {
                setRuleType(event.target.value as RouteRuleType)
                setError('')
              }}
              disabled={adding}
            >
              {RULE_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
          <div className="pb-cf-field pb-cf-value">
            <label htmlFor="pb-custom-rule-value">匹配内容</label>
            <input
              ref={valueRef}
              id="pb-custom-rule-value"
              className="pb-rge-input pb-rge-mono"
              value={ruleValue}
              onChange={(event) => {
                setRuleValue(event.target.value)
                if (error) setError('')
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void addRule()
                }
              }}
              placeholder={`例如 ${typeHint}`}
              aria-label="规则内容"
              spellCheck={false}
              autoComplete="off"
              disabled={adding}
            />
          </div>
          <div className="pb-cf-field pb-cf-target">
            <label htmlFor="pb-custom-rule-target">规则目标</label>
            <select
              id="pb-custom-rule-target"
              className="pb-rge-select"
              value={ruleTarget}
              onChange={(event) => {
                setRuleTarget(event.target.value)
                if (error) setError('')
              }}
              disabled={adding}
            >
              <optgroup label="内置出口">
                <option value="proxy">主代理</option>
                <option value="direct">直连</option>
                <option value="reject">拦截</option>
              </optgroup>
              {targetGroups.length > 0 && (
                <optgroup label="分流分组（按分组出口转发）">
                  {targetGroups.map((g) => (
                    <option key={g.tag} value={g.tag}>
                      {g.name}
                      {g.enabled ? '' : '（已停用）'}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>
          <button
            id="pb-custom-rule-add"
            type="button"
            className="pb-btn pb-btn-primary pb-cf-add no-drag"
            onClick={() => void addRule()}
            disabled={adding}
          >
            {adding ? (
              <span className="pb-rules-spin pb-rules-spin-ink" aria-hidden="true" />
            ) : (
              <Icon name="plus" size={15} />
            )}
            {adding ? '添加中…' : '添加规则'}
          </button>
        </div>

        <div className="pb-custom-formfoot">
          <p className="pb-custom-hint">
            <Icon name="info" size={13} />
            <span>
              仅规则模式生效。进程规则须能识别本机连接，使用准确的进程名或绝对路径。域名正则采用 RE2，每条一式。域名后缀 <code>example.com</code> 匹配所有子域名；IP 网段用 CIDR（如 <code>10.0.0.0/8</code>）。目标选分组时，流量会按该分组的节点绑定 / 故障转移 / 负载均衡设置转发。
            </span>
          </p>
          {error && (
            <div id="pb-custom-error" className="pb-rg-ruleerror pb-custom-error" role="alert">
              <Icon name="circle-alert" size={14} /> {error}
            </div>
          )}
        </div>
      </section>

      <section className="pb-custom-listcard pb-card">
        <div className="pb-custom-listhead">
          <div className="pb-custom-listtitle">
            <span className="pb-custom-formicon pb-custom-formicon-list" aria-hidden="true">
              <Icon name="list-filter" size={18} />
            </span>
            <div>
              <h3>
                已保存的自定义规则 <span className="pb-custom-countpill">{rules.length}</span>
              </h3>
              <p>
                {rules.length === 0
                  ? '还没有自定义规则；命中规则集的流量会继续按下方分组顺序匹配。'
                  : `共 ${rules.length} 条 · 已启用 ${enabledCount} 条 · 未启用 ${rules.length - enabledCount} 条。停用后规则保留但不参与匹配。`}
              </p>
            </div>
          </div>
        </div>

        {rules.length === 0 ? (
          <div className="pb-custom-empty" id="pb-custom-empty">
            <span className="pb-custom-emptyicon" aria-hidden="true">
              <Icon name="route" size={24} />
            </span>
            <strong>还没有自定义规则</strong>
            <p>在上方填写内容即可把指定域名、进程或 IP 段交给主代理、直连、拦截或某个分流分组，优先级高于下方的规则集。</p>
          </div>
        ) : (
          <div className="pb-custom-list">
            {rules.map((rule) => {
              const working = pendingId === rule.id
              const group = targetGroupOf(rule.target, groups)
              const builtin = rule.target === 'proxy' || rule.target === 'direct' || rule.target === 'reject'
              const icon = builtin ? TARGET_ICON[rule.target] || 'route' : group ? 'layers' : 'server'
              return (
                <div
                  key={rule.id}
                  className={`pb-custom-row${rule.enabled ? '' : ' is-disabled'}${working ? ' is-busy' : ''}`}
                  data-rule-id={rule.id}
                  data-enabled={rule.enabled ? 'true' : 'false'}
                  data-target={rule.target}
                  aria-busy={working || undefined}
                >
                  <span className={`pb-cr-type pb-cr-type-${rule.type}`}>{RULE_TYPE_LABEL[rule.type] || rule.type}</span>
                  <code className="pb-custom-value" title={rule.value}>
                    {rule.value}
                  </code>
                  <span className="pb-custom-arrow" aria-hidden="true">
                    <Icon name="arrow-right" size={14} />
                  </span>
                  <span
                    className={`pb-cr-target${group ? ' is-group' : ''}${rule.target === 'reject' ? ' is-reject' : ''}${rule.target === 'direct' ? ' is-direct' : ''}`}
                    title={group?.tag ? `${group.name} · ${group.tag}` : targetLabel(rule.target, groups, nodes, true)}
                  >
                    <Icon name={icon} size={12} />
                    <span>{targetLabel(rule.target, groups, nodes)}</span>
                    {group && <em>分组</em>}
                  </span>
                  <span className="pb-custom-rowswitch">
                    <Toggle
                      checked={rule.enabled}
                      onChange={() => void toggleRule(rule)}
                      label={`${rule.enabled ? '停用' : '启用'}规则 ${rule.value}`}
                      disabled={locked}
                    />
                  </span>
                  <button
                    type="button"
                    className="pb-icon-link pb-custom-del"
                    aria-label={`删除规则 ${rule.value}`}
                    title={`删除规则 ${rule.value}`}
                    disabled={locked}
                    onClick={() => void removeRule(rule)}
                  >
                    {working ? <span className="pb-rules-spin" /> : <Icon name="trash-2" size={15} />}
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </section>

      <div className="pb-footnote">
        <Icon name="shield-check" size={14} />
        <span>
          自定义规则与分组配置保存在本机数据目录，随核心配置生成。未连接时修改会先校验并保存，下次连接时生效；已连接时保存会自动重载核心（可能需要几秒）。
        </span>
      </div>
    </div>
  )
}
