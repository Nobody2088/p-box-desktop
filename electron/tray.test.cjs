'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')

// tray.cjs is an Electron main-process module. Stub the three Electron APIs it
// touches so its menu state can be tested without a desktop tray.
let latestTemplate = null
class FakeTray {
  on() {}
  setToolTip() {}
  setIgnoreDoubleClickEvents() {}
  popUpContextMenu() {}
  isDestroyed() { return false }
  destroy() {}
}
const originalLoad = Module._load
Module._load = function (request) {
  if (request === 'electron') {
    return {
      Menu: { buildFromTemplate(template) { latestTemplate = template; return { template } } },
      Tray: FakeTray,
      nativeImage: {
        createFromPath: () => null,
        createFromDataURL: () => ({}),
        createEmpty: () => ({ isEmpty: () => true }),
      },
    }
  }
  return originalLoad.apply(this, arguments)
}
let createTray
try {
  ;({ createTray } = require('./tray.cjs'))
} finally {
  Module._load = originalLoad
}

function fixture() {
  const actions = []
  const handle = createTray({
    brandDir: '/nonexistent-brand-dir',
    platform: 'darwin',
    version: '0.0.7',
    onShow: () => actions.push('show'),
    onQuick: () => actions.push('quick'),
    onRestartEngine: () => actions.push('restart'),
    onQuit: () => actions.push('quit'),
    language: 'zh',
  })
  const restart = () => latestTemplate.find(item => item.label === '重载本机代理核心')
  return { handle, actions, restart }
}

test('tray reload is enabled only while the core is running and not transitioning', () => {
  const { handle, actions, restart } = fixture()
  assert.equal(restart().enabled, false)

  handle.update({ running: true, transition: 'restarting', blocked: false })
  assert.equal(restart().enabled, false)

  handle.update({ running: true, transition: undefined, blocked: false })
  assert.equal(restart().enabled, true)
  restart().click()
  assert.deepEqual(actions, ['restart'])

  handle.update({ running: false, transition: '', blocked: false })
  assert.equal(restart().enabled, false)

  handle.update({ running: false, transition: 'connecting', blocked: false })
  assert.equal(restart().enabled, false)
  handle.update({ running: false })
  assert.equal(restart().enabled, false)
  handle.destroy()
})
