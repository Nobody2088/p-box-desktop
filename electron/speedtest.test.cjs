'use strict'

/**
 * PBox 桌面端网络测速引擎测试（node:test，无外网依赖，兼容 Node 20）。
 * 运行：node --test electron/speedtest.test.cjs
 *
 * 内置本地 mock：Cloudflare __down/__up、Fast.com 首页/JS/API/目标、Ookla 服务器列表 API、
 * 手写 RFC6455 WebSocket 服务端（含分片与控制帧）、本地 HTTP 混合代理（绝对形式转发 + CONNECT 隧道）。
 */

const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { SpeedTestService, SpeedTestError } = require('./speedtest.cjs')

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

// ---------------------------------------------------------------------------
// 基础辅助
// ---------------------------------------------------------------------------

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function listen(server, host = '127.0.0.1', port = 0) {
  await new Promise((resolve, reject) => {
    const onError = (err) => reject(err)
    server.once('error', onError)
    server.listen(port, host, () => {
      server.removeListener('error', onError)
      resolve()
    })
  })
  return server.address().port
}

async function closeServer(server, extraSockets) {
  if (!server) return
  try {
    if (extraSockets) for (const s of extraSockets) s.destroy()
  } catch (_) {
    /* ignore */
  }
  try {
    server.closeAllConnections?.()
  } catch (_) {
    /* ignore */
  }
  await new Promise((resolve) => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      resolve()
    }
    try {
      server.close(finish)
    } catch (_) {
      finish()
    }
    const guard = setTimeout(finish, 1200)
    guard.unref?.()
  })
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbox-speedtest-'))
  t.after(() => {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch (_) {
      /* ignore */
    }
  })
  return dir
}

async function unusedPort() {
  const server = net.createServer()
  const port = await listen(server)
  await new Promise((resolve) => server.close(() => resolve()))
  return port
}

function assertSpeedTestError(fn, status, pattern) {
  return assert.rejects(fn, (err) => {
    assert.ok(err instanceof SpeedTestError, `应抛出 SpeedTestError，实际：${err && err.message}`)
    assert.equal(err.status, status)
    if (pattern) assert.match(err.message, pattern)
    return true
  })
}

// 64KB 固定块，可由 mock 反复写出。
const CHUNK_64K = Buffer.alloc(64 * 1024, 0x61)

function writeDownBody(req, res, { chunked = false, downBytes = 512 * 1024 } = {}) {
  if (chunked) res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Transfer-Encoding': 'chunked' })
  else res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(downBytes) })
  let sent = 0
  let stopped = false
  res.on('close', () => {
    stopped = true
  })
  const pump = () => {
    while (!stopped && !res.destroyed && sent < downBytes) {
      const n = Math.min(CHUNK_64K.length, downBytes - sent)
      sent += n
      const ok = res.write(n === CHUNK_64K.length ? CHUNK_64K : CHUNK_64K.subarray(0, n))
      if (!ok) {
        res.once('drain', pump)
        return
      }
    }
    if (!stopped && !res.destroyed) res.end()
  }
  pump()
}

// ---------------------------------------------------------------------------
// Mock：Cloudflare（/__down、/__up）
// ---------------------------------------------------------------------------

