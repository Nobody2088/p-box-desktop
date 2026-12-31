'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const http = require('node:http')
const https = require('node:https')
const { Readable } = require('node:stream')
const { EventEmitter } = require('node:events')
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

function reply(cb, statusCode, headers = {}, body = []) {
  cb(Object.assign(Readable.from(body), { statusCode, headers, setTimeout() {} }))
  return new EventEmitter()
}

test('probe log reports core-reported outbound failures to the caller without exposing raw lines in results', async () => {
  const failures=[],seen=[]
  const stream=Readable.from(['ERROR outbound/vless[out-0]: xhttp stage=tls: context deadline exceeded\n'])
  probe.probeLog(stream,failures,1,(index,reason,line)=>seen.push([index,reason,/xhttp stage=tls/.test(line)]))
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(failures,['timeout'])
  assert.deepEqual(seen,[[0,'timeout',true]])
})

test('probe: HTTP to HTTPS uses the same SOCKS proxy without stack-based protocol detection', async t => {
  const seen = []
  t.mock.method(http, 'get', (_url, {agent}, cb) => {
    seen.push([agent.protocol, agent.proxy.port])
    return reply(cb, 302, { location: 'https://fixture.invalid/ok' })
  })
  t.mock.method(https, 'get', (_url, {agent}, cb) => {
    seen.push([agent.protocol, agent.proxy.port])
    return reply(cb, 204)
  })
  const limit = Error.stackTraceLimit
  try {
    Error.stackTraceLimit = 0
    await probe.realPing(23456, 'http://fixture.invalid/start', new AbortController().signal)
  } finally { Error.stackTraceLimit = limit }
  assert.deepEqual(seen, [['http:', 23456], ['https:', 23456], ['http:', 23456], ['https:', 23456]])
})

test('probe: HTTP errors and an unexpected page from the 204 endpoint are not successful delays', async t => {
  let status
  t.mock.method(https, 'get', (_url, _options, cb) => reply(cb, status, {}, ['error page']))
  let clock = 0
  t.mock.method(performance, 'now', () => ++clock)
  for (status of [503, 429, 403, 200]) {
    assert.equal(await probe.realPing(23456, probe.PING_URL, new AbortController().signal), 0, `HTTP ${status}`)
  }
  assert.ok(await probe.realPing(23456, 'https://fixture.invalid/custom', new AbortController().signal) > 0)
})

test('probe: two completed requests have no cancellable wait after the final sample', async t => {
  const ctrl = new AbortController()
  let calls = 0, clock = 0
  t.mock.method(performance, 'now', () => ++clock)
  t.mock.method(https, 'get', (_url, _options, cb) => {
    if (++calls === 2) setImmediate(() => ctrl.abort())
    return reply(cb, 204)
  })
  assert.equal(await probe.realPing(23456, probe.PING_URL, ctrl.signal), 1)
  assert.equal(calls, 2)
})

test('probe: a peak before a truncated file is not a successful download', async t => {
  let clock = 0, resumable = false
  t.mock.method(performance, 'now', () => clock)
  async function* truncated() {
    yield Buffer.alloc(1000000)
    await new Promise(resolve => setImmediate(resolve))
    clock += 1100
    yield Buffer.alloc(1000000)
  }
  t.mock.method(https, 'get', (_url, {headers}, cb) => resumable && headers.Range
    ? reply(cb, 206, {'content-range':'bytes 0-0/3000000'})
    : reply(cb, 200, {'content-length':'3000000'}, truncated()))
  await assert.rejects(probe.download(23456, probe.DOWNLOAD_URL, 5000, new AbortController().signal), /未下载完整/)
  // A retry backoff expiring at the deadline is not an active transfer either.
  clock = 0
  resumable = true
  t.mock.method(Math, 'random', () => 0.9)
  await assert.rejects(probe.download(23456, probe.DOWNLOAD_URL, 100, new AbortController().signal), /下载超时/)
})

