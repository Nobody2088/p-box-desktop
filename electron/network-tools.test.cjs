'use strict'

/**
 * PBox 桌面端网络工具后端测试（node:test，无外网依赖）。
 * 运行：node --test electron/network-tools.test.cjs
 */

const { test } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const https = require('node:https')
const net = require('node:net')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { NetworkTools, ToolError } = require('./network-tools.cjs')

const HOST_ERROR = '请输入有效的主机名或 IP'
const FIXED_ISO = '2026-06-15T08:00:00.000Z'
const FIXED_MS = Date.parse(FIXED_ISO)

// ---------------------------------------------------------------------------
// 测试辅助
// ---------------------------------------------------------------------------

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

async function closeServer(server) {
  if (!server) return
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
    const guard = setTimeout(finish, 1500)
    guard.unref?.()
  })
}

function trackServer(t, server) {
  t.after(() => closeServer(server))
  return server
}

async function startHttp(t, handler) {
  const server = http.createServer(handler)
  trackServer(t, server)
  const port = await listen(server)
  return { server, port, base: `http://127.0.0.1:${port}` }
}

async function startTcp(t, onSocket = (socket) => socket.end()) {
  const sockets = new Set()
  const server = net.createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => {})
    onSocket(socket)
  })
  const port = await listen(server)
  t.after(async () => {
    for (const socket of sockets) socket.destroy()
    await new Promise((resolve) => server.close(() => resolve()))
  })
  return { server, port }
}

async function unusedPort() {
  const server = net.createServer()
  const port = await listen(server)
  await new Promise((resolve) => server.close(() => resolve()))
  return port
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbox-network-tools-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

async function expectToolError(fn, status, messagePart) {
  let caught
  try {
    await fn()
  } catch (err) {
    caught = err
  }
  assert.ok(caught, '期望抛出 ToolError，但调用成功返回')
  assert.ok(caught instanceof ToolError, `期望 ToolError，实际 ${caught && caught.name}: ${caught && caught.message}`)
  assert.equal(caught.status, status, `状态码不符：${caught.message}`)
  assert.equal(typeof caught.message, 'string')
  assert.ok(caught.message.length > 0)
  if (messagePart instanceof RegExp) assert.match(caught.message, messagePart)
  else if (typeof messagePart === 'string') {
    assert.ok(caught.message.includes(messagePart), `期望 "${caught.message}" 包含 "${messagePart}"`)
  }
  return caught
}

const COMMON_PORT_CHOICES = [
  [8080, 'HTTP-Proxy'],
  [8443, 'HTTPS-Alt'],
  [9090, 'WebAdmin'],
  [6379, 'Redis'],
  [5900, 'VNC'],
  [5432, 'PostgreSQL'],
  [3306, 'MySQL'],
  [27017, 'MongoDB'],
  [1521, 'Oracle'],
  [1433, 'MSSQL'],
]

async function startTcpOnCommonPort(t) {
  for (const [port, service] of COMMON_PORT_CHOICES) {
    const sockets = new Set()
    const server = net.createServer((socket) => {
      sockets.add(socket)
      socket.on('close', () => sockets.delete(socket))
      socket.on('error', () => {})
      socket.end()
    })
    try {
      await listen(server, '127.0.0.1', port)
    } catch (_) {
      try {
        server.close()
      } catch (_) {
        /* ignore */
      }
      continue
    }
    t.after(async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise((resolve) => server.close(() => resolve()))
    })
    return { port, service, server }
  }
  return null
}

async function startLeakMock(t, options = {}) {
  const runId = options.runId || '1f29ac89a363ec7c'
  const state = { runId, startCalls: [], resultCalls: [] }
  const mock = await startHttp(t, (req, res) => {
    let raw = ''
    req.on('data', (chunk) => {
      raw += chunk
    })
    req.on('end', () => {
      res.setHeader('content-type', 'application/json')
      if (req.method === 'POST' && req.url === '/dnsleak') {
        state.startCalls.push({ headers: req.headers, body: raw })
        if (options.startStatus && options.startStatus !== 200) {
          res.statusCode = options.startStatus
          res.end(JSON.stringify({ error: options.startError || 'start failed' }))
          return
        }
        if (options.startError) {
          res.end(JSON.stringify({ error: options.startError }))
          return
        }
        const payload = {
          kind: 'test',
          run_id: runId,
          cmd: 'dnsleaktest',
          url: `/dnsleak/test/${runId}`,
          title: 'DNS leak test - bash.ws',
        }
        if (options.startUrl) payload.url = options.startUrl
        res.end(JSON.stringify(payload))
        return
      }
      if (req.method === 'GET' && req.url === `/dnsleak/test/${runId}?json`) {
        state.resultCalls.push({ headers: req.headers })
        if (options.resultStatus && options.resultStatus !== 200) {
          res.statusCode = options.resultStatus
          res.end(JSON.stringify({ error: options.resultError || 'result failed' }))
          return
        }
        if (options.resultError) {
          res.end(JSON.stringify({ error: options.resultError }))
          return
        }
        res.end(JSON.stringify(options.response !== undefined ? options.response : []))
        return
      }
      res.statusCode = 404
      res.end(JSON.stringify({ error: `unexpected request ${req.method} ${req.url}` }))
    })
  })
  return { ...mock, state, runId }
}

function uuidV4Re() {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
}

// ---------------------------------------------------------------------------
// 1. 元数据
// ---------------------------------------------------------------------------

test('getMeta returns ping types, sorted common ports and the canonical 24 sites', () => {
  const tools = new NetworkTools()
  const meta = tools.getMeta()

  assert.deepEqual(meta.ping_types, ['icmp', 'tcp', 'http'])
  assert.equal(meta.default_speed_url, 'https://speed.cloudflare.com/__down?bytes=10000000')
  assert.equal(meta.default_ping_host, 'www.baidu.com')

  assert.equal(meta.common_ports.length, 27)
  for (let i = 1; i < meta.common_ports.length; i++) {
    assert.ok(meta.common_ports[i - 1].port < meta.common_ports[i].port, 'common_ports 应按端口升序')
  }
  assert.deepEqual(Object.fromEntries(meta.common_ports.map((entry) => [entry.port, entry.service])), {
    20: 'FTP-Data',
    21: 'FTP',
    22: 'SSH',
    23: 'Telnet',
    25: 'SMTP',
    53: 'DNS',
    80: 'HTTP',
    110: 'POP3',
    143: 'IMAP',
    443: 'HTTPS',
    445: 'SMB',
    465: 'SMTPS',
    587: 'SMTP',
    993: 'IMAPS',
    995: 'POP3S',
    1433: 'MSSQL',
    1521: 'Oracle',
    3306: 'MySQL',
    3389: 'RDP',
    5432: 'PostgreSQL',
    5900: 'VNC',
    6379: 'Redis',
    8080: 'HTTP-Proxy',
    8443: 'HTTPS-Alt',
    9090: 'WebAdmin',
    27017: 'MongoDB',
    50070: 'Hadoop',
  })

  assert.equal(meta.sites.length, 24)
  const counts = {}
  for (const site of meta.sites) counts[site.category] = (counts[site.category] || 0) + 1
  assert.deepEqual(counts, { international: 10, ai: 5, china: 9 })
  assert.ok(meta.sites.every((site) => site.port === 443 && typeof site.domain === 'string' && site.domain.length > 0))
  // 每个内置站点都带官方 logo 标识，且标记为非自定义（只读）。
  for (const site of meta.sites) {
    assert.equal(site.logo, `builtin:${site.id}`)
    assert.equal(site.custom, false)
  }
  // 3 个内置分组（顺序固定），自定义分组追加在后（本测试无自定义数据）。
  assert.deepEqual(meta.site_groups, [
    { id: 'international', label: '国际站点', hint: '常用海外服务与网站', icon: 'globe-2', custom: false },
    { id: 'ai', label: 'AI 服务', hint: 'AI 接口与对话服务', icon: 'brain', custom: false },
    { id: 'china', label: '国内站点', hint: '国内常用站点与云服务', icon: 'home', custom: false },
  ])

  const byId = Object.fromEntries(meta.sites.map((site) => [site.id, site]))
  assert.deepEqual(byId.google, { id: 'google', name: 'Google', domain: 'www.google.com', port: 443, category: 'international', logo: 'builtin:google', custom: false })
  assert.deepEqual(byId.twitter, { id: 'twitter', name: 'X (Twitter)', domain: 'x.com', port: 443, category: 'international', logo: 'builtin:twitter', custom: false })
  assert.deepEqual(byId.chatgpt, { id: 'chatgpt', name: 'ChatGPT', domain: 'chat.openai.com', port: 443, category: 'ai', logo: 'builtin:chatgpt', custom: false })
  assert.deepEqual(byId.baidu, { id: 'baidu', name: '百度', domain: 'www.baidu.com', port: 443, category: 'china', logo: 'builtin:baidu', custom: false })
  assert.deepEqual(byId.qq, { id: 'qq', name: '腾讯QQ', domain: 'www.qq.com', port: 443, category: 'china', logo: 'builtin:qq', custom: false })
  assert.deepEqual(byId.wechat, { id: 'wechat', name: '微信', domain: 'weixin.qq.com', port: 443, category: 'china', logo: 'builtin:wechat', custom: false })
  assert.equal(meta.sites[0].id, 'google')
  assert.equal(meta.sites[15].id, 'baidu')
  assert.equal(meta.sites[23].id, 'wechat')

  // 返回副本，调用方修改不影响后续结果
  meta.sites[0].name = 'Changed'
  meta.sites[0].logo = 'builtin:youtube'
  meta.site_groups[0].label = 'Changed'
  meta.common_ports[0].port = 1
  const fresh = tools.getMeta()
  assert.equal(fresh.sites[0].name, 'Google')
  assert.equal(fresh.sites[0].logo, 'builtin:google')
  assert.equal(fresh.site_groups[0].label, '国际站点')
  assert.equal(fresh.common_ports[0].port, 20)

  assert.ok(new ToolError(400, 'x') instanceof Error)
  assert.equal(new ToolError(400, 'x').status, 400)
  assert.equal(new ToolError(400, 'x').message, 'x')
})

