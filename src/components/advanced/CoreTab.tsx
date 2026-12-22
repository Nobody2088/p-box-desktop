import { useEffect, useRef, useState } from 'react'
import { Icon } from '../../art'
import { ActionButton, Badge, MiniStat, Section } from '../Page'
import { api } from '../../lib/api'
import { PBOX_CORE_NAME, PBOX_CORE_SOURCE } from '../../lib/core'
import { formatDateTime } from '../../lib/format'
import type { CoreManageInfo } from '../../lib/types'
import { usePbox } from '../../lib/usePbox'
import { useI18n } from '../../i18n'
import {
  CopyButton,
  ErrorBanner,
  LoadingBlock,
  StateCard,
  errorClause,
  errorText,
  translateAdvancedError,
  versionLabel,
} from './shared'

/* ───────────────────────────── static copy ───────────────────────────── */

const CORE_FEATURES: { icon: string; title: string; text: string }[] = [
  {
    icon: 'link-2',
    title: '标准 Clash 兼容控制接口',
    text: '桌面端通过本机控制接口读取代理组、分流规则与活动连接。',
  },
  {
    icon: 'dns',
    title: 'P-BOX 魔改扩展',
    text: 'DNS 查询与解析测试、流量与规则统计、规则开关与连接控制等桌面端集成能力。',
  },
  {
    icon: 'layers',
    title: '随桌面端打包',
    text: '核心随 P-BOX 桌面端应用一同发布，不经过官方 GitHub 下载或替换。',
  },
]

/* ───────────────────────────── component ───────────────────────────── */

