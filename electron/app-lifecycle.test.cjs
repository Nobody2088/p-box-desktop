'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { createLifecycle } = require('./app-lifecycle.cjs')

function fixture(platform = 'darwin') {
  const actions = []
  const state = {
    isQuitting: false, trayHandle: { canQuit: () => true },
    quickPanel: { hide: () => actions.push('quick') },
    mainWindow: { hide: () => actions.push('main'), isDestroyed: () => false },
  }
  let visible = true
  const app = { isReady: () => true, dock: {
    hide() { visible = false; actions.push('dock-hide') },
    isVisible: () => visible,
    async show() { visible = true; actions.push('dock-show') },
  }, quit() {
    let cancelled = false
    lifecycle.beforeQuit({ preventDefault() { cancelled = true } })
    if (!cancelled) actions.push('exit')
  } }
  const done = {}
  done.promise = new Promise((resolve, reject) => Object.assign(done, { resolve, reject }))
  const lifecycle = createLifecycle({
    app, state, platform, shutdown: () => { actions.push('cleanup'); return done.promise },
    onError: error => actions.push(error.message),
  })
  return { actions, app, state, done, lifecycle }
}

test('Dock / Cmd+Q hides both windows repeatedly, only the tray exits', async () => {
  const { actions, state, app, done, lifecycle } = fixture()
  app.quit()
  assert.equal(state.backgrounded, true)
  assert.equal(state.isQuitting, false)
  state.backgrounded = false
  app.quit()
  assert.deepEqual(actions, ['quick', 'main', 'dock-hide', 'quick', 'main', 'dock-hide'])
  lifecycle.requestExit()
  lifecycle.requestExit()
  app.quit()
  assert.equal(state.isQuitting, true)
  assert.deepEqual(actions.slice(6), ['cleanup'])
  done.resolve()
  await done.promise
  assert.deepEqual(actions.slice(6), ['cleanup', 'exit'])
})

test('an early Dock Quit is remembered until the first window is ready', () => {
  const { state, app } = fixture()
  Object.assign(state, { trayPending: true, mainWindow: null, quickPanel: null, trayHandle: null })
  app.quit()
  assert.equal(state.backgrounded, true)
  assert.equal(state.isQuitting, false)
})

for (const variant of ['win32', 'linux', 'missing tray', 'missing menu']) {
  test(variant + ' keeps ordinary Quit available', async () => {
    const { actions, state, app, done } = fixture(variant.startsWith('missing') ? 'darwin' : variant)
    if (variant === 'missing tray') state.trayHandle = null
    if (variant === 'missing menu') state.trayHandle.canQuit = () => false
    app.quit()
    done.resolve()
    await done.promise
    assert.deepEqual(actions, ['cleanup', 'exit'])
  })
}

test('shutdown, restart and restore may exit even if cleanup rejects', async () => {
  const { actions, done, lifecycle } = fixture()
  lifecycle.requestExit()
  done.reject(Error('failed'))
  await done.promise.catch(() => {})
  assert.deepEqual(actions, ['cleanup', 'failed', 'exit'])
})

test('closing to the menu removes the Dock indicator, reopening restores it', () => {
  const { lifecycle, app, actions } = fixture()
  assert.ok(lifecycle.background())
  assert.equal(app.dock.isVisible(), false)
  lifecycle.foreground()
  assert.equal(app.dock.isVisible(), true)
  assert.deepEqual(actions, ['quick', 'main', 'dock-hide', 'dock-show'])
})

test('startup quit waits for tray availability or falls back to a visible launch', () => {
  for (const available of [false, true]) {
    const { lifecycle, app, state } = fixture()
    Object.assign(state, { trayPending: true, trayHandle: null, mainWindow: null })
    app.quit()
    assert.equal(app.dock.isVisible(), true)
    if (available) state.trayHandle = { canQuit: () => true }
    lifecycle.trayReady()
    assert.equal(state.backgrounded, available)
    assert.equal(app.dock.isVisible(), !available)
  }
})

test('latest window intent wins even when a native Dock show finishes late', async () => {
  for (const reopen of [true, false]) {
    const { lifecycle, app, state, actions } = fixture()
    let resolve
    const ready = new Promise(r => { resolve = r })
    const show = app.dock.show
    app.dock.show = () => ready.then(show)
    app.quit()
    lifecycle.foreground()
    lifecycle.background()
    if (reopen) lifecycle.foreground()
    resolve()
    await new Promise(r => setImmediate(r))
    assert.equal(state.backgrounded, !reopen)
    assert.equal(app.dock.isVisible(), reopen)
    assert.equal(actions.filter(x => x === 'dock-show').length, 1)
  }
})

test('a rejected Dock show can be retried and does not disable tray actions', async () => {
  const { lifecycle, app, actions } = fixture()
  const show = app.dock.show
  lifecycle.background()
  app.dock.show = async () => { throw Error('dock unavailable') }
  lifecycle.foreground()
  await new Promise(r => setImmediate(r))
  assert.ok(actions.includes('dock unavailable'))
  app.dock.show = show
  lifecycle.foreground()
  assert.equal(app.dock.isVisible(), true)
})

test('macOS can keep the Dock visible after a successful hide call', () => {
  const { lifecycle, app, actions } = fixture()
  const hide = app.dock.hide
  app.dock.hide = () => {}
  app.setActivationPolicy = policy => { actions.push(policy); hide() }
  lifecycle.background()
  assert.equal(app.dock.isVisible(), false)
  assert.ok(actions.includes('accessory'))
  lifecycle.foreground()
  assert.equal(app.dock.isVisible(), true)
})

test('a broken tray cannot remove the Dock recovery path', () => {
  const { lifecycle, app, state } = fixture()
  state.trayHandle.canQuit = () => false
  assert.equal(lifecycle.background(), false)
  assert.equal(app.dock.isVisible(), true)
})