// ---------------------------------------------------------------------------
// 2. Ping
// ---------------------------------------------------------------------------

test('ping rejects invalid host, type, count, timeout, interval and port with 400', async () => {
  const tools = new NetworkTools({ sleep: async () => {} })

  for (const host of ['', '   ', 'http://example.com', 'example.com/path', 'exa mple.com', 'bad\tname', 'a'.repeat(254), '[bad]']) {
    const err = await expectToolError(() => tools.ping({ host }), 400, HOST_ERROR)
    assert.equal(err.message, HOST_ERROR)
  }
  await expectToolError(() => tools.ping({ host: 123 }), 400, HOST_ERROR)
  await expectToolError(() => tools.ping({ host: 'example.com', type: 'udp' }), 400, 'Ping')
  await expectToolError(() => tools.ping({ host: 'example.com', type: 'http', count: 0 }), 400, '探测次数')

  for (const count of [0, 11, 2.5, 'nope']) {
    await expectToolError(() => tools.ping({ host: '127.0.0.1', count }), 400, '探测次数')
  }
  for (const timeout of [0, 11, -1, 'soon']) {
    await expectToolError(() => tools.ping({ host: '127.0.0.1', timeout }), 400, '超时时间')
  }
  for (const interval of [-0.1, 2.1, 'sometimes']) {
    await expectToolError(() => tools.ping({ host: '127.0.0.1', interval }), 400, '探测间隔')
  }
  for (const port of [0, 70000, 1.5, 'http']) {
    await expectToolError(() => tools.ping({ host: '127.0.0.1', port }), 400, '端口')
  }
  await expectToolError(() => tools.ping({ host: '127.0.0.1', type: 'icmp', port: 0 }), 400, '端口')
})

test('ping tcp measures local connections, stats and between-probe sleeps', async (t) => {
  const { port } = await startTcp(t)
  const sleeps = []
  const tools = new NetworkTools({ sleep: async (ms) => sleeps.push(ms) })

  const result = await tools.ping({ host: '127.0.0.1', type: 'tcp', port, count: 3, timeout: 1, interval: 0.2 })

  assert.equal(result.host, '127.0.0.1')
  assert.equal(result.type, 'tcp')
  assert.equal(result.port, port)
  assert.equal(result.resolved_ip, '127.0.0.1')
  assert.equal(result.probes.length, 3)
  assert.deepEqual(result.probes.map((probe) => probe.seq), [1, 2, 3])
  for (const probe of result.probes) {
    assert.equal(probe.status, 'success')
    assert.equal(typeof probe.time, 'number')
    assert.ok(probe.time >= 0)
    assert.equal(probe.ip, '127.0.0.1')
    assert.ok(!('error' in probe))
  }
  assert.deepEqual(sleeps, [200, 200], '间隔 0.2s 只在 3 次探测之间 sleep 两次')

  const times = result.probes.map((probe) => probe.time)
  assert.deepEqual(result.stats, {
    sent: 3,
    received: 3,
    lost: 0,
    min: Math.min(...times),
    max: Math.max(...times),
    avg: Number((times.reduce((a, b) => a + b, 0) / times.length).toFixed(1)),
    loss_rate: 0,
  })
  assert.equal(typeof result.elapsed_ms, 'number')
  assert.ok(result.elapsed_ms >= 0)
})

test('ping tcp reports ECONNREFUSED as per-probe errors and still resolves', async () => {
  const port = await unusedPort()
  const tools = new NetworkTools({ sleep: async () => {} })

  const result = await tools.ping({ host: '127.0.0.1', type: 'tcp', port, count: 2, timeout: 1, interval: 0 })

  assert.equal(result.probes.length, 2)
  for (const probe of result.probes) {
    assert.equal(probe.status, 'error')
    assert.equal(probe.time, null)
    assert.match(probe.error, /ECONNREFUSED/)
    assert.ok(!('ip' in probe))
  }
  assert.equal(result.resolved_ip, undefined)
  assert.ok(!('resolved_ip' in result))
  assert.deepEqual(result.stats, { sent: 2, received: 0, lost: 2, min: null, max: null, avg: null, loss_rate: 100 })
})

test('ping tcp does not throw when DNS resolution fails', async () => {
  const tools = new NetworkTools({ sleep: async () => {} })
  const result = await tools.ping({
    host: 'pbox-network-tools-no-such-host.invalid',
    type: 'tcp',
    port: 80,
    count: 1,
    timeout: 1,
    interval: 0,
  })
  assert.equal(result.probes.length, 1)
  assert.equal(result.probes[0].status, 'error')
  assert.equal(result.probes[0].time, null)
  assert.ok(result.probes[0].error)
  assert.equal(result.resolved_ip, undefined)
  assert.equal(result.stats.received, 0)
  assert.equal(result.stats.loss_rate, 100)
})

test('ping http treats any response headers as success (with resolved_ip)', async (t) => {
  const { port } = await startHttp(t, (req, res) => {
    res.writeHead(418, { 'content-type': 'text/plain' })
    res.end('teapot')
  })
  const sleeps = []
  const tools = new NetworkTools({ sleep: async (ms) => sleeps.push(ms) })

  const result = await tools.ping({ host: '127.0.0.1', type: 'http', port, count: 2, timeout: 1, interval: 0.1 })

  assert.equal(result.type, 'http')
  assert.equal(result.port, port)
  assert.equal(result.resolved_ip, '127.0.0.1')
  assert.equal(result.probes.length, 2)
  for (const probe of result.probes) {
    assert.equal(probe.status, 'success')
    assert.equal(typeof probe.time, 'number')
    assert.ok(probe.time >= 0)
    assert.equal(probe.ip, '127.0.0.1')
  }
  assert.deepEqual(sleeps, [100])
  assert.equal(result.stats.received, 2)
  assert.equal(result.stats.loss_rate, 0)
  assert.equal(result.stats.min, Math.min(...result.probes.map((probe) => probe.time)))
})

