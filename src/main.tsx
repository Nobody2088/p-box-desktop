import { Component, type ErrorInfo, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/skins.css'
import './styles/app.css'
import {QuickPanel} from './components/QuickPanel'
import App from './App'
import './styles/desktop.css'
import './styles/deep.css'
import './styles/sidebar.css'
import { PboxProvider } from './lib/usePbox'
import { BootGate } from './components/BootGate'
import { Toast } from './components/Toast'
import { getPrefs, setPrefs } from './lib/prefs'
import { translate } from './i18n'

// Apply the saved skin before the first paint so boot / splash screens inherit
// the same CSS variables as the main window.
try {
  const initial = getPrefs()
  document.body.className = [initial.skin, initial.os, 'off', initial.reduceMotion ? 'still' : '']
    .filter(Boolean)
    .join(' ')
} catch {
  document.body.className = 'a mac off'
}

class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[pbox] renderer crash:', error, info.componentStack)
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="boot-screen boot-error-screen" role="alert">
        <div className="boot-error-card">
          <div className="boot-error-mark">!</div>
          <div className="eyebrow">PBOX DESKTOP · RENDERER</div>
          <h1>{translate('shell', '界面遇到了一个错误')}</h1>
          <p className="boot-error-msg">{translate('shell', this.state.error.message || String(this.state.error))}</p>
          <p className="boot-error-help">
            {translate('shell', '可以重载窗口重试；本机代理引擎仍在后台运行，连接不会因此断开。若问题持续出现，请查看应用日志。')}
          </p>
          <div className="boot-error-actions">
            <button type="button" className="btn primary" onClick={() => window.location.reload()}>
              {translate('shell', '重新加载界面')}
            </button>
          </div>
        </div>
      </div>
    )
  }
}

const container = document.getElementById('root')
if (!container) throw new Error('P-BOX: missing #root container')

if(window.quickPanel){
  const sync=(language:'zh'|'en')=>{
    if(language!==getPrefs().language)setPrefs({language})
    document.title=language==='en'?'P-BOX Quick Panel':'P-BOX 快捷面板'
  }
  sync(window.quickPanel.language())
  window.quickPanel.onLanguage(sync)
  document.body.className='quick-body'
  createRoot(container).render(<QuickPanel bridge={window.quickPanel}/>)
}else createRoot(container).render(
  <PboxProvider>
    <BootGate>
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    </BootGate>
    <Toast />
  </PboxProvider>,
)