test('probe: a download deadline still returns a completed measurement window', async t => {
  let clock = 0, expire
  t.mock.method(performance, 'now', () => clock)
  const timeout = setTimeout
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => {
    if (ms === 5000) { expire = fn; return }
    return timeout(fn, ms, ...args)
  })
  async function* slow() {
    yield Buffer.alloc(1000000)
    await new Promise(resolve => setImmediate(resolve))
    clock += 1100
    yield Buffer.alloc(1024)
    await new Promise(resolve => setImmediate(resolve))
    expire()
  }
  t.mock.method(https, 'get', (_url, _options, cb) => reply(cb, 200, {'content-length':'3000000'}, slow()))
  const result = await probe.download(23456, probe.DOWNLOAD_URL, 5000, new AbortController().signal)
  assert.ok(result.mbps > 0)
})

test('probe: missing core stops the whole page and preserves previous speed and latency', async t => {
  const e = setup(t)
  e.coreBin = () => path.join(e.userDataDir, 'no-such-core')
  e._normalizeState({nodes:[node('A',12345),node('B',12346)]})
  const previous = { delay: 34, at: 1, speed: { mbps: 12, bytes: 1500000, durationMs: 1000, testedAt: new Date().toISOString() } }
  e.state.nodes[0].measurement = structuredClone(previous)
  const run = t.mock.method(e, '_withProbeCore')
  await assert.rejects(e.testNodeDelays(['A','B']), { code: 'PROBE_CORE', status: 502, message: /核心/ })
  assert.equal(run.mock.callCount(), 1)
  await assert.rejects(e.testNodeDownloadSpeed('A'), { code: 'PROBE_CORE', status: 502, message: /核心/ })
  assert.deepEqual(e.state.nodes[0].measurement, previous)
  assert.equal(e.state.nodes[1].measurement, undefined)
  assert.equal(e._probePorts.size, 0)
  assert.equal(e._speedTesting, false)
})

test('probe: configuration rejection still isolates the invalid outbound', async t => {
  const e = setup(t)
  e._normalizeState({nodes:[node('A',12345),node('B',12346)]})
  e._withProbeCore = async nodes => {
    if (nodes.some(n => n.id === 'B')) throw Object.assign(Error('invalid'), {code:'PROBE_CONFIG'})
    return [42]
  }
  const results = await e.testNodeDelays(['A','B'])
  assert.equal(results[0].delay, 42)
  assert.equal(results[1].delayFailure, 'config')
})