test('ping http maps an unresponsive local server to timeout', async (t) => {
  const { port } = await startHttp(t, () => {
    /* 保持连接不响应，由客户端超时 */
  })
  const tools = new NetworkTools({ sleep: async () => {} })

  const result = await tools.ping({ host: '127.0.0.1', type: 'http', port, count: 1, timeout: 1, interval: 0 })

  assert.equal(result.probes.length, 1)
  assert.equal(result.probes[0].status, 'timeout')
  assert.equal(result.probes[0].time, null)
  assert.equal(result.stats.received, 0)
  assert.equal(result.stats.lost, 1)
  assert.equal(result.stats.min, null)
  assert.equal(result.stats.max, null)
  assert.equal(result.stats.avg, null)
  assert.equal(result.stats.loss_rate, 100)
  assert.ok(result.elapsed_ms >= 700)
})

test('ping icmp parses fake ping output, TTL, TTL-less timing and passes platform args', async (t) => {
  if (process.platform === 'win32') return t.skip('该子测试使用 sh 假 ping 脚本')
  const dir = tempDir(t)
  const script = path.join(dir, 'fake-ping.sh')
  const argsFile = path.join(dir, 'args.txt')
  fs.writeFileSync(
    script,
    [
      '#!/bin/sh',
      'printf "%s\\n" "$@" > "$PBOX_PING_ARGS_FILE"',
      'echo "PING example.test (203.0.113.9): 56 data bytes"',
      'echo "64 bytes from 203.0.113.9: icmp_seq=0 ttl=57 time=12.3 ms"',
      'echo "64 bytes from 203.0.113.9: icmp_seq=1 ttl=57 time<1 ms"',
      'exit 0',
      '',
    ].join('\n'),
    { mode: 0o755 },
  )
  process.env.PBOX_PING_ARGS_FILE = argsFile
  t.after(() => {
    delete process.env.PBOX_PING_ARGS_FILE
  })

  const tools = new NetworkTools({ pingBin: script, sleep: async () => {} })
  const result = await tools.ping({ host: 'example.test', type: 'icmp', count: 2, timeout: 2, interval: 0.25 })

  assert.equal(result.host, 'example.test')
  assert.equal(result.type, 'icmp')
  assert.equal(result.port, null)
  assert.equal(result.resolved_ip, '203.0.113.9')
  assert.equal(result.probes.length, 2)
  assert.deepEqual(result.probes[0], { seq: 1, status: 'success', time: 12.3, ip: '203.0.113.9', ttl: 57 })
  assert.deepEqual(result.probes[1], { seq: 2, status: 'success', time: 1, ip: '203.0.113.9', ttl: 57 })
  assert.deepEqual(result.stats, {
    sent: 2,
    received: 2,
    lost: 0,
    min: 1,
    max: 12.3,
    avg: Number(((12.3 + 1) / 2).toFixed(1)),
    loss_rate: 0,
  })

  const passed = fs.readFileSync(argsFile, 'utf8').trim().split('\n')
  const expected =
    process.platform === 'darwin'
      ? ['-c', '2', '-i', '0.25', '-W', '2000', 'example.test']
      : ['-c', '2', '-i', '0.25', '-W', '2', 'example.test']
  assert.deepEqual(passed, expected)
})

test('ping icmp parses Windows-style Pinging/[ip], Reply/time/TTL output', async (t) => {
  if (process.platform === 'win32') return t.skip('该子测试使用 sh 假 ping 脚本')
  const dir = tempDir(t)
  const script = path.join(dir, 'windows-ping.sh')
  fs.writeFileSync(
    script,
    [
      '#!/bin/sh',
      'echo "Pinging example.test [203.0.113.9] with 32 bytes of data:"',
      'echo "Reply from 203.0.113.9: bytes=32 time=12ms TTL=57"',
      'echo "Reply from 203.0.113.9: bytes=32 time<1ms TTL=57"',
      'exit 0',
      '',
    ].join('\n'),
    { mode: 0o755 },
  )
  const tools = new NetworkTools({ pingBin: script, sleep: async () => {} })
  const result = await tools.ping({ host: 'example.test', type: 'icmp', count: 2, timeout: 1, interval: 0 })
  assert.equal(result.resolved_ip, '203.0.113.9')
  assert.deepEqual(result.probes, [
    { seq: 1, status: 'success', time: 12, ip: '203.0.113.9', ttl: 57 },
    { seq: 2, status: 'success', time: 1, ip: '203.0.113.9', ttl: 57 },
  ])
  assert.equal(result.stats.received, 2)
  assert.equal(result.stats.loss_rate, 0)
})

test('ping icmp carries command error info into probes and throws 502 for a missing binary', async (t) => {
  if (process.platform === 'win32') return t.skip('该子测试使用 sh 假 ping 脚本')
  const dir = tempDir(t)
  const failScript = path.join(dir, 'fail-ping.sh')
  fs.writeFileSync(
    failScript,
    [
      '#!/bin/sh',
      'echo "PING 203.0.113.9 (203.0.113.9): 56 data bytes"',
      'echo "ping: sendto: No route to host" >&2',
      'exit 2',
      '',
    ].join('\n'),
    { mode: 0o755 },
  )

  const failing = new NetworkTools({ pingBin: failScript, sleep: async () => {} })
  const result = await failing.ping({ host: '203.0.113.9', type: 'icmp', count: 2, timeout: 1, interval: 0 })
  assert.equal(result.resolved_ip, '203.0.113.9')
  assert.equal(result.probes.length, 2)
  for (const probe of result.probes) {
    assert.equal(probe.status, 'error')
    assert.equal(probe.time, null)
    assert.match(probe.error, /No route to host/)
  }
  assert.deepEqual(result.stats, { sent: 2, received: 0, lost: 2, min: null, max: null, avg: null, loss_rate: 100 })

  const missing = new NetworkTools({ pingBin: path.join(dir, 'does-not-exist-ping') })
  const err = await expectToolError(
    () => missing.ping({ host: '127.0.0.1', type: 'icmp', count: 1, timeout: 1, interval: 0 }),
    502,
    '系统未提供 ping 命令',
  )
  assert.equal(err.message, '系统未提供 ping 命令')
})

test('ping icmp reaches loopback when the system ping binary is usable', async (t) => {
  const tools = new NetworkTools()
  const result = await tools.ping({ host: '127.0.0.1', type: 'icmp', count: 2, timeout: 1, interval: 0.2 })
  assert.equal(result.probes.length, 2)
  assert.equal(result.port, null)
  const successes = result.probes.filter((probe) => probe.status === 'success')
  if (successes.length === 0) {
    return t.skip('系统 ping 不可用或权限不足：' + (result.probes[0].error || result.probes[0].status))
  }
  assert.equal(result.resolved_ip, '127.0.0.1')
  for (const probe of successes) {
    assert.ok(probe.ttl > 0)
    assert.ok(probe.time >= 0)
    assert.equal(probe.ip, '127.0.0.1')
  }
  assert.equal(result.stats.sent, 2)
  assert.equal(result.stats.received, successes.length)
})

// ---------------------------------------------------------------------------
// 3. 端口扫描
// ---------------------------------------------------------------------------

test('portScan validates hosts, ports and timeout, and accepts odd concurrency values', async () => {
  const tools = new NetworkTools({ sleep: async () => {} })

  for (const hosts of ['', '   ', 'a.com,b.com,c.com,d.com,e.com,f.com', 'http://x', 'bad/host', ['ok.com', 'bad/host']]) {
    await expectToolError(() => tools.portScan({ hosts, ports: '80' }), 400)
  }
  for (const ports of ['abc', '0', '70000', '100-50', '1-101', '80-443-999']) {
    await expectToolError(() => tools.portScan({ hosts: '127.0.0.1', ports }), 400)
  }
  for (const timeout of [0, 11]) {
    await expectToolError(() => tools.portScan({ hosts: '127.0.0.1', ports: '80', timeout }), 400, '超时时间')
  }

  // concurrency 超出范围会被 clamp、非法值回退默认值，而不是报错。
  const closedPort = await unusedPort()
  for (const concurrency of [9999, 0, -5, 'abc', 2.9]) {
    const result = await tools.portScan({ hosts: '127.0.0.1', ports: closedPort, timeout: 1, concurrency })
    assert.equal(result.port_count, 1)
    assert.equal(result.hosts['127.0.0.1'].length, 1)
    assert.equal(result.hosts['127.0.0.1'][0].port, closedPort)
    assert.equal(result.hosts['127.0.0.1'][0].status, 'closed')
  }
})

