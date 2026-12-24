import { VisibleRows } from '../components/VisibleRows'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../art'
import { api } from '../lib/api'
import type { RouteGroupView, RouteGroupsResponse, RulesetStatus } from '../lib/types'
import { usePbox } from '../lib/usePbox'
import { useI18n } from '../i18n'
import { EmptyBlock, PageHeader } from '../components/Page'
import { Segmented } from '../components/controls'
import { GroupCard } from '../components/routing/GroupCard'
import { GroupEditor } from '../components/routing/GroupEditor'
import { RulesetsTab } from '../components/routing/RulesetsTab'
import { CustomRulesTab } from '../components/routing/CustomRulesTab'
import { ConfirmDialog } from '../components/routing/ConfirmDialog'
import {
  boundNodeNames,
  categoryOf,
  fmtDateTime,
  groupSearchText,
  rulesetUsage,
  type RulesTab,
} from '../components/routing/shared'
import '../styles/pages-rules.css'
import '../styles/i18n-rules-tabs.css'

type GroupFilter = 'all' | 'enabled' | 'disabled' | 'proxy' | 'direct' | 'block'

const FILTERS: { value: GroupFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'enabled', label: '已启用' },
  { value: 'disabled', label: '已停用' },
  { value: 'proxy', label: '代理' },
  { value: 'direct', label: '直连' },
  { value: 'block', label: '拦截' },
]

const TABS: { key: RulesTab; label: string; icon: string; id: string; panel: string }[] = [
  { key: 'groups', label: '分流分组', icon: 'layers', id: 'pb-rules-tab-groups', panel: 'pb-rules-groups-panel' },
  { key: 'rulesets', label: '规则集更新', icon: 'download', id: 'pb-rules-tab-rulesets', panel: 'pb-rulesets-panel' },
  { key: 'custom', label: '自定义规则', icon: 'circle-plus', id: 'pb-rules-tab-custom', panel: 'pb-custom-panel' },
]

