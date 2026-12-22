import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../../art'
import { api } from '../../lib/api'
import type { RulesetFileView, RulesetSettings, RulesetSourceId, RulesetStatus } from '../../lib/types'
import { usePbox } from '../../lib/usePbox'
import { useI18n } from '../../i18n'
import {
  AUTO_UPDATE_OPTIONS,
  GEOIP_BASE_PLACEHOLDER,
  GEOSITE_BASE_PLACEHOLDER,
  RULESET_SOURCES,
  Spinner,
  fmtDateTime,
  fmtShortTime,
  formatBytes,
  friendlyRulesetName,
  isHttpUrl,
  normalizeSettings,
  rulesetKindLabel,
  sameSettings,
  sortRulesetFiles,
} from './shared'

interface RulesetsTabProps {
  status: RulesetStatus | null
  loading: boolean
  error: string
  pollError: string
  /** In-flight "start update" API call: 'all' or a tag. */
  busyAction: 'all' | string | null
  lastActionTag: string | null
  usage: Map<string, string[]>
  onReload: () => void
  onRetryPoll: () => void
  onUpdateAll: () => void
  onUpdateOne: (tag: string) => void
  onStatusChange: (status: RulesetStatus) => void
  onViewGroups: (tag: string) => void
}

const SOURCE_LABEL: Record<string, string> = Object.fromEntries(RULESET_SOURCES.map((s) => [s.value, s.label]))

const FILE_KINDS: { key: 'geosite' | 'geoip' | 'local'; label: string; sub: string; icon: string }[] = [
  { key: 'geosite', label: 'GeoSite', sub: '域名规则集', icon: 'globe' },
  { key: 'geoip', label: 'GeoIP', sub: 'IP 规则集', icon: 'network' },
  { key: 'local', label: '本地', sub: '本地内置规则集', icon: 'hard-drive' },
]

type RowState = 'idle' | 'updating' | 'failed' | 'success' | 'local'

