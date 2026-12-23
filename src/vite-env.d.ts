/// <reference types="vite/client" />

import type { ElectronBootstrap, RuntimeInfo } from './lib/types'

declare global {
  type UpdatePolicy={startup:boolean;hours:number;download:boolean;automatic:boolean}
  interface Window {
    pbox?: {
      quick?: import('./lib/quick').QuickBridge
      origin?: (action: 'check' | 'once' | 'enable' | 'clear', lang?: 'zh' | 'en') => Promise<{
        place: {city: string; lon:number; lat:number; at:number} | null
        auto:boolean; blocked:boolean; pending:boolean; error:string
      } | null>
      updates?: (kind:'app'|'core',action:'status'|'check'|'download'|'local'|'rollback'|'repair'|'full'|'prefs',payload?:UpdatePolicy)=>Promise<{version:string;message:string;latest?:string;prefs?:UpdatePolicy;busy?:boolean}>
      backup?: (action:'export'|'import'|'rollback',payload:unknown)=>Promise<string>
      bootstrap: () => Promise<ElectronBootstrap>
      openExternal: (url: string) => Promise<{ ok?: boolean; error?: string } | void>
      quit: () => Promise<void> | void
      setLanguage?: (lang: 'zh' | 'en') => Promise<{ ok?: boolean; language?: string }>
      restartEngine: () => Promise<{
        ok?: boolean
        error?: string
        apiBase?: string | null
        token?: string | null
        engine?: RuntimeInfo['engine']
      }>
      getDiagnostics: () => Promise<{ engine?: RuntimeInfo['engine']; logs?: string[]; [k: string]: unknown }>
      onEngineState?: (cb: (state: { engine?: RuntimeInfo['engine']; apiBase?: string | null; token?: string | null }) => void) => () => void
      setBadge?: (count: number) => Promise<void> | void
      windowControls?: {
        minimize: () => Promise<void> | void
        toggleMaximize: () => Promise<void> | void
        close: () => Promise<void> | void
        isMaximized: () => Promise<boolean>
        onMaximizedChange?: (cb: (maximized: boolean) => void) => () => void
      }
    }
  }
}

export {}
