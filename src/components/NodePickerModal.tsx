import { VisibleRows, moveOption } from '../components/VisibleRows'
import { useCallback, useMemo, useRef, useState } from 'react'
import { Icon } from '../art'
import { cn } from '../lib/format'
import { useI18n } from '../i18n'
import { latencyText, protocolSearch, resolveLatency } from '../lib/nodeUtils'
import { usePbox } from '../lib/usePbox'
import { Modal } from './Modal'
import { RegionFlag } from './RegionFlag'
import '../styles/pages-nodes.css'

interface NodePickerModalProps {
  onClose: () => void
  onManage: () => void
}

/** Quick node switcher used by all three skins; full node management lives on the 节点 page. */
export function NodePickerModal({ onClose, onManage }: NodePickerModalProps) {
  const { t, lang } = useI18n('shell')
  const {
    nodes,
    nodeLabels,
    currentNodeName,
    proxies,
    delays,
    testing,
    testingAll,
    busy,
    isConnected,
    prefs,
    selectNode,
    toggleFavorite,
  } = usePbox()
  const [query, setQuery] = useState('')
  const [onlyFav, setOnlyFav] = useState(false)

  // Keep the Modal's onClose stable even though App re-renders when engine state polls.
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const handleClose = useCallback(() => onCloseRef.current(), [])

  // Disabled nodes are omitted from the standalone core, so they cannot be selected.
  const enabledNodes = useMemo(() => nodes.filter((node) => node.enabled), [nodes])
  const disabledCount = nodes.length - enabledNodes.length

  const list = useMemo(() => {
    const q = query.trim().toLowerCase()
    return [...enabledNodes]
      .filter((node) => {
        const label = nodeLabels[node.id]?.detail || ''
        const hay = `${label} ${node.displayName ?? node.name} ${protocolSearch(node)} ${node.server}`.toLowerCase()
        return (!q || hay.includes(q)) && (!onlyFav || prefs.favorites.includes(node.name))
      })
      .sort((a, b) => {
        if (a.name === currentNodeName) return -1
        if (b.name === currentNodeName) return 1
        return (a.displayName ?? a.name).localeCompare(b.displayName ?? b.name, lang === 'en' ? 'en' : 'zh-CN')
      })
  }, [currentNodeName, enabledNodes, lang, nodeLabels, onlyFav, prefs.favorites, query])

  const choose = async (name: string) => {
    if (!!busy || testingAll) return
    // Choosing is persisted even while offline; the next connect uses this node.
    await selectNode(name)
    handleClose()
  }

  const emptyTitle =
    nodes.length === 0 ? t('还没有节点') : enabledNodes.length === 0 ? t('没有可用的节点') : t('没有匹配的节点')
  const emptyDescription =
    nodes.length === 0
      ? t('点击下方「管理节点」添加分享链接或订阅。')
      : enabledNodes.length === 0
        ? t('有 {n} 个节点已停用，请先在「管理节点」中启用。', { n: disabledCount })
        : t('试试其他关键词，或关闭收藏筛选。')

  return (
    <Modal
      title={t('选择节点')}
      subtitle={
        isConnected
          ? t('切换出口节点，延迟由本机核心实时测量')
          : t('未连接时也可先选好节点，下次连接将使用该出口')
      }
      onClose={handleClose}
      size="md"
      footer={
        <button
          type="button"
          className="text-link"
          onClick={() => {
            handleClose()
            onManage()
          }}
        >
          {t('管理节点')} <Icon name="arrow-up-right" size={15} />
        </button>
      }
    >
      <div className="picker-toolbar">
        <div className="search picker-search">
          <Icon name="search" size={16} />
          <input
            autoFocus
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('搜索节点、地区或协议')}
            aria-label={t('搜索节点')}
          />
        </div>
        <button
          type="button"
          className={cn('icon-btn', onlyFav && 'is-on')}
          onClick={() => setOnlyFav((value) => !value)}
          aria-pressed={onlyFav}
          aria-label={t('只看收藏')}
          title={t('只看收藏')}
        >
          <Icon name="star" size={17} />
        </button>
      </div>
      <div className="picker-list" role="listbox" onKeyDown={moveOption} aria-label={t('节点列表')} aria-busy={busy === 'node' || undefined}>
        <VisibleRows items={list} height={56}>{(node, position) => {
          const label = nodeLabels[node.id]
          const active = node.name === currentNodeName
          const value = resolveLatency({ name: node.name, proxies, nodes, delays })
          const testingNode = testing.has(node.name)
          return (
            <div key={node.id} className={cn('picker-row', active && 'active')} role="option" aria-posinset={position+1} aria-setsize={list.length} aria-selected={active}>
              <button
                type="button"
                className="picker-main"
                disabled={!!busy || testingAll}
                onClick={() => void choose(node.name)}
              >
                <RegionFlag code={label?.code || 'UNKNOWN'} />
                <span className="picker-text">
                  <strong title={node.displayName ?? node.name}>{node.displayName ?? node.name}</strong>
                  {label && <small title={label.detail}>{label.conflict && '⚠ '}{label.detail}</small>}
                </span>
                {active && <Icon name="check" size={16} />}
                <small
                  className={cn(
                    'ping',
                    testingNode && 'is-testing',
                    !testingNode && value === null && 'is-idle',
                    !testingNode && value !== null && value <= 0 && 'is-bad',
                    !testingNode && value !== null && value > 110 && 'amber',
                  )}
                >
                  {latencyText(value, { testing: testingNode, failure: node.delayFailure, placeholder: t('未测速') })}
                </small>
              </button>
              <button
                type="button"
                className={cn('star-btn', prefs.favorites.includes(node.name) && 'is-on')}
                onClick={() => toggleFavorite(node.name)}
                aria-label={prefs.favorites.includes(node.name) ? t('取消收藏') : t('收藏节点')}
                aria-pressed={prefs.favorites.includes(node.name)}
                title={prefs.favorites.includes(node.name) ? t('取消收藏') : t('收藏节点')}
              >
                <Icon name="star" size={16} />
              </button>
            </div>
          )
        }}</VisibleRows>
        {list.length === 0 && (
          <div className="empty-state compact">
            <Icon name={nodes.length === 0 || enabledNodes.length === 0 ? 'globe' : 'search'} size={24} />
            <p>{emptyTitle}</p>
            <span>{emptyDescription}</span>
          </div>
        )}
      </div>
    </Modal>
  )
}