test('portScan discovers open and closed local ports with service names, ordering and stats', async (t) => {
  const common = await startTcpOnCommonPort(t)
  if (!common) return t.skip('常用端口均被占用，无法验证 service 映射')
  const closedPort = await unusedPort()
  const tools = new NetworkTools({ sleep: async () => {} })

  const result = await tools.portScan({
    hosts: '127.0.0.1, 127.0.0.1\n127.0.0.1',
    ports: `${common.port}, ${closedPort}, ${common.port}`,
    timeout: 1,
    concurrency: 8,
  })

  assert.equal(result.host_count, 1)
  assert.equal(result.port_count, 2)
  assert.deepEqual(Object.keys(result.hosts), ['127.0.0.1'])
  const rows = result.hosts['127.0.0.1']
  assert.deepEqual(rows.map((row) => row.port), [common.port, closedPort])

  assert.equal(rows[0].status, 'open')
  assert.equal(rows[0].service, common.service)
  assert.equal(typeof rows[0].time, 'number')
  assert.ok(rows[0].time >= 0)
  assert.ok(!('error' in rows[0]))

  assert.equal(rows[1].status, 'closed')
  assert.equal(rows[1].service, '')
  assert.equal(typeof rows[1].time, 'number')
  assert.ok(!('error' in rows[1]))

  assert.deepEqual(result.stats, { scanned: 2, open: 1, closed: 1, filtered: 0 })
  assert.equal(typeof result.elapsed_ms, 'number')
  assert.ok(result.elapsed_ms >= 0)
})

test('portScan reports DNS failures as filtered rows with 无法解析主机', async () => {
  const tools = new NetworkTools({ sleep: async () => {} })
  const host = 'pbox-network-tools-no-such-host.invalid'
  const result = await tools.portScan({ hosts: host, ports: '80,443', timeout: 1 })

  assert.equal(result.host_count, 1)
  assert.equal(result.port_count, 2)
  const rows = result.hosts[host]
  assert.equal(rows.length, 2)
  assert.deepEqual(rows.map((row) => row.service), ['HTTP', 'HTTPS'])
  for (const row of rows) {
    assert.equal(row.status, 'filtered')
    assert.equal(row.error, '无法解析主机')
    assert.equal(typeof row.port, 'number')
  }
  assert.deepEqual(result.stats, { scanned: 2, open: 0, closed: 0, filtered: 2 })
})

// ---------------------------------------------------------------------------
// 4. 站点连通性
// ---------------------------------------------------------------------------

test('siteCheck tcp checks custom sites, preserves order and supports siteId filtering', async (t) => {
  const open = await startTcp(t)
  const closedPort = await unusedPort()
  const sites = [
    { id: 'ok', name: 'OK', domain: '127.0.0.1', port: open.port, category: 'international' },
    { id: 'refused', name: 'Refused', domain: '127.0.0.1', port: closedPort, category: 'ai' },
  ]
  const tools = new NetworkTools({ sites, now: () => new Date(FIXED_MS) })

  const result = await tools.siteCheck()
  assert.equal(result.check_type, 'tcp')
  assert.equal(result.checked_at, FIXED_ISO)
  assert.equal(result.results.length, 2)
  assert.equal(result.results[0].site_id, 'ok')
  assert.equal(result.results[0].status, 'success')
  assert.equal(typeof result.results[0].latency, 'number')
  assert.ok(result.results[0].latency >= 0)
  assert.ok(!('error' in result.results[0]))
  assert.equal(result.results[1].site_id, 'refused')
  assert.equal(result.results[1].status, 'error')
  assert.equal(result.results[1].latency, -1)
  assert.match(result.results[1].error, /ECONNREFUSED/)

  const single = await tools.siteCheck({ siteId: 'refused', checkType: 'tcp', timeout: 1 })
  assert.equal(single.results.length, 1)
  assert.equal(single.results[0].site_id, 'refused')
  assert.equal(single.results[0].status, 'error')

  await expectToolError(() => tools.siteCheck({ siteId: 'missing' }), 400, '站点不存在')
  await expectToolError(() => tools.siteCheck({ checkType: 'udp' }), 400)
  await expectToolError(() => tools.siteCheck({ timeout: 0 }), 400, '超时时间')
})

test('siteCheck icmp reuses ping for custom sites', async (t) => {
  const sites = [{ id: 'loopback', name: 'Loopback', domain: '127.0.0.1', port: 443, category: 'china' }]
  const tools = new NetworkTools({ sites, now: () => new Date(FIXED_MS) })

  const result = await tools.siteCheck({ checkType: 'icmp', timeout: 1 })
  assert.equal(result.check_type, 'icmp')
  assert.equal(result.checked_at, FIXED_ISO)
  assert.equal(result.results.length, 1)
  const row = result.results[0]
  if (row.status !== 'success') return t.skip('系统 ping 不可用：' + (row.error || row.status))
  assert.equal(row.site_id, 'loopback')
  assert.equal(typeof row.latency, 'number')
  assert.ok(row.latency >= 0)
})

// ---------------------------------------------------------------------------
// 5. IP 归属地 / 我的 IP
// ---------------------------------------------------------------------------

test('lookupIp maps ipwho.is responses for specific, bracketed IPv6 and own IP', async (t) => {
  const requests = []
  const geo = await startHttp(t, (req, res) => {
    requests.push(req.url)
    res.setHeader('content-type', 'application/json')
    if (req.url === '/?lang=zh-CN') {
      res.end(
        JSON.stringify({
          success: true,
          ip: '198.51.100.77',
          country: '美国',
          country_code: 'US',
          region: 'California',
          city: 'Los Angeles',
          connection: { isp: 'Example ISP' },
        }),
      )
      return
    }
    const ip = decodeURIComponent(req.url.split('/')[1].split('?')[0])
    if (ip === '203.0.113.5') {
      res.end(
        JSON.stringify({
          success: true,
          ip: '203.0.113.5',
          country: '中国',
          country_code: 'CN',
          region: '广东省',
          city: '深圳市',
          district: '南山区',
          connection: { isp: '中国电信' },
        }),
      )
      return
    }
    if (ip === '2001:db8::1') {
      res.end(
        JSON.stringify({
          success: true,
          ip,
          country: '日本',
          country_code: 'JP',
          region: '东京',
          city: '东京',
          connection: { org: 'Example Org' },
        }),
      )
      return
    }
    res.statusCode = 404
    res.end('{}')
  })
  const tools = new NetworkTools({ geoBase: geo.base })

  const specific = await tools.lookupIp(' 203.0.113.5 ')
  assert.deepEqual(specific, {
    ip: '203.0.113.5',
    country: '中国',
    province: '广东省',
    city: '深圳市',
    district: '南山区',
    isp: '中国电信',
    location: '中国 · 广东省 · 深圳市',
    is_china_ip: true,
  })

  const v6 = await tools.lookupIp('[2001:db8::1]')
  assert.equal(v6.ip, '2001:db8::1')
  assert.equal(v6.province, '东京')
  assert.equal(v6.city, '东京')
  assert.equal(v6.isp, 'Example Org')
  assert.equal(v6.is_china_ip, false)
  assert.equal(v6.location, '日本 · 东京 · 东京')

  const own = await tools.lookupIp('')
  assert.deepEqual(own, {
    ip: '198.51.100.77',
    country: '美国',
    province: 'California',
    city: 'Los Angeles',
    district: '',
    isp: 'Example ISP',
    location: '美国 · California · Los Angeles',
    is_china_ip: false,
  })
  const ownDefault = await tools.lookupIp()
  assert.equal(ownDefault.ip, '198.51.100.77')

  assert.ok(requests.includes('/203.0.113.5?lang=zh-CN'))
  assert.ok(requests.includes('/2001%3Adb8%3A%3A1?lang=zh-CN'))
  assert.ok(requests.includes('/?lang=zh-CN'))
})