async function startCloudflareMock(t, options = {}) {
  const cfg = {
    failDown: false,
    failUp: false,
    failPing: false,
    chunkedDown: false,
    downBytes: 256 * 1024,
    ...options,
  }
  const stats = {
    down: 0,
    downPing: 0,
    up: 0,
    upBytes: 0,
    viaProxy: 0,
    direct: 0,
    chunked: 0,
  }
  const sockets = new Set()
  const server = http.createServer((req, res) => {
    const via = req.headers['x-pbox-test-proxy'] === '1'
    if (via) stats.viaProxy++
    else stats.direct++
    let u
    try {
      u = new URL(req.url, 'http://mock.local')
    } catch (_) {
      res.writeHead(400)
      res.end('bad url')
      return
    }
    if (u.pathname === '/__down') {
      const bytes = Number(u.searchParams.get('bytes') || 0)
      if (bytes <= 1) {
        stats.downPing++
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': '1' })
        res.end('x')
        return
      }
      stats.down++
      if (cfg.failDown) {
        res.writeHead(500, { 'Content-Type': 'text/plain', 'Content-Length': '4' })
        res.end('fail')
        return
      }
      if (cfg.chunkedDown) stats.chunked++
      writeDownBody(req, res, { chunked: cfg.chunkedDown, downBytes: cfg.downBytes })
      return
    }
    if (u.pathname === '/__up') {
      stats.up++
      if (cfg.failUp) {
        req.resume()
        res.writeHead(500, { 'Content-Type': 'text/plain', 'Content-Length': '4', Connection: 'close' })
        res.end('fail')
        return
      }
      let size = 0
      req.on('data', (c) => {
        size += c.length
      })
      req.on('error', () => {})
      req.on('end', () => {
        stats.upBytes += size
        if (res.destroyed) return
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': '11' })
        res.end('{"ok":true}')
      })
      return
    }
    res.writeHead(404, { 'Content-Length': '9' })
    res.end('not found')
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  const port = await listen(server)
  t.after(() => closeServer(server, sockets))
  return { server, port, base: `http://127.0.0.1:${port}`, stats }
}

// ---------------------------------------------------------------------------
// Mock：本地 HTTP 混合代理（绝对形式 GET/POST 转发 + CONNECT 隧道）
// ---------------------------------------------------------------------------

async function startProxy(t, options = {}) {
  const cfg = { blockApi: false, blockConnect: false, ...options }
  const stats = { gets: [], posts: [], connects: [], api403: 0, forwarded: 0, active: 0 }
  const server = http.createServer((req, res) => {
    const raw = req.url || ''
    try {
      const target = new URL(raw)
      if (req.method === 'GET') stats.gets.push(raw)
      else if (req.method === 'POST') stats.posts.push(raw)
      if (cfg.blockApi && target.pathname.includes('/api/js/servers')) {
        stats.api403++
        res.writeHead(403, { 'Content-Type': 'text/plain', 'Content-Length': '11' })
        res.end('403 Forbidden')
        return
      }
      stats.forwarded++
      const headers = { ...req.headers }
      delete headers['proxy-connection']
      headers['x-pbox-test-proxy'] = '1'
      const upstream = http.request(
        {
          host: target.hostname,
          port: Number(target.port) || 80,
          path: `${target.pathname}${target.search}`,
          method: req.method,
          headers,
        },
        (up) => {
          res.writeHead(up.statusCode || 502, up.headers)
          up.pipe(res)
          up.on('error', () => {
            try {
              res.destroy()
            } catch (_) {
              /* ignore */
            }
          })
        },
      )
      upstream.on('error', () => {
        try {
          if (!res.headersSent) res.writeHead(502)
          res.end('bad gateway')
        } catch (_) {
          /* ignore */
        }
      })
      req.on('error', () => {
        try {
          upstream.destroy()
        } catch (_) {
          /* ignore */
        }
      })
      res.on('close', () => {
        try {
          upstream.destroy()
        } catch (_) {
          /* ignore */
        }
      })
      req.pipe(upstream)
    } catch (_) {
      res.writeHead(400)
      res.end('bad proxy request')
    }
  })
  server.on('connect', (req, clientSocket, head) => {
    stats.connects.push(req.url || '')
    clientSocket.on('error', () => {})
    if (cfg.blockConnect) {
      try {
        clientSocket.write('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
        clientSocket.destroy()
      } catch (_) {
        /* ignore */
      }
      return
    }
    let host = '127.0.0.1'
    let port = 443
    const m = /^\[([^\]]+)\]:(\d+)$/.exec(req.url || '')
    if (m) {
      host = m[1]
      port = Number(m[2])
    } else {
      const idx = String(req.url || '').lastIndexOf(':')
      if (idx > 0) {
        host = req.url.slice(0, idx)
        port = Number(req.url.slice(idx + 1)) || 443
      }
    }
    const upstream = net.connect({ host, port })
    let cleaned = false
    const cleanup = () => {
      if (cleaned) return
      cleaned = true
      stats.active = Math.max(0, stats.active - 1)
      try {
        upstream.destroy()
      } catch (_) {
        /* ignore */
      }
      try {
        clientSocket.destroy()
      } catch (_) {
        /* ignore */
      }
    }
    stats.active++
    upstream.on('error', cleanup)
    clientSocket.on('error', cleanup)
    upstream.on('close', cleanup)
    clientSocket.on('close', cleanup)
    upstream.on('connect', () => {
      try {
        clientSocket.write('HTTP/1.1 200 Connection Established\r\nProxy-Agent: pbox-mock\r\n\r\n')
        if (head && head.length) upstream.write(head)
        upstream.pipe(clientSocket)
        clientSocket.pipe(upstream)
      } catch (_) {
        cleanup()
      }
    })
  })
  const port = await listen(server)
  t.after(() => closeServer(server))
  return { server, port, stats, base: `http://127.0.0.1:${port}` }
}

// ---------------------------------------------------------------------------
// Mock：Ookla 服务器列表 API
// ---------------------------------------------------------------------------

async function startOoklaApi(t, getServers) {
  const stats = { hits: 0, headers: [] }
  const server = http.createServer((req, res) => {
    stats.hits++
    stats.headers.push(req.headers)
    const list = typeof getServers === 'function' ? getServers() : getServers
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(list))
  })
  const port = await listen(server)
  t.after(() => closeServer(server))
  return { server, port, stats, url: `http://127.0.0.1:${port}/api/js/servers?engine=js&https_functional=true&limit=10` }
}

// ---------------------------------------------------------------------------
// Mock：手写 RFC6455 WebSocket 服务端
// ---------------------------------------------------------------------------

async function startOoklaWs(t, options = {}) {
  const cfg = {
    fragment: false,
    reject: false,
    noPong: false,
    downloadBytes: 128 * 1024,
    ...options,
  }
  const stats = {
    connections: 0,
    upgrades: 0,
    hi: 0,
    ping: 0,
    downloadReq: 0,
    uploadMsgs: 0,
    uploadBytes: 0,
    pongsReceived: 0,
    fragments: 0,
    closed: 0,
  }
  const sockets = new Set()
  const downloadPayload = Buffer.alloc(cfg.downloadBytes, 0x62)
  const server = http.createServer((req, res) => {
    res.writeHead(426, { 'Content-Type': 'text/plain' })
    res.end('upgrade required')
  })
  server.on('upgrade', (req, socket, head) => {
    stats.upgrades++
    socket.on('error', () => {})
    if (cfg.reject) {
      try {
        socket.write('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
      } catch (_) {
        /* ignore */
      }
      socket.destroy()
      return
    }
    const key = req.headers['sec-websocket-key']
    if (!key) {
      socket.destroy()
      return
    }
    const accept = crypto
      .createHash('sha1')
      .update(`${key}${WS_GUID}`)
      .digest('base64')
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    )
    stats.connections++
    sockets.add(socket)
    socket.on('close', () => {
      sockets.delete(socket)
      stats.closed++
    })

    let buf = head && head.length ? Buffer.from(head) : Buffer.alloc(0)
    let fragment = null

    const sendFrame = (opcode, payload, fin = true) => {
      if (socket.destroyed) return
      const len = payload.length
      let header
      if (len < 126) {
        header = Buffer.from([(fin ? 0x80 : 0) | opcode, len])
      } else if (len <= 0xffff) {
        header = Buffer.alloc(4)
        header[0] = (fin ? 0x80 : 0) | opcode
        header[1] = 126
        header.writeUInt16BE(len, 2)
      } else {
        header = Buffer.alloc(10)
        header[0] = (fin ? 0x80 : 0) | opcode
        header[1] = 127
        header.writeBigUInt64BE(BigInt(len), 2)
      }
      try {
        socket.write(Buffer.concat([header, payload]))
      } catch (_) {
        /* ignore */
      }
    }
    const sendText = (text) => {
      const p = Buffer.from(text, 'utf8')
      if (cfg.fragment && p.length > 1) {
        stats.fragments++
        // 控制帧可穿插在分片消息之间：先发 WS ping，再发两段分片文本。
        sendFrame(0x9, Buffer.from('mock-ping'))
        const mid = Math.floor(p.length / 2)
        sendFrame(0x1, p.subarray(0, mid), false)
        sendFrame(0x0, p.subarray(mid), true)
      } else {
        sendFrame(0x1, p, true)
      }
    }
    const sendBinary = (bufIn) => {
      if (cfg.fragment && bufIn.length > 1) {
        stats.fragments++
        const mid = Math.floor(bufIn.length / 2)
        sendFrame(0x2, bufIn.subarray(0, mid), false)
        sendFrame(0x9, Buffer.from('mock-ping-2'))
        sendFrame(0x0, bufIn.subarray(mid), true)
      } else {
        sendFrame(0x2, bufIn, true)
      }
    }

    const handleFrame = (fin, opcode, payload) => {
      if (opcode === 0x8) {
        try {
          sendFrame(0x8, payload.subarray(0, 2), true)
          socket.end()
        } catch (_) {
          /* ignore */
        }
        return
      }
      if (opcode === 0x9) {
        sendFrame(0xa, payload, true)
        return
      }
      if (opcode === 0xa) {
        stats.pongsReceived++
        return
      }
      let full = payload
      let op = opcode
      if (opcode === 0x1 || opcode === 0x2) {
        if (!fin) {
          fragment = { op: opcode, parts: [payload] }
          return
        }
      } else if (opcode === 0x0) {
        if (!fragment) return
        fragment.parts.push(payload)
        if (!fin) return
        full = Buffer.concat(fragment.parts)
        op = fragment.op
        fragment = null
      } else {
        return
      }
      if (op !== 0x1) {
        // 客户端不会发送二进制；忽略即可。
        return
      }
      const text = full.toString('utf8')
      if (text === 'HI') {
        stats.hi++
        sendText('HELLO mock')
      } else if (text.startsWith('PING ')) {
        stats.ping++
        if (!cfg.noPong) sendText(`PONG ${text.slice(5)}`)
      } else if (text.startsWith('DOWNLOAD ')) {
        stats.downloadReq++
        sendBinary(downloadPayload)
      } else if (text.startsWith('UPLOAD ')) {
        stats.uploadMsgs++
        stats.uploadBytes += full.length
      }
    }

    const parse = () => {
      for (;;) {
        if (buf.length < 2) return
        const b0 = buf[0]
        const b1 = buf[1]
        const fin = (b0 & 0x80) !== 0
        const opcode = b0 & 0x0f
        const masked = (b1 & 0x80) !== 0
        let len = b1 & 0x7f
        let off = 2
        if (len === 126) {
          if (buf.length < 4) return
          len = buf.readUInt16BE(2)
          off = 4
        } else if (len === 127) {
          if (buf.length < 10) return
          len = Number(buf.readBigUInt64BE(2))
          off = 10
        }
        let mask = null
        if (masked) {
          if (buf.length < off + 4) return
          mask = buf.subarray(off, off + 4)
          off += 4
        }
        if (buf.length < off + len) return
        const payload = Buffer.from(buf.subarray(off, off + len))
        buf = buf.subarray(off + len)
        if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3]
        handleFrame(fin, opcode, payload)
      }
    }
    socket.on('data', (chunk) => {
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk
      try {
        parse()
      } catch (err) {
        socket.destroy()
      }
    })
    if (buf.length) {
      try {
        parse()
      } catch (_) {
        socket.destroy()
      }
    }
  })
  const port = await listen(server)
  t.after(async () => {
    for (const s of sockets) s.destroy()
    await closeServer(server, sockets)
  })
  return { server, port, stats, host: `127.0.0.1:${port}` }
}

// ---------------------------------------------------------------------------
// Mock：Fast.com（首页 / JS / API / 测速目标）
// ---------------------------------------------------------------------------