export function CoreTab() {
  const { t } = useI18n('advanced')
  const { status, notify } = usePbox()

  const [info, setInfo] = useState<CoreManageInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [retryTick, setRetryTick] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [fetchedAt, setFetchedAt] = useState<string | null>(null)

  const aliveRef = useRef(true)

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  /* ── initial / retry read: local engine only, never contacts the network ── */

  useEffect(() => {
    let alive = true
    setLoading(true)
    setLoadError(null)
    ;(async () => {
      try {
        const res = await api.coreManage()
        if (!alive) return
        setInfo(res)
        setFetchedAt(new Date().toISOString())
        setLoadError(null)
      } catch (err) {
        if (alive) setLoadError(errorText(err))
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [retryTick])

  const refreshInfo = async () => {
    if (refreshing || loading) return
    setRefreshing(true)
    setLoadError(null)
    try {
      const res = await api.coreManage()
      if (!aliveRef.current) return
      setInfo(res)
      setFetchedAt(new Date().toISOString())
      notify('success', t('核心信息已刷新'), t('已重新读取本机 P-BOX 魔改 sing-box 的版本与路径'))
    } catch (err) {
      if (!aliveRef.current) return
      const message = errorText(err)
      setLoadError(message)
      notify('error', t('刷新核心信息失败'), translateAdvancedError(t, message))
    } finally {
      if (aliveRef.current) setRefreshing(false)
    }
  }

  if (loading && !info) {
    return (
      <div className="pb-adv-tab pb-adv-tab-core">
        <StateCard>
          <LoadingBlock label={t('正在读取本机核心信息…')} />
        </StateCard>
      </div>
    )
  }

  if (!info) {
    return (
      <div className="pb-adv-tab pb-adv-tab-core">
        <StateCard>
          <ErrorBanner
            title={t('无法读取核心信息')}
            message={t('{error}。请确认本机引擎正在运行后重试。', {
              error: loadError ? errorClause(t, loadError) : t('尚未读取到本机核心信息'),
            })}
            onRetry={() => setRetryTick((value) => value + 1)}
            retryDisabled={loading}
          />
        </StateCard>
      </div>
    )
  }

  const singbox = info.cores?.singbox
  if (!singbox) {
    return (
      <div className="pb-adv-tab pb-adv-tab-core">
        <StateCard>
          <ErrorBanner
            title={t('未读取到 P-BOX 魔改 sing-box 的核心信息')}
            message={t('本机引擎没有返回内置核心信息，请重试或确认本机引擎正在运行。')}
            onRetry={() => setRetryTick((value) => value + 1)}
            retryDisabled={loading}
          />
        </StateCard>
      </div>
    )
  }

  const running = !!status?.running
  const installed = !!singbox.installed
  const version = singbox.version || singbox.bundledVersion || ''
  const bundledVersion = singbox.bundledVersion || singbox.version || ''
  const displayName = info.displayName || PBOX_CORE_NAME
  const source = info.source || PBOX_CORE_SOURCE
  const isModified = info.modified || info.variant === 'pbox'
  const platform = info.platform
  const platformText = platform ? `${platform.os}-${platform.arch}` : '—'
  const platformHint = platform
    ? t('{platform} · 核心与当前系统架构匹配', { platform: t(platform.label || platform.os) })
    : t('正在读取平台信息…')

  return (
    <div className="pb-adv-tab pb-adv-tab-core">
      {loadError && (
        <ErrorBanner
          title={t('刷新核心信息失败')}
          message={t('{error}。以下为上次读取的核心信息，可能不是最新状态。', {
            error: errorClause(t, loadError),
          })}
          onRetry={() => setRetryTick((value) => value + 1)}
          retryDisabled={loading}
        />
      )}

      <div className="pb-adv-stat-row">
        <MiniStat
          icon="cpu"
          label={t('当前核心')}
          value="sing-box"
          hint={t('{state} · P-BOX 魔改', { state: t(running ? '运行中' : '已停止') })}
          tone="accent"
        />
        <MiniStat
          icon="layers"
          label={t('核心形态')}
          value={t(installed ? '随包内置' : '未检测到')}
          hint={t(isModified ? 'P-BOX Web 魔改版 · 非官方上游' : 'P-BOX 桌面端内置核心')}
          tone={installed ? 'good' : 'warn'}
        />
        <MiniStat icon="laptop" label={t('运行平台')} value={platformText} hint={platformHint} />
        <MiniStat
          icon="clock"
          label={t('更新方式')}
          value={t('随应用发布')}
          hint={t('不提供官方下载 / 替换')}
        />
      </div>

      <Section
        icon="cpu"
        title={t(displayName)}
        description={t('随 P-BOX 桌面端内置的 Web 端魔改 sing-box 核心；当前仅此一个核心，不支持切换，也不从官方上游下载或替换。')}
        actions={
          <>
            {installed ? (
              <Badge tone="accent" dot>
                {t('随包内置')}
              </Badge>
            ) : (
              <Badge tone="bad">{t('未检测到')}</Badge>
            )}
            {isModified && <Badge tone="neutral">{t('P-BOX Web 魔改版')}</Badge>}
            <ActionButton
              icon="refresh-cw"
              onClick={() => void refreshInfo()}
              disabled={refreshing || loading}
              title={t('重新读取本机核心信息（仅访问本机引擎，不访问网络）')}
            >
              {refreshing ? t('刷新中…') : t('刷新信息')}
            </ActionButton>
          </>
        }
      >
        <div className="pb-adv-ver-grid">
          <div className="pb-adv-ver-cell">
            <small>{t('当前版本')}</small>
            <strong>{version ? versionLabel(version) : t('未读取到')}</strong>
            <span>
              {t('{state} · {ready}', {
                state: t(running ? '核心正在运行' : '核心已停止'),
                ready: t(installed ? '已就绪' : '未检测到核心文件'),
              })}
            </span>
          </div>
          <div className="pb-adv-ver-cell">
            <small>{t('随包内置版本')}</small>
            <strong>{versionLabel(bundledVersion)}</strong>
            <span>{t('随 P-BOX 桌面端应用一同发布')}</span>
          </div>
          <div className="pb-adv-ver-cell">
            <small>{t('运行平台')}</small>
            <strong>{platformText}</strong>
            <span>{platformHint}</span>
          </div>
        </div>

        <div className="pb-adv-path-list">
          <div className="pb-adv-path-row">
            <span className="pb-adv-path-label">
              <Icon name="terminal" size={13} />
              {t('可执行文件')}
            </span>
            <code className="pb-adv-path-value" title={singbox.path || ''}>
              {singbox.path || '—'}
            </code>
            <CopyButton
              text={singbox.path || ''}
              label={t('P-BOX 魔改 sing-box 可执行文件路径')}
              notify={notify}
              disabled={!singbox.path}
            />
          </div>
          {singbox.bundledPath && singbox.bundledPath !== singbox.path && (
            <div className="pb-adv-path-row is-sub">
              <span className="pb-adv-path-label">
                <Icon name="folder" size={13} />
                {t('随包路径')}
              </span>
              <code className="pb-adv-path-value" title={singbox.bundledPath}>
                {singbox.bundledPath}
              </code>
              <CopyButton
                text={singbox.bundledPath}
                label={t('P-BOX 魔改 sing-box 随包路径')}
                notify={notify}
              />
            </div>
          )}
        </div>

        <div className="pb-adv-note">
          <Icon name="info" size={14} />
          <span>
            <strong>{t('核心来源：')}</strong>
            {t('{source}。非官方上游，随应用打包；不支持替换为官方 sing-box。', { source: t(source) })}
          </span>
        </div>

        <div className="pb-adv-core-features">
          <h4>{t('P-BOX 魔改核心集成')}</h4>
          <ul>
            {CORE_FEATURES.map((feature) => (
              <li key={feature.title}>
                <span className="pb-adv-core-feature-icon" aria-hidden="true">
                  <Icon name={feature.icon} size={15} />
                </span>
                <div>
                  <strong>{t(feature.title)}</strong>
                  <small>{t(feature.text)}</small>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div className="pb-adv-note">
          <Icon name="shield-check" size={14} />
          <span>
            <strong>{t('随应用内置，不提供从官方 GitHub 下载 / 替换')}</strong>
            {t('（避免误换成非魔改版）；核心更新随 P-BOX 桌面端应用发布。')}
          </span>
        </div>
      </Section>

      <div className="pb-adv-note pb-adv-footnote-card">
        <Icon name="shield-check" size={14} />
        <span>
          {t('P-BOX 桌面端只内置这一份 P-BOX 魔改 sing-box 核心。核心文件只保存在本机应用数据目录，本页信息仅由本机引擎读取，不会访问网络或上传任何数据。')}
          {fetchedAt ? ` ${t('本页信息读取于 {time}。', { time: formatDateTime(fetchedAt) })}` : ''}
        </span>
      </div>
    </div>
  )
}