test('lookupIp validates IPs and maps upstream failures to 502', async (t) => {
  const geo = await startHttp(t, (req, res) => {
    res.setHeader('content-type', 'application/json')
    if (req.url.startsWith('/198.51.100.1')) {
      res.end(JSON.stringify({ success: false, message: 'reserved range' }))
      return
    }
    if (req.url.startsWith('/198.51.100.2')) {
      res.statusCode = 500
      res.end(JSON.stringify({ message: 'server exploded' }))
      return
    }
    if (req.url.startsWith('/198.51.100.3')) {
      res.end('not json')
      return
    }
    res.end(JSON.stringify({ success: true, ip: '198.51.100.4', country: '' }))
  })
  const tools = new NetworkTools({ geoBase: geo.base })

  for (const bad of ['example.com', '999.1.1.1', ' 1.2.3.4/24 ', '1.2.3.4:80', '[]', '[not-an-ip]']) {
    const err = await expectToolError(() => tools.lookupIp(bad), 400, '请输入有效的 IP 地址')
    assert.equal(err.message, '请输入有效的 IP 地址')
  }
  await expectToolError(() => tools.lookupIp(123), 400, '请输入有效的 IP 地址')

  const e1 = await expectToolError(() => tools.lookupIp('198.51.100.1'), 502, 'IP 查询失败：')
  assert.ok(e1.message.includes('reserved range'))
  const e2 = await expectToolError(() => tools.lookupIp('198.51.100.2'), 502, 'IP 查询失败：')
  assert.ok(e2.message.includes('server exploded'))
  await expectToolError(() => tools.lookupIp('198.51.100.3'), 502, 'IP 查询失败：')
})

test('myIp uses direct lookup, and falls back to direct when proxy is missing, dead or invalid', async (t) => {
  const geo = await startHttp(t, (req, res) => {
    res.setHeader('content-type', 'application/json')
    res.end(
      JSON.stringify({
        success: true,
        ip: '198.51.100.77',
        country: '中国',
        country_code: 'CN',
        region: '广东',
        city: '深圳',
        connection: { isp: '电信' },
      }),
    )
  })
  const tools = new NetworkTools({ geoBase: geo.base })

  const direct = await tools.myIp()
  assert.equal(direct.via_proxy, false)
  assert.equal(direct.ip, '198.51.100.77')
  assert.equal(direct.location, '中国 · 广东 · 深圳')
  assert.equal(direct.is_china_ip, true)

  const deadPort = await unusedPort()
  await assert.rejects(tools.myIp({proxyPort:deadPort,requireProxy:true}),/已阻止自动直连/)
  const fallback = await tools.myIp({ proxyPort: deadPort })
  assert.equal(fallback.via_proxy, false)
  assert.equal(fallback.ip, '198.51.100.77')

  const invalid = await tools.myIp({ proxyPort: 'not-a-port' })
  assert.equal(invalid.via_proxy, false)
  assert.equal(invalid.ip, '198.51.100.77')
})

test('myIp maps ip-api data through a local HTTP proxy', async (t) => {
  const seen = []
  const proxy = await startHttp(t, (req, res) => {
    seen.push({ url: req.url, host: req.headers.host, connection: req.headers.connection, method: req.method })
    res.setHeader('content-type', 'application/json')
    res.end(
      JSON.stringify({
        status: 'success',
        query: '198.51.100.9',
        country: '中国',
        countryCode: 'CN',
        regionName: '广东省',
        city: '深圳市',
        district: '南山区',
        isp: '中国移动',
      }),
    )
  })
  let directCalls = 0
  const geo = await startHttp(t, (req, res) => {
    directCalls += 1
    res.end('{}')
  })
  const tools = new NetworkTools({ geoBase: geo.base })

  const result = await tools.myIp({ proxyPort: proxy.port })
  assert.deepEqual(result, {
    ip: '198.51.100.9',
    country: '中国',
    province: '广东省',
    city: '深圳市',
    district: '南山区',
    isp: '中国移动',
    location: '中国 · 广东省 · 深圳市',
    is_china_ip: true,
    via_proxy: true,
  })
  assert.equal(directCalls, 0)
  assert.equal(seen.length, 1)
  assert.equal(seen[0].method, 'GET')
  assert.equal(seen[0].host, 'ip-api.com')
  assert.equal(seen[0].connection, 'close')
  assert.equal(
    seen[0].url,
    'http://ip-api.com/json/?lang=zh-CN&fields=status,message,query,country,countryCode,regionName,city,district,isp',
  )
})

// ---------------------------------------------------------------------------
// 6. DNS 泄漏检测
// ---------------------------------------------------------------------------

test('dnsLeak runs the bash.ws 3-step flow, detects Chinese resolvers and remembers query metadata', async (t) => {
  const mock = await startLeakMock(t, {
    runId: '1f29ac89a363ec7c',
    response: [
      { ip: '198.51.100.7', type: 'ip' },
      { ip: '202.96.128.86', country: 'cn', country_name: 'China', asn: 'AS4134', org: 'China Telecom', type: 'dns' },
      { ip: '202.96.134.133', country: '', country_name: '', asn: 'AS9808', org: 'China Mobile', type: 'dns' },
      { ip: '8.8.8.8', country: 'us', country_name: 'United States', asn: 'AS15169', org: 'Google LLC', type: 'dns' },
      { ip: 'DNS may be leaking.', country: '', country_name: '', asn: '', org: '', type: 'conclusion' },
    ],
  })
  const queries = []
  const sleeps = []
  const tools = new NetworkTools({
    leakBase: mock.base,
    sleep: async (ms) => sleeps.push(ms),
    now: () => new Date(FIXED_MS),
  })

  const queryDns = async (domain) => {
    queries.push(domain)
    const index = queries.length
    if (index === 2) return { matchedRule: 'rule-2', dnsServer: '223.5.5.5', dnsServerType: 'udp' }
    if (index === 3) throw new Error('query failed')
    if (index === 4) return { matchedRule: 'rule-4', dnsServer: '119.29.29.29', dnsServerType: 'tcp' }
    return {}
  }

  const result = await tools.dnsLeak({ queryDns })

  // 第一步：POST /dnsleak，表单体与 XHR 头必须符合 bash.ws 现行接口
  assert.equal(mock.state.startCalls.length, 1)
  const startCall = mock.state.startCalls[0]
  assert.equal(startCall.headers['x-requested-with'], 'XMLHttpRequest')
  assert.ok(startCall.headers['content-type'].startsWith('application/x-www-form-urlencoded'))
  assert.equal(startCall.body, 'ajax=1&start=1&url=%2Fdnsleak')

  // 第二步：8 个随机十位数字 + run_id 的查询域名，严格顺序执行
  assert.equal(queries.length, 8)
  const suffix = `.${mock.runId}.bash.ws`
  for (const domain of queries) {
    assert.ok(domain.endsWith(suffix), `域名应以 run_id 结尾: ${domain}`)
    assert.match(domain.slice(0, -suffix.length), /^\d{10}$/)
  }
  assert.equal(new Set(queries.map((domain) => domain.split('.')[0])).size, 8, '8 个随机标签应互不相同')

  assert.deepEqual(sleeps, [2000])

  // 第四步：GET /dnsleak/test/<run_id>?json，带 XHR 头
  assert.equal(mock.state.resultCalls.length, 1)
  assert.equal(mock.state.resultCalls[0].headers['x-requested-with'], 'XMLHttpRequest')

  assert.equal(result.run_id, mock.runId)
  assert.equal(result.test_id, mock.runId)
  assert.equal(result.client_ip, '198.51.100.7')
  assert.deepEqual(result.servers, [
    { ip: '202.96.128.86', country: 'China', isp: 'AS4134', is_china: true },
    { ip: '202.96.134.133', country: '', isp: 'AS9808', is_china: true },
    { ip: '8.8.8.8', country: 'United States', isp: 'AS15169', is_china: false },
  ])
  assert.equal(result.leaked, true)
  assert.equal(result.conclusion, '检测到 2 个中国 DNS 服务器，可能存在 DNS 泄漏')
  assert.ok(result.details.includes('202.96.128.86'))
  assert.ok(result.details.includes('202.96.134.133'))
  assert.ok(result.details.includes('8.8.8.8'))
  assert.equal(result.service_conclusion, 'DNS may be leaking.')
  assert.equal(result.matched_rule, 'rule-4')
  assert.equal(result.dns_server, '119.29.29.29')
  assert.equal(result.dns_server_type, 'tcp')
  assert.equal(result.tested_at, FIXED_ISO)
})