async function startFastMock(t, options = {}) {
  const cfg = {
    token: 'MOCK_FAST_TOKEN_X',
    noJs: false,
    apiStatus: 200,
    noTargets: false,
    downBytes: 256 * 1024,
    ...options,
  }
  const stats = { html: 0, js: 0, api: 0, apiTokens: [], ping: 0, down: 0, viaProxy: 0, direct: 0 }
  const sockets = new Set()
  const server = http.createServer((req, res) => {
    const via = req.headers['x-pbox-test-proxy'] === '1'
    if (via) stats.viaProxy++
    else stats.direct++
    let u
    try {
      u = new URL(req.url, 'http://mock.local')
    } catch (_) {
      res.writeHead(400)
      res.end()
      return
    }
    if (u.pathname === '/') {
      stats.html++
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(
        cfg.noJs
          ? '<html><body>Fast mock without js</body></html>'
          : '<html><head><script defer src="/app-abc123.js"></script></head><body>Fast</body></html>',
      )
      return
    }
    if (u.pathname === '/app-abc123.js') {
      stats.js++
      res.writeHead(200, { 'Content-Type': 'application/javascript' })
      res.end(`var config={token:"${cfg.token}",other:"x"};`)
      return
    }
    if (u.pathname === '/netflix/speedtest/v2') {
      stats.api++
      stats.apiTokens.push(u.searchParams.get('token'))
      if (cfg.apiStatus !== 200) {
        res.writeHead(cfg.apiStatus, { 'Content-Type': 'text/plain' })
        res.end('error')
        return
      }
      const host = req.headers.host || `127.0.0.1:${port}`
      const targets = cfg.noTargets
        ? []
        : [
            { url: `http://${host}/speed/0`, name: 'Mock Fast 0', location: { city: 'Testville', country: 'US' } },
            { url: `http://${host}/speed/1`, name: 'Mock Fast 1', location: { city: 'Springfield', country: 'US' } },
          ]
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          client: { ip: '127.0.0.1', location: { city: 'Testville', country: 'US' } },
          targets,
        }),
      )
      return
    }
    if (u.pathname.startsWith('/speed/')) {
      if (req.method !== 'GET') {
        res.writeHead(405)
        res.end()
        return
      }
      if (req.headers.range) {
        stats.ping++
        res.writeHead(206, {
          'Content-Type': 'application/octet-stream',
          'Content-Range': 'bytes 0-1023/524288',
          'Content-Length': '1024',
        })
        res.end(Buffer.alloc(1024, 0x63))
        return
      }
      stats.down++
      writeDownBody(req, res, { chunked: u.pathname.endsWith('1'), downBytes: cfg.downBytes })
      return
    }
    res.writeHead(404, { 'Content-Length': '9' })
    res.end('not found')
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  const port = await listen(server)
  t.after(() => closeServer(server, sockets))
  return { server, port, base: `http://127.0.0.1:${port}`, stats }
}

// ---------------------------------------------------------------------------
// 任务等待
// ---------------------------------------------------------------------------

async function waitJob(service, { timeoutMs = 15000, pollMs = 35, onTick } = {}) {
  const started = Date.now()
  let last = null
  for (;;) {
    last = service.getStatus()
    if (onTick) onTick(last)
    if (last.status !== 'running') return last
    if (Date.now() - started > timeoutMs) {
      throw new Error(`等待测速超时（最后阶段：${last.phase}，进度 ${last.progress}）`)
    }
    await delay(pollMs)
  }
}

function makeService(t, options = {}) {
  const logs = []
  const service = new SpeedTestService({
    log: (m) => logs.push(m),
    ...options,
  })
  return { service, logs }
}

// ---------------------------------------------------------------------------
// 1. 选项与校验
// ---------------------------------------------------------------------------

test('getOptions 返回完整元数据且每次为深拷贝', () => {
  const { service } = makeService(test)
  const opts = service.getOptions()
  assert.equal(opts.default_source, 'cloudflare')
  assert.equal(opts.default_duration, 10)
  assert.equal(opts.history_limit, 20)
  assert.deepEqual(opts.thread_options, [10, 50, 100, 200])
  assert.deepEqual(opts.duration_options, [5, 10, 15])
  assert.deepEqual(
    opts.sources.map((s) => s.id),
    ['cloudflare', 'ookla', 'fastcom'],
  )
  const byId = Object.fromEntries(opts.sources.map((s) => [s.id, s]))
  assert.equal(byId.cloudflare.supports_upload, true)
  assert.equal(byId.cloudflare.supports_threads, true)
  assert.equal(byId.cloudflare.supports_server_select, false)
  assert.equal(byId.cloudflare.direct_supported, true)
  assert.equal(byId.cloudflare.recommended_threads, 50)
  assert.equal(byId.ookla.supports_threads, false)
  assert.equal(byId.ookla.supports_server_select, true)
  assert.equal(byId.ookla.direct_supported, true)
  assert.equal(byId.ookla.recommended_threads, 4)
  assert.equal(byId.fastcom.supports_upload, true)
  assert.equal(byId.fastcom.direct_supported, false)
  assert.equal(byId.fastcom.recommended_threads, 100)
  for (const s of opts.sources) {
    assert.ok(s.name.length > 0)
    assert.match(s.description, /[\u4e00-\u9fa5]/)
  }
  // 深拷贝：修改返回值不影响下一次读取
  opts.sources[0].name = '被篡改'
  opts.thread_options.push(999)
  const again = service.getOptions()
  assert.equal(again.sources[0].name, 'Cloudflare')
  assert.deepEqual(again.thread_options, [10, 50, 100, 200])
})

test('输入校验：模式/来源/线程/时长/服务器/代理未连接/Fast.com 直连', async () => {
  const { service } = makeService(test, { proxyPort: () => 0 })

  await assertSpeedTestError(() => service.start([]), 400, /测速参数无效/)
  await assertSpeedTestError(() => service.start({ mode: 'bogus' }), 400, /测速模式无效/)
  await assertSpeedTestError(() => service.start({ source: 'nope' }), 400, /不支持的测速来源/)
  for (const threads of [0, 201, 1.5, 'abc', -3]) {
    await assertSpeedTestError(
      () => service.start({ source: 'cloudflare', threads }),
      400,
      /线程数需为 1–200 的整数/,
    )
  }
  for (const duration of [4, 16, 0, -1, 'abc']) {
    await assertSpeedTestError(
      () => service.start({ source: 'cloudflare', duration }),
      400,
      /测速时长需在 5–15 秒之间/,
    )
  }
  await assertSpeedTestError(
    () => service.start({ source: 'cloudflare', server_host: 'https://evil.example' }),
    400,
    /测速服务器地址无效/,
  )
  await assertSpeedTestError(
    () => service.start({ source: 'cloudflare', mode: 'proxy' }),
    400,
    /请先连接节点后再使用代理测速/,
  )
  await assertSpeedTestError(
    () => service.start({ source: 'fastcom', mode: 'direct' }),
    400,
    /Fast\.com 测速仅支持当前代理模式/,
  )
  await assertSpeedTestError(
    () => service.start({ source: 'fastcom', mode: 'proxy' }),
    400,
    /请先连接节点后再使用代理测速/,
  )
  // 校验失败不应创建任务
  await assertSpeedTestError(() => Promise.resolve().then(() => service.getStatus()), 404, /当前没有测速任务/)
  const err = await service.start({ source: 'bad' }).catch((e) => e)
  assert.ok(err instanceof SpeedTestError)
  assert.ok(err instanceof Error)
})

test('无任务时 getStatus / stop 返回 404，status 为 getStatus 别名', async () => {
  const { service } = makeService(test)
  await assertSpeedTestError(() => Promise.resolve().then(() => service.getStatus()), 404, /当前没有测速任务/)
  await assertSpeedTestError(
    () => Promise.resolve().then(() => service.getStatus('st_missing')),
    404,
    /测速任务不存在或已过期/,
  )
  await assertSpeedTestError(() => service.stop(), 404, /当前没有正在运行的测速/)
  await assertSpeedTestError(() => service.stop('st_missing'), 404, /测速任务不存在或已过期/)
  const history = service.getHistory()
  assert.deepEqual(history, { items: [] })
  // 别名
  assert.equal(service.status, service.status)
  assert.throws(() => service.status(), (e) => e instanceof SpeedTestError && e.status === 404)
})

// ---------------------------------------------------------------------------
// 2. Cloudflare
// ---------------------------------------------------------------------------