export function RulesetsTab({
  status,
  loading,
  error,
  pollError,
  busyAction,
  lastActionTag,
  usage,
  onReload,
  onRetryPoll,
  onUpdateAll,
  onUpdateOne,
  onStatusChange,
  onViewGroups,
}: RulesetsTabProps) {
  const { notify } = usePbox()
  const { t, isEn } = useI18n('rules-tabs')
  const [draft, setDraft] = useState<RulesetSettings | null>(null)
  const [savingSettings, setSavingSettings] = useState(false)
  const [settingsError, setSettingsError] = useState('')
  const [fileQuery, setFileQuery] = useState('')
  const [expandedErrors, setExpandedErrors] = useState<Record<string, boolean>>({})
  const baseRef = useRef<RulesetSettings | null>(null)

  /* Sync the server snapshot into the draft only while the draft is clean. */
  useEffect(() => {
    if (!status) return
    const incoming = normalizeSettings(status.settings)
    const base = baseRef.current
    setDraft((prev) => {
      if (!prev || !base || sameSettings(prev, base)) return incoming
      return prev
    })
    baseRef.current = incoming
  }, [status?.settings])

  const serverSettings = normalizeSettings(status?.settings)
  const settings = draft || serverSettings
  const dirty = !!status && !sameSettings(settings, serverSettings)

  const setField = <K extends keyof RulesetSettings>(key: K, value: RulesetSettings[K]) => {
    setDraft((prev) => ({ ...(prev || serverSettings), [key]: value }))
    if (settingsError) setSettingsError('')
  }

  const saveSettings = async () => {
    if (!status || savingSettings || !dirty) return
    const days = Number(settings.autoUpdateDays)
    if (![0, 1, 2, 3, 5, 7].includes(days)) {
      setSettingsError('自动更新周期无效，请重新选择')
      return
    }
    if (!RULESET_SOURCES.some((s) => s.value === settings.source)) {
      setSettingsError('下载源无效，请重新选择')
      return
    }
    const geosite = (settings.geositeBaseUrl || '').trim()
    const geoip = (settings.geoipBaseUrl || '').trim()
    if (settings.source === 'custom') {
      if (geosite && !isHttpUrl(geosite)) {
        setSettingsError('GeoSite 下载源需为有效的 http(s) 地址（留空则回退官方 GitHub 源）')
        return
      }
      if (geoip && !isHttpUrl(geoip)) {
        setSettingsError('GeoIP 下载源需为有效的 http(s) 地址（留空则回退官方 GitHub 源）')
        return
      }
    }
    const patch: RulesetSettings = {
      autoUpdateDays: days,
      source: settings.source,
      geositeBaseUrl: geosite,
      geoipBaseUrl: geoip,
    }
    setSavingSettings(true)
    setSettingsError('')
    try {
      const res = await api.updateRulesetSettings(patch)
      const stored = normalizeSettings(res?.settings || patch)
      baseRef.current = stored
      setDraft(stored)
      onStatusChange(res)
      notify(
        'success',
        t('规则集设置已保存'),
        `${t(SOURCE_LABEL[stored.source] || stored.source)} · ${
          days === 0 ? t('自动更新已关闭') : t('每 {n} 天自动检查', { n: days })
        }`,
      )
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setSettingsError(msg)
      notify('error', t('保存规则集设置失败'), t(msg))
    } finally {
      setSavingSettings(false)
    }
  }

  /* ── derived status ──────────────────────────────────────────────────── */
  const files = useMemo(() => sortRulesetFiles(status?.files || []), [status?.files])
  const total = status?.total ?? files.length
  const updatable = status?.updatable ?? files.filter((f) => f.updatable).length
  const localCount = Math.max(0, total - updatable)
  const downloaded = files.filter((f) => f.source === 'downloaded' || (f.updatable && !!f.updatedAt)).length
  const updating = !!status?.updating
  const starting = busyAction !== null
  const jobActive = updating || starting
  const job = status?.job || null
  const days = serverSettings.autoUpdateDays
  const lastUpdate = status?.lastUpdate || status?.lastResult?.at || null
  const nextUpdateAt = status?.nextUpdateAt || null
  const result = status?.lastResult || null
  const failedList = result?.failed || []
  const failedMap = useMemo(() => {
    const m = new Map<string, string>()
    for (const f of failedList) m.set(f.tag, f.error)
    return m
  }, [failedList])

  const progressDone = updating ? (job?.done ?? 0) : 0
  const progressTotal = updating
    ? (job?.total ?? (job?.kind === 'one' ? 1 : updatable || total))
    : busyAction === 'all'
      ? updatable || total
      : 1
  const progressTag = updating
    ? job?.currentTag || (job?.kind === 'one' ? job.tag || '' : '')
    : busyAction && busyAction !== 'all'
      ? busyAction
      : ''
  const progressPct = progressTotal > 0 ? Math.min(100, Math.round((progressDone / progressTotal) * 100)) : 0

  const kindGroups = useMemo(() => {
    const q = fileQuery.trim().toLowerCase()
    const match = (f: RulesetFileView) => {
      if (!q) return true
      return `${f.tag} ${friendlyRulesetName(f.tag)} ${f.category} ${f.note || ''}`.toLowerCase().includes(q)
    }
    return FILE_KINDS.map((kind) => ({
      ...kind,
      files: files.filter((f) => (f.category || 'local') === kind.key && match(f)),
    })).filter((g) => g.files.length > 0)
  }, [files, fileQuery, t])

  const isLoading = loading && !status
  const isError = !status && !!error && !loading

  /* ── early states ────────────────────────────────────────────────────── */
  if (isLoading) {
    return (
      <div id="pb-rulesets-panel" className="pb-rs-tab" role="tabpanel" aria-labelledby="pb-rules-tab-rulesets">
        <div className="pb-rs-loading pb-card" role="status" aria-live="polite">
          <span className="pb-rules-spin pb-rules-spin-lg" aria-hidden="true" />
          <div>
            <strong>{t('正在读取规则集状态…')}</strong>
            <p>{t('检查本地规则集文件、自动更新周期与下载源。')}</p>
          </div>
        </div>
      </div>
    )
  }
  if (isError || !status) {
    return (
      <div id="pb-rulesets-panel" className="pb-rs-tab" role="tabpanel" aria-labelledby="pb-rules-tab-rulesets">
        <div className="pb-rs-loaderror pb-card" role="alert" id="pb-rulesets-error">
          <span className="pb-rs-loaderror-icon" aria-hidden="true">
            <Icon name="circle-alert" size={24} />
          </span>
          <strong>{t('读取规则集状态失败')}</strong>
          <p>{t(error || '规则集接口暂时没有返回数据。')}</p>
          <button id="pb-rulesets-retry" type="button" className="pb-btn pb-btn-primary no-drag" onClick={onReload}>
            <Icon name="refresh-cw" size={15} /> {t('重试')}
          </button>
        </div>
      </div>
    )
  }

  const lastActionIsRetry = (tag: string) => lastActionTag === tag

  return (
    <div id="pb-rulesets-panel" className="pb-rs-tab" role="tabpanel" aria-labelledby="pb-rules-tab-rulesets">
      {error && !loading && (
        <div className="pb-rules-inlineerror" role="alert">
          <Icon name="circle-alert" size={15} />
          <span>{t('刷新规则集状态失败：{err}', { err: t(error) })}</span>
          <button type="button" className="pb-btn pb-btn-ghost" onClick={onReload}>
            {t('重试')}
          </button>
        </div>
      )}

      {/* ── status hero ─────────────────────────────────────────────── */}
      <section className="pb-rs-hero" aria-label={t('规则集更新状态')}>
        <div className="pb-rs-hero-head">
          <div className="pb-rs-hero-title">
            <span className="pb-rs-hero-icon" aria-hidden="true">
              <Icon name="download" size={21} />
            </span>
            <div>
              <div className="pb-rs-eyebrow">RULESET UPDATER</div>
              <h2>{t('规则集与更新')}</h2>
              <p>{t('规则集决定每个分流分组匹配哪些域名 / IP。可单独更新一个标签，也可以立即更新全部；更新失败会保留旧文件。')}</p>
            </div>
          </div>
          <div className="pb-rs-hero-actions">
            <button
              id="pb-rulesets-refresh"
              type="button"
              className="pb-btn pb-btn-ghost no-drag"
              onClick={onReload}
              disabled={loading}
              title={t('重新读取规则集状态')}
            >
              <Icon name="refresh-cw" size={14} /> {t('刷新状态')}
            </button>
            <button
              id="pb-rulesets-update-all"
              type="button"
              className="pb-btn pb-btn-primary pb-rs-updateall no-drag"
              onClick={onUpdateAll}
              disabled={loading || jobActive || updatable === 0}
              title={updatable === 0 ? t('当前没有可更新的规则集') : t('下载并更新全部可更新规则集')}
            >
              {jobActive ? (
                <span className="pb-rules-spin pb-rules-spin-ink" aria-hidden="true" />
              ) : (
                <Icon name="download" size={15} />
              )}
              {jobActive ? t('正在更新…') : t('立即更新全部')}
            </button>
          </div>
        </div>

        <div className="pb-rs-stats">
          <div className="pb-rs-stat">
            <span className="pb-rs-stat-ico" aria-hidden="true">
              <Icon name="clock-3" size={15} />
            </span>
            <div>
              <small>{t('上次更新')}</small>
              <strong title={lastUpdate || undefined}>{lastUpdate ? fmtDateTime(lastUpdate) : t('尚未更新')}</strong>
              <span>
                {result
                  ? `${t('上次结果 {ok}/{total} 成功', { ok: result.success, total: result.total })}${failedList.length ? t(' · {n} 项失败', { n: failedList.length }) : ''}`
                  : t('还没有更新记录')}
              </span>
            </div>
          </div>
          <div className="pb-rs-stat">
            <span className="pb-rs-stat-ico" aria-hidden="true">
              <Icon name="rotate-cw" size={15} />
            </span>
            <div>
              <small>{t('自动更新')}</small>
              <strong>{days > 0 ? t('每 {n} 天检查', { n: days }) : t('自动更新已关闭')}</strong>
              <span>
                {days > 0
                  ? nextUpdateAt
                    ? t('下次检查 {time}', { time: fmtDateTime(nextUpdateAt) })
                    : t('下次检查：等待排期')
                  : t('仅手动更新；可在下方设置中开启')}
              </span>
            </div>
          </div>
          <div className="pb-rs-stat">
            <span className="pb-rs-stat-ico" aria-hidden="true">
              <Icon name="layers" size={15} />
            </span>
            <div>
              <small>{t('规则集文件')}</small>
              <strong>
                {t('{n} 个规则集', { n: total })} <em>· {t('{n} 可更新', { n: updatable })}</em>
              </strong>
              <span>
                {t('已下载 {done} · 本地内置 {local} · 源：{source}', {
                  done: downloaded,
                  local: localCount,
                  source: t(SOURCE_LABEL[serverSettings.source] || serverSettings.source),
                })}
              </span>
            </div>
          </div>
        </div>

        {jobActive && (
          <div
            id="pb-rulesets-progress"
            className="pb-rs-progress"
            data-done={progressDone}
            data-total={progressTotal}
            data-current-tag={progressTag || undefined}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={progressTotal}
            aria-valuenow={progressDone}
            aria-label={t('规则集更新进度')}
          >
            <div className="pb-rs-progress-head">
              <span className="pb-rs-progress-label">
                <span className="pb-rules-spin" aria-hidden="true" />
                {updating ? t('正在更新 {done}/{total}', { done: progressDone, total: progressTotal }) : t('正在准备更新…')}
                {progressTag && (
                  <span className="pb-rs-progress-tag">
                    {t('当前：')}<code>{progressTag}</code>
                  </span>
                )}
              </span>
              <span className="pb-rs-progress-pct">{progressPct}%</span>
            </div>
            <div className="pb-rs-progress-track" aria-hidden="true">
              <i style={{ width: `${progressPct}%` }} />
            </div>
            <p className="pb-rs-progress-note">
              {updating
                ? t('正在后台下载；完成后自动刷新列表并重载核心。可以切换标签页，进度不会丢。')
                : t('正在提交更新任务…')}
            </p>
          </div>
        )}

        {pollError && (
          <div className="pb-rs-pollerror" role="alert">
            <Icon name="circle-alert" size={15} />
            <span>{t('获取更新进度暂时失败：{err}', { err: t(pollError) })}</span>
            <button type="button" className="pb-btn pb-btn-ghost" onClick={onRetryPoll}>
              {t('继续获取进度')}
            </button>
          </div>
        )}

        {result && !jobActive && (
          <div
            id="pb-rulesets-result"
            className={`pb-rs-result${failedList.length ? ' is-warn' : ' is-ok'}`}
            data-kind={result.kind}
            data-failed={failedList.length}
            aria-live="polite"
          >
            <div className="pb-rs-result-head">
              <span className="pb-rs-result-icon" aria-hidden="true">
                <Icon name={failedList.length ? 'circle-alert' : 'circle-check'} size={19} />
              </span>
              <div className="pb-rs-result-text">
                <strong>
                  {failedList.length
                    ? result.kind === 'one'
                      ? t('单条规则集更新失败')
                      : t('更新完成，部分规则集失败')
                    : result.kind === 'one'
                      ? t('规则集更新完成')
                      : t('全部规则集更新完成')}
                </strong>
                <p>
                  {t('本次')} <b>{result.success}/{result.total}</b> {t('成功')}
                  {failedList.length > 0
                    ? t(' · {n} 项失败，旧文件已保留', { n: failedList.length })
                    : t(' · 失败项会在下方列出并可重试')}
                  <span className="pb-rs-result-time"> · {fmtDateTime(result.at)}</span>
                </p>
              </div>
              <span className="pb-rs-result-badge">
                {t('{ok}/{total} 成功', { ok: result.success, total: result.total })}
              </span>
            </div>
            {failedList.length > 0 && (
              <div className="pb-rs-fails">
                {failedList.map((f) => (
                  <div key={f.tag} className="pb-rs-fail" data-failed-tag={f.tag}>
                    <code className="pb-rs-fail-tag">{f.tag}</code>
                    <span className="pb-rs-fail-err" title={f.error}>
                      {t(f.error)}
                    </span>
                    <button
                      type="button"
                      className="pb-btn pb-btn-danger pb-rs-fail-retry no-drag"
                      aria-label={t('重试更新 {tag}', { tag: f.tag })}
                      title={t('重试更新 {tag}', { tag: f.tag })}
                      disabled={jobActive}
                      onClick={() => onUpdateOne(f.tag)}
                    >
                      <Icon name="rotate-cw" size={13} /> {t('重试')}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* ── settings ────────────────────────────────────────────────── */}
      <section className="pb-rs-settings pb-card" aria-label={t('更新设置')}>
        <div className="pb-rs-settings-head">
          <div className="pb-rs-settings-title">
            <span className="pb-rs-secicon" aria-hidden="true">
              <Icon name="sliders-horizontal" size={17} />
            </span>
            <div>
              <h3>{t('自动更新与下载源')}</h3>
              <p>{t('周期决定应用多久检查一次更新；下载源决定从哪里获取规则集文件。修改后点击「保存设置」生效。')}</p>
            </div>
          </div>
          <span className={`pb-rs-dirtytag${dirty ? ' is-dirty' : ''}`}>
            <i aria-hidden="true" />
            {dirty ? t('有未保存的更改') : savingSettings ? t('保存中…') : t('设置已保存')}
          </span>
        </div>

        <div className="pb-rs-settings-grid">
          <div className="pb-rs-field">
            <label htmlFor="pb-rulesets-auto-days">{t('自动更新周期')}</label>
            <select
              id="pb-rulesets-auto-days"
              className="pb-rge-select"
              value={settings.autoUpdateDays}
              onChange={(event) => setField('autoUpdateDays', Number(event.target.value))}
              disabled={savingSettings}
            >
              {AUTO_UPDATE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {t(o.label)}
                </option>
              ))}
            </select>
            <span className="pb-rge-hint">
              {settings.autoUpdateDays > 0
                ? nextUpdateAt
                  ? t('每 {n} 天自动检查一次，下次 {time}。', { n: settings.autoUpdateDays, time: fmtDateTime(nextUpdateAt) })
                  : t('每 {n} 天自动检查一次。', { n: settings.autoUpdateDays })
                : t('关闭后只在点击「立即更新」时下载规则集。')}
            </span>
          </div>

          <div className="pb-rs-field">
            <label htmlFor="pb-rulesets-source">{t('下载源')}</label>
            <select
              id="pb-rulesets-source"
              className="pb-rge-select"
              value={settings.source}
              onChange={(event) => setField('source', event.target.value as RulesetSourceId)}
              disabled={savingSettings}
            >
              {RULESET_SOURCES.map((s) => (
                <option key={s.value} value={s.value}>
                  {t(s.label)}
                </option>
              ))}
            </select>
            <span className="pb-rge-hint">
              {t(RULESET_SOURCES.find((s) => s.value === settings.source)?.hint || '选择下载规则集时使用的线路。')}
            </span>
          </div>
        </div>

        {settings.source === 'custom' && (
          <div className="pb-rs-customurls">
            <div className="pb-rs-customhead">
              <strong>
                <Icon name="link-2" size={14} /> {t('自定义下载源')}
              </strong>
              <span>{t('填写规则集目录前缀；留空则回退官方 GitHub 对应仓库 base。仅支持 http / https。')}</span>
            </div>
            <div className="pb-rs-customgrid">
              <div className="pb-rs-field">
                <label htmlFor="pb-rulesets-geosite-url">{t('GeoSite 下载源')}</label>
                <input
                  id="pb-rulesets-geosite-url"
                  className="pb-rge-input pb-rge-mono"
                  value={settings.geositeBaseUrl || ''}
                  onChange={(event) => setField('geositeBaseUrl', event.target.value)}
                  placeholder={GEOSITE_BASE_PLACEHOLDER}
                  spellCheck={false}
                  autoComplete="off"
                  disabled={savingSettings}
                  aria-invalid={settingsError.includes('GeoSite') || undefined}
                />
                <span className="pb-rge-hint">{t('例如 {url}', { url: 'https://mirror.example.com/sing-geosite/rule-set' })}</span>
              </div>
              <div className="pb-rs-field">
                <label htmlFor="pb-rulesets-geoip-url">{t('GeoIP 下载源')}</label>
                <input
                  id="pb-rulesets-geoip-url"
                  className="pb-rge-input pb-rge-mono"
                  value={settings.geoipBaseUrl || ''}
                  onChange={(event) => setField('geoipBaseUrl', event.target.value)}
                  placeholder={GEOIP_BASE_PLACEHOLDER}
                  spellCheck={false}
                  autoComplete="off"
                  disabled={savingSettings}
                  aria-invalid={settingsError.includes('GeoIP') || undefined}
                />
                <span className="pb-rge-hint">{t('例如 {url}', { url: 'https://mirror.example.com/sing-geoip/rule-set' })}</span>
              </div>
            </div>
          </div>
        )}

        {settingsError && (
          <div id="pb-rulesets-settings-error" className="pb-rs-settings-error" role="alert">
            <Icon name="circle-alert" size={14} />
            <span>{t(settingsError)}</span>
          </div>
        )}

        <div className="pb-rs-settings-foot">
          <p>
            <Icon name="info" size={13} /> {t('更新成功后旧文件会被替换；单个规则集失败不会影响其它规则集，可在结果中重试。连接中更新完会自动重载核心。')}
          </p>
          <button
            id="pb-rulesets-save-settings"
            type="button"
            className="pb-btn pb-btn-primary no-drag"
            onClick={() => void saveSettings()}
            disabled={!dirty || savingSettings}
            title={dirty ? t('保存自动更新与下载源设置') : t('设置没有变化')}
          >
            {savingSettings ? (
              <span className="pb-rules-spin pb-rules-spin-ink" aria-hidden="true" />
            ) : (
              <Icon name={dirty ? 'check' : 'shield-check'} size={15} />
            )}
            {savingSettings ? t('保存中…') : t('保存设置')}
          </button>
        </div>
      </section>

      {/* ── files ───────────────────────────────────────────────────── */}
      <section className="pb-rs-files pb-card" aria-label={t('规则集文件列表')}>
        <div className="pb-rs-files-head">
          <div className="pb-rs-files-title">
            <span className="pb-rs-secicon" aria-hidden="true">
              <Icon name="folder" size={17} />
            </span>
            <div>
              <h3>
                {t('规则集文件')} <span className="pb-rs-countpill">{files.length}</span>
              </h3>
              <p>{t('每个标签都可以单独更新；本地内置规则集随应用打包，不需要联网。点击「用于 N 个分组」可查看引用它的分组。')}</p>
            </div>
          </div>
          <div className="pb-rs-searchbox">
            <Icon name="search" size={14} />
            <input
              id="pb-rulesets-search"
              value={fileQuery}
              onChange={(event) => setFileQuery(event.target.value)}
              placeholder={t('搜索规则集标签，如 openai、cn…')}
              aria-label={t('搜索规则集文件')}
              spellCheck={false}
            />
            {fileQuery && (
              <button type="button" aria-label={t('清空规则集搜索')} onClick={() => setFileQuery('')}>
                <Icon name="x" size={12} />
              </button>
            )}
          </div>
        </div>

        {files.length === 0 ? (
          <div className="pb-rs-files-empty">
            <span aria-hidden="true">
              <Icon name="folder" size={24} />
            </span>
            <strong>{t('还没有可用的规则集文件')}</strong>
            <p>{t('规则集列表为空。可以尝试刷新状态；若仍为空，请检查应用资源或引擎日志。')}</p>
            <button type="button" className="pb-btn pb-btn-ghost no-drag" onClick={onReload}>
              <Icon name="refresh-cw" size={14} /> {t('刷新状态')}
            </button>
          </div>
        ) : kindGroups.length === 0 ? (
          <div className="pb-rs-files-empty">
            <span aria-hidden="true">
              <Icon name="search" size={24} />
            </span>
            <strong>{t('没有匹配「{query}」的规则集', { query: fileQuery })}</strong>
            <p>{t('试试更短的关键词，或清空搜索查看全部 {n} 个规则集。', { n: files.length })}</p>
            <button type="button" className="pb-btn pb-btn-ghost no-drag" onClick={() => setFileQuery('')}>
              {t('清除搜索')}
            </button>
          </div>
        ) : (
          <div className="pb-rs-filegroups">
            {kindGroups.map((groupItem) => (
              <div key={groupItem.key} className="pb-rs-filegroup">
                <div className="pb-rs-filegroup-head">
                  <span className={`pb-rs-kindtile pb-rs-kindtile-${groupItem.key}`} aria-hidden="true">
                    <Icon name={groupItem.icon} size={14} />
                  </span>
                  <span className="pb-rs-filegroup-name">{t(groupItem.label)}</span>
                  <span className="pb-rs-filegroup-sub">{t(groupItem.sub)}</span>
                  <span className="pb-rs-filegroup-count">{groupItem.files.length}</span>
                </div>
                <div className="pb-rs-grid">
                  {groupItem.files.map((file) => {
                    const usedBy = usage.get(file.tag) || []
                    const failed = failedMap.get(file.tag) || ''
                    const updatingThis =
                      jobActive &&
                      ((updating && job?.kind === 'one' && job.tag === file.tag) ||
                        (updating && job?.kind !== 'one' && job?.currentTag === file.tag) ||
                        (!updating && busyAction === file.tag))
                    let state: RowState = 'idle'
                    if (updatingThis) state = 'updating'
                    else if (!file.updatable) state = 'local'
                    else if (jobActive) state = 'idle'
                    else if (failed) state = 'failed'
                    else if (result && result.success > 0) {
                      if (result.kind === 'all') state = 'success'
                      else if (lastActionIsRetry(file.tag)) state = 'success'
                    }
                    const rowClass = [
                      'pb-ruleset-row',
                      state === 'updating' ? 'is-updating' : '',
                      state === 'failed' ? 'is-failed' : '',
                      state === 'success' ? 'is-success' : '',
                      state === 'local' ? 'is-local' : '',
                      !file.updatable ? 'is-bundled' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')
                    return (
                      <div
                        key={file.tag}
                        className={rowClass}
                        data-ruleset-tag={file.tag}
                        data-category={file.category || 'local'}
                        data-updatable={file.updatable ? 'true' : 'false'}
                        data-state={state}
                        aria-busy={state === 'updating' || undefined}
                      >
                        <div className="pb-rs-rowmain">
                          <div className="pb-rs-rowtitle">
                            <strong title={file.tag}>{t(friendlyRulesetName(file.tag))}</strong>
                            <span className={`pb-rs-kindbadge pb-rs-kindbadge-${file.category || 'local'}`}>
                              {t(rulesetKindLabel(file.category || 'local'))}
                            </span>
                            {!file.updatable && (
                              <span className="pb-rs-bundledbadge">
                                <Icon name="hard-drive" size={11} /> {t('内置')}
                              </span>
                            )}
                          </div>
                          <code className="pb-rs-tagline" title={file.tag}>
                            {file.tag}
                          </code>
                          <div className="pb-rs-rowmeta">
                            <span title={t('文件大小')}>{formatBytes(file.size)}</span>
                            <span title={t('本地时间')}>
                              {file.updatedAt
                                ? file.updatable
                                  ? t('更新于 {time}', { time: fmtShortTime(file.updatedAt) })
                                  : t('内置于 {time}', { time: fmtShortTime(file.updatedAt) })
                                : file.updatable
                                  ? t('尚未下载')
                                  : t('随应用内置')}
                            </span>
                            {usedBy.length > 0 ? (
                              <button
                                type="button"
                                className="pb-rs-used"
                                title={t('被这些分组使用：{names}（点击查看）', {
                                  names: usedBy.map((n) => t(n)).join(isEn ? ', ' : '、'),
                                })}
                                onClick={() => onViewGroups(file.tag)}
                              >
                                <Icon name="layers" size={11} /> {t('用于 {n} 个分组', { n: usedBy.length })}
                              </button>
                            ) : (
                              <span className="pb-rs-unused">{t('未被分组使用')}</span>
                            )}
                          </div>
                          {state === 'updating' && (
                            <div className="pb-rs-rowstate is-updating" role="status">
                              <span className="pb-rules-spin" aria-hidden="true" />
                              <span>{file.updatable ? t('正在下载并校验…') : t('正在下载并校验（本地文件）…')}</span>
                            </div>
                          )}
                          {state === 'failed' && (
                            <div className="pb-rs-rowstate is-failed" role="alert">
                              <Icon name="circle-alert" size={13} />
                              <span className="pb-rs-rowerror" title={t(failed)}>
                                {t(failed)}
                              </span>
                              <button
                                type="button"
                                className="pb-rs-rowretry"
                                aria-label={t('重试 {tag}', { tag: file.tag })}
                                title={t('重试 {tag}', { tag: file.tag })}
                                disabled={jobActive}
                                onClick={() => onUpdateOne(file.tag)}
                              >
                                <Icon name="rotate-cw" size={11} /> {t('重试')}
                              </button>
                            </div>
                          )}
                          {state === 'success' && (
                            <div className="pb-rs-rowstate is-success" role="status">
                              <Icon name="circle-check" size={13} /> {t('本次已更新')}
                            </div>
                          )}
                        </div>
                        <div className="pb-rs-rowaction">
                          {file.updatable ? (
                            <button
                              type="button"
                              className={`pb-btn pb-btn-ghost pb-rs-rowbtn no-drag${state === 'updating' ? ' is-updating' : ''}`}
                              data-action="update-ruleset"
                              aria-label={t('更新规则集 {tag}', { tag: file.tag })}
                              title={t('更新规则集 {tag}', { tag: file.tag })}
                              disabled={jobActive}
                              onClick={() => onUpdateOne(file.tag)}
                            >
                              {state === 'updating' ? (
                                <span className="pb-rules-spin" aria-hidden="true" />
                              ) : (
                                <Icon name="refresh-cw" size={13} />
                              )}
                              {state === 'updating' ? t('更新中') : t('更新')}
                            </button>
                          ) : (
                            <span className="pb-rs-localpill" title={t('本地内置规则集，随应用打包，无需下载')}>
                              <Icon name="hard-drive" size={12} /> {t('本地内置')}
                            </span>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
