'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const Module = require('node:module')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

// Exercise the real onReady / IPC registration with a deferred engine and no GUI.
function launch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbox-window-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const windows = [], handlers = new Map()
  let ready, resume, restarts = 0
  const initialized = new Promise(resolve => { resume = resolve })
  const app = Object.assign(new EventEmitter(), {
    isPackaged: false, isReady: () => true, requestSingleInstanceLock: () => true,
    getPath: () => dir, setPath() {}, getAppPath: () => dir, getVersion: () => 'test',
    setAboutPanelOptions() {}, dock: { isVisible: () => true },
    whenReady: () => ({ then(fn) { ready = fn(); return ready } }),
  })
  class BrowserWindow extends EventEmitter {
    constructor() {
      super()
      this.webContents = Object.assign(new EventEmitter(), { mainFrame: {}, setWindowOpenHandler() {} })
      windows.push(this)
    }
    async loadURL(url) { this.webContents.mainFrame.url = url }
    isDestroyed() { return !!this.destroyed }
    isMinimized() { return false }
    show() {}
    focus() {}
  }
  const mocks = {
    electron: {
      app, BrowserWindow, powerMonitor: new EventEmitter(), nativeTheme: {},
      Menu: { setApplicationMenu() {}, buildFromTemplate() {} },
      screen: { getCursorScreenPoint() {}, getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1200, height: 800 } }) },
      ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
      session: { defaultSession: { setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
    },
    './engine.cjs': { StandaloneEngine: class {
      init() { app.emit('activate'); app.emit('second-instance'); return initialized }
      getStatus() { return { running: false } }
      getLogs() { return [] }
      async restartFromMain() { restarts++ }
    } },
    './logger.cjs': { createLogger: () => ({ info() {}, warn() {}, error() {} }) },
    './tray.cjs': { createTray: () => ({ update() {}, canQuit: () => true }) },
    './quick.cjs': { createQuick: () => ({}) },
    './backup.cjs': { activate: async () => null, controller() {} },
    './origin.cjs': { createOrigin() {} },
  }
  const file = require.resolve('./main.cjs')
  const main = new Module(file)
  main.require = name => mocks[name] ?? require(name)
  const events = ['uncaughtException', 'unhandledRejection']
  const original = new Set(events.flatMap(event => process.listeners(event)))
  const override = process.env.PBOX_USER_DATA_DIR
  process.env.PBOX_USER_DATA_DIR = dir
  try { main.load(file) } finally {
    if (override === undefined) delete process.env.PBOX_USER_DATA_DIR
    else process.env.PBOX_USER_DATA_DIR = override
    for (const event of events) for (const fn of process.listeners(event)) if (!original.has(fn)) process.off(event, fn)
  }
  const invoke = (name, sender, senderFrame = sender.mainFrame) => handlers.get('pbox:' + name)({ sender, senderFrame })
  return { app, windows, invoke, ready, resume, restarts: () => restarts }
}

test('activation during startup keeps the first renderer trusted for bootstrap and retry', async t => {
  const ui = launch(t)
  await new Promise(resolve => setImmediate(resolve))
  ui.resume()
  await ui.ready
  const first = ui.windows[0].webContents
  assert.equal((await ui.invoke('bootstrap', first)).engine.status, 'stopped')
  assert.equal((await ui.invoke('restart-engine', first)).ok, true)
  ui.app.emit('activate')
  assert.equal(ui.windows.length, 1)
  assert.equal(ui.restarts(), 1)
})

test('no premature window, and only the live main frame can restart the engine', async t => {
  const ui = launch(t)
  ui.app.emit('second-instance')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(ui.windows.length, 0)
  ui.resume()
  await ui.ready
  const first = ui.windows[0]
  await assert.rejects(ui.invoke('restart-engine', first.webContents, {}), /sub-frame/)
  first.destroyed = true
  first.emit('closed')
  ui.app.emit('activate')
  assert.equal(ui.windows.length, 2)
  await assert.rejects(ui.invoke('restart-engine', first.webContents), /not trusted/)
  assert.equal(ui.restarts(), 0)
})