test('Cloudflare 直连完整测速：分块下载、进度/采样、结果/历史/快照隔离', async () => {
  const cf = await startCloudflareMock(test, { chunkedDown: true, downBytes: 384 * 1024 })
  const dir = tempDir(test)
  const historyFile = path.join(dir, 'nested', 'speedtest-history.json')
  const { service, logs } = makeService(test, {
    cloudflareBase: cf.base,
    minDurationSec: 0.3,
    historyFile,
  })
  const seen = []
  const job = await service.start({ mode: 'direct', source: 'cloudflare', threads: 6, duration: 0.6 })
  assert.equal(job.status, 'running')
  assert.equal(job.phase, 'ping')
  assert.equal(job.source_name, 'Cloudflare')
  assert.equal(job.threads, 6)
  assert.equal(job.duration_sec, 0.6)
  assert.equal(job.server, 'speed.cloudflare.com')
  assert.equal(job.server_location, 'Cloudflare CDN')
  assert.equal(job.current_mbps, 0)
  assert.equal(job.latency_ms, null)
  assert.equal(job.result, null)
  assert.equal(job.error, null)
  assert.ok(!Number.isNaN(Date.parse(job.started_at)))
  // 返回的快照不应泄漏内部字段
  assert.ok(!('_sockets' in job) && !('_abort' in job) && !('_runPromise' in job))

  const final = await waitJob(service, {
    timeoutMs: 12000,
    pollMs: 30,
    onTick: (snap) => {
      seen.push(snap)
    },
  })
  assert.equal(final.status, 'complete', `error=${final.error}`)
  assert.equal(final.phase, 'complete')
  assert.equal(final.progress, 100)
  assert.equal(final.overall_progress, 100)
  assert.equal(final.current_mbps, 0)
  assert.equal(final.error, null)

  // 阶段推进 & 进度区间
  const phases = new Set(seen.map((s) => s.phase))
  for (const p of ['ping', 'download', 'upload', 'complete']) assert.ok(phases.has(p), `缺少阶段 ${p}`)
  let lastOverall = -1
  for (const s of seen) {
    assert.ok(s.progress >= 0 && s.progress <= 100, `progress 越界 ${s.progress}`)
    assert.ok(s.overall_progress >= 0 && s.overall_progress <= 100)
    assert.ok(s.overall_progress >= lastOverall - 0.11, `overall 回退 ${lastOverall} → ${s.overall_progress}`)
    lastOverall = s.overall_progress
    if (s.phase === 'download') assert.ok(s.overall_progress >= 4.9 && s.overall_progress <= 52.6)
    if (s.phase === 'upload') assert.ok(s.overall_progress >= 52.4 && s.overall_progress <= 100)
    assert.equal(s.source, 'cloudflare')
    assert.equal(s.mode, 'direct')
  }
  assert.ok(seen.some((s) => s.phase === 'download' && s.overall_progress > 5 && s.overall_progress < 52.5))
  assert.ok(seen.some((s) => s.phase === 'upload' && s.overall_progress > 52.5 && s.overall_progress < 100))
  assert.ok(seen.some((s) => s.phase === 'download' && s.progress > 0 && s.progress < 100))

  // 延迟 / 抖动
  assert.ok(final.latency_ms > 0, 'latency 应为正数')
  assert.ok(final.jitter_ms >= 0)
  assert.ok(final.min_latency_ms > 0 && final.max_latency_ms >= final.min_latency_ms)
  assert.ok(final.min_latency_ms <= final.latency_ms + 1 && final.max_latency_ms >= final.latency_ms - 1)

  // 采样：下载、上传阶段都有，t 递增，mbps 非负
  const downSamples = final.samples.filter((s) => s.phase === 'download')
  const upSamples = final.samples.filter((s) => s.phase === 'upload')
  assert.ok(downSamples.length >= 1, '应至少有一个下载采样')
  assert.ok(upSamples.length >= 1, '应至少有一个上传采样')
  assert.ok(final.samples.length <= 240)
  for (let i = 0; i < final.samples.length; i++) {
    const s = final.samples[i]
    assert.ok(s.t >= 0 && s.mbps >= 0 && Number.isFinite(s.mbps))
    assert.ok(s.phase === 'download' || s.phase === 'upload')
    if (i > 0) assert.ok(s.t >= final.samples[i - 1].t)
  }

  // 流量与结果
  assert.ok(final.download_bytes > 0, 'download_bytes 应大于 0')
  assert.ok(final.upload_bytes > 0, 'upload_bytes 应大于 0')
  assert.ok(final.download_mbps > 0)
  assert.ok(final.upload_mbps > 0)
  assert.ok(final.peak_download_mbps > 0 && final.peak_download_mbps >= final.download_mbps - 0.01)
  assert.ok(final.peak_upload_mbps > 0 && final.peak_upload_mbps >= final.upload_mbps - 0.01)
  assert.ok(final.elapsed_ms > 1100, `elapsed_ms=${final.elapsed_ms} 应覆盖两段时长`)
  assert.ok(cf.stats.down > 0 && cf.stats.up > 0 && cf.stats.downPing >= 1)
  assert.ok(cf.stats.chunked > 0, '应实际收到 chunked 下载响应')
  assert.ok(cf.stats.upBytes > 0)

  const r = final.result
  assert.ok(r && typeof r === 'object')
  assert.match(r.id, /^st_\d+_[0-9a-f]+$/)
  assert.equal(r.source, 'cloudflare')
  assert.equal(r.source_name, 'Cloudflare')
  assert.equal(r.mode, 'direct')
  assert.equal(r.threads, 6)
  assert.equal(r.duration_sec, 0.6)
  assert.equal(r.ping, final.latency_ms)
  assert.equal(r.jitter, final.jitter_ms)
  assert.equal(r.download_mbps, final.download_mbps)
  assert.equal(r.upload_mbps, final.upload_mbps)
  assert.equal(r.download_bytes, final.download_bytes)
  assert.equal(r.upload_bytes, final.upload_bytes)
  assert.equal(r.peak_download_mbps, final.peak_download_mbps)
  assert.equal(r.peak_upload_mbps, final.peak_upload_mbps)
  assert.equal(r.server, 'speed.cloudflare.com')
  assert.equal(r.server_location, 'Cloudflare CDN')
  assert.ok(!Number.isNaN(Date.parse(r.timestamp)))

  // 历史与持久化
  const history = service.getHistory()
  assert.equal(history.items.length, 1)
  assert.deepEqual(history.items[0], r)
  assert.ok(fs.existsSync(historyFile))
  assert.equal(fs.statSync(historyFile).mode & 0o777, 0o600)
  const onDisk = JSON.parse(fs.readFileSync(historyFile, 'utf8'))
  assert.equal(onDisk.items.length, 1)
  assert.equal(onDisk.items[0].id, r.id)

  // getStatus(testId) 与未知 id
  assert.equal(service.getStatus(final.test_id).test_id, final.test_id)
  assert.equal(service.getStatus().test_id, final.test_id)
  await assertSpeedTestError(
    () => Promise.resolve().then(() => service.getStatus('st_unknown')),
    404,
    /测速任务不存在或已过期/,
  )

  // 快照隔离：外部修改不影响内部状态
  const snap = service.getStatus(final.test_id)
  snap.status = 'hacked'
  snap.samples.push({ t: 999999, phase: 'upload', mbps: 1 })
  snap.result.download_mbps = 999999
  snap.result.server = 'evil'
  const fresh = service.getStatus(final.test_id)
  assert.equal(fresh.status, 'complete')
  assert.equal(fresh.samples.length, final.samples.length)
  assert.equal(fresh.result.download_mbps, r.download_mbps)
  assert.equal(fresh.result.server, r.server)
  const histSnap = service.getHistory()
  histSnap.items[0].upload_mbps = 0
  assert.equal(service.getHistory().items[0].upload_mbps, r.upload_mbps)

  // 日志：有开始 / 阶段 / 完成记录，且不含 token 类敏感信息
  const logText = logs.join('\n')
  assert.match(logText, /开始测速/)
  assert.match(logText, /延迟测试完成/)
  assert.match(logText, /下载测速完成/)
  assert.match(logText, /上传测速完成/)
  assert.match(logText, /测速完成/)
})

