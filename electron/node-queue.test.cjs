'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { transformSync } = require('esbuild')

// Real renderer modules, isolated from the user's profile and network.
function renderer(name, globals = {}) {
  const source = readFileSync(path.join(__dirname, '../src/lib', name + '.ts'), 'utf8')
  const { code } = transformSync(source, { loader: 'ts', format: 'cjs' })
  const module = { exports: {} }
  vm.runInNewContext(code, {
    module, require: () => ({}), crypto: require('node:crypto'), AbortController,
    setTimeout, clearTimeout, URL, ...globals,
  })
  return module.exports
}
const { createNodeTest, runDownloads, runDelayPages } = renderer('nodeTests')

test('RealPing pages contain 1000 nodes, with one second between pages and cancellable waits', async () => {
  const targets = Array.from({ length: 2001 }, (_, i) => i)
  const first = createNodeTest('delay')
  const second = createNodeTest('delay')
  assert.notEqual(first.batchId, second.batchId)
  const pages = [], waits = []
  await runDelayPages(targets, first.controller.signal, async page => pages.push(page), async ms => waits.push(ms))
  assert.deepEqual(pages.map(p => p.length), [1000, 1000, 1])
  assert.deepEqual(pages.flat(), targets)
  assert.deepEqual(waits, [1000, 1000])
  let calls = 0
  await runDelayPages(targets, second.controller.signal, async () => calls++, async () => second.controller.abort())
  assert.equal(calls, 1)
})

for (const mixed of [false, true]) {
  const limit = mixed ? 10 : 1
  test('download queue has concurrency ' + limit + ' and cancellation blocks new work', async () => {
    const targets = Array.from({ length: 27 }, (_, i) => i)
    const run = createNodeTest('download')
    let active = 0, peak = 0
    const seen = []
    await runDownloads(targets, mixed, run.controller.signal, async id => {
      peak = Math.max(peak, ++active)
      seen.push(id)
      await new Promise(resolve => setImmediate(resolve))
      active--
    })
    assert.equal(peak, limit)
    assert.deepEqual(seen, targets)
    let started = 0
    await runDownloads(targets, mixed, run.controller.signal, async () => {
      started++
      await Promise.resolve()
      run.controller.abort()
    })
    assert.equal(started, limit)
  })
}

test('renderer sends the batch identifier to probes and cancellation, including custom ping URLs', async () => {
  const calls = []
  const { api } = renderer('api', {
    window: { setTimeout, clearTimeout },
    fetch: async (url, opts) => {
      calls.push([url, opts.method, JSON.parse(opts.body)])
      return { ok: true, text: async () => '{}' }
    },
  })
  const batchId = createNodeTest('download').batchId
  const pingUrl = 'https://test.invalid/204'
  await api.testNodeDelays(['a'], pingUrl, batchId)
  await api.testNodeDownloadSpeed('a/b', { batchId, pingUrl })
  await api.testNodeDownloadSpeed('b', { batchId, pingUrl, mixed: true })
  await api.cancelNodeTests(batchId)
  assert.deepEqual(calls, [
    ['/api/desktop/nodes/delays', 'POST', { ids: ['a'], url: pingUrl, batchId }],
    ['/api/desktop/nodes/a%2Fb/speedtest', 'POST', { batchId, pingUrl }],
    ['/api/desktop/nodes/b/speedtest', 'POST', { batchId, pingUrl, mixed: true }],
    ['/api/desktop/nodes/cancel-tests', 'POST', { batchId }],
  ])
})

test('only the old default migrates, preserving custom URLs and a later deliberate override', () => {
  const load = raw => renderer('prefs', { localStorage: { getItem: () => JSON.stringify(raw) } }).getPrefs()
  const old = 'https://www.gstatic.com/generate_204'
  assert.equal(load({ delayTestUrl: old }).delayTestUrl, 'https://www.google.com/generate_204')
  assert.equal(load({ delayTestUrl: old, delayTestUrlVersion: 2 }).delayTestUrl, old)
  const custom = 'https://test.invalid/path'
  assert.equal(load({ delayTestUrl: custom }).delayTestUrl, custom)
})

test('subscription interval defaults, off, presets, days, input limits and masked addresses', () => {
  const { scheduleDraft, scheduleHours, subscriptionHost, hideSubscriptionUrls } = renderer('subscriptionSchedule')
  assert.equal(scheduleHours(scheduleDraft()), 6)
  for (const hours of [0, 1, 6, 12, 24, 48, 49, 87600]) {
    assert.equal(scheduleHours(scheduleDraft(hours)), hours)
  }
  const custom = (amount, unit) => scheduleHours({ mode: 'custom', amount, unit })
  for (const bad of ['', '0', '1.5', '2e1', '-2', '87601', ' 5', '3h']) assert.equal(custom(bad, 'hours'), null)
  assert.equal(custom('3650', 'days'), 87600)
  assert.equal(custom('3651', 'days'), null)
  assert.equal(custom('2', 'days'), 48)
  const url = 'https://user:pass@example.invalid:444/secret?token=secret#password'
  assert.equal(subscriptionHost(url), 'example.invalid:444')
  assert.equal(hideSubscriptionUrls('Fetch failed ' + url), 'Fetch failed example.invalid:444')
})

