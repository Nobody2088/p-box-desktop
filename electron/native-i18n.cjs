'use strict'

/**
 * Main-process strings (application menu, tray, startup/load fallbacks).
 * Renderer preferences live in localStorage; the renderer mirrors the chosen
 * UI language to the main process via `pbox:set-language`, persisted in
 * `<userData>/ui-language-v1` so native chrome matches on the next launch.
 */
const LABELS = {
  zh: {
    backupFilter: 'P-BOX 加密备份', cancel: '取消', restoreRestart: '恢复并重启',
    confirmReplaceTitle: '确认替换本机数据？', confirmReplaceDetail: '节点 {nodes} 个，订阅 {subs} 个，规则 {rules} 条。仅恢复可信来源。重启后自动连接、系统代理、TUN 和局域网共享保持关闭。保留上一份以供回滚。',
    manifestFilter: '选择相邻 ZIP 的签名清单', appLayer: '应用层', coreLayer: '核心', rollbackTitle: '回滚至上一版本？', upgradeTitle: '升级至 {version}？',
    continueRestart: '继续并重启', updateDetail: '请先保存尚未提交的编辑。只会应用通过当前通道签名校验的版本。',
    startupLogLabel: '日志',
    about: '关于 P-BOX', showMain: '显示主窗口', hide: '隐藏 P-BOX', hideOthers: '隐藏其他', unhide: '全部显示', quit: '退出 P-BOX', background: '隐藏窗口并在后台运行',
    edit: '编辑', undo: '撤销', redo: '重做', cut: '剪切', copy: '复制', paste: '粘贴', selectAll: '全选',
    view: '显示', reload: '重新加载界面', forceReload: '强制重新加载界面', devtools: '开发者工具',
    actualSize: '实际大小', zoomIn: '放大', zoomOut: '缩小', toggleFullscreen: '切换全屏幕',
    window: '窗口', minimize: '最小化', closeWindow: '关闭窗口（隐藏到托盘）', bringAllFront: '前置全部窗口',
    help: '帮助', openLogs: '打开日志目录', openUserData: '打开用户数据目录',
    aboutCopyright: 'P-BOX · 独立桌面代理客户端',
    trayShow: '显示 P-BOX', trayRestart: '重载本机代理核心', trayQuit: '退出 P-BOX',
    connecting: '正在连接', disconnecting: '正在断开连接', reloading: '正在重载',
    proxyCoreStatus: '代理核心：{status}', proxyNotConnected: '代理未连接', error: '发生错误', running: '运行中', notConnected: '未连接',
    trayTooltipRunning: 'P-BOX {version} — 代理核心运行中', trayTooltipIdle: 'P-BOX {version} — 独立桌面代理客户端', trayCoreError: '代理核心发生错误',
    loadErrorTitle: 'P-BOX 界面加载失败', startupErrorTitle: 'P-BOX 启动失败',
    devConnectTitle: '无法连接开发服务器', devConnectMessage: '无法连接 Vite 开发服务器（{url}）。请确认 npm run dev 已启动。',
    staticLoadMessage: '无法从本机静态服务加载界面（{url}）。', errorDetail: '错误: {error} ({url})',
    fallbackFooter: '请重新启动 P-BOX；若问题持续出现，请查看应用日志目录。本机代理核心由主进程独立管理，不会因此丢失配置。',
  },
  en: {
    backupFilter: 'P-BOX encrypted backup', cancel: 'Cancel', restoreRestart: 'Restore & Restart',
    confirmReplaceTitle: 'Replace local data?', confirmReplaceDetail: 'Nodes: {nodes}, subscriptions: {subs}, rules: {rules}. Restore only from trusted sources. After restart, auto-connect, system proxy, TUN, and LAN sharing stay off. The previous data is kept for rollback.',
    manifestFilter: 'Choose the signed manifest next to the ZIP', appLayer: 'App layer', coreLayer: 'Core', rollbackTitle: 'Roll back to the previous version?', upgradeTitle: 'Upgrade to {version}?',
    continueRestart: 'Continue & Restart', updateDetail: 'Save any uncommitted edits first. Only versions verified by the current channel signature will be applied.',
    startupLogLabel: 'Log',
    about: 'About P-BOX', showMain: 'Show Main Window', hide: 'Hide P-BOX', hideOthers: 'Hide Others', unhide: 'Show All', quit: 'Quit P-BOX', background: 'Keep Running in Background',
    edit: 'Edit', undo: 'Undo', redo: 'Redo', cut: 'Cut', copy: 'Copy', paste: 'Paste', selectAll: 'Select All',
    view: 'View', reload: 'Reload Interface', forceReload: 'Force Reload Interface', devtools: 'Developer Tools',
    actualSize: 'Actual Size', zoomIn: 'Zoom In', zoomOut: 'Zoom Out', toggleFullscreen: 'Toggle Full Screen',
    window: 'Window', minimize: 'Minimize', closeWindow: 'Close Window (Hide to Tray)', bringAllFront: 'Bring All to Front',
    help: 'Help', openLogs: 'Open Logs Folder', openUserData: 'Open User Data Folder',
    aboutCopyright: 'P-BOX · Standalone desktop proxy client',
    trayShow: 'Show P-BOX', trayRestart: 'Reload Local Proxy Core', trayQuit: 'Quit P-BOX',
    connecting: 'Connecting', disconnecting: 'Disconnecting', reloading: 'Reloading',
    proxyCoreStatus: 'Proxy core: {status}', proxyNotConnected: 'Proxy not connected', error: 'Error', running: 'Running', notConnected: 'Not connected',
    trayTooltipRunning: 'P-BOX {version} — Proxy core running', trayTooltipIdle: 'P-BOX {version} — Standalone desktop proxy client', trayCoreError: 'Proxy core error',
    loadErrorTitle: 'P-BOX failed to load the interface', startupErrorTitle: 'P-BOX failed to start',
    devConnectTitle: 'Unable to reach the dev server', devConnectMessage: 'Could not connect to the Vite dev server ({url}). Make sure npm run dev is running.',
    staticLoadMessage: 'Could not load the interface from the local static server ({url}).', errorDetail: 'Error: {error} ({url})',
    fallbackFooter: 'Restart P-BOX; if the problem persists, check the application log folder. The local proxy core is managed independently by the main process, so your configuration is safe.',
  },
}

