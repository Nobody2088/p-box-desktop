'use strict';

/**
 * Preload for the PBox desktop renderer (new UI).
 *
 * contextIsolation: true, sandbox: true, nodeIntegration: false.
 * Only this explicitly whitelisted bridge is exposed as window.pbox.
 *
 * Channels (all handled + sender-validated in main.cjs):
 *   invoke  pbox:bootstrap            -> BootstrapInfo (waits for engine settle)
 *   invoke  pbox:diagnostics          -> Diagnostics
 *   invoke  pbox:restart-engine       -> { ok, error, apiBase, token, engine }
 *   invoke  pbox:open-external        -> { ok, error? }   (http/https only)
 *   invoke  pbox:quit                 -> { ok }           (ordinary quit, backgrounds on macOS)
 *   invoke  pbox:set-badge            -> { ok }           (number | string | null)
 *   invoke  pbox:window-minimize      -> { ok }
 *   invoke  pbox:window-toggle-maximize -> { ok, maximized }
 *   invoke  pbox:window-close         -> { ok }           (hide to tray)
 *   invoke  pbox:window-is-maximized  -> boolean
 *   on      pbox:maximized-changed    -> boolean
 *   on      pbox:focus-changed        -> boolean
 */

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  if (typeof callback !== 'function') return () => {};
  const listener = (_event, payload) => {
    try {
      callback(payload);
    } catch (err) {
      // A buggy listener must not break the bridge.
      console.error(`[pbox] ${channel} listener failed:`, err);
    }
  };
  ipcRenderer.on(channel, listener);
  return () => {
    try {
      ipcRenderer.removeListener(channel, listener);
    } catch {
      /* ignore */
    }
  };
}

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

const windowControls = {
  minimize: () => invoke('pbox:window-minimize'),
  toggleMaximize: () => invoke('pbox:window-toggle-maximize'),
  close: () => invoke('pbox:window-close'),
  isMaximized: () => invoke('pbox:window-is-maximized'),
  onMaximizedChange: (callback) => subscribe('pbox:maximized-changed', callback),
};

const pbox = {
  quick:{
    phase:(transition,blocked)=>ipcRenderer.send('quick:phase',transition,blocked),
    visible:fn=>{const off=subscribe('quick:visible',fn);ipcRenderer.send('quick:sync');return off},
    command:fn=>subscribe('quick:command',fn),
    done:(id,result)=>ipcRenderer.send('quick:done',id,result),
    update:snapshot=>ipcRenderer.send('quick:update',snapshot)
  },
  origin: (action, lang) => invoke('pbox:origin', action, lang),
  // Identity
  isDesktop: true,

  // Engine / bootstrap
  updates: (kind,action,payload) => invoke('pbox:updates',kind,action,payload),
  backup: (action,payload) => invoke('pbox:backup',action,payload),
  bootstrap: () => invoke('pbox:bootstrap'),
  restartEngine: () => invoke('pbox:restart-engine'),
  getDiagnostics: () => invoke('pbox:diagnostics'),
  onEngineState: (callback) => subscribe('pbox:engine-state', callback),

  // Window controls (frameless self-drawn title bar)
  windowControls,

  // Focus / blur of the main window (optional UI nicety)
  onFocusChange: (callback) => subscribe('pbox:focus-changed', callback),

  // Re-load the renderer URL (recovery from a transient renderer failure)
  reloadRenderer: () => invoke('pbox:reload-renderer'),

  // Shell integration
  openExternal: (url) => invoke('pbox:open-external', url),
  setBadge: (value) => invoke('pbox:set-badge', value),
  setLanguage: (lang) => invoke('pbox:set-language', lang),
  quit: () => invoke('pbox:quit'),
};

try {
  contextBridge.exposeInMainWorld('pbox', Object.freeze(pbox));
} catch (err) {
  // Should never happen; surface it rather than dying silently.
  console.error('[pbox] failed to expose bridge:', err);
}