test('scheduling edits send only the selected interval to the right subscription', async () => {
  const calls = []
  const { api } = renderer('api', {
    window: { setTimeout, clearTimeout },
    fetch: async (path, opts) => {
      calls.push([path, opts.method, JSON.parse(opts.body)])
      return { ok: true, text: async () => '{}' }
    },
  })
  const url = 'https://test.invalid/example'
  await api.addSubscription({ url, autoUpdateHours: 6 })
  await api.updateSubscription('a/b', { autoUpdateHours: 0 })
  assert.deepEqual(calls, [
    ['/api/desktop/subscriptions', 'POST', { url, autoUpdateHours: 6 }],
    ['/api/desktop/subscriptions/a%2Fb', 'PUT', { autoUpdateHours: 0 }],
  ])
})

test('only a single HTTP sing-box URL opens the masked subscription confirmation',()=>{
  const {isSingBoxSubscription}=renderer('subscriptionSchedule')
  const link='https://test.invalid/sub?token=fake&format=singbox'
  assert.equal(isSingBoxSubscription(link),true)
  for(const input of [link+'\n'+link, 'http-proxy://test.invalid?format=singbox','https://test.invalid/',JSON.stringify({url:link})])
    assert.equal(isSingBoxSubscription(input),false)
})

test('ordinary HTTP(S) links require subscription confirmation, only explicit credentialed proxies bypass it', () => {
  const { needsSubscriptionConfirmation: confirm } = renderer('subscriptionSchedule')
  for (const url of [
    'https://sub.invalid/', 'https://sub.invalid:8443', 'http://u@sub.invalid:1234',
    'http://u:p@sub.invalid', 'https://u:p@sub.invalid:8443/sub',
    'https://u:p@sub.invalid:8443?token=hidden', 'https://u:p@sub.invalid:8443?format=singbox',
    'https://u:p@sub.invalid:8443?sni=test.invalid&sub=1',
  ]) assert.equal(confirm(url), true, url)
  for (const url of [
    'https://u:p@server.invalid:443', 'http://u:p@server.invalid:80/#remark',
    'https://u:p@[2001:db8::1]:8443?sni=test.invalid&fp=chrome&alpn=h2&ech=1&peer=test.invalid',
    'https-proxy://server.invalid:443', 'https://sub.invalid\nss://example', 'http2://example',
    '{"url":"https://sub.invalid"}',
  ]) assert.equal(confirm(url), false, url)
})

test('protocol filter normalizes aliases and import reports deduplicate safe error reasons', () => {
  const { protocolLabel, protocolSearch, importIssues } = renderer('nodeUtils')
  for (const [type, alias, label] of [
    ['ss','shadowsocks','Shadowsocks'],['ssr','shadowsocksr','ShadowsocksR'],
    ['hy','hysteria','Hysteria 1'],['hy2','hysteria2','Hysteria2'],['socks','socks5','SOCKS5'],
    ['http2','http','HTTP'],['https-proxy','http','HTTP'],['shadow-tls','shadowtls','ShadowTLS'],
    ['mierus','mieru','Mieru'],['qv','quantumveil','QuantumVeil'],['naive+https','naive','Naive'],
    ['wg','wireguard','WireGuard'],
  ]) {
    assert.equal(protocolLabel({type}), label)
    assert.equal(protocolLabel({type:alias}), label)
    assert.ok(protocolSearch({type:alias}).includes(type))
  }
  for (const label of ['VLESS','VMess','Trojan','SSH','Juicity','TUIC','AnyTLS','StarPass','Snell'])
    assert.equal(protocolLabel({type:label.toLowerCase()}),label)
  assert.deepEqual(Array.from(importIssues(['a', '', 'a', 'url: ssh://hidden@server.invalid', 'https://test.invalid/private'])), ['a','url: …','…'])
})