test('dnsLeak parses object responses, ignores non-DNS entries and treats overseas resolvers as safe', async (t) => {
  const mock = await startLeakMock(t, {
    response: {
      ip: '198.51.100.7',
      dns: [
        { ip: '8.8.8.8', country_name: 'United States', isp: 'Google LLC', type: 'dns' },
        { ip: '1.1.1.1', country: 'Australia', asn_name: 'Cloudflare', type: 'dns' },
        { ip: '9.9.9.9', type: 'asn' },
        { ip: '203.0.113.53', type: '' },
      ],
      error: '',
    },
  })
  const tools = new NetworkTools({ leakBase: mock.base, sleep: async () => {} })

  const result = await tools.dnsLeak({ queryDns: async () => null })
  assert.equal(result.client_ip, '198.51.100.7')
  assert.equal(result.servers.length, 3)
  assert.deepEqual(result.servers.map((server) => server.ip), ['8.8.8.8', '1.1.1.1', '203.0.113.53'])
  assert.deepEqual(result.servers[1], { ip: '1.1.1.1', country: 'Australia', isp: 'Cloudflare', is_china: false })
  assert.ok(result.servers.every((server) => server.is_china === false))
  assert.equal(result.leaked, false)
  assert.equal(result.conclusion, 'DNS 查询使用境外服务器，未检测到泄漏')
  assert.ok(result.details.includes('8.8.8.8'))
  assert.ok(!('matched_rule' in result))
  assert.ok(!('dns_server' in result))
  assert.ok(!('dns_server_type' in result))
  assert.ok(!('service_conclusion' in result))

  // 可选的 clientIp 覆盖（引擎可用代理出口 IP 覆盖 type=ip 的判定）
  const overridden = await tools.dnsLeak({ queryDns: async () => null, clientIp: '203.0.113.200' })
  assert.equal(overridden.client_ip, '203.0.113.200')
})

test('dnsLeak reports 无法判断 when no resolvers are found and tolerates failed queries', async (t) => {
  const mock = await startLeakMock(t, { response: [] })
  const queries = []
  const sleeps = []
  const tools = new NetworkTools({ leakBase: mock.base, sleep: async (ms) => sleeps.push(ms) })

  const result = await tools.dnsLeak({
    queryDns: async (domain) => {
      queries.push(domain)
      throw new Error('all DNS queries failed')
    },
  })

  assert.equal(mock.state.startCalls.length, 1)
  assert.equal(mock.state.resultCalls.length, 1)
  assert.equal(queries.length, 8)
  assert.ok(queries.every((domain) => domain.endsWith(`.${mock.runId}.bash.ws`)))
  assert.deepEqual(sleeps, [2000])
  assert.deepEqual(result.servers, [])
  assert.equal(result.client_ip, '')
  assert.equal(result.leaked, false)
  assert.equal(result.conclusion, '无法判断')
  assert.equal(result.details, '未检测到 DNS 服务器信息')
})

test('dnsLeak keeps a contradictory bash.ws conclusion as metadata without overriding resolver analysis', async (t) => {
  const mock = await startLeakMock(t, {
    response: [
      { ip: '198.51.100.7', type: 'ip' },
      { ip: '8.8.8.8', country_name: 'United States', isp: 'Google LLC', type: 'dns' },
      { ip: 'DNS may be leaking.', country: '', country_name: '', asn: '', org: '', type: 'conclusion' },
    ],
  })
  const tools = new NetworkTools({ leakBase: mock.base, sleep: async () => {} })
  const result = await tools.dnsLeak({ queryDns: async () => ({}) })

  assert.equal(result.leaked, false)
  assert.equal(result.conclusion, 'DNS 查询使用境外服务器，未检测到泄漏')
  assert.equal(result.service_conclusion, 'DNS may be leaking.')
  assert.ok(!result.details.includes('DNS may be leaking.'))
  assert.ok(result.details.includes('8.8.8.8'))
})

test('dnsLeak requires queryDns and maps start/result errors and HTTP failures to 502', async (t) => {
  const bad = new NetworkTools({ leakBase: 'http://127.0.0.1:1' })
  await expectToolError(() => bad.dnsLeak({}), 400)
  await expectToolError(() => bad.dnsLeak({ queryDns: 'not-a-function' }), 400)

  const startError = await startLeakMock(t, { startError: 'invalid start token' })
  const t1 = new NetworkTools({ leakBase: startError.base, sleep: async () => {} })
  const e1 = await expectToolError(() => t1.dnsLeak({ queryDns: async () => ({}) }), 502, 'DNS 泄漏检测失败：')
  assert.ok(e1.message.includes('invalid start token'))
  assert.equal(startError.state.resultCalls.length, 0)

  const startFailed = await startLeakMock(t, { startStatus: 500, startError: 'start exploded' })
  const t2 = new NetworkTools({ leakBase: startFailed.base, sleep: async () => {} })
  const e2 = await expectToolError(() => t2.dnsLeak({ queryDns: async () => ({}) }), 502, 'DNS 泄漏检测失败：')
  assert.ok(e2.message.includes('start exploded'))
  assert.equal(startFailed.state.startCalls.length, 1)
  assert.equal(startFailed.state.resultCalls.length, 0)

  const resultError = await startLeakMock(t, { resultError: 'session expired' })
  const t3 = new NetworkTools({ leakBase: resultError.base, sleep: async () => {} })
  const queries = []
  const e3 = await expectToolError(
    () =>
      t3.dnsLeak({
        queryDns: async (domain) => {
          queries.push(domain)
          return {}
        },
      }),
    502,
    'DNS 泄漏检测失败：',
  )
  assert.ok(e3.message.includes('session expired'))
  assert.equal(queries.length, 8)
  assert.equal(resultError.state.resultCalls.length, 1)

  const resultFailed = await startLeakMock(t, { resultStatus: 503, resultError: 'service unavailable' })
  const t4 = new NetworkTools({ leakBase: resultFailed.base, sleep: async () => {} })
  const e4 = await expectToolError(() => t4.dnsLeak({ queryDns: async () => ({}) }), 502, 'DNS 泄漏检测失败：')
  assert.ok(e4.message.includes('service unavailable') || e4.message.includes('503'))
})

// ---------------------------------------------------------------------------
// 7. 下载测速
// ---------------------------------------------------------------------------

test('speedTest downloads local data, follows a redirect and reports consistent measurements', async (t) => {
  const payload = crypto.randomBytes(512 * 1024)
  const files = await startHttp(t, (req, res) => {
    if (req.url === '/data') {
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': payload.length })
      res.end(payload)
      return
    }
    if (req.url === '/redirect') {
      res.writeHead(302, { Location: '/data' })
      res.end()
      return
    }
    res.writeHead(404)
    res.end('missing')
  })
  const tools = new NetworkTools({ now: () => new Date(FIXED_MS) })

  const direct = await tools.speedTest({ url: files.base + '/data' })
  assert.equal(direct.mode, 'direct')
  assert.equal(direct.download_bytes, payload.length)
  assert.ok(direct.duration_ms >= 1)
  assert.ok(direct.ttfb_ms >= 0)
  assert.equal(direct.url, files.base + '/data')
  assert.equal(
    direct.download_mbps,
    Number(((payload.length * 8) / 1e6 / (direct.duration_ms / 1000)).toFixed(2)),
    'download_mbps 应按 bytes*8/1e6/(duration_ms/1000) 四舍五入两位',
  )
  assert.equal(direct.tested_at, FIXED_ISO)

  const redirected = await tools.speedTest({ url: files.base + '/redirect' })
  assert.equal(redirected.download_bytes, payload.length)
  assert.equal(redirected.url, files.base + '/data')
  assert.equal(redirected.mode, 'direct')
})

