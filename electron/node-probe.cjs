'use strict'
const fs = require('node:fs')
const http = require('node:http')
const https = require('node:https')
const { setTimeout: sleep } = require('node:timers/promises')
const { SocksProxyAgent, CookieJar } = fs.existsSync(require('node:path').join(__dirname, 'probe-socks.generated.cjs'))
  ? require('./probe-socks.generated.cjs') : { ...require('socks-proxy-agent'), ...require('tough-cookie') }

const { testOutbounds } = require('./config/mieru-front.cjs')
const PING_URL = 'https://www.google.com/generate_204'
const DOWNLOAD_URL = 'https://cachefly.cachefly.net/50mb.test'

function agentFor(port, timeout) {
  // Resolve hostnames through this node, never the OS proxy or an unrelated outbound.
  return new SocksProxyAgent('socks5h://127.0.0.1:' + port, { keepAlive: true, timeout })
}

// v2rayN 8.0.6 wraps Downloader 7.1.0. CacheFly returns HTTP 200 with a
// seven-byte HTML document, not a speed-test file, when User-Agent is absent.
const downloadHeaders = {
  Accept: '*/*', 'User-Agent': 'Downloader/7.1.0', Connection: 'close',
  'Cache-Control': 'no-cache', 'Accept-Encoding': 'identity',
}

async function get(agent, url, signal, jar, headers = {}) {
  for (let redirects = 0; redirects <= 50; redirects++) {
    signal.throwIfAborted()
    const target = new URL(url)
    if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password)
      throw Error('测速地址仅支持 http:// 或 https://')
    // This agent belongs to one sequential probe. Set the scheme on every hop:
    // agent-base otherwise guesses it from a Node-specific HTTPS stack frame.
    agent.protocol = target.protocol
    const client = target.protocol === 'https:' ? https : http
    const cookie = jar.getCookieStringSync(target.href)
    const res = await new Promise((resolve, reject) => {
      const options = { agent, signal, headers: cookie ? { ...headers, Cookie: cookie } : headers }
      client.get(target, options, resolve).on('error', reject)
    })
    const stop = () => res.destroy(signal.reason)
    signal.addEventListener('abort', stop, { once: true })
    res.once('close', () => signal.removeEventListener('abort', stop))
    if (signal.aborted) { res.destroy(); signal.throwIfAborted() }
    for (const value of res.headers['set-cookie'] || [])
      jar.setCookieSync(value, target.href, { ignoreError: true })
    if ([301,302,303,307,308].includes(res.statusCode) && res.headers.location) {
      res.destroy()
      const next = new URL(res.headers.location, target)
      if (target.protocol === 'https:' && next.protocol === 'http:') throw Error('测速地址不能降级为 HTTP')
      url = next.href
      continue
    }
    return { res, url: target.href }
  }
  throw Error('测速地址重定向次数过多')
}