test('Mieru upstream stays off by default, uses only enabled same-subscription VLESS IDs, and flags stale choices', () => {
  const { mieruFrontChoices } = renderer('subscriptionSchedule')
  const nodes = [
    { id: 'm', type: 'mieru', enabled: true, subscriptionId: 's' },
    { id: 'v', type: 'VLESS', name: 'duplicate', enabled: true, subscriptionId: 's' },
    { id: 'disabled', type: 'vless', name: 'duplicate', enabled: false, subscriptionId: 's' },
    { id: 'other', type: 'vless', name: 'duplicate', enabled: true, subscriptionId: 't' },
    { id: 'manual', type: 'vless', enabled: true },
  ]
  const off = mieruFrontChoices(nodes, 's')
  assert.equal(off.invalid, false)
  assert.equal(off.selected, undefined)
  assert.deepEqual(off.options.map(n => n.id), ['v'])
  assert.equal(mieruFrontChoices(nodes, 's', 'v').selected.id, 'v')
  for (const id of ['disabled', 'other', 'gone', 'manual', 'm']) {
    assert.equal(mieruFrontChoices(nodes, 's', id).invalid, true)
  }
  assert.equal(mieruFrontChoices(nodes.slice(1), 's', 'v').invalid, true)
})

test('disabled groups and their stale rows stay out of All, counts and selectable sources', () => {
  const { subscriptionSources } = renderer('subscriptionSchedule')
  const nodes = [{ id:'1' }, { id:'2', subscriptionId:'a' }, { id:'3', subscriptionId:'b' }, { id:'4', subscriptionId:'old' }]
  const subscriptions = [{id:'a',name:'Same'}, {id:'b',name:'Same',enabled:false}, {id:'c',enabled:false}, {id:'empty',enabled:true}]
  const off = subscriptionSources(nodes, subscriptions)
  assert.deepEqual(off.nodes.map(n=>n.id), ['1','2','4'])
  assert.deepEqual(Array.from(off.sources, ([k,v]) => [k, Array.from(v, node => node.id)]),
    [['manual',['1']], ['sub:a',['2']], ['sub:empty',[]], ['sub:old',['4']]])
  subscriptions[1].enabled=true
  const on = subscriptionSources(nodes, subscriptions)
  assert.deepEqual(on.nodes.map(n=>n.id), ['1','2','3','4'])
  assert.equal(on.sources.get('sub:b')[0].id,'3')
  assert.equal(on.sources.has('sub:c'),false)
})

test('subscription switches send only enabled and surface the persistent front warning', async () => {
  const calls = []
  const { api } = renderer('api', {
    window: { setTimeout, clearTimeout },
    fetch: async (path, opts) => {
      calls.push([path, opts.method, JSON.parse(opts.body)])
      return { ok: true, text: async () => '{"frontNeedsSetup":true,"subscription":{"frontNeedsSetup":true}}' }
    },
  })
  await api.updateSubscription('a/b', { enabled:false })
  const result = await api.updateSubscription('a/b', { enabled:true })
  assert.equal(result.frontNeedsSetup && result.subscription.frontNeedsSetup,true)
  assert.deepEqual(calls, [false,true].map(enabled=>['/api/desktop/subscriptions/a%2Fb','PUT',{enabled}]))
})

test('legacy Cloudflare rows fall back to the manual group; grouping preserves filtered order', () => {
  const { subscriptionSources, groupNodesBySource, nodeSourceId } = renderer('subscriptionSchedule')
  const nodes = [
    { id:'a', source:'cloudflare' },
    { id:'b' },
    { id:'c', subscriptionId:'udflare' },
    { id:'d', subscriptionId:'old' },
    { id:'e', subscriptionId:'udflare' },
  ]
  const { sources } = subscriptionSources(nodes, [{id:'udflare', name:'Cloudflare'}])
  assert.deepEqual(Array.from(sources, ([key, members]) => [key, Array.from(members, node => node.id)]),
    [['manual',['a','b']], ['sub:udflare',['c','e']], ['sub:old',['d']]])
  assert.equal(sources.has('cloudflare'), false)
  assert.equal(nodeSourceId(nodes[0]), 'manual')
  assert.equal(nodeSourceId(nodes[2]), 'sub:udflare')
  // Group order follows the source tabs; the filtered list order survives inside each group.
  const grouped = groupNodesBySource([nodes[4], nodes[0], nodes[2], nodes[3]], ['manual','sub:udflare','sub:old'])
  assert.deepEqual(Array.from(grouped, group => [group.id, Array.from(group.nodes, node => node.id)]),
    [['manual',['a']], ['sub:udflare',['e','c']], ['sub:old',['d']]])
  assert.equal(groupNodesBySource([], ['manual','sub:udflare']).length, 0)
  assert.deepEqual(
    Array.from(groupNodesBySource([{id:'x', subscriptionId:'unknown'}], ['manual','sub:udflare']),
      group => [group.id, Array.from(group.nodes, node => node.id)]),
    [['sub:unknown',['x']]],
  )
  assert.equal(subscriptionSources([],[]).sources.has('cloudflare'),false)
})