test('speedTest validates URLs/mode and maps HTTP, empty-body and redirect-loop failures to 502', async (t) => {
  const files = await startHttp(t, (req, res) => {
    if (req.url === '/fail') {
      res.writeHead(500)
      res.end('no')
      return
    }
    if (req.url === '/empty') {
      res.writeHead(200)
      res.end()
      return
    }
    if (req.url === '/loop') {
      res.writeHead(302, { Location: '/loop' })
      res.end()
      return
    }
    res.writeHead(200)
    res.end('ok')
  })
  const tools = new NetworkTools()

  const invalidUrls = [
    'ftp://example.com/file',
    'not a url',
    'javascript:alert(1)',
    'http://example.com/' + 'a'.repeat(1000),
  ]
  for (const bad of invalidUrls) {
    const err = await expectToolError(() => tools.speedTest({ url: bad }), 400, '测速地址仅支持 http/https')
    assert.equal(err.message, '测速地址仅支持 http/https')
  }
  await expectToolError(() => tools.speedTest({ mode: 'proxy', url: files.base + '/ok' }), 400)

  await expectToolError(() => tools.speedTest({ url: files.base + '/fail' }), 502, '下载测速失败：')
  await expectToolError(() => tools.speedTest({ url: files.base + '/empty' }), 502, '下载测速失败：')
  const loopErr = await expectToolError(() => tools.speedTest({ url: files.base + '/loop' }), 502, '下载测速失败：')
  assert.ok(loopErr.message.includes('重定向'))
})

// ---------------------------------------------------------------------------
// 8. 证书检测
// ---------------------------------------------------------------------------

test('certCheck validates host/port and maps connection failures to 502', async () => {
  const tools = new NetworkTools()

  for (const host of ['', '   ', 'ftp://', 'bad host', 'a'.repeat(254)]) {
    await expectToolError(() => tools.certCheck({ host }), 400)
  }
  for (const port of [0, 70000, 'abc', 1.5]) {
    await expectToolError(() => tools.certCheck({ host: '127.0.0.1', port }), 400, '端口')
  }

  const closedPort = await unusedPort()
  const err = await expectToolError(() => tools.certCheck({ host: '127.0.0.1', port: closedPort }), 502, '证书检测失败：')
  assert.equal(err.status, 502)
})

test('certCheck reads subject, issuer, validity, SAN, TLS version and cipher from a local self-signed cert', async (t) => {
  const dir = tempDir(t)
  let generated = true
  try {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        path.join(dir, 'key.pem'),
        '-out',
        path.join(dir, 'cert.pem'),
        '-days',
        '30',
        '-subj',
        '/CN=localhost',
        '-addext',
        'subjectAltName=DNS:localhost,IP:127.0.0.1',
      ],
      { stdio: 'ignore' },
    )
  } catch (_) {
    generated = false
  }
  if (!generated) return t.skip('openssl 不可用或生成自签证书失败')

  const server = https.createServer(
    { key: fs.readFileSync(path.join(dir, 'key.pem')), cert: fs.readFileSync(path.join(dir, 'cert.pem')) },
    (req, res) => res.end('ok'),
  )
  trackServer(t, server)
  const port = await listen(server)
  const tools = new NetworkTools()

  const result = await tools.certCheck({ host: '127.0.0.1', port })
  assert.equal(result.host, '127.0.0.1')
  assert.equal(result.port, port)
  assert.equal(result.subject, 'localhost')
  assert.equal(result.issuer, 'localhost')
  assert.match(result.valid_from, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/)
  assert.match(result.valid_to, /Z$/)
  assert.ok(result.days_remaining >= 28 && result.days_remaining <= 30, `days_remaining=${result.days_remaining}`)
  assert.match(result.serial, /^[0-9A-F]+$/i)
  assert.deepEqual(result.san, ['DNS:localhost', 'IP Address:127.0.0.1'])
  assert.match(result.protocol, /^TLS/)
  assert.ok(typeof result.cipher === 'string' && result.cipher.length > 0)
  assert.equal(result.authorized, false)

  // URL 形式（含端口和路径）应解析出相同 host/port
  const viaUrl = await tools.certCheck({ host: `https://127.0.0.1:${port}/health?x=1` })
  assert.equal(viaUrl.host, '127.0.0.1')
  assert.equal(viaUrl.port, port)
  assert.equal(viaUrl.subject, result.subject)
  assert.equal(viaUrl.serial, result.serial)
})

// ---------------------------------------------------------------------------
// 9. 编码 / 哈希 / AES / JWT / UUID
// ---------------------------------------------------------------------------

test('crypto base64 and URL codecs round-trip and reject malformed input', async () => {
  const tools = new NetworkTools()

  assert.deepEqual(tools.cryptoOp('base64/encode', { text: 'hello world' }), { success: true, result: 'aGVsbG8gd29ybGQ=' })
  assert.deepEqual(tools.cryptoOp('base64/encode', { text: '中文' }), { success: true, result: '5Lit5paH' })
  assert.deepEqual(tools.cryptoOp('base64/decode', { encoded: '5Lit5paH' }), { success: true, result: '中文' })
  assert.deepEqual(tools.cryptoOp('base64/decode', { encoded: ' YQ==\n' }), { success: true, result: 'a' })

  for (const encoded of ['', 'abc', '!!!!', 'YQ=', 'a===b', '____', 'YQ===']) {
    const err = await expectToolError(
      () => tools.cryptoOp('base64/decode', { encoded }),
      400,
      'Base64 解码失败：无效的编码',
    )
    assert.equal(err.message, 'Base64 解码失败：无效的编码')
  }
  for (const text of ['', undefined, 123]) {
    const err = await expectToolError(() => tools.cryptoOp('base64/encode', { text }), 400, '请输入要编码的文本')
    assert.equal(err.message, '请输入要编码的文本')
  }

  const text = 'a b&c=中文/?'
  const encoded = 'a%20b%26c%3D%E4%B8%AD%E6%96%87%2F%3F'
  assert.deepEqual(tools.cryptoOp('url/encode', { text }), { success: true, result: encoded })
  assert.deepEqual(tools.cryptoOp('url/decode', { encoded }), { success: true, result: text })
  assert.equal(tools.cryptoOp('url/decode', { encoded: 'a+b' }).result, 'a+b')
  assert.equal(tools.cryptoOp('url/encode', { text: '' }).result, '')
  const urlErr = await expectToolError(() => tools.cryptoOp('url/decode', { encoded: '%E0%A4%A' }), 400)
  assert.ok(urlErr.message.startsWith('URL 解码失败：'))
  await expectToolError(() => tools.cryptoOp('url/encode', {}), 400)
})

test('crypto md5 and sha256 match known vectors and reject empty/typed text', async () => {
  const tools = new NetworkTools()

  assert.deepEqual(tools.cryptoOp('hash/md5', { text: 'abc' }), {
    success: true,
    result: '900150983cd24fb0d6963f7d28e17f72',
  })
  assert.deepEqual(tools.cryptoOp('hash/sha256', { text: 'abc' }), {
    success: true,
    result: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  })
  for (const action of ['hash/md5', 'hash/sha256']) {
    for (const text of ['', undefined, 123]) {
      const err = await expectToolError(() => tools.cryptoOp(action, { text }), 400, '请输入要处理的文本')
      assert.equal(err.message, '请输入要处理的文本')
    }
  }
})

