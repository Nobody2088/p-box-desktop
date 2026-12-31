import { useCallback, useRef, useState } from 'react'
import helpEnglish from '../i18n/en/help'
import { helpSections, helpTopics, type HelpSection } from './helpTopics'
import { Icon } from '../art'
import { useI18n } from '../i18n'
import { openExternalUrl } from '../lib/api'
import { PBOX_CORE_NAME, singboxCoreVersion } from '../lib/core'
import { usePbox } from '../lib/usePbox'
import { Modal } from './Modal'
import '../styles/pages-settings.css'
import '../styles/help.css'

const english: Record<string, string> = helpEnglish
const sections = Object.keys(helpSections) as HelpSection[]
const shortcuts = ['概览', '节点', '分流规则', '流量统计', '连接日志', '高级', '网络工具', '设置']

function platformName(platform?: string): string {
  const value = (platform || '').toLowerCase()
  if (value.includes('darwin') || value.includes('mac')) return 'macOS'
  if (value.includes('win')) return 'Windows'
  if (value.includes('linux')) return 'Linux'
  return platform || '—'
}

export function HelpModal({ onClose }: { onClose: () => void }) {
  const { t } = useI18n('shell')
  const { t: help } = useI18n('help')
  const [section, setSection] = useState<HelpSection>('start')
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  // Status polling may replace the parent callback. Keep the dialog's focus
  // effect stable while a reader is typing or navigating by keyboard.
  const close = useRef(onClose)
  close.current = onClose
  const dismiss = useCallback(() => close.current(), [])
  const { runtime, systemInfo, status, core, isConnected } = usePbox()
  const platform = runtime?.platform || systemInfo?.platform || ''
  const coreVersion = singboxCoreVersion(core, status?.coreVersion)
  const coreText = `${t(PBOX_CORE_NAME)}${coreVersion && coreVersion !== '—' ? ` ${coreVersion}` : ''}`

  const mod = platformName(platform) === 'macOS' ? '⌘' : 'Ctrl'
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const searching = terms.length > 0
  function matches(keys: string[]) {
    const text = keys.flatMap(k => [k, english[k] || '']).join(' ').toLowerCase()
    return terms.every(term => text.includes(term))
  }
  const results = helpTopics.filter(topic => (!topic.mac || platformName(platform) === 'macOS') && (searching
    ? matches([helpSections[topic.section], topic.title, ...topic.lines])
    : topic.section === section))
  const about = searching
    ? matches([helpSections.about, '快捷键 桌面端版本 代理核心 运行平台 当前状态 项目主页', 'version core platform status GitHub P-BOX sing-box keyboard shortcuts Esc Ctrl', ...shortcuts, ...shortcuts.map(key => t(key))])
    : section === 'about'
  const count = results.length + Number(about)
  function changeSearch(next: string) {
    setQuery(next)
    search.current?.closest('.modal-body')?.scrollTo(0, 0)
  }

  return (
    <Modal
      title={t('帮助与关于')}
      subtitle={help('本地核心、连接设置与常见问题')}
      onClose={dismiss}
      size="lg"
      className="help-modal"
      footer={
        <div className="help-actions">
          <button type="button" className="btn primary" onClick={dismiss}>
            {t('知道了')}
          </button>
        </div>
      }
    >
      <div className="help-toolbar">
        <div className="help-search">
          <Icon name="search" size={16} />
          <input type="text" ref={search} value={query} maxLength={120} autoComplete="off" spellCheck={false}
            aria-label={help('搜索帮助')} placeholder={help('搜索帮助，如订阅、TUN、DNS')}
            onChange={e => changeSearch(e.target.value)} />
          {query && <button type="button" aria-label={help('清空搜索')} onClick={() => { changeSearch(''); search.current?.focus() }}>
            <Icon name="x" size={15} />
          </button>}
        </div>
        <nav className="help-sections" aria-label={help('帮助主题')}>
          {sections.map(key => (
            <button key={key} type="button" aria-pressed={!searching && section === key}
              onClick={() => { setSection(key); changeSearch('') }}>
              {help(helpSections[key])}
            </button>
          ))}
        </nav>
      </div>
      <div className="help-result-count" role="status">
        {searching && help('找到 {n} 项', { n: count })}
      </div>
      {!count && <div className="help-card help-empty">
        <h4>{help('没有找到匹配的帮助内容')}</h4>
        <p>{help('试试更短的关键词，或清空搜索查看全部主题。')}</p>
      </div>}
      <div className="help-grid">
        {results.map((topic, index) => {
          const steps = topic === helpTopics[0]
          const wide = steps || results.length === 1 || (index === results.length - 1 && (results.length - Number(results[0] === helpTopics[0])) % 2 === 1)
          return <article key={topic.title} className={`help-card${wide ? ' help-card-wide' : ''}${steps ? ' help-steps' : ''}`}>
            <h4><span className="help-icon"><Icon name={topic.icon} size={16} /></span>{help(topic.title)}</h4>
            {steps
              ? <ol>{topic.lines.map(line => <li key={line}>{help(line)}</li>)}</ol>
              : topic.lines.map(line => <p key={line}>{help(line)}</p>)}
          </article>
        })}
      </div>
      {about && <>
        <div className="help-shortcuts">
          <h4>{t('快捷键')}</h4>
          <div className="shortcut-grid help-shortcut-grid">
            {shortcuts.map((label, index) => <div key={label}>
              <span><kbd>{mod}</kbd><kbd>{index === 7 ? ',' : index + 1}</kbd></span><em>{t(label)}</em>
            </div>)}
            <div><span><kbd>Esc</kbd></span><em>{t('关闭弹窗')}</em></div>
          </div>
          <p className="help-shortcut-note">{help('关闭帮助后可使用页面快捷键。输入时快捷键暂停。')}</p>
        </div>

        <div className="help-about">
          <div>
            <small>{t('桌面端版本')}</small>
            <strong>P-BOX {runtime?.version || '—'}</strong>
          </div>
          <div>
            <small>{t('代理核心')}</small>
            <strong>{coreText}</strong>
          </div>
          <div>
            <small>{t('运行平台')}</small>
            <strong>{platformName(platform)}</strong>
          </div>
          <div>
            <small>{t('当前状态')}</small>
            <strong>{isConnected ? t('已连接') : t('未连接')}</strong>
          </div>
        </div>

        <button
          type="button"
          className="text-link help-github"
          onClick={() => void openExternalUrl('https://github.com/Nobody2088/p-box-desktop')}
        >
          {t('访问 P-BOX 项目主页')} <Icon name="arrow-up-right" size={14} />
        </button>
      </>}
    </Modal>
  )
}
