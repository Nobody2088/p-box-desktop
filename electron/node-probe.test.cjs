'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const http = require('node:http')
const net = require('node:net')
const test = require('node:test')
const { StandaloneEngine } = require('./engine.cjs')
const probe = require('./node-probe.cjs')
const loop = '127.0.0.1'

function node(id, serverPort) {
  return { id, name: id, server: loop, serverPort, enabled: true, type: 'http',
    config: { type: 'http', server: loop, server_port: serverPort } }
}

function setup(t) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbox-probe-test-'))
  const engine = new StandaloneEngine({ userDataDir, appRoot: path.resolve(__dirname, '..') })
  t.after(async () => {
    await engine.health.stop()
    fs.rmSync(userDataDir, { recursive: true, force: true })
  })
  return engine
}

async function listen(t, handler) {
  const server = http.createServer(handler)
  await new Promise(resolve => server.listen(0, loop, resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  return server
}

test('complete 1000ms windows, decimal MB/s and peak rather than average', () => {
  const meter = probe.bandwidth(100)
  assert.equal(meter.add(1000000, 1099), undefined)
  assert.equal(meter.result(1099).mbps, 0)
  assert.equal(meter.add(250000, 1100).mbps, 9.6)
  assert.equal(meter.add(2000000, 2100).mbps, 16)
  assert.equal(meter.add(250000, 3100).mbps, 16)
  assert.equal(meter.result(3400).bytes, 3500000)
})

test('restart, rename, refresh by stable id, explicit failures, same name replacement and rollback', async t => {
  const engine = setup(t)
  const original = node('A', 12345)
  engine._normalizeState({ nodes: [original] })
  const testedAt = new Date().toISOString()
  await engine._recordMeasurements([{ node: original, delay: 85, speed: { mbps: 33.6, bytes: 5000000, durationMs: 1200, testedAt } }])
  engine._normalizeState(JSON.parse(fs.readFileSync(engine.stateFile)))
  const saved = engine.state.nodes[0]
  saved.name = 'renamed'
  saved.subscriptionId = 'sub'
  saved.source = 'subscription'
  engine.state.subscriptions = [{ id: 'sub', name: 'test', url: 'http://localhost/fixture' }]
  engine._fetchSubscription = async () => ({ list: [node('provider', 12345)], skipped: 0 })
  engine._writeRuntimeConfig = async () => {}
  await engine.refreshSubscription('sub')
  assert.equal(engine._nodeItems()[0].downloadSpeed, 33.6)
  await engine._recordMeasurements([{ node: original, delay: 0 }])
  assert.equal(engine._nodeItems()[0].delay, 0)
  assert.equal(engine._nodeItems()[0].downloadSpeed, 33.6)
  engine._withProbeCore = async () => { throw Error('no core') }
  await assert.rejects(engine.testNodeDownloadSpeed('A'))
  engine._normalizeState(JSON.parse(fs.readFileSync(engine.stateFile)))
  assert.equal(engine._nodeItems()[0].downloadSpeed, undefined)
  assert.equal(engine._nodeItems()[0].downloadFailed, true)
  engine._saveState = async () => { throw Error('disk full') }
  await assert.rejects(engine._recordMeasurements([{ node: original, delay: 222 }]))
  assert.equal(engine._nodeItems()[0].delay, 0)
  const replacement = engine._makeNode({ ...original, measurement: { delay: 42, at: Date.now() } })
  engine.state.nodes = [replacement]
  await engine._recordMeasurements([{ node: original, delay: 33 }])
  assert.equal(engine._nodeItems()[0].lastTest, undefined)
})

test('real core isolates each batch member, reuses the ping socket, no TCP fallback, retry and download gating', async t => {
  const engine = setup(t)
  if (!fs.existsSync(engine.coreBin())) return t.skip('run npm run resources for the host platform')
  let pings = 0, downloads = 0, tunnels = 0
  const origin = await listen(t, (req, res) => {
    if (req.url === '/ping') {
      pings++
      setTimeout(() => res.writeHead(204).end(), 15)
    } else {
      downloads++
      if (downloads < 3) return res.writeHead(503).end()
      res.write(Buffer.alloc(1000000))
      setTimeout(() => res.end(Buffer.alloc(1000000)), 1050)
    }
  })
  const proxy = await listen(t)
  proxy.on('connect', (req, socket, head) => {
    tunnels++
    const upstream = net.connect(origin.address().port, loop, () => {
      socket.write('HTTP/1.1 200 OK\r\n\r\n')
      if (head.length) upstream.write(head)
      socket.pipe(upstream).pipe(socket)
    })
    socket.on('error', () => upstream.destroy())
    socket.on('close', () => upstream.destroy())
    upstream.on('error', () => socket.destroy())
  })
  const dead = await listen(t)
  dead.on('connect', (_, socket) => socket.destroy())
  engine._normalizeState({nodes: [node('good', proxy.address().port), node('bad', dead.address().port)]})
  engine.settings.testUrl = 'http://example.invalid/ping'
  engine.settings.tun = true
  const [good, bad] = await engine.testNodeDelays(['good', 'bad'])
  assert.ok(good.delay > 0)
  assert.equal(bad.delay, 0)
  assert.equal(pings, 2)
  assert.equal(tunnels, 1)
  await assert.rejects(engine.testNodeDownloadSpeed('bad', {url: 'http://example.invalid/data'}))
  assert.equal(downloads, 0)
  const result = await engine.testNodeDownloadSpeed('good', {url: 'http://example.invalid/data'})
  assert.equal(pings, 4)
  assert.equal(downloads, 3)
  assert.equal(result.downloadBytes, 2000000)
  assert.ok(result.downloadMbps > 0)
  assert.equal(engine.settings.tun, true)
  assert.equal(engine.child, null)
  assert.equal(engine.state.systemProxy.enabled, false)
})

test('unmeasured nodes and cancellation never erase saved results', async t => {
  const engine = setup(t)
  const n = node('A', 12345)
  engine._normalizeState({ nodes: [n, node('B', 12346)] })
  await engine._recordMeasurements([{ node: n, delay: 47 }])
  engine._probeAbort.abort()
  await assert.rejects(engine.testNodeDelays(['A']))
  assert.equal(engine._nodeItems()[0].delay, 47)
  assert.equal(engine._nodeItems()[1].lastTest, undefined)
  assert.equal(engine._speedTesting, false)
})

test('saved failure beats background proxy history and displays decimal speed', async () => {
  const { createServer } = await import('vite')
  const vite = await createServer({ root: path.resolve(__dirname, '..'),
    server: { watch: null, hmr: false, middlewareMode: true }, optimizeDeps: { noDiscovery: true } })
  try {
    const { resolveLatency } = await vite.ssrLoadModule('/src/lib/nodeUtils.ts')
    const { formatDownloadSpeed } = await vite.ssrLoadModule('/src/lib/speed.ts')
    const input = { name: 'A', proxies: { A: { history: [{ delay: 11 }] } }, delays: { A: 32 }, nodes: [] }
    assert.equal(resolveLatency({ ...input, node: { lastTest: 1, delay: 0 } }), 0)
    assert.equal(resolveLatency({ ...input, node: { lastTest: 1, delay: 77 } }), 77)
    assert.equal(formatDownloadSpeed(0), '0.0 MB/s')
    assert.equal(formatDownloadSpeed(9.6), '1.2 MB/s')
    assert.equal(formatDownloadSpeed(136), '17.0 MB/s')
  } finally { await vite.close() }
})