function normalizeLang(value) {
  return String(value || '').toLowerCase().startsWith('en') ? 'en' : 'zh'
}

function tr(lang, key, vars) {
  const dict = LABELS[normalizeLang(lang)] || LABELS.zh
  let text = dict[key] ?? LABELS.zh[key] ?? key
  if (vars) text = text.replace(/\{(\w+)\}/g, (m, name) => (Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : m))
  return text
}

// A signed app.asar update can run on the original 0.0.1 bootstrap. That
// bootstrap still owns verification, install and rollback. Translate only its
// native dialog strings without changing the action, version or button IDs.
function updateDialogs(dialog, language, kind) {
  if (language !== 'en') return dialog
  const channel = tr(language, kind === 'core' ? 'coreLayer' : 'appLayer')
  return {
    showOpenDialog(win, options) {
      const filters = options.filters?.map(f => f.name === LABELS.zh.manifestFilter
        ? { ...f, name: LABELS.en.manifestFilter } : f)
      return dialog.showOpenDialog(win, { ...options, filters })
    },
    showMessageBox(win, options) {
      const old = options.detail === LABELS.zh.updateDetail
      if (!old) return dialog.showMessageBox(win, options)
      const m = options.message.match(/^(?:核心|应用层)升级至 ([0-9.]+(?: · r[0-9]+)?)？$/)
      if (!m && !/^(?:核心|应用层)回滚至上一版本？$/.test(options.message))
        return dialog.showMessageBox(win, options)
      return dialog.showMessageBox(win, {
        ...options,
        buttons: [LABELS.en.cancel, LABELS.en.continueRestart],
        message: channel + ' · ' + (m ? tr(language, 'upgradeTitle', {version:m[1]}) : LABELS.en.rollbackTitle),
        detail: LABELS.en.updateDetail,
      })
    },
  }
}

module.exports = { LABELS, normalizeLang, tr, updateDialogs }
