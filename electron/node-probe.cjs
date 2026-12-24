'use strict'
const fs = require('node:fs')
const http = require('node:http')
const https = require('node:https')
const { setTimeout: sleep } = require('node:timers/promises')
const { SocksProxyAgent } = fs.existsSync(require('node:path').join(__dirname, 'probe-socks.generated.cjs'))
  ? require('./probe-socks.generated.cjs') : require('socks-proxy-agent')

const PING_URL = 'https://www.google.com/generate_204'
const DOWNLOAD_URL = 'https://cachefly.cachefly.net/50mb.test'

function agentFor(port, timeout) {
  // Resolve hostnames through this node, never the OS proxy or an unrelated outbound.
  return new SocksProxyAgent('socks5h://127.0.0.1:' + port, { keepAlive: true, timeout })
}

async function get(agent, url, signal, onChunk) {
  for (let redirects = 0; redirects <= 10; redirects++) {
    signal.throwIfAborted()
    const target = new URL(url)
    if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password)
      throw Error('测速地址仅支持 http:// 或 https://')
    const client = target.protocol === 'https:' ? https : http
    const res = await new Promise((resolve, reject) => {
      client.get(target, { agent, signal, headers: { 'Accept-Encoding': 'identity' } }, resolve).on('error', reject)
    })
    try {
      if ([301,302,303,307,308].includes(res.statusCode) && res.headers.location) {
        url = new URL(res.headers.location, target).href
        continue
      }
      if (onChunk && (res.statusCode < 200 || res.statusCode >= 300))
        throw Error('测速地址返回 HTTP ' + res.statusCode)
      for await (const chunk of res) onChunk?.(chunk.length)
      return
    } finally {
      if (!res.complete) res.destroy()
    }
  }
  throw Error('测速地址重定向次数过多')
}

async function realPing(port, url = PING_URL, cancel, timeout = 5000) {
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(timeout)])
  const agent = agentFor(port, timeout)
  try {
    const times = []
    for (let i = 0; i < 2; i++) {
      const start = performance.now()
      await get(agent, url, signal)
      const elapsed = Math.floor(performance.now() - start)
      if (elapsed > 0) times.push(elapsed)
      await sleep(100, undefined, { signal })
    }
    return times.length ? Math.min(...times) : 0
  } catch {
    cancel.throwIfAborted()
    return 0
  } finally {
    agent.destroy()
  }
}

// Downloader 5.9.8 samples only complete windows on progress events.
// Keep the peak, including a valid zero for a file completed within one second.
function bandwidth(start) {
  let checkpoint = start, bytes = 0, pending = 0, peak = 0
  const result = now => ({
    bytes, durationMs: Math.max(1, now - start),
    mbps: Math.round(peak / 100000) * 8 / 10,
  })
  return {
    add(count, now) {
      pending += count
      bytes += count
      const elapsed = now - checkpoint + 1
      if (elapsed <= 1000) return
      peak = Math.max(peak, pending * 1000 / elapsed)
      pending = 0
      checkpoint = now
      return result(now)
    },
    result,
  }
}

async function download(port, url, timeout, cancel, progress) {
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(timeout)])
  const agent = agentFor(port, timeout)
  const clock = () => Math.floor(performance.now())
  const meter = bandwidth(clock())
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await get(agent, url, signal, count => {
          const update = meter.add(count, clock())
          if (update) progress?.(update)
        })
        const result = meter.result(clock())
        if (!result.bytes) throw Error('未收到有效的下载数据')
        return result
      } catch (error) {
        cancel.throwIfAborted()
        if (!signal.aborted && attempt < 2) continue
        const result = meter.result(clock())
        if (result.mbps > 0) return result
        if (signal.aborted) throw Error('下载超时')
        throw error
      }
    }
  } finally {
    agent.destroy()
  }
}

function config(nodes, ports, controller, secret) {
  // Do not inherit the live selector, TUN, DNS listener, custom rules or failover policy.
  return {
    log: { level: 'error' },
    inbounds: ports.map((listen_port, i) => ({
      type: 'socks', tag: 'in-' + i, listen: '127.0.0.1', listen_port,
    })),
    outbounds: nodes.map((node, i) => ({ ...node.config, tag: 'out-' + i })),
    route: {
      auto_detect_interface: true,
      rules: nodes.map((_, i) => ({ inbound: ['in-' + i], outbound: 'out-' + i })),
    },
    experimental: { clash_api: { external_controller: '127.0.0.1:' + controller, secret } },
  }
}

function validMeasurement(m) {
  if (!m || !Number.isSafeInteger(m.at) || m.at <= 0 || !Number.isSafeInteger(m.delay) || m.delay < 0) return false
  const s = m.speed
  return !s || (typeof s.testedAt === 'string' && Number.isFinite(Date.parse(s.testedAt)) &&
    (s.failed === true || (Number.isFinite(s.mbps) && s.mbps >= 0 && Number.isSafeInteger(s.bytes) && s.bytes > 0 &&
      Number.isSafeInteger(s.durationMs) && s.durationMs > 0)))
}

module.exports = { validMeasurement, realPing, download, bandwidth, config, PING_URL, DOWNLOAD_URL }