function readTabFromHash(): RulesTab {
  try {
    const query = window.location.hash.split('?')[1] || ''
    const t = new URLSearchParams(query).get('tab')
    if (t === 'rulesets' || t === 'custom' || t === 'groups') return t
  } catch {
    /* ignore malformed hashes */
  }
  return 'groups'
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export function RulesPage() {
  const { status, busy, nodes, notify, setMode, isConnected, currentNodeName, currentNode } = usePbox()
  const { t, isEn } = useI18n('rules-tabs')

  /* ── data ────────────────────────────────────────────────────────────── */
  const [data, setData] = useState<RouteGroupsResponse | null>(null)
  const [groupsLoading, setGroupsLoading] = useState(true)
  const [groupsError, setGroupsError] = useState('')
  const [ruleset, setRuleset] = useState<RulesetStatus | null>(null)
  const [rulesetsLoading, setRulesetsLoading] = useState(true)
  const [rulesetsError, setRulesetsError] = useState('')
  const [pollError, setPollError] = useState('')
  const [pollKey, setPollKey] = useState(0)
  const [refreshing, setRefreshing] = useState(false)

  /* ── navigation ──────────────────────────────────────────────────────── */
  const [tab, setTab] = useState<RulesTab>(() => readTabFromHash())
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<GroupFilter>('all')

  /* ── action state ────────────────────────────────────────────────────── */
  const [groupPending, setGroupPending] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<RouteGroupView | null>(null)
  const [deleteError, setDeleteError] = useState('')
  const [resetOpen, setResetOpen] = useState(false)
  const [resetError, setResetError] = useState('')
  const [editor, setEditor] = useState<{ mode: 'create' } | { mode: 'edit'; group: RouteGroupView } | null>(null)
  const [highlightId, setHighlightId] = useState<string | null>(null)
  const [rulesetAction, setRulesetAction] = useState<'all' | string | null>(null)
  const [lastActionTag, setLastActionTag] = useState<string | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [dragOverId, setDragOverId] = useState<string | null>(null)

  const dragSourceRef = useRef<string | null>(null)
  const dragJustEndedRef = useRef(false)

  const groups = data?.groups || []
  const customRules = data?.customRules || []
  const enabledGroups = useMemo(() => groups.filter((g) => g.enabled), [groups])
  const modeValue = status?.mode === 'global' || status?.mode === 'direct' ? status.mode : 'rule'

  /* ── URL tab sync ────────────────────────────────────────────────────── */
  useEffect(() => {
    const base = '#/rules'
    const next = tab === 'groups' ? base : `${base}?tab=${tab}`
    if (window.location.hash !== next) {
      try {
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${next}`)
      } catch {
        /* history may be unavailable in some webviews */
      }
    }
  }, [tab])

  /* ── loaders ─────────────────────────────────────────────────────────── */
  const loadGroups = useCallback(
    async (opts: { quiet?: boolean; silentError?: boolean } = {}) => {
      const quiet = !!opts.quiet
      if (!quiet) {
        setGroupsLoading(true)
        setGroupsError('')
      }
      try {
        const res = await api.routeGroups()
        setData(res)
        setGroupsError('')
      } catch (err) {
        const msg = errMsg(err)
        setGroupsError(msg)
        if (quiet && !opts.silentError) notify('error', t('刷新分流分组失败'), t(msg))
      } finally {
        if (!quiet) setGroupsLoading(false)
      }
    },
    [notify, t],
  )

  const loadRulesets = useCallback(
    async (opts: { quiet?: boolean } = {}) => {
      const quiet = !!opts.quiet
      if (!quiet) {
        setRulesetsLoading(true)
        setRulesetsError('')
      }
      try {
        const s = await api.rulesets()
        setRuleset(s)
        setRulesetsError('')
        setPollError('')
        if (s.updating) setPollKey((k) => k + 1)
      } catch (err) {
        const msg = errMsg(err)
        setRulesetsError(msg)
        if (quiet) notify('error', t('刷新规则集状态失败'), t(msg))
      } finally {
        if (!quiet) setRulesetsLoading(false)
      }
    },
    [notify, t],
  )

  useEffect(() => {
    void loadGroups()
    void loadRulesets()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* ── polling while a ruleset update is running ───────────────────────── */
  const announceRulesetDone = useCallback(
    (s: RulesetStatus) => {
      const failed = s.lastResult?.failed?.length ?? 0
      if (failed > 0) {
        notify(
          'info',
          t('规则集更新完成，部分失败'),
          t('{n} 个规则集更新失败，可在结果摘要中重试', { n: failed }),
        )
      } else if (s.lastResult) {
        notify(
          'success',
          t('规则集更新完成'),
          t('本次 {ok}/{total} 成功', { ok: s.lastResult.success, total: s.lastResult.total }),
        )
      }
      // Rule-set contents might have changed what groups reference; refresh quietly.
      void loadGroups({ quiet: true, silentError: true })
    },
    [notify, loadGroups, t],
  )
  const announceRef = useRef(announceRulesetDone)
  announceRef.current = announceRulesetDone

  const updatingRuleset = !!ruleset?.updating
  useEffect(() => {
    if (!updatingRuleset) return
    let cancelled = false
    let timer: number | null = null
    let failures = 0
    setPollError('')
    const tick = async () => {
      try {
        const s = await api.rulesets()
        if (cancelled) return
        failures = 0
        setPollError('')
        setRuleset(s)
        setRulesetsError('')
        if (!s.updating) {
          announceRef.current(s)
          return
        }
      } catch (err) {
        if (cancelled) return
        failures += 1
        if (failures >= 4) {
          setPollError(errMsg(err))
          return
        }
      }
      if (!cancelled) timer = window.setTimeout(tick, 800)
    }
    timer = window.setTimeout(tick, 800)
    return () => {
      cancelled = true
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [updatingRuleset, pollKey])

  /* ── refresh / mode ──────────────────────────────────────────────────── */
  const refreshAll = async () => {
    if (refreshing || groupPending) return
    setRefreshing(true)
    try {
      await Promise.allSettled([loadGroups({ quiet: true }), loadRulesets({ quiet: true })])
    } finally {
      setRefreshing(false)
    }
  }

  const changeMode = (next: string) => {
    if (busy || next === modeValue) return
    void setMode(next)
  }

  const retryPoll = () => {
    setPollError('')
    if (ruleset?.updating) {
      setPollKey((k) => k + 1)
    } else {
      void loadRulesets({ quiet: true })
    }
  }

  /* ── ruleset updates ─────────────────────────────────────────────────── */
  const startUpdateAll = async () => {
    if (!ruleset || ruleset.updating || rulesetAction) return
    setRulesetAction('all')
    setLastActionTag(null)
    try {
      const s = await api.updateAllRulesets()
      setRuleset(s)
      setRulesetsError('')
      setPollError('')
      if (!s.updating) announceRef.current(s)
    } catch (err) {
      const msg = errMsg(err)
      notify('error', t('启动规则集更新失败'), t(msg))
    } finally {
      setRulesetAction(null)
    }
  }

  const startUpdateOne = async (tag: string) => {
    if (!ruleset || ruleset.updating || rulesetAction) return
    setRulesetAction(tag)
    setLastActionTag(tag)
    try {
      const s = await api.updateRuleset(tag)
      setRuleset(s)
      setRulesetsError('')
      setPollError('')
      if (!s.updating) announceRef.current(s)
    } catch (err) {
      const msg = errMsg(err)
      notify('error', t('启动规则集更新失败'), t(msg))
      // A 404 (missing tag) means our list is stale; quietly re-sync.
      void loadRulesets({ quiet: true })
    } finally {
      setRulesetAction(null)
    }
  }

  /* ── group mutations ─────────────────────────────────────────────────── */
  const workingId = (() => {
    if (!groupPending) return null
    const idx = groupPending.indexOf(':')
    return idx >= 0 ? groupPending.slice(idx + 1) : null
  })()

  const toggleGroup = async (group: RouteGroupView) => {
    if (groupPending) return
    setGroupPending(`toggle:${group.id}`)
    try {
      const res = await api.updateRouteGroup(group.id, { enabled: !group.enabled })
      setData(res)
      notify(
        'success',
        group.enabled ? t('分组已停用') : t('分组已启用'),
        group.enabled
          ? t('「{name}」不再参与匹配', { name: t(group.name) })
          : t('「{name}」已参与匹配', { name: t(group.name) }),
      )
    } catch (err) {
      notify('error', t('更新分组状态失败'), t(errMsg(err)))
      void loadGroups({ quiet: true, silentError: true })
    } finally {
      setGroupPending(null)
    }
  }

  const commitOrder = async (nextGroups: RouteGroupView[], previous: RouteGroupView[], pendingKey: string) => {
    setGroupPending(pendingKey)
    try {
      const res = await api.reorderRouteGroups(nextGroups.map((g) => g.id))
      setData(res)
    } catch (err) {
      setData((prev) => (prev ? { ...prev, groups: previous } : prev))
      notify('error', t('调整分组顺序失败'), t(errMsg(err)))
      void loadGroups({ quiet: true, silentError: true })
    } finally {
      setGroupPending(null)
    }
  }

  const moveGroup = (group: RouteGroupView, direction: -1 | 1) => {
    if (groupPending || !data) return
    const all = data.groups
    const vi = filteredGroups.findIndex((g) => g.id === group.id)
    const neighbor = filteredGroups[vi + direction]
    if (!neighbor) return
    const from = all.findIndex((g) => g.id === group.id)
    const to = all.findIndex((g) => g.id === neighbor.id)
    if (from < 0 || to < 0) return
    const next = [...all]
    ;[next[from], next[to]] = [next[to], next[from]]
    setData({ ...data, groups: next })
    void commitOrder(next, all, `move:${group.id}`)
  }

  const handleDragStart = (id: string) => {
    if (groupPending) return
    dragSourceRef.current = id
    dragJustEndedRef.current = false
    setDragId(id)
    setDragOverId(null)
  }

  const handleDragEnd = () => {
    dragSourceRef.current = null
    setDragId(null)
    setDragOverId(null)
    dragJustEndedRef.current = true
    window.setTimeout(() => {
      dragJustEndedRef.current = false
    }, 160)
  }

  const handleDragOverCard = (id: string) => {
    if (dragSourceRef.current && dragSourceRef.current !== id && dragOverId !== id) setDragOverId(id)
  }

  const handleDropCard = (targetId: string) => {
    const source = dragSourceRef.current
    dragSourceRef.current = null
    setDragId(null)
    setDragOverId(null)
    dragJustEndedRef.current = true
    window.setTimeout(() => {
      dragJustEndedRef.current = false
    }, 160)
    if (!source || source === targetId || groupPending || !data) return
    const all = data.groups
    const from = all.findIndex((g) => g.id === source)
    const to = all.findIndex((g) => g.id === targetId)
    if (from < 0 || to < 0) return
    const next = [...all]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    setData({ ...data, groups: next })
    void commitOrder(next, all, `move:${source}`)
  }

  const openEdit = (group: RouteGroupView) => {
    if (groupPending || dragJustEndedRef.current) return
    setEditor({ mode: 'edit', group })
  }

  const openCreate = () => {
    if (groupPending) return
    setEditor({ mode: 'create' })
  }

  const openDelete = (group: RouteGroupView) => {
    if (groupPending) return
    setDeleteError('')
    setDeleteTarget(group)
  }

  const confirmDelete = async () => {
    if (!deleteTarget || groupPending) return
    const target = deleteTarget
    setGroupPending(`delete:${target.id}`)
    setDeleteError('')
    try {
      const res = await api.deleteRouteGroup(target.id)
      setData(res)
      setDeleteTarget(null)
      if (highlightId === target.id) setHighlightId(null)
      notify('success', t('分组已删除'), t('「{name}」已从分流列表移除', { name: t(target.name) }))
    } catch (err) {
      const msg = errMsg(err)
      setDeleteError(msg)
      notify('error', t('删除分组失败'), t(msg))
    } finally {
      setGroupPending(null)
    }
  }

  const openReset = () => {
    if (groupPending) return
    setResetError('')
    setResetOpen(true)
  }

  const confirmReset = async () => {
    if (groupPending) return
    setGroupPending('reset')
    setResetError('')
    try {
      const res = await api.resetRouteGroups()
      setData(res)
      setResetOpen(false)
      setTab('groups')
      setSearch('')
      setFilter('all')
      setHighlightId(null)
      notify('success', t('已恢复默认分组'), t('内置分流分组与顺序已重新载入'))
    } catch (err) {
      const msg = errMsg(err)
      setResetError(msg)
      notify('error', t('恢复默认分组失败'), t(msg))
    } finally {
      setGroupPending(null)
    }
  }

  const handleEditorSaved = (res: RouteGroupsResponse, info: { name: string; created: boolean }) => {
    const priorIds = new Set((data?.groups || []).map((g) => g.id))
    const editingId = editor && editor.mode === 'edit' ? editor.group.id : null
    setData(res)
    setEditor(null)
    setTab('groups')
    setSearch('')
    setFilter('all')
    let target: RouteGroupView | undefined
    if (info.created) {
      target = res.groups.find((g) => !priorIds.has(g.id)) || [...res.groups].reverse().find((g) => g.name === info.name)
    } else {
      target = res.groups.find((g) => g.id === editingId) || res.groups.find((g) => g.name === info.name)
    }
    if (target) setHighlightId(target.id)
  }

  /* ── derived lists & counts ──────────────────────────────────────────── */
  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase()
    return groups.filter((g) => {
      if (q && !groupSearchText(g).includes(q)) return false
      if (filter === 'enabled') return g.enabled
      if (filter === 'disabled') return !g.enabled
      if (filter === 'proxy' || filter === 'direct' || filter === 'block') return categoryOf(g) === filter
      return true
    })
  }, [groups, search, filter])

  const filterCounts = useMemo(() => {
    const counts: Record<GroupFilter, number> = { all: groups.length, enabled: 0, disabled: 0, proxy: 0, direct: 0, block: 0 }
    for (const g of groups) {
      if (g.enabled) counts.enabled += 1
      else counts.disabled += 1
      counts[categoryOf(g)] += 1
    }
    return counts
  }, [groups])

  const enabledCount = enabledGroups.length
  const boundNodeCount = useMemo(() => {
    const names = new Set<string>()
    for (const g of enabledGroups) {
      if (categoryOf(g) !== 'proxy') continue
      for (const n of boundNodeNames(g)) names.add(n)
    }
    return names.size
  }, [enabledGroups])
  const referencedRulesetCount = useMemo(() => {
    const tags = new Set<string>()
    for (const g of enabledGroups) for (const s of g.srs || []) tags.add(s)
    return tags.size
  }, [enabledGroups])
  const enabledCustomCount = customRules.filter((r) => r.enabled).length
  const usage = useMemo(() => rulesetUsage(groups), [groups])

  const modeNote =
    modeValue === 'rule'
      ? t('按「自定义规则 → 分组顺序 → 主代理」依次匹配，命中即停，未命中走主代理。')
      : modeValue === 'global'
        ? t('全局模式：所有流量都经当前节点发出，下方分组规则不会生效。')
        : t('直连模式：不经过代理节点，分组规则与节点绑定不会生效。')
  const modeShort = modeValue === 'rule' ? t('规则') : modeValue === 'global' ? t('全局') : t('直连')

  const lastUpdateValue = ruleset?.lastUpdate || ruleset?.lastResult?.at || null

  /* ── highlight + scroll to the freshly saved card ────────────────────── */
  useEffect(() => {
    if (!highlightId) return
    const scrollTimer = window.setTimeout(() => {
      const cards = Array.from(document.querySelectorAll<HTMLElement>('.pb-rg-card'))
      const card = cards.find((el) => el.dataset.groupId === highlightId)
      if (card) {
        const reduce = document.body.classList.contains('still')
        card.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
      }
    }, 70)
    const clearTimer = window.setTimeout(() => setHighlightId(null), 3200)
    return () => {
      window.clearTimeout(scrollTimer)
      window.clearTimeout(clearTimer)
    }
  }, [highlightId, tab, search, filter])

  /* ── interactions from the ruleset tab ───────────────────────────────── */
  const viewGroupsUsing = (tag: string) => {
    setTab('groups')
    setSearch(tag)
    setFilter('all')
    window.requestAnimationFrame(() => {
      try {
        document.querySelector('.pb-submain')?.scrollTo?.({ top: 0 })
      } catch {
        /* ignore */
      }
      window.scrollTo(0, 0)
    })
  }

  const reloadRulesetsForEditor = useCallback(() => {
    void loadRulesets({ quiet: true })
  }, [loadRulesets])

  const busyHeader = refreshing || groupPending !== null
  const deleteBusy = !!deleteTarget && groupPending === `delete:${deleteTarget.id}`
  const resetBusy = groupPending === 'reset'

  /* ── render helpers ──────────────────────────────────────────────────── */
  const renderGroupsSkeleton = () => (
    <div className="pb-rg-skelwrap" role="status" aria-live="polite">
      <span className="sr-only">{t('正在读取分流分组…')}</span>
      <div className="pb-rg-skel-toolbar" aria-hidden="true">
        <span className="pb-rg-skel pb-rg-skel-search" />
        <span className="pb-rg-skel pb-rg-skel-chip" />
        <span className="pb-rg-skel pb-rg-skel-chip" />
        <span className="pb-rg-skel pb-rg-skel-chip" />
      </div>
      {[0, 1, 2].map((i) => (
        <div key={i} className="pb-rg-skel pb-rg-skel-card" aria-hidden="true">
          <span className="pb-rg-skel-num" />
          <span className="pb-rg-skel-icon" />
          <div className="pb-rg-skel-lines">
            <span />
            <span />
            <span />
          </div>
        </div>
      ))}
      <div className="pb-rg-skelhint" aria-hidden="true">
        <span className="pb-rules-spin" /> {t('正在同步分组、节点绑定与规则集…')}
      </div>
    </div>
  )

  const renderGroupsError = () => (
    <div className="pb-rules-errorblock pb-card" role="alert">
      <span className="pb-rules-erroricon" aria-hidden="true">
        <Icon name="circle-alert" size={24} />
      </span>
      <strong>{t('读取分流分组失败')}</strong>
      <p>{t(groupsError || '分流分组接口暂时没有返回数据，请稍后重试。')}</p>
      <button id="pb-rules-groups-retry" type="button" className="pb-btn pb-btn-primary no-drag" onClick={() => void loadGroups()}>
        <Icon name="refresh-cw" size={15} /> {t('重试')}
      </button>
    </div>
  )

  const renderGroupsPanel = () => (
    <div
      id="pb-rules-groups-panel"
      className="pb-rules-groups-panel"
      role="tabpanel"
      aria-labelledby="pb-rules-tab-groups"
    >
      {!data ? (
        groupsLoading ? renderGroupsSkeleton() : renderGroupsError()
      ) : (
        <>
          <div className="pb-rg-toolbar">
            <div className="pb-rules-search">
              <Icon name="search" size={15} />
              <input
                id="pb-rules-search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t('搜索分组、节点或规则集…')}
                aria-label={t('搜索分流分组')}
                autoComplete="off"
                spellCheck={false}
              />
              {search && (
                <button type="button" aria-label={t('清空分组搜索')} title={t('清空搜索')} onClick={() => setSearch('')}>
                  <Icon name="x" size={13} />
                </button>
              )}
            </div>
            <div className="pb-rg-filters" role="group" aria-label={t('筛选分流分组')}>
              {FILTERS.map((f) => (
                <button
                  key={f.value}
                  type="button"
                  className={`pb-rg-filter${filter === f.value ? ' is-active' : ''}`}
                  data-filter={f.value}
                  aria-pressed={filter === f.value}
                  onClick={() => setFilter(f.value)}
                >
                  {t(f.label)}
                  <span aria-hidden="true">{filterCounts[f.value]}</span>
                </button>
              ))}
            </div>
            <span className="pb-rg-toolbarmeta" aria-live="polite">
              {t('显示')} <b>{filteredGroups.length}</b> / {groups.length} {t('个分组', { n: groups.length })}
            </span>
          </div>

          {groupsError && (
            <div className="pb-rules-inlineerror" role="alert">
              <Icon name="circle-alert" size={15} />
              <span>{t('刷新分流分组失败：{err}', { err: t(groupsError) })}</span>
              <button type="button" className="pb-btn pb-btn-ghost" onClick={() => void loadGroups({ quiet: true })}>
                {t('重试')}
              </button>
            </div>
          )}

          {groups.length === 0 ? (
            <div className="pb-rg-emptywrap pb-card">
              <EmptyBlock
                icon="route"
                title={t('还没有分流分组')}
                description={t('分流分组决定不同流量走哪个节点、是否直连或拦截。可以新建一个分组，或者恢复内置预设重新开始。')}
                action={
                  <div className="pb-rg-emptyactions">
                    <button
                      id="pb-rules-empty-add"
                      type="button"
                      className="pb-btn pb-btn-primary no-drag"
                      onClick={openCreate}
                      disabled={!!groupPending}
                    >
                      <Icon name="plus" size={15} /> {t('新增分组')}
                    </button>
                    <button
                      type="button"
                      className="pb-btn pb-btn-ghost no-drag"
                      onClick={openReset}
                      disabled={!!groupPending}
                    >
                      <Icon name="rotate-ccw" size={15} /> {t('恢复默认')}
                    </button>
                  </div>
                }
              />
            </div>
          ) : filteredGroups.length === 0 ? (
            <div className="pb-rg-emptywrap pb-card">
              <EmptyBlock
                icon="search"
                title={t('没有匹配的分组')}
                description={
                  search
                    ? t('没有名称、节点或规则集包含「{query}」的分组，换个关键词，或者清除筛选条件。', { query: search })
                    : t('当前筛选条件下没有分组，试试切换到「全部」。')
                }
                action={
                  <button
                    id="pb-rules-clear-filters"
                    type="button"
                    className="pb-btn pb-btn-ghost no-drag"
                    onClick={() => {
                      setSearch('')
                      setFilter('all')
                    }}
                  >
                    <Icon name="x" size={14} /> {t('清除筛选')}
                  </button>
                }
              />
            </div>
          ) : (
            <div className="pb-rg-list" aria-live="off">
              <VisibleRows items={filteredGroups} height={128} batch={6} keep={g => g.id === highlightId || g.id === dragId}>{(group, index) => (
                <GroupCard
                  key={group.id}
                  group={group}
                  index={index}
                  total={filteredGroups.length}
                  nodes={nodes}
                  locked={groupPending !== null}
                  working={workingId === group.id}
                  highlighted={highlightId === group.id}
                  dragging={dragId === group.id}
                  dragOver={dragOverId === group.id}
                  onEdit={() => openEdit(group)}
                  onDelete={() => openDelete(group)}
                  onToggle={() => void toggleGroup(group)}
                  onMove={(direction) => moveGroup(group, direction)}
                  onDragStart={() => handleDragStart(group.id)}
                  onDragEnd={handleDragEnd}
                  onDragOverCard={() => handleDragOverCard(group.id)}
                  onDropCard={() => handleDropCard(group.id)}
                />
              )}</VisibleRows>
            </div>
          )}

          <div className="pb-rg-listfoot">
            <span>
              <Icon name="info" size={13} /> {t('分组按列表从上到下依次匹配；拖拽左侧手柄或使用 ↑ ↓ 按钮调整顺序。连接中修改会自动重载核心。')}
            </span>
            <span className="pb-rg-listfoot-count">
              {t('{on} 个启用 · {off} 个停用', { on: enabledCount, off: groups.length - enabledCount })}
            </span>
          </div>
        </>
      )}
    </div>
  )

  return (
    <div id="pb-rules-page" className="pb-page pb-page-rules">
      <PageHeader
        eyebrow="ROUTING"
        icon="route"
        title={t('分流规则')}
        description={t('先匹配自定义规则，再按分组顺序匹配，最后使用主代理默认出口。连接中修改会自动重载核心；分组可绑定节点并组合故障转移、自动测速与负载均衡。')}
        actions={
          <>
            <button
              id="pb-rules-reset-groups"
              type="button"
              className="pb-btn pb-btn-ghost pb-rules-resetbtn no-drag"
              onClick={openReset}
              title={t('恢复默认分流分组')}
              disabled={!data || groupsLoading || groupPending !== null}
            >
              <Icon name="rotate-ccw" size={15} /> {t('恢复默认')}
            </button>
            <button
              id="pb-rules-refresh"
              type="button"
              className="pb-btn pb-btn-ghost no-drag"
              onClick={() => void refreshAll()}
              title={t('刷新分组与规则集状态')}
              disabled={refreshing || (groupsLoading && !data) || (rulesetsLoading && !ruleset) || groupPending !== null}
            >
              {refreshing || (groupsLoading && !data) ? (
                <span className="pb-rules-spin" aria-hidden="true" />
              ) : (
                <Icon name="refresh-cw" size={15} />
              )}
              {t('刷新')}
            </button>
            <button
              id="pb-rules-add-group"
              type="button"
              className="pb-btn pb-btn-primary no-drag"
              onClick={openCreate}
              disabled={groupPending !== null}
            >
              <Icon name="plus" size={15} /> {t('新增分组')}
            </button>
          </>
        }
      />

      {/* ── orchestration hero ─────────────────────────────────────────── */}
      <section className="pb-rules-hero" aria-label={t('分流编排概览')}>
        <div className="pb-rh-head">
          <div className="pb-rh-modeblock">
            <span className="pb-rh-kicker">
              <Icon name="shuffle" size={13} /> {t('匹配模式')}
            </span>
            <Segmented
              options={[
                { value: 'rule', label: t('规则') },
                { value: 'global', label: t('全局') },
                { value: 'direct', label: t('直连') },
              ]}
              value={modeValue}
              onChange={(v) => changeMode(v)}
              ariaLabel={t('代理模式')}
              disabled={!!busy}
            />
            <p className="pb-rh-modenote">{modeNote}</p>
          </div>
          <div className="pb-rh-status">
            <div className="pb-rh-connrow">
              <span className={`pb-rh-conn${isConnected ? ' is-on' : ' is-off'}`}>
                <i aria-hidden="true" />
                {isConnected ? t('已连接') : t('未连接')}
              </span>
              <span className="pb-rh-conntext">
                {isConnected ? t('保存后自动重载核心') : t('修改会先保存，连接后生效')}
              </span>
            </div>
            <div className="pb-rh-rulesetline">
              <Icon name="download" size={13} />
              <span>
                {t('规则集：')}
                {ruleset
                  ? lastUpdateValue
                    ? t('{time} 更新', { time: fmtDateTime(lastUpdateValue) })
                    : t('尚未更新')
                  : rulesetsError
                    ? t('状态不可用')
                    : t('读取中…')}
              </span>
              {ruleset && (
                <>
                  <span className="pb-rh-sep" aria-hidden="true">
                    ·
                  </span>
                  <span>
                    {ruleset.settings.autoUpdateDays > 0
                      ? t('自动更新 每 {n} 天', { n: ruleset.settings.autoUpdateDays })
                      : t('自动更新已关闭')}
                  </span>
                  {ruleset.updating && (
                    <span className="pb-rh-updating">
                      <span className="pb-rules-spin" aria-hidden="true" /> {t('更新中')}
                    </span>
                  )}
                </>
              )}
            </div>
          </div>
        </div>

        <div className={`pb-rh-flow${modeValue !== 'rule' ? ' is-paused' : ''}`} aria-label={t('匹配流程')}>
          <button
            type="button"
            className="pb-rh-step pb-rh-step-custom"
            onClick={() => setTab('custom')}
            title={t('查看自定义规则')}
          >
            <span className="pb-rh-stepicon" aria-hidden="true">
              <Icon name="list-filter" size={15} />
            </span>
            <span className="pb-rh-steptext">
              <small>{t('先匹配')}</small>
              <strong>{t('自定义规则')}</strong>
            </span>
            <span className="pb-rh-steptally" aria-label={t('{on} 条启用，共 {total} 条', { on: enabledCustomCount, total: customRules.length })}>
              {enabledCustomCount}
              <em>/{customRules.length}</em>
            </span>
          </button>

          <span className="pb-rh-arrow" aria-hidden="true">
            <Icon name="chevron-right" size={16} />
          </span>

          <div className="pb-rh-step pb-rh-step-groups">
            <span className="pb-rh-stepicon" aria-hidden="true">
              <Icon name="layers" size={15} />
            </span>
            <span className="pb-rh-steptext">
              <small>{t('按顺序匹配')}</small>
              <strong>{t('分流分组')}</strong>
            </span>
            <span className="pb-rh-pills">
              {enabledGroups.length === 0 && (
                <span className="pb-rh-pill is-empty">{groups.length === 0 ? t('暂无分组') : t('暂无启用分组')}</span>
              )}
              {enabledGroups.slice(0, 3).map((g) => (
                <span key={g.id} className="pb-rh-pill" title={t('{name} · 已启用', { name: t(g.name) })}>
                  {t(g.name)}
                </span>
              ))}
              {enabledGroups.length > 3 && (
                <span className="pb-rh-pill is-more" title={enabledGroups.slice(3).map((g) => t(g.name)).join(isEn ? ', ' : '、')}>
                  +{enabledGroups.length - 3}
                </span>
              )}
            </span>
          </div>

          <span className="pb-rh-arrow" aria-hidden="true">
            <Icon name="chevron-right" size={16} />
          </span>

          <div className="pb-rh-step pb-rh-step-default">
            <span className="pb-rh-stepicon" aria-hidden="true">
              <Icon name="arrow-up-right" size={15} />
            </span>
            <span className="pb-rh-steptext">
              <small>{t('未命中时')}</small>
              <strong>{t('主代理')}</strong>
            </span>
            <span className="pb-rh-defaultnode" title={(currentNode?.displayName ?? currentNodeName) || t('尚未选择节点')}>
              {(currentNode?.displayName ?? currentNodeName) || t('未选择节点')}
            </span>
          </div>
        </div>

        {modeValue !== 'rule' && (
          <p className="pb-rh-pausednote">
            <Icon name="info" size={13} /> {t('当前为 {mode} 模式，以上分组规则不会生效；切回「规则」模式后按此流程匹配。', { mode: modeShort })}
          </p>
        )}

        <div className="pb-rh-meta">
          <div className="pb-rh-counts">
            <span>
              <b>{enabledCount}</b> {t('个分组启用', { n: enabledCount })}
            </span>
            <i aria-hidden="true" />
            <span>
              {t('绑定')} <b>{boundNodeCount}</b> {t('个节点', { n: boundNodeCount })}
            </span>
            <i aria-hidden="true" />
            <span>
              {t('引用')} <b>{referencedRulesetCount}</b> {t('个规则集', { n: referencedRulesetCount })}
            </span>
            <i aria-hidden="true" />
            <span>
              {isEn ? (
                <>
                  <b>{customRules.length}</b> {t('条自定义规则', { n: customRules.length })}
                </>
              ) : (
                <>
                  {t('自定义规则')} <b>{customRules.length}</b> 条
                </>
              )}
            </span>
          </div>
          <div className="pb-rh-metaright">
            <Icon name="clock-3" size={13} />
            {ruleset
              ? ruleset.settings.autoUpdateDays > 0
                ? ruleset.nextUpdateAt
                  ? t('下次自动检查 {time}', { time: fmtDateTime(ruleset.nextUpdateAt) })
                  : t('自动更新已开启 · 等待排期')
                : t('自动更新已关闭 · 仅手动更新')
              : rulesetsError
                ? t('规则集状态暂不可用')
                : t('正在读取规则集状态…')}
          </div>
        </div>
      </section>

      {/* ── tabs ───────────────────────────────────────────────────────── */}
      <div className="pb-rules-tabs" role="tablist" aria-label={t('分流规则视图')}>
        {TABS.map((tabDef, index) => {
          const active = tab === tabDef.key
          const count =
            tabDef.key === 'groups'
              ? data
                ? groups.length
                : '…'
              : tabDef.key === 'rulesets'
                ? ruleset
                  ? ruleset.total
                  : rulesetsError
                    ? '!'
                    : '…'
                : data
                  ? customRules.length
                  : '…'
          return (
            <button
              key={tabDef.key}
              id={tabDef.id}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={tabDef.panel}
              tabIndex={active ? 0 : -1}
              className={`pb-rules-tab${active ? ' is-active' : ''}`}
              onClick={() => setTab(tabDef.key)}
              onKeyDown={(event) => {
                let nextIndex = -1
                if (event.key === 'ArrowRight') nextIndex = (index + 1) % TABS.length
                else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + TABS.length) % TABS.length
                else if (event.key === 'Home') nextIndex = 0
                else if (event.key === 'End') nextIndex = TABS.length - 1
                if (nextIndex >= 0) {
                  event.preventDefault()
                  const next = TABS[nextIndex]
                  setTab(next.key)
                  window.requestAnimationFrame(() => document.getElementById(next.id)?.focus())
                }
              }}
            >
              <Icon name={tabDef.icon} size={16} />
              <span className="pb-rules-tab-label">{t(tabDef.label)}</span>
              <span className="pb-rules-tabcount" aria-hidden="true">
                {count}
              </span>
              {tabDef.key === 'rulesets' && ruleset?.updating && <i className="pb-rules-tablive" aria-hidden="true" />}
            </button>
          )
        })}
        <span className="pb-rules-tabhint" aria-hidden="true">
          <Icon name="shield-check" size={13} /> {t('规则按顺序命中，首个匹配生效')}
        </span>
      </div>

      {/* ── panels ─────────────────────────────────────────────────────── */}
      {tab === 'groups' && renderGroupsPanel()}

      {tab === 'rulesets' && (
        <RulesetsTab
          status={ruleset}
          loading={rulesetsLoading || refreshing}
          error={rulesetsError}
          pollError={pollError}
          busyAction={rulesetAction}
          lastActionTag={lastActionTag}
          usage={usage}
          onReload={() => void loadRulesets({ quiet: !!ruleset })}
          onRetryPoll={retryPoll}
          onUpdateAll={() => void startUpdateAll()}
          onUpdateOne={(tag) => void startUpdateOne(tag)}
          onStatusChange={(s) => setRuleset(s)}
          onViewGroups={viewGroupsUsing}
        />
      )}

      {tab === 'custom' &&
        (data ? (
          <CustomRulesTab
            data={data}
            groups={groups}
            nodes={nodes}
            onDataChange={(res) => setData(res)}
            onResync={() => void loadGroups({ quiet: true, silentError: true })}
          />
        ) : (
          <div id="pb-custom-panel" role="tabpanel" aria-labelledby="pb-rules-tab-custom">
            {groupsLoading ? (
              <div className="pb-rules-tabloading pb-card" role="status">
                <span className="pb-rules-spin pb-rules-spin-lg" aria-hidden="true" />
                <div>
                  <strong>{t('正在读取自定义规则…')}</strong>
                  <p>{t('同步已保存的规则与可用目标分组。')}</p>
                </div>
              </div>
            ) : (
              <div className="pb-rules-errorblock pb-card" role="alert">
                <span className="pb-rules-erroricon" aria-hidden="true">
                  <Icon name="circle-alert" size={24} />
                </span>
                <strong>{t('读取自定义规则失败')}</strong>
                <p>{t(groupsError || '分流规则接口暂时没有返回数据，请稍后重试。')}</p>
                <button type="button" className="pb-btn pb-btn-primary no-drag" onClick={() => void loadGroups()}>
                  <Icon name="refresh-cw" size={15} /> {t('重试')}
                </button>
              </div>
            )}
          </div>
        ))}

      {/* ── dialogs & editor ───────────────────────────────────────────── */}
      {editor && (
        <GroupEditor
          key={editor.mode === 'edit' ? `edit-${editor.group.id}` : 'create'}
          mode={editor.mode}
          group={editor.mode === 'edit' ? editor.group : null}
          nodes={nodes}
          rulesetFiles={ruleset?.files || []}
          rulesetsLoading={rulesetsLoading && !ruleset}
          rulesetsError={ruleset ? '' : rulesetsError}
          onReloadRulesets={reloadRulesetsForEditor}
          onSaved={handleEditorSaved}
          onClose={() => setEditor(null)}
        />
      )}

      {deleteTarget && (
        <ConfirmDialog
          title={t('删除分组「{name}」？', { name: t(deleteTarget.name) })}
          description={t('删除后该分组会立即从分流列表移除，它的规则集绑定与组内规则也会一并移除；如果核心已连接，会自动重载配置。预设分组可以通过「恢复默认」找回。')}
          detail={
            <div className="pb-confirm-chips">
              <span className={`pb-confirm-cat pb-confirm-cat-${categoryOf(deleteTarget)}`}>
                {categoryOf(deleteTarget) === 'proxy'
                  ? t('代理分组')
                  : categoryOf(deleteTarget) === 'direct'
                    ? t('直连分组')
                    : t('拦截分组')}
              </span>
              <span>{t('规则集 {n} 个', { n: deleteTarget.srs?.length || 0 })}</span>
              <span>{t('组内规则 {n} 条', { n: deleteTarget.rules?.length || 0 })}</span>
              {categoryOf(deleteTarget) === 'proxy' && (
                <span>{t('绑定节点 {n} 个', { n: boundNodeNames(deleteTarget).length })}</span>
              )}
            </div>
          }
          tone="danger"
          confirmLabel={t('删除分组')}
          busyLabel={t('删除中…')}
          confirmId="pb-rg-delete-confirm"
          cancelId="pb-rg-delete-cancel"
          busy={deleteBusy}
          error={deleteError}
          onConfirm={() => void confirmDelete()}
          onCancel={() => {
            if (deleteBusy) return
            setDeleteTarget(null)
            setDeleteError('')
          }}
        />
      )}

      {resetOpen && (
        <ConfirmDialog
          title={t('恢复默认分组？')}
          description={t('将用内置预设重置全部分组，包括自定义分组、排序、节点绑定与组内规则；当前修改会被覆盖，此操作不可撤销。')}
          detail={
            <div className="pb-confirm-chips">
              <span>{t('当前 {n} 个分组', { n: groups.length })}</span>
              <span>{t('{n} 个自定义分组', { n: groups.filter((g) => g.custom).length })}</span>
              <span>{t('{n} 个启用中', { n: enabledCount })}</span>
            </div>
          }
          tone="danger"
          confirmLabel={t('恢复默认')}
          busyLabel={t('恢复中…')}
          confirmId="pb-rules-reset-confirm"
          cancelId="pb-rules-reset-cancel"
          busy={resetBusy}
          error={resetError}
          onConfirm={() => void confirmReset()}
          onCancel={() => {
            if (resetBusy) return
            setResetOpen(false)
            setResetError('')
          }}
        />
      )}
    </div>
  )
}