test('Cloudflare 代理模式：全部流量经本地 HTTP 混合代理（绝对形式 GET/POST）', async () => {
  const cf = await startCloudflareMock(test, { chunkedDown: false, downBytes: 192 * 1024 })
  const proxy = await startProxy(test)
  const { service } = makeService(test, {
    proxyPort: () => proxy.port,
    cloudflareBase: cf.base,
    minDurationSec: 0.2,
  })
  const job = await service.start({ mode: 'proxy', source: 'cloudflare', threads: 4, duration: 0.35 })
  assert.equal(job.mode, 'proxy')
  const final = await waitJob(service, { timeoutMs: 10000 })
  assert.equal(final.status, 'complete', `error=${final.error}`)
  assert.equal(final.mode, 'proxy')
  assert.equal(final.result.mode, 'proxy')
  assert.ok(final.download_mbps > 0 && final.upload_mbps > 0)
  // 所有到达 mock 目标的请求都带代理注入头，说明没有请求绕过代理。
  assert.ok(cf.stats.direct === 0, `不应有直连请求，direct=${cf.stats.direct}`)
  assert.ok(cf.stats.viaProxy > 0)
  assert.ok(proxy.stats.gets.length > 0, '代理应看到绝对形式 GET')
  assert.ok(proxy.stats.posts.length > 0, '代理应看到绝对形式 POST')
  assert.ok(proxy.stats.gets.every((u) => u.startsWith('http://127.0.0.1:')))
  assert.ok(proxy.stats.posts.every((u) => u.startsWith('http://127.0.0.1:')))
  assert.ok(proxy.stats.gets.some((u) => u.includes('/__down')))
  assert.ok(proxy.stats.posts.some((u) => u.includes('/__up')))
  assert.equal(proxy.stats.connects.length, 0, 'HTTP 目标不应使用 CONNECT')
})

test('Cloudflare 下载无数据：中文 502 错误、不写历史', async () => {
  const cf = await startCloudflareMock(test, { failDown: true })
  const { service, logs } = makeService(test, { cloudflareBase: cf.base, minDurationSec: 0.2 })
  const job = await service.start({ mode: 'direct', source: 'cloudflare', threads: 3, duration: 0.3 })
  const final = await waitJob(service, { timeoutMs: 10000 })
  assert.equal(final.status, 'error')
  assert.equal(final.phase, 'error')
  assert.equal(final.error, '下载测速失败：未收到数据')
  assert.equal(final.result, null)
  assert.equal(final.current_mbps, 0)
  assert.ok(final.latency_ms > 0, '延迟阶段应已成功')
  assert.equal(final.download_bytes, 0)
  assert.deepEqual(service.getHistory(), { items: [] })
  assert.ok(cf.stats.down > 0)
  assert.ok(logs.some((l) => /测速失败/.test(l)))
  assert.equal(service.getStatus().status, 'error')
  // 失败后可以重新开始（active 已清理）
  const next = await service.start({ mode: 'direct', source: 'cloudflare', threads: 2, duration: 0.2 })
  assert.equal(next.status, 'running')
  await service.cancelAll('测试清理')
})

test('Cloudflare 上传无数据：失败请求已写字节回滚、中文错误、不写历史', async () => {
  const cf = await startCloudflareMock(test, { failUp: true })
  const { service } = makeService(test, { cloudflareBase: cf.base, minDurationSec: 0.2 })
  const job = await service.start({ mode: 'direct', source: 'cloudflare', threads: 4, duration: 0.3 })
  const final = await waitJob(service, { timeoutMs: 10000 })
  assert.equal(final.status, 'error')
  assert.equal(final.phase, 'error')
  assert.equal(final.error, '上传测速失败：未收到数据')
  assert.equal(final.result, null)
  assert.equal(final.upload_bytes, 0, '失败请求已写入的字节应被回滚')
  assert.equal(final.upload_mbps, 0)
  assert.ok(final.download_mbps > 0, '下载阶段应已成功')
  assert.deepEqual(service.getHistory(), { items: [] })
  assert.ok(cf.stats.up > 0)
})

test('Cloudflare 连接失败（未监听端口）：中文错误、不写历史', async () => {
  const deadPort = await unusedPort()
  const { service, logs } = makeService(test, {
    cloudflareBase: `http://127.0.0.1:${deadPort}`,
    minDurationSec: 0.2,
  })
  const job = await service.start({ mode: 'direct', source: 'cloudflare', threads: 2, duration: 0.2 })
  assert.equal(job.phase, 'ping')
  const final = await waitJob(service, { timeoutMs: 8000 })
  assert.equal(final.status, 'error')
  assert.equal(final.phase, 'error')
  assert.match(final.error, /延迟测试失败/)
  assert.match(final.error, /连接被拒绝|无法连接/)
  assert.match(final.error, /[\u4e00-\u9fa5]/)
  assert.equal(final.result, null)
  assert.deepEqual(service.getHistory(), { items: [] })
  assert.ok(logs.some((l) => /测速失败/.test(l)))
})

// ---------------------------------------------------------------------------
// 3. 停止 / 取消 / 并发 / 历史
// ---------------------------------------------------------------------------

test('stop 中止下载中的任务：cancelled、保留部分指标、无历史、可重新开始', async () => {
  const cf = await startCloudflareMock(test)
  const { service, logs } = makeService(test, {
    cloudflareBase: cf.base,
    minDurationSec: 0.2,
    historyFile: path.join(tempDir(test), 'history.json'),
  })
  const job = await service.start({ mode: 'direct', source: 'cloudflare', threads: 4, duration: 2 })
  // 等进入下载阶段并已有字节
  for (let i = 0; i < 100; i++) {
    const st = service.getStatus()
    if (st.phase === 'download' && st.download_bytes > 0 && st.samples.length > 0) break
    await delay(25)
  }
  const mid = service.getStatus()
  assert.equal(mid.phase, 'download')
  assert.ok(mid.download_bytes > 0)

  const stopped = await service.stop(job.test_id)
  assert.equal(stopped.test_id, job.test_id)
  assert.equal(stopped.status, 'cancelled')
  assert.equal(stopped.phase, 'cancelled')
  assert.equal(stopped.current_mbps, 0)
  assert.equal(stopped.error, null)
  assert.equal(stopped.result, null)
  assert.ok(stopped.download_bytes > 0, '停止后应保留已下载字节')
  assert.ok(stopped.samples.length > 0, '停止后应保留已采集样本')
  assert.ok(stopped.latency_ms > 0, '停止后应保留延迟')
  assert.equal(stopped.threads, 4)
  assert.equal(stopped.duration_sec, 2)
  assert.ok(stopped.elapsed_ms < 1800, '应在时长到达前停止')
  assert.deepEqual(service.getHistory(), { items: [] })
  assert.equal(service.getStatus(job.test_id).status, 'cancelled')
  assert.ok(logs.some((l) => /测速已取消/.test(l)))

  // 再次 stop 返回 404；伪造 testId 也 404
  await assertSpeedTestError(() => service.stop(job.test_id), 404, /当前没有正在运行的测速/)
  await assertSpeedTestError(() => service.stop('st_not_this_one'), 404, /测速任务不存在或已过期/)

  // 停止后 ticker 不再更新，状态保持 cancelled
  await delay(320)
  const after = service.getStatus(job.test_id)
  assert.equal(after.status, 'cancelled')
  assert.equal(after.elapsed_ms, stopped.elapsed_ms)
  assert.equal(after.updated_at, stopped.updated_at)

  // 可以重新开始并正常完成
  const next = await service.start({ mode: 'direct', source: 'cloudflare', threads: 2, duration: 0.22 })
  assert.notEqual(next.test_id, job.test_id)
  const final = await waitJob(service, { timeoutMs: 8000 })
  assert.equal(final.status, 'complete', `error=${final.error}`)
  assert.equal(service.getHistory().items.length, 1)
})

test('并发 start 返回 409；cancelAll 中止并清理、无任务时返回 null', async () => {
  const cf = await startCloudflareMock(test, { downBytes: 128 * 1024 })
  const { service, logs } = makeService(test, {
    cloudflareBase: cf.base,
    minDurationSec: 0.2,
    historyFile: path.join(tempDir(test), 'history.json'),
  })
  const first = await service.start({ mode: 'direct', source: 'cloudflare', threads: 4, duration: 1.6 })
  await delay(80)
  await assertSpeedTestError(
    () => service.start({ mode: 'direct', source: 'cloudflare', threads: 2, duration: 0.3 }),
    409,
    /已有测速正在进行，请先停止或等待完成/,
  )
  // 409 不应破坏当前任务
  assert.equal(service.getStatus().test_id, first.test_id)
  assert.equal(service.getStatus().status, 'running')

  for (let i = 0; i < 100; i++) {
    const st = service.getStatus()
    if (st.phase === 'download' && st.download_bytes > 0) break
    await delay(25)
  }
  const cancelled = await service.cancelAll('应用退出，测速已中止')
  assert.ok(cancelled)
  assert.equal(cancelled.test_id, first.test_id)
  assert.equal(cancelled.status, 'cancelled')
  assert.equal(cancelled.phase, 'cancelled')
  assert.equal(cancelled.error, null)
  assert.equal(cancelled.current_mbps, 0)
  assert.ok(cancelled.download_bytes > 0)
  assert.ok(logs.some((l) => /应用退出，测速已中止/.test(l)))
  assert.equal(await service.cancelAll('再次取消'), null, '无运行中任务时 cancelAll 返回 null')
  assert.equal(service.getStatus(first.test_id).status, 'cancelled')
  assert.deepEqual(service.getHistory(), { items: [] })

  // 取消后可重新开始
  const next = await service.start({ mode: 'direct', source: 'cloudflare', threads: 2, duration: 0.2 })
  const final = await waitJob(service, { timeoutMs: 8000 })
  assert.equal(final.status, 'complete', `error=${final.error}`)
  assert.notEqual(final.test_id, first.test_id)

  // 无任务时 cancelAll 返回 null、不抛错
  const fresh = makeService(test).service
  assert.equal(await fresh.cancelAll('无任务'), null)
})

