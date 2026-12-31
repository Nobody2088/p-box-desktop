'use strict';

/**
 * PBox Desktop — Electron main process (standalone).
 *
 * Architecture:
 *   Electron main
 *     ├─ StandaloneEngine (electron/engine.cjs)
 *     │    ├─ local JSON state (nodes, subscriptions, routing, settings)
 *     │    ├─ bundled PBox-modified sing-box core process
 *     │    └─ loopback-only control API (127.0.0.1:<random>) for the renderer
 *     ├─ BrowserWindow (frameless, preload.cjs) loading the React UI
 *     ├─ static file server for packaged renderer (dist/) or Vite in dev
 *     └─ tray / menu-bar icon
 *
 * There is no pbox-server, no bundled web console, no admin/module backend.
 */

const { app, BrowserWindow, screen, Menu, dialog, ipcMain, session, shell, nativeTheme } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { createLogger } = require('./logger.cjs');
const { createStaticServer, DEFAULT_PREFERRED_PORT } = require('./static-server.cjs');
const { StandaloneEngine } = require('./engine.cjs');
const { createTray } = require('./tray.cjs');
const { normalizeLang, tr, updateDialogs } = require('./native-i18n.cjs');

const APP_ID = 'com.pbox.desktop';
const APP_NAME = 'P-BOX';
const IS_DEV = !app.isPackaged;
const DEFAULT_DEV_URL = 'http://127.0.0.1:5175';

// ───────────────────────────── early environment ─────────────────────────────

(function configureUserData() {
  try {
    const override = process.env.PBOX_USER_DATA_DIR;
    if (override && override.trim()) {
      const dir = path.resolve(override.trim());
      fs.mkdirSync(dir, { recursive: true });
      app.setPath('userData', dir);
      return;
    }
    // Keep the existing Chromium profile, storage and single-instance lock.
    {
      const dir = path.join(app.getPath('appData'), app.isPackaged ? 'PBox' : 'PBox-Dev');
      fs.mkdirSync(dir, { recursive: true });
      app.setPath('userData', dir);
    }
  } catch (err) {
    console.error('[pbox] failed to configure userData directory:', err);
  }
})();

if (process.platform === 'win32') {
  try {
    app.setAppUserModelId(APP_ID);
  } catch {
    /* ignore */
  }
}

const state = {
  isDev: IS_DEV,
  isQuitting: false,
  startupPending: true,
  mainWindow: null,
  trayHandle: null,
  trayPending: true,
  backgrounded: false,
  engine: null,
  engineReady: false,
  engineInitPromise: null,
  engineError: null,
  staticServer: null,
  rendererOrigin: null,
  rendererUrl: null,
  rendererMode: IS_DEV ? 'dev-server' : 'static-server',
  fallbackShown: false,
  paths: null,
  log: null,
  lastError: null,
  badge: '',
  language: 'zh',
};

let trialTimeout;
const lifecycle = require('./app-lifecycle.cjs').createLifecycle({
  app, state, platform: process.platform, shutdown,
  onError: err => logError(`lifecycle error: ${errText(err)}`),
});

function errText(err) {
  if (!err) return 'unknown error';
  return err.stack || err.message || String(err);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parsePortEnv(name, fallback) {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) return fallback;
  return n;
}

function parseHttpUrl(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s || s.length > 2048 || /[\u0000-\u001f\u007f]/.test(s)) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!u.hostname) return null;
    return u;
  } catch {
    return null;
  }
}

function isLoopbackHttpUrl(raw) {
  const u = parseHttpUrl(raw);
  if (!u) return false;
  return u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1';
}

function isSameOrigin(a, b) {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

async function openExternalSafe(rawUrl) {
  const u = parseHttpUrl(rawUrl);
  if (!u) return { ok: false, error: '仅允许打开 http/https 外部链接' };
  try {
    await shell.openExternal(u.href);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: errText(err) };
  }
}

// ───────────────────────────── paths / logs ─────────────────────────────

