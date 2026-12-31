'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { StandaloneEngine } = require('./engine.cjs')

function localDateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function fixture(t, { legacy = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pbox-traffic-nodes-'))
  const e = new StandaloneEngine({ userDataDir: root, resourcesDir: root })
  e._normalizeState({
    version: 1,
    settings: { mixedPort: 17893, coreType: 'singbox' },
    nodes: [
      { id: 'a', name: 'Node A', enabled: true, type: 'vless' },
      { id: 'b', name: 'Node B', enabled: true, type: 'trojan' },
    ],
    subscriptions: [],
    customRules: [],
    routeGroups: [],
  })
  // Attribution only needs the stored id/name identity; keep the fixture
  // independent of protocol-specific node validation and secrets.
  e.state.nodes = [
    { id: 'a', name: 'Node A' },
    { id: 'b', name: 'Node B' },
  ]
  fs.mkdirSync(e.dataDir, { recursive: true })
  e.running = true
  e._scheduleTrafficSave = () => {}
  e.lastTotals = { up: 0, down: 0 }
  e._trafficConnSnapshots = new Map()
  e._responses = []
  e._coreRequest = async () => ({ status: 200, data: e._responses.shift() })
  if (legacy) fs.writeFileSync(e.trafficFile, JSON.stringify(legacy))
  t.after(async () => {
    if (e._trafficSaveTimer) clearTimeout(e._trafficSaveTimer)
    await e.health.stop().catch(() => {})
    fs.rmSync(root, { recursive: true, force: true })
  })
  return e
}

test('per-node traffic is attributed from connection counter deltas and vanished bytes stay unattributed', async t => {
  const e = fixture(t)
  const today = localDateKey()
  e._responses.push({
    uploadTotal: 150,
    downloadTotal: 350,
    connections: [
      { id: '1', upload: 100, download: 200, chains: ['Node A', 'proxy-main', 'proxy'] },
      { id: '2', upload: 30, download: 80, chains: ['Node B', 'proxy-main', 'proxy'] },
      { id: '3', upload: 10, download: 20, chains: ['direct'] },
      { id: '4', upload: 10, download: 50, chains: [] },
    ],
  })
  await e._pollTraffic()
  assert.equal(e.liveUp, 150)
  assert.equal(e.liveDown, 350)
  assert.deepEqual(
    { upload: e.trafficRecords[today].upload, download: e.trafficRecords[today].download },
    { upload: 150, download: 350 },
  )
  assert.equal(e.trafficRecords[today].nodes['node:a'].upload, 100)
  assert.equal(e.trafficRecords[today].nodes['node:b'].download, 80)
  assert.equal(e.trafficRecords[today].nodes['builtin:direct'].upload, 10)
  assert.equal(e.trafficRecords[today].nodes.unattributed, undefined)
  let usage = e._trafficNodeUsage(7)
  let byKey = Object.fromEntries(usage.items.map(item => [item.key, item]))
  assert.deepEqual(
    Object.fromEntries(usage.items.map(item => [item.key, [item.upload, item.download]])),
    { 'node:a': [100, 200], 'node:b': [30, 80], 'builtin:direct': [10, 20], unattributed: [10, 50] },
  )
  assert.equal(byKey['node:a'].total, 300)
  assert.equal(byKey['node:a'].days[0].date, today)
  assert.equal(usage.totalUpload, 150)
  assert.equal(usage.totalDownload, 350)
  assert.deepEqual(usage.legacyDays, [])

  // Delta polling: one connection grows, one new connection appears, a vanished
  // connection's final bytes and an unknown listener remain unattributed.
  e._responses.push({
    uploadTotal: 250,
    downloadTotal: 600,
    connections: [
      { id: '1', upload: 150, download: 350, chains: ['Node A', 'proxy-main', 'proxy'] },
      { id: '2', upload: 35, download: 90, chains: ['proxy', 'proxy-main', 'Node B'] },
      { id: '5', upload: 20, download: 50, chains: ['Node B', 'proxy-main', 'proxy'] },
      { id: '6', upload: 10, download: 30, chains: ['direct'] },
    ],
  })
  await e._pollTraffic()
  assert.equal(e.liveUp, 100)
  assert.equal(e.liveDown, 250)
  usage = e._trafficNodeUsage(7)
  assert.deepEqual(
    Object.fromEntries(usage.items.map(item => [item.key, [item.upload, item.download, item.total]])),
    {
      'node:a': [150, 350, 500],
      'node:b': [55, 140, 195],
      'builtin:direct': [20, 50, 70],
      unattributed: [25, 60, 85],
    },
  )
  assert.equal(usage.totalUpload, 250)
  assert.equal(usage.totalDownload, 600)
  assert.equal(usage.attributedUpload, 225)
  assert.equal(usage.attributedDownload, 540)
  assert.equal(usage.items.reduce((sum, item) => sum + item.total, 0), 850)

  // Historical attribution does not require the node to still exist.
  e.state.nodes = []
  assert.equal(e._trafficNodeUsage(7).items.find(item => item.key === 'node:a').name, 'Node A')
})

test('legacy daily totals stay intact and are reported as unattributed without inventing node usage', async t => {
  const today = localDateKey()
  const e = fixture(t, { legacy: { version: 1, records: { [today]: { upload: 111, download: 222 } } } })
  await e._loadTraffic()
  assert.deepEqual(e.trafficRecords[today], { upload: 111, download: 222, nodes: {}, legacy: true })
  let usage = e._trafficNodeUsage(7)
  assert.equal(usage.items.length, 1)
  assert.equal(usage.items[0].kind, 'unattributed')
  assert.equal(usage.items[0].upload, 111)
  assert.equal(usage.items[0].download, 222)
  assert.equal(usage.items[0].days[0].date, today)
  assert.deepEqual(usage.legacyDays, [today])
  assert.equal(usage.totalUpload, 111)
  assert.equal(usage.totalDownload, 222)

  // A legacy day can also receive new, properly attributed traffic. Keep the
  // old residual in unattributed traffic without losing its legacy marker.
  e._responses.push({
    uploadTotal: 20,
    downloadTotal: 30,
    connections: [{ id: 'new', upload: 20, download: 30, chains: ['Node A'] }],
  })
  await e._pollTraffic()
  await e._flushTraffic(true)
  const saved = JSON.parse(fs.readFileSync(e.trafficFile, 'utf8'))
  assert.equal(saved.version, 2)
  assert.equal(saved.records[today].legacy, true)
  assert.equal(saved.records[today].upload, 131)
  assert.equal(saved.records[today].download, 252)
  assert.equal(saved.records[today].nodes['node:a'].upload, 20)

  const reloaded = fixture(t)
  fs.writeFileSync(reloaded.trafficFile, JSON.stringify(saved))
  await reloaded._loadTraffic()
  usage = reloaded._trafficNodeUsage(7)
  assert.deepEqual(usage.legacyDays, [today])
  assert.equal(usage.totalUpload, 131)
  assert.equal(usage.totalDownload, 252)
  const again = usage
  assert.equal(again.items.find(item => item.key === 'node:a').upload, 20)
  assert.equal(again.items.find(item => item.kind === 'unattributed').upload, 111)
})