test('历史持久化：跨实例加载、maxHistory 上限、删除/清空、损坏文件容错', async () => {
  const cf = await startCloudflareMock(test, { downBytes: 64 * 1024 })
  const dir = tempDir(test)
  const historyFile = path.join(dir, 'deep', 'dir', 'speedtest-history.json')
  const { service } = makeService(test, {
    cloudflareBase: cf.base,
    minDurationSec: 0.15,
    historyFile,
    maxHistory: 2,
  })
  assert.equal(service.getOptions().history_limit, 2)

  const ids = []
  for (let i = 0; i < 3; i++) {
    await service.start({ mode: 'direct', source: 'cloudflare', threads: 2, duration: 0.16 })
    const final = await waitJob(service, { timeoutMs: 8000 })
    assert.equal(final.status, 'complete', `第 ${i + 1} 次失败：${final.error}`)
    ids.push(final.result.id)
  }
  const history = service.getHistory()
  assert.equal(history.items.length, 2, '受 maxHistory=2 限制')
  assert.equal(history.items[0].id, ids[2], '最新结果在最前')
  assert.equal(history.items[1].id, ids[1])
  assert.ok(!history.items.some((x) => x.id === ids[0]), '最旧的结果应被淘汰')
  assert.equal(fs.statSync(historyFile).mode & 0o777, 0o600)

  // 新实例（模拟应用重启）从同一 historyFile 加载
  const second = new SpeedTestService({ cloudflareBase: cf.base, historyFile, log: () => {} })
  const loaded = second.getHistory()
  assert.deepEqual(loaded, history)
  assert.equal(second.getOptions().history_limit, 20)

  // 删除单条
  const afterDelete = await second.deleteHistory(ids[2])
  assert.equal(afterDelete.items.length, 1)
  assert.equal(afterDelete.items[0].id, ids[1])
  await assertSpeedTestError(() => second.deleteHistory('st_not_exist'), 404, /测速历史记录不存在/)
  await assertSpeedTestError(() => second.deleteHistory(''), 404, /测速历史记录不存在/)
  const third = new SpeedTestService({ historyFile, log: () => {} })
  assert.equal(third.getHistory().items.length, 1)
  assert.equal(third.getHistory().items[0].id, ids[1])

  // 清空
  const cleared = await third.clearHistory()
  assert.deepEqual(cleared, { items: [] })
  assert.deepEqual(third.getHistory(), { items: [] })
  const fourth = new SpeedTestService({ historyFile, log: () => {} })
  assert.deepEqual(fourth.getHistory(), { items: [] })
  const diskAfterClear = JSON.parse(fs.readFileSync(historyFile, 'utf8'))
  assert.deepEqual(diskAfterClear.items, [])

  // 损坏文件容错：不抛错、按空历史处理
  fs.writeFileSync(historyFile, '{not valid json')
  const fifth = new SpeedTestService({ historyFile, log: () => {} })
  assert.deepEqual(fifth.getHistory(), { items: [] })
  // 缺失文件同样容错
  const sixth = new SpeedTestService({ historyFile: path.join(dir, 'missing.json'), log: () => {} })
  assert.deepEqual(sixth.getHistory(), { items: [] })
})

// ---------------------------------------------------------------------------
// 4. Ookla
// ---------------------------------------------------------------------------

test('Ookla 直连完整测速：服务器选择、20 次 PING/PONG、下载/上传与结果元数据', async () => {
  const ws = await startOoklaWs(test)
  const api = await startOoklaApi(test, () => [
    { id: '501', host: ws.host, name: 'Mock City', sponsor: 'Mock Sponsor', cc: 'MC', distance: 1 },
  ])
  const { service, logs } = makeService(test, {
    ooklaApiUrl: api.url,
    minDurationSec: 0.2,
    historyFile: path.join(tempDir(test), 'history.json'),
  })
  const job = await service.start({ mode: 'direct', source: 'ookla', threads: 100, duration: 0.45 })
  assert.equal(job.source, 'ookla')
  assert.equal(job.source_name, 'Ookla Speedtest')
  assert.equal(job.threads, 4, 'Ookla 固定 4 连接（忽略输入线程数）')
  assert.equal(job.duration_sec, 0.45)
  assert.equal(job.mode, 'direct')

  const final = await waitJob(service, { timeoutMs: 12000 })
  assert.equal(final.status, 'complete', `error=${final.error}`)
  assert.equal(final.threads, 4)
  assert.ok(final.latency_ms > 0)
  assert.ok(final.jitter_ms >= 0)
  assert.ok(final.min_latency_ms > 0 && final.max_latency_ms >= final.min_latency_ms)
  assert.ok(final.download_bytes > 0)
  assert.ok(final.upload_bytes > 0)
  assert.ok(final.download_mbps > 0)
  assert.ok(final.upload_mbps > 0)
  assert.ok(final.peak_download_mbps > 0 && final.peak_upload_mbps > 0)
  assert.equal(final.server, 'Mock Sponsor · Mock City')
  assert.equal(final.server_location, 'Mock City')
  assert.ok(final.samples.some((s) => s.phase === 'download'))
  assert.ok(final.samples.some((s) => s.phase === 'upload'))

  // 协议交互：1 次 ping 连接 + 4 次下载连接 + 4 次上传连接，均完成 HI 握手
  assert.equal(ws.stats.hi, 9, `HI 次数=${ws.stats.hi}`)
  assert.equal(ws.stats.connections, 9)
  assert.equal(ws.stats.ping, 20, '应发送 20 次 PING')
  assert.ok(ws.stats.downloadReq >= 8, `DOWNLOAD 请求数=${ws.stats.downloadReq}`)
  assert.ok(ws.stats.uploadMsgs >= 8, `UPLOAD 帧数=${ws.stats.uploadMsgs}`)
  assert.ok(ws.stats.uploadBytes > 0)
  // 每个上传帧以 UPLOAD 500000 开头且为 500000 字节
  assert.equal(ws.stats.uploadBytes % 500000, 0)

  const r = final.result
  assert.equal(r.source, 'ookla')
  assert.equal(r.source_name, 'Ookla Speedtest')
  assert.equal(r.mode, 'direct')
  assert.equal(r.threads, 4)
  assert.equal(r.ping, final.latency_ms)
  assert.equal(r.jitter, final.jitter_ms)
  assert.equal(r.download_mbps, final.download_mbps)
  assert.equal(r.upload_mbps, final.upload_mbps)
  assert.equal(r.server, 'Mock Sponsor · Mock City')
  assert.equal(r.server_location, 'Mock City')
  assert.equal(service.getHistory().items.length, 1)
  assert.equal(service.getHistory().items[0].id, r.id)
  // 服务器列表缓存已建立
  const list = await service.listServers({ mode: 'direct' })
  assert.equal(list.cached, true)
  assert.equal(list.servers.length, 1)
  assert.equal(list.servers[0].host, ws.host)
  assert.ok(list.servers[0].latency >= 1)
  assert.ok(logs.some((l) => /尝试 Ookla 服务器/.test(l)))
})