function resolvePaths() {
  const appRoot = globalThis.pboxUpdates?.paths.app || app.getAppPath();
  const resourcesDir = IS_DEV ? path.join(appRoot, 'resources') : process.resourcesPath;
  const userDataDir = app.getPath('userData');
  return {
    isDev: IS_DEV,
    appRoot,
    resourcesDir,
    userDataDir,
    platformKey: `${process.platform}-${process.arch}`,
    logDir: path.join(userDataDir, 'logs'),
    mainLog: path.join(userDataDir, 'logs', 'main.log'),
    coreLog: path.join(userDataDir, 'logs', 'core.log'),
    distDir: path.join(appRoot, 'dist'),
    brandDir: path.join(resourcesDir, 'brand'),
    coresDir: path.join(resourcesDir, 'cores'),
    rulesetsDir: path.join(resourcesDir, 'rulesets'),
    seedFile: path.join(resourcesDir, 'seed', 'state.json'),
    dataDir: path.join(userDataDir, 'desktop-data'),
  };
}

function initLogger() {
  try {
    fs.mkdirSync(state.paths.logDir, { recursive: true });
  } catch {
    /* ignore */
  }
  state.log = createLogger({
    file: state.paths.mainLog,
    mirrorToConsole: IS_DEV || process.env.PBOX_DEBUG === '1',
  });
  process.on('uncaughtException', (err) => {
    state.lastError = errText(err);
    try {
      state.log.error('uncaughtException', err);
    } catch {
      /* ignore */
    }
  });
  process.on('unhandledRejection', (reason) => {
    try {
      state.log.error('unhandledRejection', reason);
    } catch {
      /* ignore */
    }
  });
  state.log.info(
    `P-BOX ${(globalThis.pboxUpdates?.current.app || app.getVersion())} starting (standalone): electron=${process.versions.electron} node=${process.versions.node} platform=${process.platform}-${process.arch} packaged=${app.isPackaged}`,
  );
  state.log.info(`userData=${state.paths.userDataDir} resources=${state.paths.resourcesDir}`);
}

function logInfo(msg) {
  try {
    if (state.log) state.log.info(msg);
  } catch {
    /* ignore */
  }
}
function logWarn(msg) {
  try {
    if (state.log) state.log.warn(msg);
  } catch {
    /* ignore */
  }
}
function logError(msg) {
  try {
    if (state.log) state.log.error(msg);
  } catch {
    /* ignore */
  }
}

// ───────────────────────────── renderer loading ─────────────────────────────

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function uiLanguageFile() {
  return path.join(app.getPath('userData'), 'ui-language-v1');
}
function loadUiLanguage() {
  try {
    return normalizeLang(fs.readFileSync(uiLanguageFile(), 'utf8').trim());
  } catch {
    return 'zh';
  }
}
function saveUiLanguage(lang) {
  try {
    fs.mkdirSync(path.dirname(uiLanguageFile()), { recursive: true });
    fs.writeFileSync(uiLanguageFile(), normalizeLang(lang), { mode: 0o600 });
  } catch {
    /* best effort; renderer prefs remain authoritative */
  }
}

function buildFallbackHtml({ title, message, detail } = {}) {
  const lang = normalizeLang(state.language);
  const T = (key, vars) => tr(lang, key, vars);
  return `<!doctype html><html lang="${lang === 'en' ? 'en' : 'zh-CN'}"><head><meta charset="utf-8"><title>${escapeHtml(title || 'P-BOX')}</title>
<style>html,body{height:100%;margin:0}body{display:grid;place-items:center;background:#eef4fc;color:#14213d;font:14px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;padding:24px;box-sizing:border-box}
.card{max-width:560px;background:#fff;border:1px solid #dbe4f1;border-radius:22px;padding:30px;box-shadow:0 20px 70px #1c40851a}
h1{font-size:22px;margin:0 0 10px}p{line-height:1.7;color:#5b6b82;margin:0 0 12px}pre{font-size:11px;line-height:1.6;white-space:pre-wrap;word-break:break-word;background:#f1f5fb;border-radius:12px;padding:12px;color:#4a5a72;max-height:220px;overflow:auto}</style></head>
<body><div class="card"><h1>${escapeHtml(title || T('loadErrorTitle'))}</h1><p>${escapeHtml(message || '')}</p>${detail ? `<pre>${escapeHtml(detail)}</pre>` : ''}<p>${escapeHtml(T('fallbackFooter'))}</p></div></body></html>`;
}

