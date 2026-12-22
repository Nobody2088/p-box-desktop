import { Icon } from '../art'
import { useI18n } from '../i18n'
import { openExternalUrl } from '../lib/api'
import { PBOX_CORE_NAME, singboxCoreVersion } from '../lib/core'
import { usePbox } from '../lib/usePbox'
import { Modal } from './Modal'
import '../styles/pages-settings.css'

const HELP_CARDS: { icon: string; title: string; text: string; wide?: boolean }[] = [
  {
    icon: 'power',
    title: '连接与节点',
    text: 'P-BOX 直接驱动随应用内置的 P-BOX 魔改 sing-box 核心。在「节点」页粘贴分享链接或订阅地址，添加、测速并选择出口。',
  },
  {
    icon: 'route',
    title: '分流规则',
    text: '「分流规则」可添加 / 编辑 / 排序分流分组：代理分组可绑定一个或多个节点（默认故障转移，也支持自动测速或负载均衡），直连 / 拦截分组无需节点；每个分组可绑定规则集与组内规则，也支持自定义域名 / IP 规则指向分组。规则集支持手动更新全部 / 单个、定时自动更新与下载源切换；保存后核心自动重载。',
  },
  {
    icon: 'chart-line',
    title: '流量与日志',
    text: '「流量统计」展示实时吞吐与每日历史流量；「连接日志」保留核心输出与桌面端操作记录，只保存在本机。',
  },
  {
    icon: 'radar',
    title: '网络工具',
    text: '「网络工具」集中 IP 查询、Ping、端口扫描、站点连通、DNS 泄漏检测、多源网络测速（延迟 / 抖动、下载 / 上传、测速源与服务器选择、动画仪表与历史）、证书检测与本地加解密工具；IP 当前出口 / DNS 泄漏 / 代理测速会使用运行中的当前连接。',
  },
  {
    icon: 'palette',
    title: '设置与皮肤',
    text: '三套皮肤只影响界面；窗口外观会自动识别当前系统（macOS / Windows），无需手动切换。混合端口、本地 HTTP / SOCKS5 服务器、局域网、系统代理与 TUN 都在「设置」里；TUN 需要系统权限，当前权限不足时请使用系统代理。',
  },
  {
    icon: 'sliders',
    title: 'DNS、核心与连接',
    text: '「高级」页配置代理 / 直连 DNS、FakeIP 与 DNS 监听并可测试解析；也可查看 P-BOX 魔改 sing-box 核心的版本、路径与来源，查看并断开活动连接。',
  },
  {
    icon: 'shield-check',
    title: '本机数据',
    text: '节点、订阅和分流配置保存在本机。连接代理、解析域名、测速、网络诊断和已授权的定位会访问对应的节点或服务。更新订阅、规则集也会访问相应的提供方，包括按设置执行的定时更新。',
    wide: true,
  },
]

function platformName(platform?: string): string {
  const value = (platform || '').toLowerCase()
  if (value.includes('darwin') || value.includes('mac')) return 'macOS'
  if (value.includes('win')) return 'Windows'
  if (value.includes('linux')) return 'Linux'
  return platform || '—'
}

export function HelpModal({ onClose }: { onClose: () => void }) {
  const { t } = useI18n('shell')
  const { runtime, systemInfo, status, core, isConnected } = usePbox()
  const mod = runtime?.platform === 'darwin' ? '⌘' : 'Ctrl'
  const platform = runtime?.platform || systemInfo?.platform || ''
  const coreVersion = singboxCoreVersion(core, status?.coreVersion)
  const coreText = `${t(PBOX_CORE_NAME)}${coreVersion && coreVersion !== '—' ? ` ${coreVersion}` : ''}`

  return (
    <Modal
      title={t('帮助与关于')}
      subtitle={t('独立桌面端 · 本机核心与数据，一套界面完成连接与分流')}
      onClose={onClose}
      size="lg"
      className="help-modal"
      footer={
        <div className="help-actions">
          <button type="button" className="btn primary" onClick={onClose}>
            {t('知道了')}
          </button>
        </div>
      }
    >
      <div className="help-grid">
        {HELP_CARDS.map((card) => (
          <div key={card.title} className={`help-card${card.wide ? ' help-card-wide' : ''}`}>
            <span className="help-icon">
              <Icon name={card.icon} size={19} />
            </span>
            <h4>{t(card.title)}</h4>
            <p>{t(card.text)}</p>
          </div>
        ))}
      </div>

      <div className="help-shortcuts">
        <h4>{t('快捷键')}</h4>
        <div className="shortcut-grid help-shortcut-grid">
          <span><kbd>{mod}</kbd><kbd>1</kbd></span><em>{t('概览')}</em>
          <span><kbd>{mod}</kbd><kbd>2</kbd></span><em>{t('节点')}</em>
          <span><kbd>{mod}</kbd><kbd>3</kbd></span><em>{t('分流规则')}</em>
          <span><kbd>{mod}</kbd><kbd>4</kbd></span><em>{t('流量统计')}</em>
          <span><kbd>{mod}</kbd><kbd>5</kbd></span><em>{t('连接日志')}</em>
          <span><kbd>{mod}</kbd><kbd>6</kbd></span><em>{t('高级')}</em>
          <span><kbd>{mod}</kbd><kbd>7</kbd></span><em>{t('网络工具')}</em>
          <span><kbd>{mod}</kbd><kbd>,</kbd></span><em>{t('设置')}</em>
          <span><kbd>Esc</kbd></span><em>{t('关闭弹窗')}</em>
        </div>
        <p className="help-shortcut-note">{t('在输入框中输入时不会触发页面快捷键。')}</p>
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

      <div className="help-note help-note-local-proxy">
        <Icon name="server" size={16} />
        <p>
          <strong>{t('本地 HTTP / SOCKS5 代理服务器：')}</strong>
          {t('默认关闭，可在「设置 → 本机端口与测速」开启并自定义端口（默认 HTTP 7892、SOCKS5 7891），与混合端口共用当前节点、模式与分流规则。启用后其它应用可设置')}{' '}
          <code>HTTP_PROXY=http://127.0.0.1:7892</code> {t('或')}{' '}
          <code>ALL_PROXY=socks5://127.0.0.1:7891</code>
          {t('；开启「允许局域网连接」时，已启用的本地 HTTP / SOCKS5 与混合端口会一并暴露给局域网。')}
        </p>
      </div>

      <div className="help-note">
        <Icon name="shield" size={16} />
        <p>
          {t('所有数据保存在本机应用数据目录；界面只与本机回环 API（仅监听 127.0.0.1）及核心 API 通信。')}{' '}
          {t('核心以当前系统用户运行，TUN 模式可能需要管理员 / root 权限。')}
        </p>
      </div>
      <button
        type="button"
        className="text-link help-github"
        onClick={() => void openExternalUrl('https://github.com/Nobody2088/p-box-desktop')}
      >
        {t('访问 P-BOX 项目主页')} <Icon name="arrow-up-right" size={14} />
      </button>
    </Modal>
  )
}