test('crypto AES-256-GCM round-trips, uses random nonces and rejects tampering or wrong keys', async () => {
  const tools = new NetworkTools()

  const enc1 = tools.cryptoOp('aes/encrypt', { text: '机密 data 🔐', key: 'my-secret' })
  const enc2 = tools.cryptoOp('aes/encrypt', { text: '机密 data 🔐', key: 'my-secret' })
  assert.equal(enc1.success, true)
  assert.equal(typeof enc1.result, 'string')
  assert.notEqual(enc1.result, enc2.result, '相同明文两次加密应得到不同 nonce/密文')
  const raw = Buffer.from(enc1.result, 'base64')
  assert.ok(raw.length > 28, '密文应为 nonce(12)+ciphertext+tag(16)')
  assert.deepEqual(tools.cryptoOp('aes/decrypt', { encrypted: enc1.result, key: 'my-secret' }), {
    success: true,
    result: '机密 data 🔐',
  })

  const empty = tools.cryptoOp('aes/encrypt', { text: '', key: 'k' })
  assert.equal(tools.cryptoOp('aes/decrypt', { encrypted: empty.result, key: 'k' }).result, '')

  const wrongKey = await expectToolError(
    () => tools.cryptoOp('aes/decrypt', { encrypted: enc1.result, key: 'wrong' }),
    400,
    'AES 解密失败：',
  )
  assert.ok(wrongKey.message.startsWith('AES 解密失败：'))

  const tampered = Buffer.from(raw)
  tampered[14] ^= 0xff
  const tamperedErr = await expectToolError(
    () => tools.cryptoOp('aes/decrypt', { encrypted: tampered.toString('base64'), key: 'my-secret' }),
    400,
    'AES 解密失败：',
  )
  assert.ok(tamperedErr.message.startsWith('AES 解密失败：'))

  for (const encrypted of ['not base64!', '', Buffer.alloc(20).toString('base64')]) {
    const err = await expectToolError(() => tools.cryptoOp('aes/decrypt', { encrypted, key: 'k' }), 400)
    assert.ok(err.message.startsWith('AES 解密失败：'))
  }
  await expectToolError(() => tools.cryptoOp('aes/decrypt', { encrypted: enc1.result, key: '' }), 400, 'AES 解密失败：')
  await expectToolError(() => tools.cryptoOp('aes/encrypt', { text: 'x', key: '' }), 400, '请输入加密密钥')
  await expectToolError(() => tools.cryptoOp('aes/encrypt', { key: 'k' }), 400, '请输入要加密的文本')
})

test('crypto JWT HS256 encode/decode round-trips payload with iat and optional exp', async () => {
  const tools = new NetworkTools({ now: () => new Date(FIXED_MS) })
  const iat = Math.floor(FIXED_MS / 1000)

  const encoded = tools.cryptoOp('jwt/encode', {
    payload: { sub: 'user-1', name: '测试', admin: true },
    secret: 'jwt-secret',
    expires_in: 3600,
  })
  assert.equal(encoded.success, true)
  assert.equal(typeof encoded.result, 'string')
  const parts = encoded.result.split('.')
  assert.equal(parts.length, 3)
  assert.deepEqual(JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')), { alg: 'HS256', typ: 'JWT' })

  const decoded = tools.cryptoOp('jwt/decode', { token: encoded.result, secret: 'jwt-secret' })
  assert.equal(decoded.success, true)
  assert.deepEqual(decoded.data, { sub: 'user-1', name: '测试', admin: true, iat, exp: iat + 3600 })

  // secret 可选：不传时只解码不验签
  const noSecret = tools.cryptoOp('jwt/decode', { token: encoded.result })
  assert.equal(noSecret.success, true)
  assert.deepEqual(noSecret.data, decoded.data)

  // 未设置 expires_in：不自动加 exp
  const plain = tools.cryptoOp('jwt/encode', { payload: { a: 1 }, secret: 's' })
  const plainData = tools.cryptoOp('jwt/decode', { token: plain.result, secret: 's' }).data
  assert.equal(plainData.a, 1)
  assert.equal(plainData.iat, iat)
  assert.ok(!('exp' in plainData))

  // expires_in=0 等价于不过期
  const zero = tools.cryptoOp('jwt/encode', { payload: { a: 1 }, secret: 's', expires_in: 0 })
  assert.ok(!('exp' in JSON.parse(Buffer.from(zero.result.split('.')[1], 'base64url').toString('utf8'))))
})

test('crypto JWT verifies signatures, detects expiry and rejects malformed tokens/inputs', async () => {
  let nowMs = FIXED_MS
  const tools = new NetworkTools({ now: () => new Date(nowMs) })
  const iat = Math.floor(FIXED_MS / 1000)
  const token = tools.cryptoOp('jwt/encode', { payload: { sub: 'u' }, secret: 'correct', expires_in: 60 }).result

  const wrong = await expectToolError(() => tools.cryptoOp('jwt/decode', { token, secret: 'wrong' }), 400)
  assert.equal(wrong.message, 'JWT 签名验证失败')

  const [header, , signature] = token.split('.')
  const forgedPayload = Buffer.from(JSON.stringify({ sub: 'admin', iat })).toString('base64url')
  const forged = await expectToolError(
    () => tools.cryptoOp('jwt/decode', { token: `${header}.${forgedPayload}.${signature}`, secret: 'correct' }),
    400,
  )
  assert.equal(forged.message, 'JWT 签名验证失败')

  // 到期前 1ms 仍有效（exp*1000 < now 才算过期）
  nowMs = (iat + 60) * 1000 - 1
  assert.equal(tools.cryptoOp('jwt/decode', { token, secret: 'correct' }).data.sub, 'u')

  nowMs = (iat + 60) * 1000 + 1
  const expired = await expectToolError(() => tools.cryptoOp('jwt/decode', { token, secret: 'correct' }), 400)
  assert.equal(expired.message, 'JWT 已过期')
  const expiredNoSecret = await expectToolError(() => tools.cryptoOp('jwt/decode', { token }), 400)
  assert.equal(expiredNoSecret.message, 'JWT 已过期')

  // alg 必须为 HS256
  const fakePayload = Buffer.from(JSON.stringify({ sub: 'x' })).toString('base64url')
  for (const alg of ['none', 'HS512']) {
    const badHeader = Buffer.from(JSON.stringify({ alg, typ: 'JWT' })).toString('base64url')
    const err = await expectToolError(
      () => tools.cryptoOp('jwt/decode', { token: `${badHeader}.${fakePayload}.AAAA`, secret: 's' }),
      400,
    )
    assert.equal(err.message, '仅支持 HS256 JWT')
  }

  // 格式错误
  for (const badToken of ['abc', 'a.b', 'a.b.c.d', 'a..c', '', '   ']) {
    await expectToolError(() => tools.cryptoOp('jwt/decode', { token: badToken }), 400)
  }
  await expectToolError(() => tools.cryptoOp('jwt/decode', { token: 'a.b.c', secret: 123 }), 400)

  // encode 校验
  for (const payload of [[], null, 'str', 1]) {
    await expectToolError(() => tools.cryptoOp('jwt/encode', { payload, secret: 's' }), 400)
  }
  await expectToolError(() => tools.cryptoOp('jwt/encode', { payload: {}, secret: '' }), 400)
  await expectToolError(() => tools.cryptoOp('jwt/encode', { payload: {} }), 400)
  for (const expiresIn of [-1, 1.5, 31536001, 'abc']) {
    await expectToolError(
      () => tools.cryptoOp('jwt/encode', { payload: {}, secret: 's', expires_in: expiresIn }),
      400,
    )
  }
})

test('cryptoUuid clamps counts and unknown actions / bad payloads fail with 400', async () => {
  const tools = new NetworkTools()
  const re = uuidV4Re()

  const one = tools.cryptoUuid()
  assert.equal(one.success, true)
  assert.equal(one.data.length, 1)
  assert.match(one.data[0], re)
  assert.equal(one.result, one.data[0])

  const three = tools.cryptoUuid(3)
  assert.equal(three.data.length, 3)
  assert.equal(new Set(three.data).size, 3)
  assert.equal(three.result, three.data.join('\n'))
  for (const id of three.data) assert.match(id, re)

  assert.equal(tools.cryptoUuid(0).data.length, 1)
  assert.equal(tools.cryptoUuid(-5).data.length, 1)
  assert.equal(tools.cryptoUuid(999).data.length, 20)
  assert.equal(tools.cryptoUuid('4').data.length, 4)
  assert.equal(tools.cryptoUuid('abc').data.length, 1)
  assert.equal(tools.cryptoUuid(2.5).data.length, 1)

  const unknown = await expectToolError(() => tools.cryptoOp('nope/nope', {}), 400)
  assert.ok(unknown.message.length > 0)
  await expectToolError(() => tools.cryptoOp('base64/encode', []), 400)
  await expectToolError(() => tools.cryptoOp('base64/encode', null), 400, '请输入要编码的文本')
})