function showFallbackPage(win, payload) {
  try {
    state.fallbackShown = true;
    if (win && !win.isDestroyed()) {
      void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(buildFallbackHtml(payload))}`);
    }
  } catch {
    /* ignore */
  }
}

async function prepareRenderer() {
  if (IS_DEV) {
    const raw = process.env.PBOX_DEV_URL || DEFAULT_DEV_URL;
    let url;
    try {
      url = new URL(raw);
    } catch {
      throw new Error(`无效的 PBOX_DEV_URL: ${raw}`);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('PBOX_DEV_URL 必须是 http/https 地址');
    state.rendererUrl = url.href.endsWith('/') ? url.href : `${url.href}/`;
    state.rendererOrigin = url.origin;
    state.rendererMode = 'dev-server';
    return;
  }
  const indexFile = path.join(state.paths.distDir, 'index.html');
  if (!fs.existsSync(indexFile)) {
    throw new Error(`找不到已构建的界面：${indexFile}。请先运行 npm run build:renderer。`);
  }
  const server = createStaticServer({
    root: state.paths.distDir,
    preferredPort: parsePortEnv('PBOX_STATIC_PORT', DEFAULT_PREFERRED_PORT),
    log: (level, msg) => (level === 'warn' ? logWarn(msg) : logInfo(msg)),
  });
  const port = await server.start();
  state.staticServer = server;
  state.rendererOrigin = server.origin;
  state.rendererUrl = `${server.origin}/index.html`;
  state.rendererMode = 'static-server';
  logInfo(`renderer static server: ${state.rendererUrl}`);
}

function loadRenderer(win) {
  if (!win || win.isDestroyed() || !state.rendererUrl) return;
  logInfo(`loading renderer: ${state.rendererUrl}`);
  void win.loadURL(state.rendererUrl).catch((err) => {
    logWarn(`loadURL failed: ${errText(err)}`);
  });
}

function windowIconPath() {
  if (!state.paths) return undefined;
  const candidates = process.platform === 'darwin' ? ['icon.png'] : ['icon.ico', 'icon.png'];
  for (const name of candidates) {
    const p = path.join(state.paths.brandDir, name);
    try {
      if (fs.existsSync(p)) return p;
    } catch {
      /* ignore */
    }
  }
  return undefined;
}

function baseWebPreferences(extra = {}) {
  return {
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    spellcheck: false,
    ...extra,
  };
}

function createMainWindow() {
  if (state.mainWindow && !state.mainWindow.isDestroyed()) return state.mainWindow;
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const width = Math.min(1080, Math.max(1, area.width - 40));
  const height = Math.min(700, Math.max(1, area.height - 40));
  const win = new BrowserWindow({
    width, height,
    minWidth: Math.min(960, width),
    minHeight: Math.min(620, height),
    x: area.x + Math.floor((area.width - width) / 2),
    y: area.y + Math.floor((area.height - height) / 2),
    show: false,
    frame: false,
    title: APP_NAME,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#10162a' : '#f4f8fd',
    icon: windowIconPath(),
    webPreferences: baseWebPreferences({
      preload: path.join(__dirname, 'preload.cjs'),
      backgroundThrottling: false,
      devTools: IS_DEV || process.env.PBOX_DEVTOOLS === '1',
    }),
  });
  state.mainWindow = win;
  state.fallbackShown = false;

  const wc = win.webContents;
  wc.on('will-navigate', (event, url) => {
    if (state.rendererOrigin && isSameOrigin(url, state.rendererOrigin)) return;
    event.preventDefault();
    logWarn(`blocked main-window navigation to ${url}`);
    if (parseHttpUrl(url)) void openExternalSafe(url);
  });
  wc.on('will-redirect', (event, url) => {
    if (state.rendererOrigin && isSameOrigin(url, state.rendererOrigin)) return;
    event.preventDefault();
  });
  wc.setWindowOpenHandler(({ url }) => {
    const u = parseHttpUrl(url);
    if (u) void openExternalSafe(u.href);
    return { action: 'deny' };
  });
  wc.on('will-attach-webview', (event) => event.preventDefault());

  win.once('ready-to-show', () => {
    if (!win.isDestroyed() && !state.backgrounded && !state.isQuitting) win.show();
  });

  win.on('close', (event) => {
    if (!state.isQuitting) {
      event.preventDefault();
      try {
        if (!lifecycle.background()) win.hide();
      } catch {
        /* ignore */
      }
      logInfo('main window hidden to tray (local core keeps running)');
    }
  });

  win.on('closed', () => {
    if (state.mainWindow === win) state.mainWindow = null;
  });

  win.on('maximize', () => {
    if (!win.isDestroyed()) win.webContents.send('pbox:maximized-changed', true);
  });
  win.on('unmaximize', () => {
    if (!win.isDestroyed()) win.webContents.send('pbox:maximized-changed', false);
  });
  win.on('enter-full-screen', () => {
    if (!win.isDestroyed()) win.webContents.send('pbox:maximized-changed', true);
  });
  win.on('leave-full-screen', () => {
    if (!win.isDestroyed()) win.webContents.send('pbox:maximized-changed', win.isMaximized());
  });
  win.on('focus', () => {
    if (!win.isDestroyed()) win.webContents.send('pbox:focus-changed', true);
  });
  win.on('blur', () => {
    if (!win.isDestroyed()) win.webContents.send('pbox:focus-changed', false);
  });

  wc.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    logError(`main window did-fail-load: ${errorCode} ${errorDescription} ${validatedURL}`);
    if (state.fallbackShown) return;
    showFallbackPage(win, {
      title: IS_DEV ? tr(state.language, 'devConnectTitle') : tr(state.language, 'loadErrorTitle'),
      message: IS_DEV
        ? tr(state.language, 'devConnectMessage', { url: state.rendererUrl || '' })
        : tr(state.language, 'staticLoadMessage', { url: state.rendererUrl || '' }),
      detail: tr(state.language, 'errorDetail', { error: errorDescription || errorCode, url: validatedURL || '-' }),
    });
  });
  wc.on('render-process-gone', (_event, details) => {
    logError(`renderer process gone: ${JSON.stringify(details)}`);
    if (!details || details.reason === 'clean-exit' || state.isQuitting) return;
    setTimeout(() => {
      if (win.isDestroyed() || !state.rendererUrl) return;
      logInfo('reloading renderer after crash');
      state.fallbackShown = false;
      void win.loadURL(state.rendererUrl).catch((err) => logError(`renderer reload failed: ${errText(err)}`));
    }, 800);
  });

  loadRenderer(win);
  return win;
}

function showMainWindow() {
  if (state.isQuitting) return;
  lifecycle.foreground();
  // activate / second-instance can arrive while onReady is restoring data.
  // Remember the foreground intent, but let startup own the first renderer.
  if (state.startupPending) return;
  try {
    if (process.platform === 'darwin' && typeof app.show === 'function') app.show();
  } catch {
    /* ignore */
  }
  let win = state.mainWindow;
  if (!win || win.isDestroyed()) win = createMainWindow();
  try {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  } catch (err) {
    logWarn(`showMainWindow failed: ${errText(err)}`);
  }
}

function closeMainWindowToTray() {
  const win = state.mainWindow;
  if (!win || win.isDestroyed()) {
    app.quit();
    return;
  }
  try {
    win.close();
  } catch {
    /* ignore */
  }
}

// ───────────────────────────── engine lifecycle ─────────────────────────────

function createEngine() {
  state.engine = new StandaloneEngine({
    appRoot: state.paths.appRoot,
    resourcesDir: state.paths.resourcesDir,
    userDataDir: state.paths.userDataDir,
    version: (globalThis.pboxUpdates?.current.app || app.getVersion()),
    isDev: IS_DEV,
    logDir: state.paths.logDir,
  });
}

async function ensureEngine() {
  if (state.engineReady) return state.engine;
  if (state.engineInitPromise) return state.engineInitPromise;
  state.engineInitPromise = (async () => {
    try {
      if (!state.engine) createEngine();
      await state.engine.init();
      state.engineReady = true;
      state.engineError = null;
      logInfo(`standalone engine ready: api=${state.engine.apiBase}`);
      if (state.trayHandle) {
        state.trayHandle.update({ running: state.engine.running });
      }
      return state.engine;
    } catch (err) {
      state.engineError = errText(err);
      logError(`engine init failed: ${state.engineError}`);
      throw err;
    } finally {
      state.engineInitPromise = null;
    }
  })();
  return state.engineInitPromise;
}

function enginePayload() {
  const engine = state.engine;
  if (!engine || !state.engineReady) {
    return {
      status: 'error',
      error: state.engineError || '本机引擎尚未初始化',
      logTail: engine ? engine.getLogs(40) : [],
    };
  }
  const st = engine.getStatus();
  return {
    status: st.running ? 'running' : 'stopped',
    running: st.running,
    error: null,
    port: engine.apiPort,
    dataDir: engine.dataDir,
    logs: engine.logFile,
    logTail: engine.getLogs(30),
  };
}

function buildBootstrapInfo() {
  const engine = state.engineReady ? state.engine : null;
  return {
    mode: 'desktop',
    platform: process.platform,
    appId: APP_ID,
    version: (globalThis.pboxUpdates?.current.app || app.getVersion()),
    isDev: IS_DEV,
    userDataDir: state.paths ? state.paths.userDataDir : app.getPath('userData'),
    apiBase: engine ? engine.apiBase : null,
    token: engine ? engine.token : null,
    engine: enginePayload(),
    consoleAvailable: false,
  };
}

function tailFile(file, maxBytes = 32 * 1024) {
  try {
    const stat = fs.statSync(file);
    const len = Math.min(stat.size, maxBytes);
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, Math.max(0, stat.size - len));
      return buf.toString('utf8').split(/\r?\n/).filter(Boolean).slice(-80);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return [];
  }
}

function buildDiagnostics() {
  const engine = state.engine;
  return {
    app: {
      name: APP_NAME,
      appId: APP_ID,
      version: (globalThis.pboxUpdates?.current.app || app.getVersion()),
      isPackaged: app.isPackaged,
      isDev: IS_DEV,
      platform: process.platform,
      arch: process.arch,
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
    },
    paths: state.paths
      ? {
          userDataDir: state.paths.userDataDir,
          logDir: state.paths.logDir,
          mainLog: state.paths.mainLog,
          coreLog: state.paths.coreLog,
          dataDir: state.paths.dataDir,
          distDir: state.paths.distDir,
          resourcesDir: state.paths.resourcesDir,
          coresDir: state.paths.coresDir,
          rulesetsDir: state.paths.rulesetsDir,
          seedFile: state.paths.seedFile,
          brandDir: state.paths.brandDir,
        }
      : null,
    renderer: {
      mode: state.rendererMode,
      url: state.rendererUrl,
      origin: state.rendererOrigin,
      fallbackShown: state.fallbackShown,
    },
    engine: engine ? engine.getDiagnostics() : null,
    engineReady: state.engineReady,
    engineError: state.engineError,
    trayAvailable: !!state.trayHandle,
    logTail: engine ? engine.getLogs(50) : [],
    mainLogTail: state.paths ? tailFile(state.paths.mainLog) : [],
    lastError: state.lastError,
    badge: state.badge,
  };
}

async function restartEngineFromIpc() {
  try {
    await ensureEngine();
    await state.engine.restartFromMain();
    const payload = enginePayload();
    if (!state.engineError && state.engineReady) {
      return {
        ok: true,
        apiBase: state.engine.apiBase,
        token: state.engine.token,
        engine: payload,
      };
    }
    return { ok: false, error: state.engineError || '引擎重启失败', apiBase: state.engine?.apiBase || null, token: state.engine?.token || null, engine: payload };
  } catch (err) {
    logError(`restartEngine failed: ${errText(err)}`);
    return {
      ok: false,
      error: err && err.message ? err.message : String(err),
      apiBase: state.engine?.apiBase || null,
      token: state.engine?.token || null,
      engine: enginePayload(),
    };
  }
}

// ───────────────────────────── tray / menu ─────────────────────────────

let quick
function createTrayHandle() {
  state.quickPanel=quick=require('./quick.cjs').createQuick({state,showMainWindow,baseWebPreferences,logWarn})
  try {
    state.trayHandle = createTray({
      brandDir: state.paths.brandDir,
      platform: process.platform,
      version: (globalThis.pboxUpdates?.current.app || app.getVersion()),
      onShow: () => showMainWindow(),
      onQuick: () => quick.toggle(),
      onRestartEngine: () => {
        // Nothing to reload while the proxy core is stopped. The tray item is
        // disabled in that state; keep this guard for stale menus / races.
        if (!state.engine?.running) return;
        // Route through the same renderer lock as the settings button.
        showMainWindow();
        const wc = state.mainWindow?.webContents;
        if (wc && !wc.isDestroyed() && isMainSender(wc) && !state.fallbackShown) {
          wc.send('quick:command', { action: 'restart', id: 0 });
        }
      },
      onQuit: lifecycle.requestExit,
      onLog: (msg) => logWarn(msg),
      language: state.language,
    });
  } catch (err) {
    state.trayHandle = null;
    logError(`failed to create tray: ${errText(err)}`);
  }
}

function buildAppMenu() {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
    return;
  }
  const T = (key) => tr(state.language, key);
  const template = [
    {
      label: 'P-BOX',
      submenu: [
        { role: 'about', label: T('about') },
        { type: 'separator' },
        { label: T('showMain'), accelerator: 'Command+Shift+H', click: () => showMainWindow() },
        { type: 'separator' },
        { role: 'hide', label: T('hide') },
        { role: 'hideOthers', label: T('hideOthers') },
        { role: 'unhide', label: T('unhide') },
        { type: 'separator' },
        { label: T(lifecycle.canBackground() ? 'background' : 'quit'), accelerator: 'Command+Q', click: () => app.quit() },
      ],
    },
    {
      label: T('edit'),
      submenu: [
        { role: 'undo', label: T('undo') },
        { role: 'redo', label: T('redo') },
        { type: 'separator' },
        { role: 'cut', label: T('cut') },
        { role: 'copy', label: T('copy') },
        { role: 'paste', label: T('paste') },
        { role: 'selectAll', label: T('selectAll') },
      ],
    },
    {
      label: T('view'),
      submenu: [
        ...(IS_DEV
          ? [
              { role: 'reload', label: T('reload') },
              { role: 'forceReload', label: T('forceReload') },
              { role: 'toggleDevTools', label: T('devtools') },
              { type: 'separator' },
            ]
          : []),
        { role: 'resetZoom', label: T('actualSize') },
        { role: 'zoomIn', label: T('zoomIn') },
        { role: 'zoomOut', label: T('zoomOut') },
        { type: 'separator' },
        { role: 'togglefullscreen', label: T('toggleFullscreen') },
      ],
    },
    {
      label: T('window'),
      submenu: [
        { role: 'minimize', label: T('minimize') },
        { role: 'close', label: T('closeWindow') },
        { type: 'separator' },
        { role: 'front', label: T('bringAllFront') },
      ],
    },
    {
      label: T('help'),
      submenu: [
        {
          label: T('openLogs'),
          click: () => {
            void shell.openPath(state.paths.logDir);
          },
        },
        {
          label: T('openUserData'),
          click: () => {
            void shell.openPath(state.paths.userDataDir);
          },
        },
      ],
    },
  ];
  try {
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  } catch (err) {
    logWarn(`failed to build app menu: ${errText(err)}`);
  }
}

async function shutdown() {
  clearTimeout(trialTimeout);
  globalThis.pboxUpdates?.dispose();
  quick?.destroy()
  logInfo('shutdown: stopping local core + servers');
  const engine = state.engine;
  const stopPromise = (async () => {
    try {
      if (engine) await engine.shutdown();
    } catch (err) {
      logWarn(`engine shutdown failed: ${errText(err)}`);
    }
  })();
  const timedOut = await Promise.race([stopPromise.then(() => false), sleep(45000).then(() => true)]);
  if (timedOut) {
    logWarn('engine shutdown timed out; forcing child kill');
    try {
      if (engine && engine.child) engine.child.kill('SIGKILL');
    } catch {
      /* ignore */
    }
  }
  try {
    if (state.staticServer) await state.staticServer.close();
  } catch (err) {
    logWarn(`static server close failed: ${errText(err)}`);
  }
  try {
    if (state.trayHandle) state.trayHandle.destroy();
  } catch {
    /* ignore */
  }
  state.trayHandle = null;
  logInfo('shutdown complete');
  try {
    if (state.log) state.log.close();
  } catch {
    /* ignore */
  }
}

// ───────────────────────────── IPC ─────────────────────────────

function isMainSender(sender) {
  try {
    const win = state.mainWindow;
    return !!(win && !win.isDestroyed() && win.webContents === sender);
  } catch {
    return false;
  }
}

function registerIpc() {
  const handle = (channel, fn) => {
    ipcMain.handle(channel, async (event, ...args) => {
      if (!isMainSender(event.sender)) throw new Error('pbox: IPC sender is not trusted');
      try {
        const frame = event.senderFrame;
        if (frame && event.sender.mainFrame && frame !== event.sender.mainFrame) {
          throw new Error('pbox: IPC from sub-frame is not allowed');
        }
      } catch (err) {
        if (err && /sub-frame/.test(err.message || '')) throw err;
      }
      return fn(event, ...args);
    });
  };

  handle('pbox:updates',(e,kind,action,payload)=>{
    if (!e.senderFrame || e.senderFrame!==e.sender.mainFrame || !isSameOrigin(e.senderFrame.url,state.rendererOrigin) || !globalThis.pboxUpdates) throw Error('当前环境无法执行更新');
    return globalThis.pboxUpdates.ipc(kind,action,payload);
  });
  const backup = require('./backup.cjs').controller({app,state,dialog,requestExit:lifecycle.requestExit});
  handle('pbox:backup', (e,action,payload) => {
    if (!e.senderFrame || e.senderFrame!==e.sender.mainFrame || !isSameOrigin(e.senderFrame.url,state.rendererOrigin)) throw Error('未授权');
    return backup(action,payload);
  });
  handle('pbox:set-language', (event, language) => {
    if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame ||
        !isSameOrigin(event.senderFrame.url, state.rendererOrigin)) {
      throw new Error('Unauthorized');
    }
    state.language = normalizeLang(language);
    saveUiLanguage(state.language);
    quick?.setLanguage(state.language);
    buildAppMenu();
    if (state.trayHandle && typeof state.trayHandle.setLanguage === 'function') {
      state.trayHandle.setLanguage(state.language);
    }
    return { ok: true, language: state.language };
  });

  const origin = require('./origin.cjs').createOrigin({
    file: path.join(app.getPath('userData'), 'origin-consent-v1'),
    blocked: () => {
      const engine = state.engine;
      return !state.engineReady || !engine || engine.running || engine.stopping ||
        !!engine.child || !!engine.state?.systemProxy?.enabled;
    },
  });
  handle('pbox:origin', (event, action, lang) => {
    if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame ||
        !isSameOrigin(event.senderFrame.url, state.rendererOrigin) ||
        !['check', 'once', 'enable', 'clear'].includes(action)) return null;
    return origin(action, lang === 'en' ? 'en' : 'zh-CN');
  });

  handle('pbox:bootstrap', async () => {
    try {
      await ensureEngine();
    } catch {
      /* enginePayload / bootstrap report the error to BootGate */
    }
    if (state.trayHandle && state.engineReady) {
      state.trayHandle.update({ running: state.engine.running });
    }
    const firstLaunch = !state.didBootstrap;
    if (state.engineReady) state.didBootstrap = true;
    if (firstLaunch && state.engineReady && !state.fallbackShown) globalThis.pboxUpdates?.finish();
    const restoredPrefs = state.restoredPrefs;
    if (state.engineReady) state.restoredPrefs = undefined;
    return { ...buildBootstrapInfo(), restoredPrefs, firstLaunch: firstLaunch && !restoredPrefs && !state.resumed };
  });

  handle('pbox:diagnostics', async () => buildDiagnostics());

  handle('pbox:restart-engine', async () => restartEngineFromIpc());

  handle('pbox:open-external', async (_event, url) => {
    if (typeof url !== 'string') return { ok: false, error: 'URL 必须是字符串' };
    return openExternalSafe(url);
  });

  handle('pbox:quit', async () => {
    setTimeout(() => app.quit(), 60);
    return { ok: true };
  });

  handle('pbox:set-badge', async (_event, value) => {
    let text = '';
    if (value === null || value === undefined || value === 0 || value === '') text = '';
    else if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 9999) text = String(Math.floor(value));
    else if (typeof value === 'string' && value.length <= 8) text = value;
    else return { ok: false, error: '角标值无效' };
    state.badge = text;
    try {
      if (process.platform === 'darwin' && app.dock) app.dock.setBadge(text);
    } catch {
      /* ignore */
    }
    return { ok: true, badge: text };
  });

  handle('pbox:window-minimize', async () => {
    const win = state.mainWindow;
    if (win && !win.isDestroyed()) win.minimize();
    return { ok: true };
  });
  handle('pbox:window-toggle-maximize', async () => {
    const win = state.mainWindow;
    if (!win || win.isDestroyed()) return { ok: false, maximized: false };
    if (win.isFullScreen()) win.setFullScreen(false);
    else if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return { ok: true, maximized: win.isMaximized() };
  });
  handle('pbox:window-is-maximized', async () => {
    const win = state.mainWindow;
    if (!win || win.isDestroyed()) return false;
    return win.isMaximized() || win.isFullScreen();
  });
  handle('pbox:window-close', async () => {
    closeMainWindowToTray();
    return { ok: true };
  });
  handle('pbox:reload-renderer', async () => {
    const win = state.mainWindow;
    if (!win || win.isDestroyed()) return { ok: false, error: '主窗口不存在' };
    if (!state.rendererUrl) return { ok: false, error: '界面资源不存在' };
    state.fallbackShown = false;
    loadRenderer(win);
    return { ok: true };
  });
}

// ───────────────────────────── session ─────────────────────────────

function configureSession() {
  try {
    const ses = session.defaultSession;
    const allowed = new Set(['clipboard-read', 'clipboard-sanitized-write', 'fullscreen']);
    ses.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(allowed.has(permission));
    });
    ses.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));
  } catch (err) {
    logWarn(`configureSession failed: ${errText(err)}`);
  }
}

// ───────────────────────────── app lifecycle ─────────────────────────────

async function onReady() {
  try {
    state.language = loadUiLanguage();
    app.setAboutPanelOptions({
      applicationName: APP_NAME,
      applicationVersion: (globalThis.pboxUpdates?.current.app || app.getVersion()),
      version: (globalThis.pboxUpdates?.current.app || app.getVersion()),
      copyright: tr(state.language, 'aboutCopyright'),
    });
    state.paths = resolvePaths();
    initLogger();
    logInfo(`paths: ${JSON.stringify(state.paths)}`);
    configureSession();
    registerIpc();
    buildAppMenu();
    await prepareRenderer();

    const restore = await require('./backup.cjs').activate(app.getPath('userData'));
    createEngine();
    createTrayHandle();
    lifecycle.trayReady();
    if (process.platform === 'darwin' && !lifecycle.canBackground()) buildAppMenu();
    // Start the local engine/control API before creating the window so the
    // renderer's first bootstrap call resolves immediately. Failures are
    // reported through BootGate (bootstrap) instead of crashing the app.
    try {
      await ensureEngine();
      if (globalThis.pboxUpdates?.trials.includes('core') && state.engine._enabledNodes().length) {
        await state.engine._writeRuntimeConfig(true,true);
      }
      state.resumed = await globalThis.pboxUpdates?.restore();
      if (restore) { await restore.commit(); state.restoredPrefs = restore.ui; }
    } catch (error) {
      if (globalThis.pboxUpdates?.trials.length) { app.relaunch(); lifecycle.requestExit(); return; }
      if (process.argv.some(arg=>arg.startsWith('--pb-resume=')) && globalThis.pboxUpdates?.pendingFull?.()) { lifecycle.requestExit(); return; }
      if (restore) {
        await state.engine.shutdown().catch(()=>{});
        await restore.rollback();
        throw new Error('备份无法启动，已撤销恢复。请重新打开应用。');
      }
    }
    state.startupPending = false;
    if (state.isQuitting) return;
    createMainWindow();
    logInfo('P-BOX desktop ready (standalone)');
  } catch (err) {
    state.lastError = errText(err);
    if (state.trayPending) {
      lifecycle.trayReady();
      if (process.platform === 'darwin') buildAppMenu();
    }
    logError(`fatal startup error: ${state.lastError}`);
    try {
      dialog.showErrorBox(tr(state.language, 'startupErrorTitle'), `${err && err.message ? err.message : err}\n\n${tr(state.language, 'startupLogLabel')}: ${state.paths ? state.paths.mainLog : ''}`);
    } catch {
      /* ignore */
    }
    try {
      state.startupPending = false;
      if (!state.isQuitting) createMainWindow();
    } catch {
      /* ignore */
    }
  }
}

if (globalThis.pboxUpdates) {
  globalThis.pboxUpdates = require('./update-service.cjs').service({app,state,dialog,previous:globalThis.pboxUpdates,requestExit:lifecycle.requestExit})
  if(globalThis.pboxUpdates.trials.length){
    trialTimeout=setTimeout(()=>{
      if(!state.isQuitting && globalThis.pboxUpdates.trials.length){ app.relaunch(); lifecycle.requestExit() }
    },60000)
    trialTimeout.unref()
  }
}
const gotSingleInstanceLock = !!globalThis.pboxUpdates || app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showMainWindow();
  });
  app.on('activate', () => {
    showMainWindow();
  });
  app.on('window-all-closed', () => {
    if (!state.isQuitting && !state.trayHandle && process.platform !== 'darwin') app.quit();
  });
  app.on('before-quit', lifecycle.beforeQuit);
  app
    .whenReady()
    .then(() => {
      // NSWorkspaceWillPowerOffNotification precedes the normal quit event.
      // Do not cancel the system notification or rely on a second Dock Quit.
      if (process.platform === 'darwin') require('electron').powerMonitor.once('shutdown', lifecycle.requestExit);
      return onReady();
    })
    .catch((err) => {
      logError(`whenReady failed: ${errText(err)}`);
      try {
        dialog.showErrorBox(tr(state.language, 'startupErrorTitle'), errText(err));
      } catch {
        /* ignore */
      }
      app.exit(1);
    });
}