// Keep only a small public category keyed by this temporary outbound.
// Never retain or return a log line, URL, peer address or credentials.
const failureLabels = Object.freeze({
  dns: 'DNS 无可用地址', ipv6: 'IPv6 无可用路由',
  reality: 'REALITY 验证失败', tls: 'TLS 握手失败', timeout: '连接超时',
  connection: '连接失败', config: '测速配置无效', core: '测速核心启动失败',
})
function classifyFailure(message) {
  if (/lookup[^\n]*(?:empty (?:result|response)|no such host|no address|name or service not known)|ENOTFOUND|ENODATA/i.test(message)) return 'dns'
  if (/(?:no route to host|network is unreachable|network unreachable)/i.test(message) &&
      /\[[0-9a-f:]*:[0-9a-f:]+\]:\d+/i.test(message)) return 'ipv6'
  if (/reality verification failed/i.test(message)) return 'reality'
  if (/timeout|timed out|deadline exceeded/i.test(message)) return 'timeout'
  if (/tls:|handshake|x509|certificate|ERR_TLS|ERR_SSL/i.test(message)) return 'tls'
  if (/refused|reset by peer|unexpected EOF|no route|unreachable|dial tcp/i.test(message)) return 'connection'
}
function probeLog(stream, failures, count, onFailure) {
  let pending = ''
  stream?.on('data', chunk => {
    const lines = (pending + chunk.toString()).split(/\r?\n/)
    pending = lines.pop().slice(-4096)
    for (const raw of lines) {
      const line = raw.replace(/\x1b\[[0-9;]*m/g, '')
      const match = line.match(/outbound\/[\w-]+\[out-(\d+)\]/i)
      if (!match || Number(match[1]) >= count) continue
      const index = Number(match[1])
      const reason = classifyFailure(line)
      if (reason && (!failures[index] || (failures[index] === 'connection' && ['dns','ipv6'].includes(reason)) || reason === 'reality' || (reason === 'tls' && failures[index] !== 'reality'))) {
        failures[index] = reason
        try { onFailure?.(index, reason, line) } catch { /* observer must never break probing */ }
      }
    }
  })
}

async function realPing(port, url = PING_URL, cancel, timeout = 5000, report) {
  const deadline = new AbortController()
  const timer = setTimeout(() => deadline.abort(), timeout)
  const signal = AbortSignal.any([cancel, deadline.signal])
  const agent = agentFor(port, timeout)
  try {
    const times = [], jar = new CookieJar()
    for (let i = 0; i < 2; i++) {
      const start = performance.now()
      const { res } = await get(agent, url, signal, jar)
      if (url === PING_URL ? res.statusCode !== 204 : !(res.statusCode >= 200 && res.statusCode < 300)) {
        res.destroy()
        throw Error('延迟测试地址返回异常状态')
      }
      for await (const _chunk of res) { /* GetAsync includes response body time. */ }
      const elapsed = Math.floor(performance.now() - start)
      if (elapsed > 0) times.push(elapsed)
      if (i === 0) await sleep(100, undefined, { signal })
    }
    return times.length ? Math.min(...times) : 0
  } catch (error) {
    cancel.throwIfAborted()
    report?.(deadline.signal.aborted ? 'timeout' : classifyFailure(error.code + ' ' + error.message) || 'connection')
    return 0
  } finally {
    clearTimeout(timer)
    agent.destroy()
  }
}

// Downloader 7.1.0 samples only complete windows on progress events.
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

function retryable(error) {
  return error.status ? [408, 425, 428, 429].includes(error.status) || error.status >= 500 :
    ['ETIMEDOUT', 'ECONNRESET', 'EPIPE', 'ERR_STREAM_PREMATURE_CLOSE'].includes(error.code)
}

async function download(port, url, timeout, cancel, progress) {
  const deadline = new AbortController()
  const timer = setTimeout(() => deadline.abort(), timeout)
  const signal = AbortSignal.any([cancel, deadline.signal])
  const agent = agentFor(port, Math.min(timeout, 10000))
  const jar = new CookieJar()
  const clock = () => Math.floor(performance.now())
  const meter = bandwidth(clock())
  async function request(range) {
    const headers = range ? { ...downloadHeaders, Range: range } : downloadHeaders
    const response = await get(agent, url, signal, jar, headers)
    const status = response.res.statusCode
    if (status < 200 || status >= 300) {
      response.res.destroy()
      throw Object.assign(Error('测速地址返回 HTTP ' + status), { status })
    }
    url = response.url
    return response.res
  }

  // SocketClient resolves metadata before starting its single download chunk.
  // Never count the probe byte or assume a size from the filename.
  async function metadata(range) {
    const res = await request(range ? 'bytes=0-0' : null)
    const match = /^bytes 0-0\/(\d+)$/i.exec(res.headers['content-range'] || '')
    const resumable = !!match && res.statusCode === 206 && res.headers['accept-ranges'] !== 'none' &&
      (!res.headers['content-encoding'] || res.headers['content-encoding'] === 'identity')
    res.destroy()
    return { resumable, size: Number(match?.[1] || res.headers['content-length']) || 0 }
  }
  async function probeFile() {
    for (let attempt = 0; ; attempt++) {
      try {
        try { return await metadata(true) } catch (error) {
          signal.throwIfAborted()
          if (!error.status && !retryable(error)) throw error
          const plain = await metadata(false)
          if (retryable(error)) {
            try { return await metadata(true) } catch { signal.throwIfAborted() }
          }
          return plain
        }
      } catch (error) {
        if (!error.status || !retryable(error) || attempt >= 2) throw error
        await sleep(5000 * (attempt + 1), undefined, { signal })
      }
    }
  }
  try {
    const { size, resumable } = await probeFile()
    let position = 0
    for (let attempt = 0; ; attempt++) {
      let res
      try {
        const range = position && size ? 'bytes=' + position + '-' + (size - 1) : null
        res = await request(range)
        if (range && (res.statusCode !== 206 || !res.headers['content-range']?.startsWith('bytes ' + position + '-')))
          throw Error('测速服务器未正确响应续传请求')
        if (/^(text\/html|application\/xhtml\+xml)\b/i.test(res.headers['content-type'] || ''))
          throw Error('测速服务器返回了网页，未收到测速文件')
        res.setTimeout(5000 * (attempt + 1), () => res.destroy(Object.assign(Error('下载读取超时'), { code: 'ETIMEDOUT' })))
        for await (const chunk of res) {
          signal.throwIfAborted()
          for (let offset = 0; offset < chunk.length; offset += 1024) {
            const count = Math.min(1024, chunk.length - offset)
            position += count
            const update = meter.add(count, clock())
            if (update) progress?.(update)
          }
        }
        if (size && position < size)
          throw Object.assign(Error('测速文件未下载完整'), { code: 'ERR_STREAM_PREMATURE_CLOSE' })
        if (!position || (url === DOWNLOAD_URL && position < 1024)) throw Error('未收到有效的下载数据')
        return meter.result(clock())
      } catch (error) {
        // Only an active transfer hitting the sampling deadline can return a
        // partial peak. A failed stream or a timeout during retry is not one.
        if (res && deadline.signal.aborted && !cancel.aborted) {
          const result = meter.result(clock())
          if (result.mbps > 0) return result
        }
        signal.throwIfAborted()
        if (!resumable || !retryable(error) || attempt >= 2) throw error
        await sleep(Math.floor(Math.random() * (5000 * (attempt + 1) + 1)), undefined, { signal })
      } finally {
        res?.destroy()
      }
    }
  } catch (error) {
    cancel.throwIfAborted()
    if (signal.aborted) throw Error('下载超时')
    throw error
  } finally {
    clearTimeout(timer)
    agent.destroy()
  }
}

function config(nodes, ports, controller, secret) {
  const outbounds = testOutbounds(nodes)
  const ech = outbounds.some(o => o.tls?.ech?.enabled && !o.tls.ech.config?.length)
  // Do not inherit the live selector, TUN, DNS listener, custom rules or failover policy.
  return {
    log: { level: 'error' },
    inbounds: ports.map((listen_port, i) => ({
      type: 'mixed', tag: 'in-' + i, listen: '127.0.0.1', listen_port,
    })),
    outbounds,
    ...(ech ? {dns: {servers:[{type:'local',tag:'ech-local'}]}} : {}),
    route: {
      ...(ech ? {default_domain_resolver:'ech-local'} : {}),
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

module.exports = { agentFor, failureLabels, probeLog, validMeasurement, realPing, download, bandwidth, config, PING_URL, DOWNLOAD_URL }
