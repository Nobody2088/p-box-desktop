import { Icon } from '../art'
import { useI18n } from '../i18n'
import type { OsLook } from '../lib/types'

/**
 * Custom frameless window buttons. macOS gets the familiar three dots; Windows
 * gets the caption buttons on the right (the skin places this component there).
 */
export function WindowControls({ os }: { os: OsLook }) {
  const { t } = useI18n('shell')
  const controls = window.pbox?.windowControls
  const call = (action: 'minimize' | 'toggleMaximize' | 'close') => {
    const fn = controls?.[action]
    if (fn) void fn()
  }

  if (os === 'mac') {
    return (
      <div className="windows" role="group" aria-label={t('窗口控制')}>
        <button type="button" className="win-close" aria-label={t('关闭窗口')} title={t('关闭到托盘')} onClick={() => call('close')} />
        <button type="button" className="win-min" aria-label={t('最小化')} title={t('最小化')} onClick={() => call('minimize')} />
        <button type="button" className="win-full" aria-label={t('最大化')} title={t('最大化 / 还原')} onClick={() => call('toggleMaximize')} />
      </div>
    )
  }

  return (
    <div className="windows" role="group" aria-label={t('窗口控制')}>
      <button type="button" aria-label={t('最小化')} title={t('最小化')} onClick={() => call('minimize')}>
        <Icon name="minus" size={17} />
      </button>
      <button type="button" aria-label={t('最大化或还原')} title={t('最大化 / 还原')} onClick={() => call('toggleMaximize')}>
        <Icon name="square" size={13} />
      </button>
      <button type="button" className="win-close" aria-label={t('关闭窗口')} title={t('关闭到托盘')} onClick={() => call('close')}>
        <Icon name="x" size={18} />
      </button>
    </div>
  )
}
