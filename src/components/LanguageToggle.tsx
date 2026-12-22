import { Icon } from '../art'
import { useI18n } from '../i18n'
import { cn } from '../lib/format'
import '../styles/i18n.css'

export type LanguageToggleVariant = 'rail' | 'setting' | 'quick'

/**
 * One-click language control.
 * - `rail`: sidebar row (shows the target language: English in zh mode, 中文 in en mode)
 * - `setting`: explicit two-option segmented control in Settings → Appearance
 * - `quick`: compact control for the tray quick panel
 */
export function LanguageToggle({ variant = 'rail', className }: { variant?: LanguageToggleVariant; className?: string }) {
  const { lang, setLang, t } = useI18n('common')
  if (variant === 'setting') {
    return (
      <div
        id="pb-language-switch"
        className={cn('pb-lang-seg', className)}
        role="group"
        aria-label={t('界面语言')}
      >
        <button
          id="pb-lang-zh"
          type="button"
          className={cn('pb-lang-opt', lang === 'zh' && 'is-active')}
          aria-pressed={lang === 'zh'}
          onClick={() => setLang('zh')}
        >
          <span>中文</span>
          <small>ZH</small>
        </button>
        <button
          id="pb-lang-en"
          type="button"
          className={cn('pb-lang-opt', lang === 'en' && 'is-active')}
          aria-pressed={lang === 'en'}
          onClick={() => setLang('en')}
        >
          <span>English</span>
          <small>EN</small>
        </button>
      </div>
    )
  }
  const nextLabel = lang === 'zh' ? 'English' : '中文'
  // The target-language label (English / 中文) is intentionally shown in its own
  // language; the accessible name follows the current UI language.
  const aria = lang === 'zh' ? t('切换界面语言为英文') : t('切换界面语言为中文')
  return (
    <button
      id={variant === 'quick' ? 'pb-quick-lang' : 'pb-lang-toggle'}
      type="button"
      className={cn('pb-lang-rail', variant === 'quick' && 'is-quick', 'no-drag', className)}
      onClick={() => {
        const next = lang === 'zh' ? 'en' : 'zh'
        if (variant === 'quick' && window.quickPanel) {
          void window.quickPanel.action('language', next).catch(() => {})
        } else setLang(next)
      }}
      aria-label={aria}
      title={aria}
    >
      <Icon name="globe" size={variant === 'quick' ? 15 : 20} />
      <span>{nextLabel}</span>
      <em aria-hidden="true">{lang === 'zh' ? 'EN' : 'ZH'}</em>
    </button>
  )
}
