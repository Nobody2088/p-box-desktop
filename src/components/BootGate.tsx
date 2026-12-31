import { useState, type ReactNode } from 'react'
import { Icon } from '../art'
import { useI18n } from '../i18n'
import { usePbox } from '../lib/usePbox'

/**
 * Gate that shows a branded splash while the loopback PBox engine initialises,
 * and a helpful diagnostic screen if it cannot start.
 */
export function BootGate({ children }: { children: ReactNode }) {
  const { t } = useI18n('shell')
  const { phase, bootError, retryBoot, runtime } = usePbox()
  const [retrying, setRetrying] = useState(false)
  const [copied, setCopied] = useState(false)

  if (phase === 'ready') return <>{children}</>

  if (phase === 'booting') {
    return (
      <div className="boot-screen" role="status" aria-live="polite">
        <div className="boot-glow" aria-hidden="true" />
        <div className="boot-card">
          <div className="boot-logo">
            <img src="./logo.svg" alt="" width={52} height={52} />
          </div>
          <div className="boot-word">P-BOX</div>
          <div className="boot-bar"><i /></div>
          <h1>{t('正在唤醒本机引擎')}</h1>
          <p>{t('准备节点、规则与代理核心…')}</p>
          <div className="boot-steps">
            <span><Icon name="shield-check" size={14} /> {t('仅本机监听')}</span>
            <span><Icon name="layers" size={14} /> {t('本机核心就绪后进入')}</span>
          </div>
        </div>
        <small className="boot-foot">P-BOX Desktop {runtime?.version || ''}</small>
      </div>
    )
  }

  const copyDiagnostics = async () => {
    const text = [bootError?.message ? t(bootError.message) : t('未知错误'), ...(bootError?.logTail || [])].join('\n')
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard can be unavailable; the log is already visible below.
    }
  }

  const retry = async () => {
    setRetrying(true)
    try {
      await retryBoot()
    } finally {
      setRetrying(false)
    }
  }

  return (
    <div className="boot-screen boot-error-screen" role="alert">
      <div className="boot-error-card">
        <div className="boot-error-mark"><Icon name="shield" size={26} /></div>
        <div className="eyebrow">PBOX DESKTOP · ENGINE</div>
        <h1>{t('本机引擎没有成功启动')}</h1>
        <p className="boot-error-msg">{bootError?.message ? t(bootError.message) : t('未知错误')}</p>
        {!!bootError?.logTail.length ? (
          <pre className="boot-log" aria-label={t('引擎错误日志')}>{(bootError.logTail || []).slice(-14).join('\n')}</pre>
        ) : (
          <div className="boot-tip">
            {t('请确认应用资源完整；如果这是首次启动，稍等片刻后重试通常可以成功。')}
          </div>
        )}
        <div className="boot-error-actions">
          <button type="button" className="btn primary" disabled={retrying} onClick={() => void retry()}>
            <Icon name="rotate-cw" size={16} /> {retrying ? t('正在重启引擎…') : t('重新启动本机引擎')}
          </button>
          <button type="button" className="btn ghost" onClick={() => void copyDiagnostics()}>
            <Icon name={copied ? 'check' : 'file-text'} size={16} /> {copied ? t('已复制诊断') : t('复制诊断信息')}
          </button>
          {window.pbox?.quit && (
            <button type="button" className="btn ghost" onClick={() => void window.pbox?.quit()}>
              {t(/mac/i.test(navigator.platform) ? '关闭窗口' : '退出 P-BOX')}
            </button>
          )}
        </div>
        <p className="boot-error-help">
          {t('仍然失败？请检查')} <code>~/Library/Application Support/PBox/logs/engine.log</code>{t('（macOS）或')}
          <code> %APPDATA%\\PBox\\logs\\engine.log</code>{t('（Windows），或重新安装应用。')}
        </p>
      </div>
    </div>
  )
}