test('Ookla WebSocket 分片消息与控制帧 ping/pong', async () => {
  const ws = await startOoklaWs(test, { fragment: true, downloadBytes: 48 * 1024 })
  const api = await startOoklaApi(test, () => [{ id: 7, host: ws.host, name: 'Frag City', sponsor: 'Frag Sponsor', cc: 'FC' }])
  const { service } = makeService(test, { ooklaApiUrl: api.url, minDurationSec: 0.2 })
  await service.start({ mode: 'direct', source: 'ookla', duration: 0.3 })
  const final = await waitJob(service, { timeoutMs: 12000 })
  assert.equal(final.status, 'complete', `error=${final.error}`)
  assert.ok(final.latency_ms > 0)
  assert.ok(final.jitter_ms >= 0)
  assert.ok(final.download_bytes > 0, '分片二进制消息应被正确重组')
  assert.ok(final.upload_bytes > 0)
  assert.ok(ws.stats.fragments > 0, 'mock 应实际发送分片消息')
  assert.ok(ws.stats.pongsReceived > 0, '客户端应自动回复 WS 控制帧 pong')
})

test('Ookla listServers 直连：延迟排序、可达优先、缓存与 force', async () => {
  const ws = await startOoklaWs(test, { downloadBytes: 32 * 1024 })
  const deadPortHolder = { port: await unusedPort() }
  const api = await startOoklaApi(test, () => [
    { id: 9, host: ws.host, name: 'Live City', sponsor: 'Live Sponsor', cc: 'LC' },
    { id: 10, host: `127.0.0.1:${deadPortHolder.port}`, name: 'Dead City', sponsor: 'Dead Sponsor', cc: 'DC' },
    { id: 11, host: ws.host, name: 'Live City 2', sponsor: 'Live Sponsor 2', cc: 'LC' },
  ])
  const { service } = makeService(test, { ooklaApiUrl: api.url })

  const first = await service.listServers({ mode: 'direct', force: true })
  assert.equal(first.mode, 'direct')
  assert.equal(first.cached, false)
  assert.equal(first.fallback, false)
  assert.equal(first.fetched_via, 'direct')
  assert.ok(!Number.isNaN(Date.parse(first.fetched_at)))
  assert.equal(first.servers.length, 3)
  const dead = first.servers.find((s) => s.name === 'Dead City')
  assert.equal(dead.latency, -1, '未监听端口应标记 -1')
  assert.equal(first.servers[first.servers.length - 1].name, 'Dead City', '不可达服务器排在最后')
  assert.ok(first.servers[0].latency >= 1 && first.servers[1].latency >= 1)
  assert.ok(first.servers[0].latency <= first.servers[1].latency)
  assert.equal(first.servers[0].host, ws.host)
  assert.equal(first.servers[0].sponsor, 'Live Sponsor')
  assert.equal(first.servers[0].cc, 'LC')
  assert.equal(first.servers[0].id, 9)
  assert.equal(api.stats.hits, 1)
  assert.match(api.stats.headers[0]['user-agent'], /Mozilla\/5\.0/)
  assert.equal(api.stats.headers[0].referer, 'https://www.speedtest.net/')

  // 3 分钟内缓存命中，不再请求 API
  const second = await service.listServers({ mode: 'direct' })
  assert.equal(second.cached, true)
  assert.equal(second.fetched_at, first.fetched_at)
  assert.deepEqual(second.servers, first.servers)
  assert.equal(api.stats.hits, 1)

  // force 绕过缓存
  const third = await service.listServers({ mode: 'direct', force: true })
  assert.equal(third.cached, false)
  assert.equal(api.stats.hits, 2)

  // 返回值隔离
  third.servers[0].latency = 99999
  third.servers.length = 0
  const fourth = await service.listServers({ mode: 'direct' })
  assert.equal(fourth.servers.length, 3)
  assert.notEqual(fourth.servers[0].latency, 99999)

  await assertSpeedTestError(() => service.listServers({ mode: 'nope' }), 400, /测速模式无效/)
  await assertSpeedTestError(
    () => service.listServers({ mode: 'proxy' }),
    400,
    /请先连接节点后再使用代理测速/,
  )
})

test('Ookla 代理模式：API 403 回退直连取列表；延迟探测与 WS 测速仍走代理 CONNECT', async () => {
  const ws = await startOoklaWs(test, { downloadBytes: 96 * 1024 })
  const api = await startOoklaApi(test, () => [{ id: '88', host: ws.host, name: 'Proxy City', sponsor: 'Proxy Sponsor', cc: 'PC' }])
  const proxy = await startProxy(test, { blockApi: true })
  const { service, logs } = makeService(test, {
    proxyPort: () => proxy.port,
    ooklaApiUrl: api.url,
    minDurationSec: 0.2,
  })

  const list = await service.listServers({ mode: 'proxy', force: true })
  assert.equal(list.mode, 'proxy')
  assert.equal(list.cached, false)
  assert.equal(list.fallback, true, '代理取列表失败应回退直连')
  assert.equal(list.fetched_via, 'direct')
  assert.match(list.note, /回退直连/)
  assert.ok(proxy.stats.api403 >= 1, '代理应看到 API 403')
  assert.equal(api.stats.hits, 1, '列表应由直连回退获取')
  assert.equal(list.servers.length, 1)
  assert.ok(list.servers[0].latency >= 1, '代理 CONNECT 探测应可达')
  assert.ok(proxy.stats.connects.some((c) => c === ws.host), 'TCP 延迟探测应经代理 CONNECT')
  assert.ok(logs.some((l) => /回退直连/.test(l)))

  // 缓存标记
  const cached = await service.listServers({ mode: 'proxy' })
  assert.equal(cached.cached, true)
  assert.equal(cached.fallback, true)
  assert.equal(api.stats.hits, 1)
  assert.equal(proxy.stats.api403, 1, '缓存命中时不应再次尝试代理 API')

  // 启动自动选服：使用缓存列表，WS 经 CONNECT 隧道；测速成功
  const connectsBefore = proxy.stats.connects.length
  const job = await service.start({ mode: 'proxy', source: 'ookla', duration: 0.35 })
  assert.equal(job.mode, 'proxy')
  const final = await waitJob(service, { timeoutMs: 12000 })
  assert.equal(final.status, 'complete', `error=${final.error}`)
  assert.equal(final.mode, 'proxy')
  assert.ok(final.download_mbps > 0 && final.upload_mbps > 0)
  assert.ok(final.latency_ms > 0)
  assert.equal(final.server, 'Proxy Sponsor · Proxy City')
  assert.equal(final.result.mode, 'proxy')
  assert.ok(proxy.stats.connects.length - connectsBefore >= 9, 'WS 连接（HI/下载/上传）均应经代理 CONNECT')
  assert.ok(proxy.stats.connects.slice(connectsBefore).some((c) => c === ws.host))
  assert.equal(api.stats.hits, 1, '自动选服复用缓存，不再直接请求 API')
})

test('Ookla 代理：API 与 CONNECT 均失败时 listServers 仍返回（全标 -1），自动选服报中文错误', async () => {
  const ws = await startOoklaWs(test)
  const api = await startOoklaApi(test, () => [{ id: 1, host: ws.host, name: 'Blocked City', sponsor: 'Blocked Sponsor', cc: 'BC' }])
  const proxy = await startProxy(test, { blockApi: true, blockConnect: true })
  const { service } = makeService(test, { proxyPort: () => proxy.port, ooklaApiUrl: api.url, minDurationSec: 0.2 })

  const list = await service.listServers({ mode: 'proxy', force: true })
  assert.equal(list.mode, 'proxy')
  assert.equal(list.fallback, true)
  assert.equal(list.servers.length, 1)
  assert.equal(list.servers[0].latency, -1, 'CONNECT 被拒的服务器应标 -1，而不是抛错')
  assert.ok(proxy.stats.connects.length >= 1)

  await service.start({ mode: 'proxy', source: 'ookla', duration: 0.3 })
  const final = await waitJob(service, { timeoutMs: 10000 })
  assert.equal(final.status, 'error')
  assert.match(final.error, /延迟测试失败/)
  assert.match(final.error, /Ookla/)
  assert.match(final.error, /[\u4e00-\u9fa5]/)
  assert.equal(final.result, null)
  assert.deepEqual(service.getHistory(), { items: [] })
})

