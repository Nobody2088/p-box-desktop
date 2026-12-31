'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const vm = require('node:vm')
const { transformSync } = require('esbuild')

const source = readFileSync(join(__dirname, '../src/lib/usePbox.tsx'), 'utf8')
const { code } = transformSync(source, { loader: 'tsx', format: 'cjs', jsx: 'automatic' })
const unavailable = async () => { throw Error('offline fixture') }

// Run the real provider actions and derived state. Keep hook slots across explicit
// renders, but never start polling, touch a user profile or contact an engine.
function fixture() {
  let index = 0
  const slots = []
  const hooks = {
    createContext: () => ({}), useEffect() {}, useCallback: fn => fn, useMemo: fn => fn(),
    useRef(value) { return slots[index++] ??= { current: value } },
    useState(initial) {
      const i = index++
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial
      return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value }]
    },
  }
  const prefs = { language: 'zh' }
  const status = { running: true, mode: 'rule', selectedNode: 'A' }
  const nodes = ['A', 'B'].map(name => ({ id: name, name, enabled: true }))
  const api = {
    proxyStatus: async () => ({ ...status }), nodes: async () => nodes,
    proxies: async () => ({ proxies: { proxy: { now: status.selectedNode, all: ['A', 'B'] } } }),
    selectNode: async name => {
      status.selectedNode = name
      if (status.egress) status.egress = { ...status.egress, follow: false }
      return { selectedNode: name }
    },
    rules: async () => ({ rules: [] }), coreStatus: async () => ({}), systemProxyStatus: async () => ({}),
    licenseStatus: async () => ({}), systemInfo: async () => ({}), routeStats: async () => ({}),
  }
  const imports = {
    react: hooks, 'react/jsx-runtime': { jsx: (_, props) => props.value }, './api': { api },
    './prefs': { usePrefs: () => prefs, setPrefs: next => Object.assign(prefs, next) },
    './regions': { buildNodeLabels: () => ({}), labelForProxyName: label => ({ label }) },
    '../i18n': { useI18n: () => ({ t: key => key }), translate: (_, key) => key },
    './nodeTests': {}, './format': {},
  }
  const module = { exports: {} }
  vm.runInNewContext(code, { module, require: id => imports[id], window: { setTimeout() {}, clearTimeout() {} } })
  return { api, status, render() { index = 0; return module.exports.PboxProvider({}) } }
}

test('confirmed manual selection supersedes a cached selector when the selector read fails', async () => {
  const { api, render } = fixture()
  await render().refresh()
  assert.equal(render().currentNodeName, 'A')
  api.proxies = unavailable
  await render().selectNode('B')
  assert.equal(render().status.selectedNode, 'B')
  assert.equal(render().currentNode.id, 'B')
})

test('follow mode uses the actual failover member; pinning it survives a read outage', async () => {
  const { api, status, render } = fixture()
  status.egress = { follow: true, strategy: 'failover', primary: 'A', backups: ['B'], fronts: ['front'] }
  api.proxies = async () => ({ proxies: { proxy: { now: 'proxy-main', all: ['proxy-main', 'A', 'B'] },
    'proxy-main': { now: 'B', all: ['A', 'B'] } } })
  await render().refresh()
  assert.equal(render().currentNodeName, 'B')
  api.proxies = api.proxyStatus = unavailable
  await render().selectNode('B', true)
  assert.equal(render().status.egress.follow, false)
  assert.equal(render().currentNodeName, 'B')
  assert.deepEqual([...render().status.egress.fronts], ['front'])
})

test('a rejected selection leaves the previous node selected', async () => {
  const { api, render } = fixture()
  await render().refresh()
  api.selectNode = unavailable
  await render().selectNode('B')
  assert.equal(render().currentNodeName, 'A')
  assert.equal(render().toast.kind, 'error')
})

test('following a policy does not present an unverified cached member as active', async () => {
  const { api, status, render } = fixture()
  status.egress = { follow: false, strategy: 'failover', primary: 'A', backups: ['B'], fronts: [] }
  api.proxies = async () => ({ proxies: { proxy: { now: 'A', all: ['proxy-main', 'A', 'B'] },
    'proxy-main': { now: 'B', all: ['A', 'B'] } } })
  await render().refresh()
  api.followEgress = async () => ({ selectedNode: 'proxy-main' })
  api.proxies = api.proxyStatus = unavailable
  await render().followEgress()
  assert.equal(render().status.egress.follow, true)
  assert.equal(render().currentNode, null)
})

test('an offline refresh uses the saved selection, not a leftover runtime selector', async () => {
  const { status, render } = fixture()
  await render().refresh()
  status.running = false
  status.selectedNode = 'B'
  await render().refresh()
  assert.equal(render().currentNodeName, 'B')
  assert.equal(render().toast.kind, 'success')
})

test('a fresh status wins over a failed selector read after an external selection change', async () => {
  const { status, api, render } = fixture()
  await render().refresh()
  status.selectedNode = 'B'
  api.proxies = unavailable
  await render().refresh()
  assert.equal(render().currentNodeName, 'B')
  assert.equal(render().toast.kind, 'error')
})

test('fresh node list and saved selector reflect an offline disable before the next status poll', async () => {
  const { status, api, render } = fixture()
  status.running = false
  await render().refresh()
  status.selectedNode = 'B'
  api.nodes = async () => [{ name: 'A', enabled: false }, { name: 'B', enabled: true }]
  await render().refreshNodes()
  assert.equal(render().currentNodeName, 'B')
})

for (const read of ['proxyStatus', 'nodes', 'proxies']) {
  test(`manual status refresh reports a failed ${read} read`, async () => {
    const { api, render } = fixture()
    await render().refresh()
    assert.equal(render().toast.kind, 'success')
    api[read] = unavailable
    await render().refresh()
    assert.equal(render().toast.kind, 'error')
    assert.equal(render().currentNodeName, 'A')
  })
}

test('failed node list refresh is distinguishable without rejecting completed mutations', async () => {
  const { api, render } = fixture()
  assert.equal(await render().refreshNodes(), true)
  api.nodes = unavailable
  assert.equal(await render().refreshNodes(), false)
  assert.equal(render().nodes.length, 2)
})

test('obsolete refresh does not overwrite a newer selection or its confirmation', async () => {
  const { api, render } = fixture()
  await render().refresh()
  let resolve
  api.nodes = () => new Promise(done => { resolve = done })
  const pending = render().refresh()
  await render().selectNode('B')
  const confirmation = render().toast
  resolve([])
  await pending
  assert.equal(render().currentNodeName, 'B')
  assert.equal(render().toast, confirmation)
})
