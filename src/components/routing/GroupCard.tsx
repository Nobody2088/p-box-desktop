import { useMemo, type DragEvent } from 'react'
import { Icon } from '../../art'
import { useI18n } from '../../i18n'
import type { NodeItem, RouteGroupView } from '../../lib/types'
import {
  CATEGORY_LABEL,
  MODE_LABEL,
  Toggle,
  bindingMode,
  boundNodeNames,
  categoryOf,
  friendlyRulesetName,
  modeStrategyLabel,
} from './shared'

interface GroupCardProps {
  group: RouteGroupView
  index: number
  total: number
  nodes: NodeItem[]
  /** Any group mutation is in flight — lock controls to avoid overlapping reloads. */
  locked: boolean
  /** A mutation for this exact card is in flight. */
  working: boolean
  highlighted: boolean
  dragging: boolean
  dragOver: boolean
  onEdit: () => void
  onDelete: () => void
  onToggle: () => void
  onMove: (direction: -1 | 1) => void
  onDragStart: () => void
  onDragEnd: () => void
  onDragOverCard: () => void
  onDropCard: () => void
}

interface NodeChip {
  name: string
  label: string
  missing: boolean
  disabled: boolean
}

export function GroupCard({
  group,
  index,
  total,
  nodes,
  locked,
  working,
  highlighted,
  dragging,
  dragOver,
  onEdit,
  onDelete,
  onToggle,
  onMove,
  onDragStart,
  onDragEnd,
  onDragOverCard,
  onDropCard,
}: GroupCardProps) {
  const { t } = useI18n('rules-editor')
  const cat = categoryOf(group)
  const mode = bindingMode(group)
  const names = boundNodeNames(group)
  const srs = group.srs || []
  const rules = group.rules || []
  const icon = group.icon || 'route'
  const groupName = t(group.name || '')
  const catLabel = t(CATEGORY_LABEL[cat])
  const description = group.description ? t(group.description) : t('未填写描述')

  const nodeMap = useMemo(() => {
    const m = new Map<string, NodeItem>()
    for (const n of nodes) m.set(n.name, n)
    return m
  }, [nodes])

  const chips: NodeChip[] = useMemo(
    () =>
      names.map((name) => {
        const node = nodeMap.get(name)
        return { name, label: node?.displayName ?? name, missing: !node, disabled: !!node && node.enabled === false }
      }),
    [names, nodeMap],
  )

  const stop = (event: React.MouseEvent) => {
    event.stopPropagation()
  }

  const onDragStartHandle = (event: DragEvent<HTMLSpanElement>) => {
    if (locked) {
      event.preventDefault()
      return
    }
    try {
      event.dataTransfer.effectAllowed = 'move'
      event.dataTransfer.setData('text/plain', group.id)
    } catch {
      /* dataTransfer can be unavailable in some webviews; state still carries the id */
    }
    onDragStart()
  }

  const modeClass =
    mode === 'main' || mode === 'manual'
      ? 'is-main'
      : mode === 'direct'
        ? 'is-direct'
        : mode === 'block'
          ? 'is-block'
          : mode === 'urltest'
            ? 'is-urltest'
            : mode === 'loadbalance'
              ? 'is-loadbalance'
              : 'is-failover'

  const modeIcon =
    mode === 'direct'
      ? 'arrow-up-right'
      : mode === 'block'
        ? 'shield'
        : mode === 'urltest'
          ? 'zap'
          : mode === 'loadbalance'
            ? 'gauge'
            : mode === 'failover'
              ? 'shuffle'
              : 'route'

  return (
    <article
      className={[
        'pb-rg-card',
        `pb-rg-cat-${cat}`,
        group.enabled ? '' : 'is-disabled',
        working ? 'is-busy' : '',
        highlighted ? 'is-new' : '',
        dragging ? 'is-dragging' : '',
        dragOver ? 'is-dragover' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-group-id={group.id}
      data-category={cat}
      data-enabled={group.enabled ? 'true' : 'false'}
      data-new={highlighted ? 'true' : undefined}
      aria-busy={working || undefined}
      onClick={() => {
        if (!locked) onEdit()
      }}
      onDragOver={(event) => {
        if (locked) return
        event.preventDefault()
        onDragOverCard()
      }}
      onDrop={(event) => {
        event.preventDefault()
        if (!locked) onDropCard()
      }}
    >
      <div className="pb-rg-rail">
        <span className="pb-rg-order" aria-hidden="true">
          {String(index + 1).padStart(2, '0')}
        </span>
        <div className="pb-rg-move">
          <button
            type="button"
            className="pb-rg-movebtn"
            aria-label={t('上移 {name}', { name: groupName })}
            title={index === 0 ? t('已在最前') : t('上移 {name}', { name: groupName })}
            disabled={locked || index === 0}
            onClick={(event) => {
              stop(event)
              onMove(-1)
            }}
          >
            <Icon name="arrow-up" size={14} />
          </button>
          <button
            type="button"
            className="pb-rg-movebtn"
            aria-label={t('下移 {name}', { name: groupName })}
            title={index === total - 1 ? t('已在最后') : t('下移 {name}', { name: groupName })}
            disabled={locked || index === total - 1}
            onClick={(event) => {
              stop(event)
              onMove(1)
            }}
          >
            <Icon name="arrow-down" size={14} />
          </button>
        </div>
        <span
          className="pb-rg-drag"
          draggable={!locked}
          role="presentation"
          title={t('拖拽调整顺序')}
          onClick={stop}
          onDragStart={onDragStartHandle}
          onDragEnd={onDragEnd}
        >
          <Icon name="menu" size={13} />
        </span>
      </div>

      <div className="pb-rg-main">
        <div className="pb-rg-top">
          <span className={`pb-rg-icon pb-rg-icon-${cat}`} aria-hidden="true">
            <Icon name={icon} size={19} />
          </span>
          <div className="pb-rg-titlewrap">
            <div className="pb-rg-title">
              <h3 title={groupName}>{groupName}</h3>
              <span className={`pb-rg-catbadge pb-rg-catbadge-${cat}`}>{catLabel}</span>
              {group.custom ? (
                <span className="pb-rg-origin pb-rg-origin-custom">{t('自定义')}</span>
              ) : (
                <span className="pb-rg-origin">{t('预设')}</span>
              )}
              {!group.enabled && <span className="pb-rg-offbadge">{t('已停用')}</span>}
            </div>
            <p className="pb-rg-desc" title={group.description ? description : undefined}>
              {description}
            </p>
          </div>
        </div>

        <div className="pb-rg-details">
          <div className="pb-rg-block">
            <div className="pb-rg-blockhead">
              <span className="pb-rg-label">
                <Icon name="cable" size={13} />
                {cat === 'proxy' ? t('节点绑定') : t('出口方式')}
              </span>
              {cat === 'proxy' && (
                <span className="pb-rg-subcount">
                  {names.length === 0 ? t('跟随主代理') : t('{n} 个节点', { n: names.length })}
                </span>
              )}
            </div>
            <div className="pb-rg-bindrow">
              {cat === 'proxy' && names.length === 0 && (
                <>
                  <span className="pb-rg-mode is-main">
                    <Icon name="arrow-up-right" size={12} />
                    {t('主代理')}
                  </span>
                  <span className="pb-rg-bindnote">{t('· 默认出口，跟随主代理当前节点')}</span>
                </>
              )}
              {cat === 'proxy' && names.length === 1 && (
                <>
                  {chips.map((c) => (
                    <span
                      key={c.name}
                      className={`pb-rg-nodechip${c.missing || c.disabled ? ' is-warn' : ''}`}
                      title={
                        c.missing
                          ? t('节点不存在（可能已被删除）')
                          : c.disabled
                            ? t('节点已停用')
                            : c.label
                      }
                    >
                      <Icon name="server" size={12} />
                      <span className="pb-rg-nodechip-name">{c.label}</span>
                      {c.missing && <em>{t('节点不存在')}</em>}
                      {c.disabled && <em>{t('已停用')}</em>}
                    </span>
                  ))}
                  <span className="pb-rg-mode is-main">
                    <Icon name="circle-dot" size={12} />
                    {t('指定节点')}
                  </span>
                </>
              )}
              {cat === 'proxy' && names.length >= 2 && (
                <>
                  {chips.slice(0, 3).map((c) => (
                    <span
                      key={c.name}
                      className={`pb-rg-nodechip${c.missing || c.disabled ? ' is-warn' : ''}`}
                      title={
                        c.missing
                          ? t('节点不存在（可能已被删除）')
                          : c.disabled
                            ? t('节点已停用')
                            : c.label
                      }
                    >
                      <Icon name="server" size={12} />
                      <span className="pb-rg-nodechip-name">{c.label}</span>
                      {c.missing && <em>{t('节点不存在')}</em>}
                      {c.disabled && <em>{t('已停用')}</em>}
                    </span>
                  ))}
                  {chips.length > 3 && (
                    <span className="pb-rg-nodechip pb-rg-nodechip-more" title={chips.slice(3).map((c) => c.label).join('、')}>
                      +{chips.length - 3}
                    </span>
                  )}
                  <span
                    className={`pb-rg-mode ${modeClass}`}
                    title={
                      mode === 'loadbalance'
                        ? t('负载均衡策略：{strategy}', { strategy: modeStrategyLabel(group.loadBalanceStrategy) })
                        : mode === 'urltest'
                          ? t('按 {url} 定期测速', { url: group.testUrl || t('测速地址') })
                          : t('按绑定顺序依次尝试')
                    }
                  >
                    <Icon name={modeIcon} size={12} />
                    {t(MODE_LABEL[mode])}
                    {mode === 'loadbalance' && <em>· {modeStrategyLabel(group.loadBalanceStrategy)}</em>}
                  </span>
                </>
              )}
              {cat === 'direct' && (
                <>
                  <span className="pb-rg-mode is-direct">
                    <Icon name="arrow-up-right" size={12} />
                    {t('直连')}
                  </span>
                  <span className="pb-rg-bindnote">{t('不经过代理节点，直接从本机发出')}</span>
                </>
              )}
              {cat === 'block' && (
                <>
                  <span className="pb-rg-mode is-block">
                    <Icon name="shield" size={12} />
                    {t('拦截')}
                  </span>
                  <span className="pb-rg-bindnote">{t('丢弃匹配流量，不建立连接')}</span>
                </>
              )}
            </div>
          </div>

          <div className="pb-rg-block">
            <div className="pb-rg-blockhead">
              <span className="pb-rg-label">
                <Icon name="layers" size={13} />
                {t('匹配规则')}
              </span>
              <span className="pb-rg-subcount">
                {t('规则集 {n}', { n: srs.length })}
                {rules.length > 0 ? ` · ${t('组内规则 {n}', { n: rules.length })}` : ''}
              </span>
            </div>
            <div className="pb-rg-bindrow pb-rg-rulesrow">
              {srs.length === 0 && rules.length === 0 && (
                <span className="pb-rg-norules">
                  <Icon name="info" size={12} /> {t('尚未配置匹配规则')}
                </span>
              )}
              {srs.slice(0, 4).map((tag) => (
                <span key={tag} className="pb-rg-srs" title={`${friendlyRulesetName(tag)} · ${tag}`}>
                  <code>{tag}</code>
                </span>
              ))}
              {srs.length > 4 && (
                <span className="pb-rg-srs-more" title={srs.slice(4).map((t) => `${friendlyRulesetName(t)} (${t})`).join('\n')}>
                  +{srs.length - 4}
                </span>
              )}
              {rules.length > 0 && (
                <span
                  className="pb-rg-rulepill"
                  title={rules.map((r) => `${r.type} ${r.value}`).join('\n')}
                >
                  <Icon name="list" size={12} />
                  {t('组内 {n}', { n: rules.length })}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="pb-rg-actions" onClick={stop}>
        <div className="pb-rg-actiongroup">
          <div className="pb-rg-togglerow">
            <Toggle
              checked={group.enabled}
              onChange={onToggle}
              label={t(group.enabled ? '停用 {name}' : '启用 {name}', { name: groupName })}
              disabled={locked}
            />
          </div>
          <div className="pb-rg-btnrow">
            <button
              type="button"
              className="pb-btn pb-btn-soft pb-rg-edit"
              aria-label={t('编辑分组 {name}', { name: groupName })}
              title={t('编辑分组 {name}', { name: groupName })}
              disabled={locked || working}
              onClick={(event) => {
                stop(event)
                onEdit()
              }}
            >
              <Icon name="edit-3" size={14} />
              {t('编辑')}
            </button>
            <button
              type="button"
              className="pb-rg-del"
              aria-label={t('删除分组 {name}', { name: groupName })}
              title={t('删除分组 {name}', { name: groupName })}
              disabled={locked}
              onClick={(event) => {
                stop(event)
                onDelete()
              }}
            >
              <Icon name="trash-2" size={15} />
            </button>
          </div>
        </div>
      </div>

      {working && (
        <span className="pb-rg-working" aria-hidden="true">
          <span className="pb-rules-spin" />
        </span>
      )}
    </article>
  )
}
