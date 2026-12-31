'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { StandaloneEngine } = require('./engine.cjs')
const { Health } = require('./health.cjs')
const { parseShareLink } = require('./config/nodes.cjs')

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pbox-legacy-'))
  const engine = new StandaloneEngine({ userDataDir: root, resourcesDir: root })
  fs.mkdirSync(engine.dataDir, { recursive: true })
  t.after(async () => {
    engine.subscriptionScheduler.stop()
    await engine.health.stop()
    fs.rmSync(root, { recursive: true, force: true })
  })
  return { root, engine }
}

test('legacy Cloudflare-managed nodes survive load as ordinary editable manual nodes', async t => {
  const { engine } = fixture(t)
  engine.settings.mode = 'global'
  engine._validateConfig = async () => {}
  engine._writeRuntimeConfig = async () => {}
  const shared = 'vless://00000000-0000-4000-8000-000000000001@edge.invalid:443?security=tls&type=ws&host=worker.invalid&path=%2Fws#'
  const legacy = parseShareLink(shared + 'Legacy%20CF')
  const manual = parseShareLink(shared.replace('edge.invalid', 'manual.invalid') + 'Manual')
  const legacyNode = {
    ...legacy,
    id: 'cf-1',
    enabled: true,
    source: 'cloudflare',
    cloudflare: { account: 'account-a', protocolId: 'p1', sourceId: 'a'.repeat(64) },
  }
  const metadataOnly = {
    ...manual,
    id: 'manual-1',
    enabled: true,
    cloudflare: { account: 'stale' },
  }
  fs.writeFileSync(engine.stateFile, JSON.stringify({
    version: 1,
    settings: { mixedPort: 17893, selectedNode: legacyNode.name },
    nodes: [legacyNode, metadataOnly],
    subscriptions: [{ id: 'sub-legacy', name: 'Legacy subscription', url: 'https://legacy.invalid/sub', enabled: true }],
    routeGroups: [],
    customRules: [],
  }))

  await engine._loadState()

  assert.equal(engine.state.nodes.length, 2)
  const restored = engine.state.nodes.find(node => node.id === 'cf-1')
  assert.ok(restored)
  assert.equal(restored.name, 'Legacy CF')
  assert.equal(restored.source, 'manual')
  assert.equal(Object.hasOwn(restored, 'cloudflare'), false)
  const metadataCleaned = engine.state.nodes.find(node => node.id === 'manual-1')
  assert.equal(metadataCleaned.source, 'manual')
  assert.equal(Object.hasOwn(metadataCleaned, 'cloudflare'), false)
  assert.equal(typeof engine.syncCloudflareNodes, 'undefined')
  assert.equal(typeof engine.cloudflareGroups, 'undefined')
  const item = engine._nodeItems().find(node => node.id === 'cf-1')
  assert.equal(item.isManual, true)
  assert.equal(item.source, 'manual')
  assert.equal(item.server, 'edge.invalid')

  // The migration is persisted so the legacy marker does not linger on disk.
  const disk = JSON.parse(fs.readFileSync(engine.stateFile, 'utf8'))
  const stored = disk.nodes.find(node => node.id === 'cf-1')
  assert.equal(stored.source, 'manual')
  assert.equal(Object.hasOwn(stored, 'cloudflare'), false)
  assert.equal(disk.nodes.find(node => node.id === 'manual-1').cloudflare, undefined)
  assert.equal(disk.subscriptions[0].id, 'sub-legacy')
  assert.equal(Number.isInteger(disk.subscriptions[0].autoUpdateHours), true)

  // Migrated rows are no longer view-only: rename, edit and delete all work.
  await engine.updateNode('cf-1', { name: 'Renamed legacy node' })
  assert.equal(engine.state.nodes.find(node => node.id === 'cf-1').name, 'Renamed legacy node')
  const details = engine.nodeDetails('cf-1')
  details.config.server = 'changed.invalid'
  await engine.updateNode('cf-1', details)
  assert.equal(engine.state.nodes.find(node => node.id === 'cf-1').server, 'changed.invalid')
  await engine.deleteNode('manual-1')
  assert.deepEqual(engine.state.nodes.map(node => node.id), ['cf-1'])
})