test('probe: truncated controller replies reject rather than stranding the batch', async t => {
  const e = setup(t)
  t.mock.method(http, 'request', (_opts, cb) => {
    const req = new EventEmitter()
    req.setTimeout = () => {}
    req.end = () => {
      const res = new EventEmitter()
      cb(res)
      res.emit('data', Buffer.from('{'))
      res.emit('aborted')
      res.emit('close')
    }
    return req
  })
  const job = e._runProbe({}, () => e._coreRequest('GET', '/version'))
  await assert.rejects(Promise.race([job, new Promise(resolve => setImmediate(resolve))]), /核心响应中断/)
  assert.equal(e._speedTesting, false)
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

test('latency and download measurements are written to disk and survive a fresh engine load', async t => {
  const engine = setup(t)
  engine._normalizeState({ nodes: [node('A', 12345)] })
  const testedAt = new Date().toISOString()
  await engine._recordMeasurements([{
    node: engine.state.nodes[0],
    delay: 73,
    speed: { mbps: 42.5, bytes: 5000000, durationMs: 1500, testedAt },
  }])
  const onDisk = JSON.parse(fs.readFileSync(engine.stateFile, 'utf8'))
  assert.equal(onDisk.nodes[0].measurement.delay, 73)
  assert.equal(onDisk.nodes[0].measurement.speed.mbps, 42.5)
  assert.equal(onDisk.nodes[0].measurement.speed.testedAt, testedAt)

  const fresh = new StandaloneEngine({ userDataDir: engine.userDataDir, appRoot: path.resolve(__dirname, '..') })
  t.after(async () => { await fresh.health.stop() })
  fresh._normalizeState(onDisk)
  const result = fresh._nodeItems()[0]
  assert.equal(result.delay, 73)
  assert.equal(result.lastTest, onDisk.nodes[0].measurement.at)
  assert.equal(result.downloadSpeed, 42.5)
  assert.equal(result.downloadSpeedAt, testedAt)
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
      assert.equal(req.headers['user-agent'], 'Downloader/7.1.0')
      assert.equal(req.headers.accept, '*/*')
      assert.equal(req.headers['cache-control'], 'no-cache')
      assert.equal(req.headers['accept-encoding'], 'identity')
      assert.equal(req.headers.connection, 'close')
      if (downloads === 1) {
        assert.equal(req.headers.range, 'bytes=0-0')
        return res.writeHead(503).end()
      }
      if (downloads === 2) {
        assert.equal(req.headers.range, undefined)
        return res.writeHead(200, { 'Content-Length': 2000000 }).end()
      }
      if (downloads === 3) {
        assert.equal(req.headers.range, 'bytes=0-0')
        return res.writeHead(206, { 'Content-Range': 'bytes 0-0/2000000' }).end('x')
      }
      assert.equal(req.headers.range, undefined)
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
  assert.equal(downloads, 4)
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

test('legacy ping default migrates only once, explicit overrides persist', t => {
  const engine = setup(t)
  const old = 'https://www.gstatic.com/generate_204'
  engine._normalizeState({settings: {testUrl: old}})
  assert.equal(engine.settings.testUrl, probe.PING_URL)
  engine._normalizeState({settings: {testUrl: old, testUrlVersion: 2}})
  assert.equal(engine.settings.testUrl, old)
  engine._normalizeState({settings: {testUrl: 'https://other.invalid/test'}})
  assert.equal(engine.settings.testUrl, 'https://other.invalid/test')
})

test('batch IDs isolate mixed workers, reject duplicates and stop late arrivals', async t => {
  const engine = setup(t)
  const jobs = Array.from({ length: 10 }, (_, index) => engine._runProbe({
    batchId: 'mixed', mixed: true, nodeId: 'n' + index,
  }, async (signal, progress) => {
    progress.mbps = index
    await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  }))
  assert.equal(engine._testProgress().items.length, 10)
  assert.equal(engine._testProgress().items[9].mbps, 9)
  for (const [batchId, nodeId] of [['other', 'n0'], ['mixed', 'n11'], ['mixed', 'n3']])
    await assert.rejects(engine._runProbe({batchId, mixed: true, nodeId}, () => {}), /已有测速/)
  assert.equal(engine._cancelNodeTests('other').cancelled, false)
  assert.equal(engine._cancelNodeTests('mixed').cancelled, true)
  await Promise.all(jobs.map(job => assert.rejects(job, /取消/)))
  assert.equal(engine._testProgress().items.length, 0)
  await assert.rejects(engine._runProbe({batchId:'mixed'}, () => {}), /取消/)
  assert.equal(await engine._runProbe({batchId:'next'}, async () => 'ok'), 'ok')
})

test('mixed probes use separate live cores, cookies, redirects and interrupt ongoing streams without saving', async t => {
  const engine = setup(t)
  if (!fs.existsSync(engine.coreBin())) return t.skip('run npm run resources for the host platform')
  let active = 0, closed = 0, headers = 0
  const started = Promise.withResolvers ? Promise.withResolvers() : (() => {
    let resolve
    const promise = new Promise(ok => { resolve = ok })
    return {promise, resolve}
  })()
  const origin = await listen(t, (req, res) => {
    if (req.url === '/ping') return setTimeout(() => res.writeHead(204).end(), 12)
    if (req.url === '/html') return res.writeHead(200, { 'Content-Type': 'text/html' }).end('blocked')
    if (req.url === '/redirect') {
      assert.equal(req.headers.range, 'bytes=0-0')
      headers++
      return res.writeHead(302, { 'Set-Cookie': 'ok=yes; Path=/', Location: '/download' }).end()
    }
    assert.equal(req.url, '/download')
    assert.equal(req.headers.cookie, 'ok=yes')
    if (req.headers.range) return res.writeHead(206, { 'Content-Range': 'bytes 0-0/104857600' }).end('x')
    const timer = setInterval(() => res.write(Buffer.alloc(16384)), 20)
    res.on('close', () => { clearInterval(timer); closed++ })
    res.write(Buffer.alloc(1024))
    if (++active === 2) started.resolve()
  })
  const peers = ['one','two'].map(id => ({id, name:id, type:'direct', server:loop, serverPort:443,
    config:{type:'direct'}}))
  engine.state.nodes = peers
  const base = 'http://' + loop + ':' + origin.address().port
  const options = {pingUrl: base + '/ping', url:base + '/redirect', batchId:'live', mixed:true}
  const jobs = peers.map(n => engine.testNodeDownloadSpeed(n.id, options))
  const results = Promise.allSettled(jobs)
  let timer
  try {
    await Promise.race([started.promise, new Promise((_,reject) => {timer=setTimeout(()=>reject(Error('timed out waiting for probes')),8000)})])
    assert.equal(engine._probePorts.size, 4)
    assert.equal(headers, 2)
  } finally {
    clearTimeout(timer)
    engine._cancelNodeTests('live')
  }
  for (const result of await results) assert.match(result.reason.message, /取消/)
  assert.equal(engine._probePorts.size, 0)
  assert.equal(closed, 2)
  assert.equal(peers.some(p => p.measurement), false)
  await assert.rejects(engine.testNodeDownloadSpeed('one', {...options, url:base+'/html', batchId:'html'}), /网页/)
  assert.equal(peers[0].measurement.speed.failed, true)
})

test('edits in flight never stamp delay or mixed download results on a new endpoint', async t => {
  const engine = setup(t)
  engine._normalizeState({ nodes: [node('A', 12345)] })
  engine._writeRuntimeConfig = async () => {}
  await engine._recordMeasurements([{ node: engine.state.nodes[0], delay: 42 }])
  engine._withProbeCore = async () => {
    const patch = engine.nodeDetails('A')
    patch.config.server_port++
    await engine.updateNode('A', patch)
    throw Error('old test failed')
  }
  await engine.testNodeDelays(['A'])
  assert.equal(engine._nodeItems()[0].delay, 42)
  await assert.rejects(engine.testNodeDownloadSpeed('A', {mixed:true,batchId:'edit'}), /old test failed/)
  assert.equal(engine._nodeItems()[0].serverPort, 12347)
  assert.equal(engine._nodeItems()[0].delay, 42)
  assert.equal(engine._nodeItems()[0].downloadFailed, undefined)
})

test('only anonymous per-outbound failure categories survive chunking, save and successful retest', async t=>{
  const e=setup(t), raw=new (require('node:stream').PassThrough)()
  const failures=[]
  probe.probeLog(raw,failures,6)
  raw.write('ERROR using outbound/vless[out-0]: REALITY verifi')
  raw.write('cation failed sensitive-content\nERROR outbound/trojan[out-1]: tls: handshake failure\n')
  raw.write('ERROR outbound/vless[out-2]: i/o timeout\nERROR outbound/socks[out-3]: connection refused\n')
  failures[4]='connection'
  raw.write('ERROR outbound/mieru[out-4]: dial mieru: lookup sample.invalid: empty result\n')
  raw.write('ERROR outbound/mieru[out-5]: dial tcp [2001:db8::1]:9000: no route to host\n')
  raw.end('ERROR outbound/vless[out-17]: REALITY verification failed\n')
  assert.deepEqual(failures,['reality','tls','timeout','connection','dns','ipv6'])
  const items=failures.map((_,i)=>node('n'+i,48100+i))
  e._normalizeState({nodes:items})
  await e._recordMeasurements(items.map((node,i)=>({node,delay:0,failure:failures[i]})))
  const disk=fs.readFileSync(e.stateFile,'utf8')
  assert.ok(!disk.includes('sensitive-content'))
  e._normalizeState(JSON.parse(disk))
  assert.deepEqual(e._nodeItems().map(n=>n.delayFailure),failures)
  await e._recordMeasurements([{node:items[0],delay:12}])
  assert.equal(e._nodeItems()[0].delayFailure,undefined)
})

test('single and batch probes classify invalid credentials separately from timeout', async t=>{
  const e=setup(t)
  e._normalizeState({nodes:[node('one',48101),node('two',48102)]})
  e._withProbeCore=async (nodes,_cb,_signal,failures)=>{
    failures[0]='reality'
    if(nodes.length===2)failures[1]='timeout'
    return nodes.map(()=>0)
  }
  assert.deepEqual((await e.testNodeDelays(['one','two'])).map(r=>r.delayFailure),['reality','timeout'])
  assert.equal((await e.testNodeDelays(['one']))[0].delayFailure,'reality')
})
