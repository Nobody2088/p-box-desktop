import { useRef, useState, type KeyboardEvent } from 'react'
import { Icon } from '../art'
import { PageHeader } from '../components/Page'
import { cn } from '../lib/format'
import { DnsTab } from '../components/advanced/DnsTab'
import { CoreTab } from '../components/advanced/CoreTab'
import { ConnectionsTab } from '../components/advanced/ConnectionsTab'
import { ProxySettingsTab } from '../components/advanced/ProxySettingsTab'
import { useI18n } from '../i18n'
import '../styles/pages-advanced.css'
import '../styles/i18n-advanced.css'

type AdvancedTabId = 'dns' | 'core' | 'connections' | 'proxy'

const TABS: { id: AdvancedTabId; label: string; icon: string; hint: string }[] = [
  { id: 'dns', label: 'DNS 设置', icon: 'dns', hint: '自定义 DNS、FakeIP、监听与解析测试' },
  { id: 'core', label: '核心管理', icon: 'cpu', hint: 'P-BOX 魔改 sing-box 的来源、版本与路径' },
  { id: 'connections', label: '连接监控', icon: 'activity', hint: '实时活动连接与断开操作' },
  { id: 'proxy', label: '代理设置', icon: 'sliders', hint: '日志级别、TUN 协议栈与当前配置' },
]

const PAGE_DESCRIPTION =
  '管理本机 DNS、代理核心、活动连接和运行参数。'

export function AdvancedPage({ onOpenSettings }: { onOpenSettings?: () => void }) {
  const { t } = useI18n('advanced')
  const [tab, setTab] = useState<AdvancedTabId>('dns')
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next = -1
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % TABS.length
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + TABS.length) % TABS.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = TABS.length - 1
    if (next < 0) return
    event.preventDefault()
    const target = TABS[next]
    setTab(target.id)
    tabRefs.current[next]?.focus()
  }

  const current = TABS.find((item) => item.id === tab) || TABS[0]

  return (
    <div className="pb-page pb-page-advanced">
      <PageHeader
        eyebrow="ADVANCED"
        icon="sliders"
        title={t('高级代理')}
        description={t(PAGE_DESCRIPTION)}
      />

      <div className="pb-adv-tabbar">
        <div className="pb-adv-tabs" role="tablist" aria-label={t('高级代理功能')}>
          {TABS.map((item, index) => {
            const active = tab === item.id
            return (
              <button
                key={item.id}
                ref={(node) => {
                  tabRefs.current[index] = node
                }}
                id={`pb-adv-tab-${item.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`pb-adv-panel-${item.id}`}
                tabIndex={active ? 0 : -1}
                className={cn('pb-adv-tab-btn', active && 'is-active')}
                onClick={() => setTab(item.id)}
                onKeyDown={(event) => onTabKeyDown(event, index)}
                title={t(item.hint)}
              >
                <Icon name={item.icon} size={15} />
                <span>{t(item.label)}</span>
              </button>
            )
          })}
        </div>
        <span className="pb-adv-tabbar-meta">
          <Icon name="shield-check" size={13} />
          {t('本机执行 · 仅 127.0.0.1 回环 API')}
        </span>
      </div>

      <div
        id={`pb-adv-panel-${tab}`}
        className="pb-adv-panel"
        role="tabpanel"
        aria-labelledby={`pb-adv-tab-${tab}`}
        data-tab={tab}
      >
        {tab === 'dns' && <DnsTab />}
        {tab === 'core' && <CoreTab />}
        {tab === 'connections' && <ConnectionsTab />}
        {tab === 'proxy' && <ProxySettingsTab onOpenSettings={onOpenSettings} />}
      </div>

      <div className="pb-footnote">
        <Icon name="shield-check" size={14} />
        <span>
          {t('高级代理功能全部由随包的 P-BOX 魔改 sing-box 本机核心执行：DNS 修改会写入本机配置，核心随 P-BOX 桌面端应用内置发布，连接列表来自本机核心的')}{' '}
          <code>/connections</code>{' '}
          {t('接口。数据与设置只保存在这台电脑上，不会上传到远程服务器。')}{' '}
          {t('当前标签：{label} — {hint}。', { label: t(current.label), hint: t(current.hint) })}
        </span>
      </div>
    </div>
  )
}

export default AdvancedPage