test('legacy services.json keeps the supported health policy, ignoring cloud/cfIds', async t => {
  const { engine } = fixture(t)
  engine._normalizeState({ version: 1, settings: { mixedPort: 17893 }, nodes: [], subscriptions: [], routeGroups: [], customRules: [] })
  fs.writeFileSync(path.join(engine.dataDir, 'services.json'), JSON.stringify({
    smart: true,
    cloud: true,
    cfIds: ['a', 'b'],
    network: 'restart',
    cooldown: 120,
  }))
  await engine.health.init()
  assert.deepEqual(engine.health.view().config, { smart: true, network: 'restart', cooldown: 120 })
  assert.equal(Object.hasOwn(engine.health.view().config, 'cloud'), false)
  assert.equal(Object.hasOwn(engine.health.view().config, 'cfIds'), false)
  assert.equal(typeof engine.health.prefer, 'undefined')

  const health = new Health(engine)
  assert.deepEqual(
    health.clean({ smart: true, cloud: true, cfIds: ['a', 'b'], network: 'observe', cooldown: 300 }),
    { smart: true, network: 'observe', cooldown: 300 },
  )
  assert.deepEqual(health.clean({ smart: false, network: 'off', cooldown: 60 }), { smart: false, network: 'off', cooldown: 60 })
  assert.deepEqual(health.clean({}), { smart: false, network: 'off', cooldown: 300 })
  assert.throws(() => health.clean({ smart: false, network: 'off', cooldown: 59 }), /冷却/)
  await engine.health.stop()
})

test('legacy cloud flag never probes or reorders failover; smart refresh still runs', async t => {
  const { engine } = fixture(t)
  engine._normalizeState({ version: 1, settings: { mixedPort: 17893 }, nodes: [], subscriptions: [], routeGroups: [], customRules: [] })
  engine.running = true
  engine.state.nodes = [
    { id: 'a', name: 'a', enabled: true, subscriptionId: 'one' },
    { id: 'b', name: 'b', enabled: true, subscriptionId: 'one' },
    { id: 'c', name: 'c', enabled: true, subscriptionId: 'two' },
  ]
  engine.state.egress = { enabled: true, follow: true, primary: 'a', backups: ['b'], strategy: 'failover' }
  const actions = []
  engine.refreshSubscription = async id => actions.push(id)
  engine._mutateState = async fn => fn()
  let probes = 0
  engine._coreRequest = async () => { probes += 1; return { status: 200, data: { delay: 11 } } }
  engine.getProxies = async () => ({ proxies: { proxy: { now: 'a' } } })
  const health = new Health(engine, () => 'net1')
  t.after(() => { clearInterval(health.timer); clearTimeout(health.timeout) })
  const report = async (id, extra = {}) => {
    health.onEvent({ event: 'all_nodes_failed', group_tag: 'proxy-main', nodes: ['a', 'b'], event_id: id, ...extra })
    await health.tasks
  }

  // Old cloud:true with smart off must not reorder or probe anything.
  health.cfg = health.clean({ smart: false, cloud: true, cfIds: ['c', 'a'], network: 'off', cooldown: 300 })
  await report('a')
  assert.deepEqual(actions, [])
  assert.equal(probes, 0)
  assert.equal(engine.state.egress.primary, 'a')
  assert.deepEqual(engine.state.egress.backups, ['b'])

  // With smart on, only the failed nodes' subscriptions are refreshed.
  health.cfg = health.clean({ smart: true, cloud: true, cfIds: ['c', 'a'], network: 'off', cooldown: 300 })
  await report('b')
  assert.deepEqual(actions, ['one'])
  assert.equal(probes, 0)
  assert.equal(engine.state.egress.primary, 'a')
  assert.deepEqual(engine.state.egress.backups, ['b'])
  assert.equal(health.view().events.some(event => /CF|Cloudflare/.test(event.label)), false)
  await health.stop()
})