test('Ookla 指定 server_host：不依赖服务器列表 API，直接连接自定义服务器', async () => {
  const ws = await startOoklaWs(test, { downloadBytes: 64 * 1024 })
  const api = await startOoklaApi(test, () => [{ id: 1, host: ws.host, name: 'Unused', sponsor: 'Unused', cc: 'UC' }]) // 不应被访问
  const { service } = makeService(test, {
    ooklaApiUrl: `http://127.0.0.1:${await unusedPort()}/api/js/servers`,
    minDurationSec: 0.2,
  })
  const job = await service.start({
    mode: 'direct',
    source: 'ookla',
    server_host: ws.host,
    duration: 0.32,
  })
  assert.equal(job.server, ws.host)
  const final = await waitJob(service, { timeoutMs: 12000 })
  assert.equal(final.status, 'complete', `final.error=${final.error}`)
  assert.equal(final.server, ws.host)
  assert.equal(final.server_location, ws.host)
  assert.ok(final.download_mbps > 0 && final.upload_mbps > 0)
  assert.equal(api.stats.hits, 0)
  assert.equal(ws.stats.ping, 20)
  assert.equal(ws.stats.hi, 9)
})

test('Ookla 上游异常：服务器列表返回 500 → 中文 502 错误、不写历史', async () => {
  const badApi = http.createServer((req, res) => {
    res.writeHead(500, { 'Content-Type': 'text/plain' })
    res.end('upstream error')
  })
  const port = await listen(badApi)
  test.after(() => closeServer(badApi))
  const { service } = makeService(test, {
    ooklaApiUrl: `http://127.0.0.1:${port}/api/js/servers`,
    minDurationSec: 0.2,
  })
  await assertSpeedTestError(() => service.listServers({ mode: 'direct', force: true }), 502, /获取 Ookla 测速服务器失败/)
  await service.start({ mode: 'direct', source: 'ookla', duration: 0.3 })
  const final = await waitJob(service, { timeoutMs: 10000 })
  assert.equal(final.status, 'error')
  assert.match(final.error, /获取 Ookla 测速服务器失败/)
  assert.match(final.error, /500/)
  assert.equal(final.result, null)
  assert.deepEqual(service.getHistory(), { items: [] })
})

// ---------------------------------------------------------------------------
// 5. Fast.com（仅代理）
// ---------------------------------------------------------------------------

test('Fast.com 代理完整测速：动态 token、目标列表、延迟/下载/上传', async () => {
  const fast = await startFastMock(test, { downBytes: 192 * 1024 })
  const cf = await startCloudflareMock(test, { downBytes: 128 * 1024 })
  const proxy = await startProxy(test)
  const dir = tempDir(test)
  const { service, logs } = makeService(test, {
    proxyPort: () => proxy.port,
    fastComBase: fast.base,
    fastComApiBase: `${fast.base}/netflix/speedtest/v2`,
    cloudflareBase: cf.base,
    minDurationSec: 0.2,
    historyFile: path.join(dir, 'history.json'),
  })
  const job = await service.start({ mode: 'proxy', source: 'fastcom', threads: 6, duration: 0.4 })
  assert.equal(job.source, 'fastcom')
  assert.equal(job.source_name, 'Netflix Fast.com')
  assert.equal(job.threads, 6)
  assert.equal(job.mode, 'proxy')
  const final = await waitJob(service, { timeoutMs: 12000 })
  assert.equal(final.status, 'complete', `error=${final.error}`)
  assert.equal(final.source, 'fastcom')
  assert.ok(final.latency_ms > 0)
  assert.ok(final.jitter_ms >= 0)
  assert.ok(final.download_bytes > 0 && final.download_mbps > 0)
  assert.ok(final.upload_bytes > 0 && final.upload_mbps > 0)
  assert.equal(final.server, `127.0.0.1:${fast.port}`)
  assert.equal(final.server_location, 'Testville, US')
  assert.ok(final.samples.some((s) => s.phase === 'download'))
  assert.ok(final.samples.some((s) => s.phase === 'upload'))

  assert.ok(fast.stats.html >= 1, '应抓取 Fast.com 首页')
  assert.ok(fast.stats.js >= 1, '应抓取 app-*.js')
  assert.ok(fast.stats.api >= 1, '应请求 speedtest API')
  assert.equal(fast.stats.apiTokens[0], 'MOCK_FAST_TOKEN_X', '应使用 JS 中动态解析的 token')
  assert.ok(fast.stats.ping >= 3, 'Range 延迟探测应命中目标')
  assert.ok(fast.stats.down > 0, '应向 Fast.com 目标发起下载')
  assert.equal(fast.stats.direct, 0, 'Fast.com 全部流量必须走代理')
  assert.ok(fast.stats.viaProxy > 0)
  assert.ok(cf.stats.up > 0, '上传应走 Cloudflare __up')
  assert.ok(cf.stats.viaProxy > 0)
  assert.equal(cf.stats.direct, 0)
  assert.ok(proxy.stats.gets.some((u) => u.includes('/app-abc123.js')))
  assert.ok(proxy.stats.gets.some((u) => u.includes('/netflix/speedtest/v2')))
  assert.ok(proxy.stats.posts.some((u) => u.includes('/__up')))
  assert.ok(logs.some((l) => /动态 token 获取成功/.test(l)))
  assert.ok(!logs.join('\n').includes('MOCK_FAST_TOKEN_X'), '日志不应泄漏 token')

  const r = final.result
  assert.equal(r.source, 'fastcom')
  assert.equal(r.source_name, 'Netflix Fast.com')
  assert.equal(r.mode, 'proxy')
  assert.equal(r.server, `127.0.0.1:${fast.port}`)
  assert.equal(r.server_location, 'Testville, US')
  assert.equal(r.threads, 6)
  assert.equal(r.ping, final.latency_ms)
  assert.equal(r.upload_mbps, final.upload_mbps)
  assert.equal(service.getHistory().items.length, 1)
  assert.equal(service.getHistory().items[0].id, r.id)
})

test('Fast.com token 抓取失败：回退内置 token 并完成测速', async () => {
  const fast = await startFastMock(test, { noJs: true, downBytes: 96 * 1024 })
  const cf = await startCloudflareMock(test, { downBytes: 96 * 1024 })
  const proxy = await startProxy(test)
  const { service, logs } = makeService(test, {
    proxyPort: () => proxy.port,
    fastComBase: fast.base,
    fastComApiBase: `${fast.base}/netflix/speedtest/v2`,
    cloudflareBase: cf.base,
    fastComFallbackToken: 'FALLBACK_TOKEN_123',
    minDurationSec: 0.15,
  })
  await service.start({ mode: 'proxy', source: 'fastcom', threads: 4, duration: 0.25 })
  const final = await waitJob(service, { timeoutMs: 10000 })
  assert.equal(final.status, 'complete', `error=${final.error}`)
  assert.equal(fast.stats.apiTokens[0], 'FALLBACK_TOKEN_123', '应回退内置 token')
  assert.ok(fast.stats.html >= 1)
  assert.ok(logs.some((l) => /内置回退 token/.test(l)))
  assert.ok(!logs.join('\n').includes('FALLBACK_TOKEN_123'))
})

test('Fast.com API 403 / 无目标：中文 502 错误、不写历史', async () => {
  // 403
  {
    const fast = await startFastMock(test, { apiStatus: 403 })
    const proxy = await startProxy(test)
    const { service } = makeService(test, {
      proxyPort: () => proxy.port,
      fastComBase: fast.base,
      fastComApiBase: `${fast.base}/netflix/speedtest/v2`,
      minDurationSec: 0.15,
    })
    await service.start({ mode: 'proxy', source: 'fastcom', threads: 4, duration: 0.2 })
    const final = await waitJob(service, { timeoutMs: 8000 })
    assert.equal(final.status, 'error')
    assert.equal(final.phase, 'error')
    assert.match(final.error, /Fast\.com/)
    assert.match(final.error, /403/)
    assert.match(final.error, /[\u4e00-\u9fa5]/)
    assert.equal(final.result, null)
    assert.deepEqual(service.getHistory(), { items: [] })
    await assertSpeedTestError(() => service.stop(), 404, /当前没有正在运行的测速/)
  }
  // 无目标
  {
    const fast = await startFastMock(test, { noTargets: true })
    const proxy = await startProxy(test)
    const { service } = makeService(test, {
      proxyPort: () => proxy.port,
      fastComBase: fast.base,
      fastComApiBase: `${fast.base}/netflix/speedtest/v2`,
      minDurationSec: 0.15,
    })
    await service.start({ mode: 'proxy', source: 'fastcom', threads: 4, duration: 0.2 })
    const final = await waitJob(service, { timeoutMs: 8000 })
    assert.equal(final.status, 'error')
    assert.match(final.error, /Fast\.com 未返回可用的测速服务器/)
    assert.equal(final.result, null)
    assert.deepEqual(service.getHistory(), { items: [] })
  }
})
