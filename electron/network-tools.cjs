'use strict'

/**
 * PBox 桌面端网络工具后端
 *
 * 纯 Node 内置模块实现（无第三方依赖），供 electron/engine.cjs 注册路由调用。
 * 导出的 NetworkTools 提供：Ping、端口扫描、站点连通性、IP 查询/归属地、
 * DNS 泄漏检测、下载测速、证书检测以及编码/哈希/AES/JWT/UUID 等工具。
 * 所有面向用户的校验/上游错误均为 ToolError（status + 中文 message）。
 */

const crypto = require('node:crypto')
const dns = require('node:dns')
const fs = require('node:fs')
const http = require('node:http')
const https = require('node:https')
const net = require('node:net')
const tls = require('node:tls')
const { performance } = require('node:perf_hooks')
const { spawn } = require('node:child_process')
const { SiteCatalog, BUILTIN_SITES } = require('./site-catalog.cjs')

const HOST_ERROR = '请输入有效的主机名或 IP'
const DEFAULT_SPEED_URL = 'https://speed.cloudflare.com/__down?bytes=10000000'
const DEFAULT_PING_HOST = 'www.baidu.com'
const DEFAULT_PORTS = [80, 443, 22, 21, 3389]
const MAX_DOWNLOAD_BYTES = 64 * 1024 * 1024
const REDIRECT_CODES = new Set([301, 302, 303, 307, 308])

class ToolError extends Error {
  constructor(status, message) {
    super(message)
    this.name = 'ToolError'
    this.status = Number.isFinite(Number(status)) ? Number(status) : 500
  }
}

// ---------------------------------------------------------------------------
// 静态元数据
// ---------------------------------------------------------------------------

const COMMON_PORT_ENTRIES = [
  [20, 'FTP-Data'],
  [21, 'FTP'],
  [22, 'SSH'],
  [23, 'Telnet'],
  [25, 'SMTP'],
  [53, 'DNS'],
  [80, 'HTTP'],
  [110, 'POP3'],
  [143, 'IMAP'],
  [443, 'HTTPS'],
  [445, 'SMB'],
  [465, 'SMTPS'],
  [587, 'SMTP'],
  [993, 'IMAPS'],
  [995, 'POP3S'],
  [1433, 'MSSQL'],
  [1521, 'Oracle'],
  [3306, 'MySQL'],
  [3389, 'RDP'],
  [5432, 'PostgreSQL'],
  [5900, 'VNC'],
  [6379, 'Redis'],
  [8080, 'HTTP-Proxy'],
  [8443, 'HTTPS-Alt'],
  [9090, 'WebAdmin'],
  [27017, 'MongoDB'],
  [50070, 'Hadoop'],
]

const SERVICE_MAP = new Map(COMMON_PORT_ENTRIES)
const COMMON_PORTS = Object.freeze(
  COMMON_PORT_ENTRIES.map(([port, service]) => Object.freeze({ port, service })).sort((a, b) => a.port - b.port),
)

// 内置 24 站点定义来自 site-catalog.cjs（单一数据源，随目录合并动态返回）。
const DEFAULT_SITES = BUILTIN_SITES

// ---------------------------------------------------------------------------
// 基础工具
// ---------------------------------------------------------------------------

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function str(value) {
  if (value === undefined || value === null) return ''
  return typeof value === 'string' ? value : String(value)
}

function isBlank(value) {
  if (value === undefined || value === null) return true
  return typeof value === 'string' && value.trim() === ''
}

function numberValue(value) {
  if (typeof value === 'number') return value
  if (typeof value === 'string' && value.trim() !== '') return Number(value)
  return NaN
}

function round1(value) {
  return Number(Number(value).toFixed(1))
}

function round2(value) {
  return Number(Number(value).toFixed(2))
}

function shortError(err) {
  if (err === undefined || err === null) return '未知错误'
  let text = typeof err === 'string' ? err : str(err.message || err)
  const code = err && typeof err === 'object' ? err.code : ''
  if (code && !text.includes(String(code))) text = `${code}: ${text}`
  text = text.replace(/\s+/g, ' ').trim()
  if (!text) text = '未知错误'
  return text.length > 240 ? `${text.slice(0, 237)}...` : text
}

function normalizeRemoteAddress(address) {
  if (!address) return ''
  const ip = String(address)
  if (ip.startsWith('::ffff:')) {
    const v4 = ip.slice(7)
    if (net.isIP(v4) === 4) return v4
  }
  return ip.split('%')[0] || ip
}

function serviceForPort(port) {
  return SERVICE_MAP.get(port) || ''
}

function validateHost(raw) {
  let host = typeof raw === 'string' ? raw.trim() : ''
  if (!host) throw new ToolError(400, HOST_ERROR)
  if (host.startsWith('[') || host.endsWith(']')) {
    const inner = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1).trim() : ''
    if (net.isIP(inner) !== 6) throw new ToolError(400, HOST_ERROR)
    host = inner
  }
  if (host.length > 253) throw new ToolError(400, HOST_ERROR)
  if (/[\s\u0000-\u001f\u007f]/.test(host)) throw new ToolError(400, HOST_ERROR)
  if (/[/\\?#@]/.test(host)) throw new ToolError(400, HOST_ERROR)
  if (host.includes(':') && net.isIP(host) !== 6) throw new ToolError(400, HOST_ERROR)
  return host
}

function parsePortNumber(value, fallback) {
  if (isBlank(value)) {
    if (fallback === undefined || fallback === null) throw new ToolError(400, '端口必须是 1-65535 之间的整数')
    return fallback
  }
  const n = numberValue(value)
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new ToolError(400, '端口必须是 1-65535 之间的整数')
  return n
}

function parseIntegerInRange(value, fallback, min, max, label) {
  if (isBlank(value)) return fallback
  const n = numberValue(value)
  if (!Number.isInteger(n) || n < min || n > max) throw new ToolError(400, `${label}必须是 ${min}-${max} 之间的整数`)
  return n
}

function parseSeconds(value, fallback, min, max, label) {
  if (isBlank(value)) return fallback
  const n = numberValue(value)
  if (!Number.isFinite(n) || n < min || n > max) throw new ToolError(400, `${label}必须在 ${min}-${max} 秒之间`)
  return n
}

function parseConcurrency(value) {
  if (isBlank(value)) return 100
  const n = numberValue(value)
  if (!Number.isFinite(n)) return 100
  return Math.min(256, Math.max(1, Math.trunc(n)))
}

function parseProxyPort(value) {
  if (value === undefined || value === null || value === '') return null
  const n = numberValue(value)
  if (!Number.isInteger(n) || n < 1 || n > 65535) return null
  return n
}

function summarizeProbes(probes, sent) {
  const ok = probes.filter((p) => p && p.status === 'success' && typeof p.time === 'number' && Number.isFinite(p.time))
  const times = ok.map((p) => p.time)
  const received = ok.length
  const lost = Math.max(0, sent - received)
  const has = times.length > 0
  return {
    sent,
    received,
    lost,
    min: has ? round1(Math.min(...times)) : null,
    max: has ? round1(Math.max(...times)) : null,
    avg: has ? round1(times.reduce((a, b) => a + b, 0) / times.length) : null,
    loss_rate: sent > 0 ? round1((lost / sent) * 100) : 0,
  }
}

// ---------------------------------------------------------------------------
// TCP / HTTP 单次探测
// ---------------------------------------------------------------------------

function tcpProbe(host, port, timeoutMs) {
  return new Promise((resolve) => {
    let done = false
    let socket = null
    let timer = null
    const start = performance.now()
    const finish = (probe) => {
      if (done) return
      done = true
      if (timer) clearTimeout(timer)
      const ipPart = probe.ip ? { ip: probe.ip } : {}
      const errPart = probe.error ? { error: probe.error } : {}
      try {
        if (socket && !socket.destroyed) socket.destroy()
      } catch (_) {
        /* ignore */
      }
      resolve({ status: probe.status, time: probe.time, ...ipPart, ...errPart })
    }
    const currentIp = () => {
      const address = socket && socket.remoteAddress ? normalizeRemoteAddress(socket.remoteAddress) : ''
      return address && net.isIP(address) ? address : ''
    }
    try {
      socket = net.connect({ host, port })
    } catch (err) {
      resolve({ status: 'error', time: null, error: shortError(err) })
      return
    }
    timer = setTimeout(() => {
      finish({ status: 'timeout', time: null, ip: currentIp() || undefined })
    }, Math.max(1, timeoutMs))
    socket.once('connect', () => {
      finish({ status: 'success', time: round1(performance.now() - start), ip: currentIp() || undefined })
    })
    socket.once('error', (err) => {
      finish({ status: 'error', time: null, ip: currentIp() || undefined, error: shortError(err) })
    })
  })
}

function httpProbe(host, port, timeoutMs, protocol) {
  return new Promise((resolve) => {
    let done = false
    let req = null
    let timer = null
    const lib = protocol === 'https' ? https : http
    const start = performance.now()
    const finish = (probe) => {
      if (done) return
      done = true
      if (timer) clearTimeout(timer)
      const result = { status: probe.status, time: probe.time }
      if (probe.error) result.error = probe.error
      try {
        if (req && !req.destroyed) req.destroy()
      } catch (_) {
        /* ignore */
      }
      resolve(result)
    }
    try {
      req = lib.request(
        {
          host,
          port,
          path: '/',
          method: 'GET',
          rejectUnauthorized: false,
          agent: false,
          headers: {
            'User-Agent': 'PBox-NetworkTools/1.0',
            Accept: '*/*',
            Connection: 'close',
          },
        },
        (res) => {
          const ms = round1(performance.now() - start)
          try {
            res.destroy()
          } catch (_) {
            /* ignore */
          }
          finish({ status: 'success', time: ms })
        },
      )
    } catch (err) {
      resolve({ status: 'error', time: null, error: shortError(err) })
      return
    }
    timer = setTimeout(() => finish({ status: 'timeout', time: null }), Math.max(1, timeoutMs))
    req.on('error', (err) => finish({ status: 'error', time: null, error: shortError(err) }))
    req.end()
  })
}

// ---------------------------------------------------------------------------
// 系统 ping 输出解析
// ---------------------------------------------------------------------------

function extractPingResolvedIp(output) {
  const lines = String(output || '').split(/\r?\n/)
  for (const line of lines) {
    if (!/\bPING(?:ING)?\b/i.test(line)) continue
    if (/bytes\s+from|reply\s+from|来自/i.test(line)) continue
    const paren = line.match(/\(([^)]+)\)/)
    if (paren) {
      const candidate = paren[1].trim()
      if (net.isIP(candidate)) return candidate
    }
    const bracket = line.match(/\[([^\]]+)\]/)
    if (bracket) {
      const candidate = bracket[1].trim()
      if (net.isIP(candidate)) return candidate
    }
    const first = line.match(/\bPING\s+(\S+)/i)
    if (first) {
      const candidate = first[1].replace(/\(.*$/, '').replace(/[:,]+$/, '')
      if (net.isIP(candidate)) return candidate
    }
  }
  return ''
}

function parseIcmpOutput(stdout, stderr, options = {}) {
  const count = Number.isInteger(options.count) ? options.count : 4
  const out = String(stdout || '')
  const err = String(stderr || '')

  let resolvedIp = extractPingResolvedIp(out)
  const allSeq = [...out.matchAll(/icmp_seq[=\s]+(\d+)/gi)].map((m) => Number(m[1]))
  const zeroBased = allSeq.some((n) => n === 0)

  const successes = []
  let replyOrder = 0
  for (const rawLine of out.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const lower = line.toLowerCase()
    if (/rtt\s+min\/avg\/max|round-trip\s+min\/avg|minimum\s*=|mdev\s*=/.test(lower)) continue
    const hasReplyMarker = /bytes\s+from|reply\s+from|来自/.test(lower) || /\bttl\s*=/.test(lower)
    if (!hasReplyMarker) continue
    let timeMatch = line.match(/\btime\s*[=<]\s*([\d.]+)\s*ms/i)
    if (!timeMatch) timeMatch = line.match(/时间\s*[=<]\s*([\d.]+)\s*ms/i)
    if (!timeMatch) continue
    const timeValue = Number(timeMatch[1])
    if (!Number.isFinite(timeValue)) continue
    replyOrder += 1
    let seq = replyOrder
    const seqMatch = line.match(/icmp_seq[=\s]+(\d+)/i) || line.match(/\bseq[=\s]+(\d+)/i)
    if (seqMatch) {
      const n = Number(seqMatch[1])
      seq = zeroBased ? n + 1 : n >= 1 ? n : n + 1
    }
    const probe = { seq, status: 'success', time: round1(timeValue) }
    const ipMatch = line.match(/(?:bytes\s+from|reply\s+from|来自)\s+([0-9a-fA-F:.]+)/i)
    if (ipMatch) {
      let candidate = ipMatch[1]
      while (candidate.endsWith(':')) candidate = candidate.slice(0, -1)
      if (candidate && net.isIP(candidate)) probe.ip = candidate
    }
    const ttlMatch = line.match(/\bttl\s*[=:]\s*(\d+)/i)
    if (ttlMatch) {
      const ttl = Number(ttlMatch[1])
      if (Number.isFinite(ttl)) probe.ttl = ttl
    }
    successes.push(probe)
  }

  const bySeq = new Map()
  for (const probe of successes) {
    if (probe.seq >= 1 && probe.seq <= count && !bySeq.has(probe.seq)) bySeq.set(probe.seq, probe)
  }
  const probes = []
  for (let seq = 1; seq <= count; seq++) {
    probes.push(bySeq.get(seq) || { seq, status: 'timeout', time: null })
  }

  // 命令失败（非超时丢包）时把 stderr / 输出中的错误信息带进丢失的探针。
  let failure = ''
  const errLines = err
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (errLines.length) failure = errLines[0]
  if (!failure) {
    failure =
      out
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) =>
          /^(?:ping|connect|Ping)\s*:|No route to host|Network is unreachable|Operation not permitted|Permission denied|Cannot assign requested address|Name or service not known|cannot resolve|Unknown host|无法访问目标主机|请求超时|一般故障/i.test(
            line,
          ),
        ) || ''
  }
  if (!successes.length && failure) {
    for (const probe of probes) {
      if (probe.status === 'timeout') {
        probe.status = 'error'
        probe.error = failure.length > 240 ? `${failure.slice(0, 237)}...` : failure
      }
    }
  }
  if (!resolvedIp) {
    const firstWithIp = successes.find((probe) => probe.ip)
    if (firstWithIp) resolvedIp = firstWithIp.ip
  }
  return { probes, resolvedIp }
}

// ---------------------------------------------------------------------------
// DNS / HTTP 辅助
// ---------------------------------------------------------------------------

function geoLanguage(lang) {
  return String(lang || '').toLowerCase().startsWith('en') ? 'en' : 'zh-CN'
}

function buildProxyRequestTarget(lang = 'zh-CN') {
  return `http://ip-api.com/json/?lang=${geoLanguage(lang)}&fields=status,message,query,country,countryCode,regionName,city,district,isp`
}

function asLocationParts(country, province, city) {
  return [country, province, city].filter((part) => typeof part === 'string' && part.trim() !== '').join(' · ')
}

function isChinaText(country, isp) {
  const c = str(country).toLowerCase()
  const s = str(isp).toLowerCase()
  return (
    c.includes('china') ||
    c.includes('cn') ||
    c.includes('中国') ||
    s.includes('china telecom') ||
    s.includes('china unicom') ||
    s.includes('china mobile') ||
    s.includes('中国电信') ||
    s.includes('中国联通') ||
    s.includes('中国移动') ||
    s.includes('chinanet')
  )
}

// Only the local test fixture may bypass the mixed listener. SOCKS5h delegates
// hostname resolution to the running core. A failed tunnel must never fall back.
async function readLeakEndpoint(url, proxyPort, signal, timeout) {
  const target = new URL(url)
  const local = target.hostname === '127.0.0.1' && target.protocol === 'http:'
  let agent = false
  if (!local) {
    if (!proxyPort) throw new ToolError(400, '请先连接节点后再进行 DNS 泄漏检测')
    const { SocksProxyAgent } = require('node:fs').existsSync(require('node:path').join(__dirname, 'probe-socks.generated.cjs'))
      ? require('./probe-socks.generated.cjs') : require('socks-proxy-agent')
    agent = new SocksProxyAgent('socks5h://127.0.0.1:' + proxyPort, { timeout })
  }
  const deadline = AbortSignal.timeout(timeout)
  try {
    const response = await new Promise((resolve, reject) => {
      const client = local ? http : https
      const headers = { 'User-Agent': 'PBox-NetworkTools/1.0', 'Cache-Control': 'no-cache', Connection: 'close' }
      client.get(target, { agent, headers, signal: AbortSignal.any([deadline, signal]) }, resolve).on('error', reject)
    })
    let body = ''
    response.setEncoding('utf8')
    for await (const chunk of response) {
      body += chunk
      if (body.length > 262144) throw Error('响应过大')
    }
    if (response.statusCode !== 200) throw Error('HTTP ' + response.statusCode)
    return body.trim()
  } catch (err) {
    signal.throwIfAborted()
    throw new ToolError(502, 'DNS 泄漏检测失败：bash.ws ' + (deadline.aborted ? '请求超时' : shortError(err)))
  } finally {
    if (agent) agent.destroy()
  }
}

// ---------------------------------------------------------------------------
// 证书辅助
// ---------------------------------------------------------------------------

function pickCertificateName(name) {
  if (!name || typeof name !== 'object') return ''
  const pick = (value) => (Array.isArray(value) ? str(value[0]) : str(value))
  if (name.CN !== undefined) {
    const value = pick(name.CN)
    if (value) return value
  }
  if (name.O !== undefined) {
    const value = pick(name.O)
    if (value) return value
  }
  for (const value of Object.values(name)) {
    const text = pick(value)
    if (text) return text
  }
  return ''
}

function toIsoOrRaw(value) {
  if (value === undefined || value === null || value === '') return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString()
}

// ---------------------------------------------------------------------------
// 下载测速辅助
// ---------------------------------------------------------------------------

function downloadFile(initialUrl, timeoutMs, maxBytes) {
  return new Promise((resolve, reject) => {
    let settled = false
    let currentReq = null
    let currentRes = null
    let redirects = 0
    let timer = null
    const started = performance.now()

    const fail = (err) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      try {
        if (currentRes) currentRes.destroy()
      } catch (_) {
        /* ignore */
      }
      try {
        if (currentReq) currentReq.destroy()
      } catch (_) {
        /* ignore */
      }
      reject(err instanceof Error ? err : new Error(String(err || '下载失败')))
    }

    const succeed = (value) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolve(value)
    }

    timer = setTimeout(() => fail(new Error('请求超时')), timeoutMs)

    function request(urlStr) {
      let url
      try {
        url = new URL(urlStr)
      } catch (_) {
        return fail(new Error('无效的测速地址'))
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return fail(new Error('测速地址仅支持 http/https'))
      currentRes = null
      const lib = url.protocol === 'https:' ? https : http
      let req
      try {
        req = lib.request(
          {
            protocol: url.protocol,
            hostname: url.hostname,
            port: url.port || undefined,
            path: `${url.pathname || '/'}${url.search || ''}`,
            method: 'GET',
            headers: {
              'User-Agent': 'PBox-NetworkTools/1.0',
              Accept: '*/*',
              'Accept-Encoding': 'identity',
              Connection: 'close',
            },
            agent: false,
          },
          (res) => {
            if (settled) {
              res.resume()
              return
            }
            const status = res.statusCode || 0
            if (REDIRECT_CODES.has(status) && res.headers.location) {
              if (redirects >= 3) {
                res.resume()
                return fail(new Error('重定向次数过多'))
              }
              redirects += 1
              res.on('error', () => {})
              res.resume()
              let nextUrl
              try {
                nextUrl = new URL(res.headers.location, url).toString()
              } catch (_) {
                return fail(new Error('无效的重定向地址'))
              }
              request(nextUrl)
              return
            }
            if (status < 200 || status >= 300) {
              res.resume()
              return fail(new Error(`HTTP ${status}`))
            }
            currentRes = res
            const ttfbMs = Math.max(0, round1(performance.now() - started))
            let bytes = 0
            let firstByteAt = 0
            res.on('data', (chunk) => {
              if (settled) return
              const at = performance.now()
              if (!firstByteAt) firstByteAt = at
              bytes += chunk.length
              if (bytes > maxBytes) {
                fail(new Error('下载数据超过 64MB 限制'))
              }
            })
            res.on('end', () => {
              if (settled) return
              if (bytes <= 0) return fail(new Error('未下载到数据'))
              const endAt = performance.now()
              const rawDuration = endAt - (firstByteAt || endAt)
              succeed({
                bytes,
                ttfbMs,
                durationMs: Math.max(1, round1(rawDuration)),
                // 无重定向时保留调用方传入的原始 URL；重定向后为解析后的新 URL。
                finalUrl: urlStr,
              })
            })
            res.on('error', (err) => fail(err))
            res.on('aborted', () => fail(new Error('连接已中断')))
          },
        )
      } catch (err) {
        return fail(err)
      }
      currentReq = req
      req.on('error', (err) => {
        if (!settled && currentReq === req) fail(err)
      })
      req.end()
    }

    request(initialUrl)
  })
}

// ---------------------------------------------------------------------------
// 参数解析：主机 / 端口
// ---------------------------------------------------------------------------

function parseHostList(input) {
  let parts = []
  if (Array.isArray(input)) {
    for (const item of input) {
      if (typeof item !== 'string') throw new ToolError(400, HOST_ERROR)
      parts.push(...item.split(/[\s,，、]+/))
    }
  } else if (typeof input === 'string') {
    parts = input.split(/[\s,，、]+/)
  } else if (input !== undefined && input !== null) {
    throw new ToolError(400, HOST_ERROR)
  }
  const seen = new Set()
  const hosts = []
  for (const part of parts) {
    const value = part.trim()
    if (!value || seen.has(value)) continue
    seen.add(value)
    hosts.push(value)
  }
  if (hosts.length < 1 || hosts.length > 5) throw new ToolError(400, '请输入 1-5 个有效主机')
  return hosts.map((host) => validateHost(host))
}

function parsePortList(input) {
  if (isBlank(input)) return DEFAULT_PORTS.slice()
  let tokens = []
  if (Array.isArray(input)) {
    for (const item of input) {
      if (typeof item === 'number') tokens.push(String(item))
      else if (typeof item === 'string') {
        if (item.trim() === '') continue
        tokens.push(...item.split(/[\s,，]+/))
      } else {
        throw new ToolError(400, '端口格式无效')
      }
    }
  } else if (typeof input === 'string') {
    tokens = input.split(/[\s,，]+/)
  } else if (typeof input === 'number') {
    tokens = [String(input)]
  } else {
    throw new ToolError(400, '端口格式无效')
  }

  const ports = []
  const seen = new Set()
  const add = (port) => {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new ToolError(400, '端口必须是 1-65535 之间的整数')
    }
    if (!seen.has(port)) {
      seen.add(port)
      ports.push(port)
      if (ports.length > 100) throw new ToolError(400, '端口数量必须为 1-100 个')
    }
  }

  for (const rawToken of tokens) {
    const token = rawToken.trim()
    if (!token) continue
    const range = token.match(/^(\d+)\s*[-~]\s*(\d+)$/)
    if (range) {
      const start = Number(range[1])
      const end = Number(range[2])
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end > 65535 || start > end) {
        throw new ToolError(400, '端口范围无效，格式应为 起始-结束')
      }
      if (end - start + 1 > 100) throw new ToolError(400, '端口数量必须为 1-100 个')
      for (let port = start; port <= end; port++) add(port)
    } else {
      if (!/^\d+$/.test(token)) throw new ToolError(400, '端口格式无效')
      add(Number(token))
    }
  }
  if (!ports.length) throw new ToolError(400, '端口数量必须为 1-100 个')
  return ports
}

function parseCryptoBase64(value) {
  if (typeof value !== 'string') return null
  const cleaned = value.replace(/\s+/g, '')
  if (!cleaned || cleaned.length % 4 !== 0) return null
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned)) return null
  return cleaned
}

function base64UrlEncode(value) {
  return Buffer.from(value).toString('base64url')
}

// ---------------------------------------------------------------------------
// NetworkTools
// ---------------------------------------------------------------------------

class NetworkTools {
  constructor(opts = {}) {
    const options = isPlainObject(opts) ? opts : {}
    this.fetchImpl =
      typeof options.fetchImpl === 'function'
        ? options.fetchImpl
        : typeof globalThis.fetch === 'function'
          ? globalThis.fetch.bind(globalThis)
          : null
    this.geoBase = typeof options.geoBase === 'string' && options.geoBase ? options.geoBase : 'https://ipwho.is'
    this.leakBase = typeof options.leakBase === 'string' && options.leakBase ? options.leakBase : 'https://bash.ws'
    this.pingBin = typeof options.pingBin === 'string' ? options.pingBin : ''
    // 站点目录：`siteCatalog`（共享实例，engine 注入）优先，其次 `siteCatalogFile`（文件）。
    // `sites` 仅作为旧测试/调用方的显式覆盖（完全替换目录站点，不读文件）。
    this.siteCatalog =
      options.siteCatalog && typeof options.siteCatalog.getCatalog === 'function'
        ? options.siteCatalog
        : new SiteCatalog({
            file:
              typeof options.siteCatalog === 'string' && options.siteCatalog
                ? options.siteCatalog
                : typeof options.siteCatalogFile === 'string' && options.siteCatalogFile
                  ? options.siteCatalogFile
                  : undefined,
          })
    this._fixedSites = Array.isArray(options.sites) ? options.sites.map((site) => ({ ...site })) : null
    this.sleep = typeof options.sleep === 'function' ? options.sleep : (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    this.now = typeof options.now === 'function' ? options.now : () => new Date()

    // 绑定公开方法，便于路由层直接传递引用而无需关心 this。
    for (const name of [
      'getMeta',
      'ping',
      'portScan',
      'siteCheck',
      'lookupIp',
      'myIp',
      'dnsLeak',
      'speedTest',
      'certCheck',
      'cryptoOp',
      'cryptoUuid',
    ]) {
      this[name] = this[name].bind(this)
    }
  }

  _nowMs() {
    let value
    try {
      value = this.now()
    } catch (_) {
      value = Date.now()
    }
    if (value instanceof Date) return value.getTime()
    if (typeof value === 'number' && Number.isFinite(value)) return value
    const parsed = new Date(value).getTime()
    return Number.isFinite(parsed) ? parsed : Date.now()
  }

  _nowIso() {
    return new Date(this._nowMs()).toISOString()
  }

  // ---- 站点目录（内置 + 自定义，每次读取动态合并） ---------------------------

  _currentSites() {
    if (this._fixedSites) return this._fixedSites.map((site) => ({ ...site }))
    try {
      const catalog = this.siteCatalog
      if (catalog && typeof catalog.getCatalog === 'function') return catalog.getCatalog().sites
      if (catalog && typeof catalog.listSites === 'function') return catalog.listSites()
    } catch (_) {
      /* fall through to built-ins */
    }
    return DEFAULT_SITES.map((site) => ({ ...site }))
  }

  _currentGroups() {
    try {
      const catalog = this.siteCatalog
      if (catalog && typeof catalog.getCatalog === 'function') return catalog.getCatalog().groups
      if (catalog && typeof catalog.listGroups === 'function') return catalog.listGroups()
    } catch (_) {
      /* fall through to built-ins */
    }
    return []
  }

  /** 当前生效的站点（含自定义站点；供 engine/调用方检查）。 */
  get sites() {
    return this._currentSites()
  }

  // ---- 元数据 --------------------------------------------------------------

  getMeta() {
    return {
      ping_types: ['icmp', 'tcp', 'http'],
      common_ports: COMMON_PORTS.map((entry) => ({ ...entry })),
      sites: this._currentSites(),
      site_groups: this._currentGroups(),
      default_speed_url: DEFAULT_SPEED_URL,
      default_ping_host: DEFAULT_PING_HOST,
    }
  }

  // ---- Ping ----------------------------------------------------------------

  async ping(options = {}) {
    const opts = isPlainObject(options) ? options : {}
    const host = validateHost(opts.host)
    const type = isBlank(opts.type) ? 'tcp' : String(opts.type).trim().toLowerCase()
    if (type !== 'icmp' && type !== 'tcp' && type !== 'http') {
      throw new ToolError(400, '不支持的 Ping 类型')
    }
    const count = parseIntegerInRange(opts.count, 4, 1, 10, '探测次数')
    const timeout = parseSeconds(opts.timeout, 5, 1, 10, '超时时间')
    const interval = parseSeconds(opts.interval, 1, 0, 2, '探测间隔')

    let port = null
    if (type === 'icmp') {
      if (!isBlank(opts.port)) port = parsePortNumber(opts.port)
    } else {
      port = parsePortNumber(opts.port, type === 'tcp' ? 80 : 443)
    }

    const started = performance.now()
    let result
    if (type === 'tcp') result = await this._pingTcp({ host, port, count, timeout, interval })
    else if (type === 'http') result = await this._pingHttp({ host, port, count, timeout, interval })
    else result = await this._pingIcmp({ host, count, timeout, interval })

    result.stats = summarizeProbes(result.probes, count)
    result.elapsed_ms = round1(performance.now() - started)
    return result
  }

  async _pingTcp({ host, port, count, timeout, interval }) {
    const probes = []
    let resolvedIp = ''
    const timeoutMs = Math.max(1, Math.round(timeout * 1000))
    for (let i = 1; i <= count; i++) {
      const probe = await tcpProbe(host, port, timeoutMs)
      probes.push({ seq: i, ...probe })
      if (!resolvedIp && probe.ip) resolvedIp = probe.ip
      if (i < count) await this.sleep(interval * 1000)
    }
    const result = { host, type: 'tcp', port, probes }
    if (resolvedIp) result.resolved_ip = resolvedIp
    return result
  }

  async _pingHttp({ host, port, count, timeout, interval }) {
    const protocol = port === 443 || port === 8443 ? 'https' : 'http'
    let resolvedIp = ''
    if (net.isIP(host)) {
      resolvedIp = host
    } else {
      try {
        const looked = await dns.promises.lookup(host, { verbatim: false })
        if (looked && looked.address) resolvedIp = looked.address
      } catch (_) {
        /* 由请求错误反映 */
      }
    }
    const probes = []
    const timeoutMs = Math.max(1, Math.round(timeout * 1000))
    for (let i = 1; i <= count; i++) {
      const probe = await httpProbe(host, port, timeoutMs, protocol)
      const full = { seq: i, ...probe }
      if (!full.ip && resolvedIp) full.ip = resolvedIp
      probes.push(full)
      if (i < count) await this.sleep(interval * 1000)
    }
    const result = { host, type: 'http', port, probes }
    if (resolvedIp) result.resolved_ip = resolvedIp
    return result
  }

  _pingIcmp({ host, count, timeout, interval }) {
    const platform = process.platform
    let bin = this.pingBin
    if (!bin) bin = platform === 'darwin' && fs.existsSync('/sbin/ping') ? '/sbin/ping' : 'ping'

    let args
    if (platform === 'win32') args = ['-n', String(count), '-w', String(timeout * 1000), host]
    else if (platform === 'darwin') {
      args = ['-c', String(count), '-i', String(Math.max(0.2, interval)), '-W', String(timeout * 1000), host]
    } else args = ['-c', String(count), '-i', String(interval), '-W', String(timeout), host]

    const overallTimeout = Math.max(1000, (count * interval + timeout + 3) * 1000)
    return new Promise((resolve, reject) => {
      let stdout = ''
      let stderr = ''
      let settled = false
      let child = null
      let timer = null
      let killTimer = null

      const finish = () => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        if (killTimer) clearTimeout(killTimer)
        const parsed = parseIcmpOutput(stdout, stderr, { count })
        const result = { host, type: 'icmp', port: null, probes: parsed.probes }
        const resolved = parsed.resolvedIp || (net.isIP(host) ? host : '')
        if (resolved) result.resolved_ip = resolved
        resolve(result)
      }

      try {
        child = spawn(bin, args, { windowsHide: true })
      } catch (err) {
        if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
          reject(new ToolError(502, '系统未提供 ping 命令'))
        } else {
          reject(new ToolError(502, `Ping 命令执行失败：${shortError(err)}`))
        }
        return
      }

      if (child.stdout) {
        child.stdout.setEncoding('utf8')
        child.stdout.on('data', (chunk) => {
          if (stdout.length < 1_000_000) stdout += chunk
        })
      }
      if (child.stderr) {
        child.stderr.setEncoding('utf8')
        child.stderr.on('data', (chunk) => {
          if (stderr.length < 200_000) stderr += chunk
        })
      }

      child.once('error', (err) => {
        if (settled) return
        if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
          settled = true
          if (timer) clearTimeout(timer)
          if (killTimer) clearTimeout(killTimer)
          reject(new ToolError(502, '系统未提供 ping 命令'))
          return
        }
        stderr += `\n${shortError(err)}`
        finish()
      })
      child.once('close', () => finish())

      timer = setTimeout(() => {
        try {
          child.kill('SIGKILL')
        } catch (_) {
          /* ignore */
        }
        killTimer = setTimeout(() => finish(), 500)
      }, overallTimeout)
    })
  }

  // ---- 端口扫描 -------------------------------------------------------------

  async portScan(options = {}) {
    const opts = isPlainObject(options) ? options : {}
    const hosts = parseHostList(opts.hosts)
    const ports = parsePortList(opts.ports)
    const timeout = parseSeconds(opts.timeout, 3, 1, 10, '超时时间')
    const concurrency = parseConcurrency(opts.concurrency)
    const started = performance.now()
    const timeoutMs = Math.max(1, Math.round(timeout * 1000))

    const addressByHost = new Map()
    await Promise.all(
      hosts.map(async (host) => {
        try {
          const looked = await dns.promises.lookup(host, { verbatim: false })
          addressByHost.set(host, looked && looked.address ? looked.address : null)
        } catch (_) {
          addressByHost.set(host, null)
        }
      }),
    )

    const rowsByHost = new Map(hosts.map((host) => [host, new Array(ports.length)]))
    const jobs = []
    for (const host of hosts) {
      const address = addressByHost.get(host)
      if (!address) {
        for (let i = 0; i < ports.length; i++) {
          rowsByHost.get(host)[i] = {
            port: ports[i],
            status: 'filtered',
            service: serviceForPort(ports[i]),
            error: '无法解析主机',
          }
        }
        continue
      }
      for (let i = 0; i < ports.length; i++) jobs.push({ host, index: i, address, port: ports[i] })
    }

    const scanOne = (address, port) =>
      new Promise((resolve) => {
        let done = false
        let socket = null
        let timer = null
        const start = performance.now()
        const finish = (status, error) => {
          if (done) return
          done = true
          if (timer) clearTimeout(timer)
          const row = { port, status, service: serviceForPort(port), time: round1(performance.now() - start) }
          if (error) row.error = error
          try {
            if (socket && !socket.destroyed) socket.destroy()
          } catch (_) {
            /* ignore */
          }
          resolve(row)
        }
        try {
          socket = net.connect({ host: address, port })
        } catch (err) {
          finish('filtered', shortError(err))
          return
        }
        timer = setTimeout(() => finish('filtered', 'ETIMEDOUT'), timeoutMs)
        socket.once('connect', () => finish('open'))
        socket.once('error', (err) => {
          const code = err && err.code
          if (code === 'ECONNREFUSED') return finish('closed')
          if (code === 'ETIMEDOUT') return finish('filtered', 'ETIMEDOUT')
          return finish('filtered', shortError(err))
        })
      })

    let nextJob = 0
    const worker = async () => {
      for (;;) {
        const current = nextJob++
        if (current >= jobs.length) break
        const job = jobs[current]
        rowsByHost.get(job.host)[job.index] = await scanOne(job.address, job.port)
      }
    }
    const workerCount = Math.min(concurrency, Math.max(1, jobs.length))
    await Promise.all(Array.from({ length: workerCount }, () => worker()))

    const hostsResult = {}
    let open = 0
    let closed = 0
    let filtered = 0
    for (const host of hosts) {
      const rows = rowsByHost.get(host)
      hostsResult[host] = rows
      for (const row of rows) {
        if (row.status === 'open') open += 1
        else if (row.status === 'closed') closed += 1
        else filtered += 1
      }
    }

    return {
      hosts: hostsResult,
      stats: { scanned: hosts.length * ports.length, open, closed, filtered },
      host_count: hosts.length,
      port_count: ports.length,
      elapsed_ms: round1(performance.now() - started),
    }
  }

  // ---- 站点连通性 -----------------------------------------------------------

  async siteCheck(options = {}) {
    const opts = isPlainObject(options) ? options : {}
    const checkType = isBlank(opts.checkType) ? 'tcp' : String(opts.checkType).trim().toLowerCase()
    if (checkType !== 'tcp' && checkType !== 'icmp') throw new ToolError(400, '不支持的站点检测类型')
    const timeout = parseSeconds(opts.timeout, 3, 1, 10, '超时时间')

    let sites = this._currentSites()
    if (opts.siteId !== undefined && opts.siteId !== null && opts.siteId !== '') {
      const siteId = String(opts.siteId).trim()
      const site = sites.find((candidate) => candidate && candidate.id === siteId)
      if (!site) throw new ToolError(400, `站点不存在：${siteId}`)
      sites = [site]
    }

    const results = new Array(sites.length)
    const timeoutMs = Math.max(1, Math.round(timeout * 1000))
    const runOne = async (site, index) => {
      const siteId = site.id
      if (checkType === 'tcp') {
        const portValue = Number(site.port)
        const port = Number.isInteger(portValue) && portValue >= 1 && portValue <= 65535 ? portValue : 443
        const domain = str(site.domain)
        const probe = await tcpProbe(domain, port, timeoutMs)
        if (probe.status === 'success') results[index] = { site_id: siteId, status: 'success', latency: round1(probe.time) }
        else if (probe.status === 'timeout') results[index] = { site_id: siteId, status: 'timeout', latency: -1 }
        else {
          results[index] = {
            site_id: siteId,
            status: 'error',
            latency: -1,
            error: probe.error || '连接失败',
          }
        }
        return
      }

      // ICMP 复用 ping 逻辑（count=1），单站失败不让整批抛错。
      try {
        const pingResult = await this.ping({ host: str(site.domain), type: 'icmp', count: 1, timeout, interval: 0 })
        const probe = pingResult.probes[0]
        if (probe && probe.status === 'success' && typeof probe.time === 'number') {
          results[index] = { site_id: siteId, status: 'success', latency: round1(probe.time) }
        } else if (probe && probe.status === 'timeout') {
          results[index] = { site_id: siteId, status: 'timeout', latency: -1 }
        } else {
          results[index] = {
            site_id: siteId,
            status: 'error',
            latency: -1,
            error: (probe && probe.error) || 'ICMP 检测失败',
          }
        }
      } catch (err) {
        results[index] = {
          site_id: siteId,
          status: 'error',
          latency: -1,
          error: shortError(err),
        }
      }
    }

    let nextIndex = 0
    const worker = async () => {
      for (;;) {
        const current = nextIndex++
        if (current >= sites.length) break
        await runOne(sites[current], current)
      }
    }
    await Promise.all(Array.from({ length: Math.min(10, Math.max(1, sites.length)) }, () => worker()))

    return { check_type: checkType, results, checked_at: this._nowIso() }
  }

  // ---- IP 归属地 ------------------------------------------------------------

  async _requestJson(url, requestOptions = {}, timeoutMs, label) {
    if (typeof this.fetchImpl !== 'function') throw new ToolError(502, `${label}：当前环境不支持 fetch`)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const method = str(requestOptions.method || 'GET').toUpperCase()
    const headers = {
      Accept: 'application/json',
      'User-Agent': 'PBox-NetworkTools/1.0',
      ...(isPlainObject(requestOptions.headers) ? requestOptions.headers : {}),
    }
    try {
      let res
      try {
        const fetchOptions = {
          method,
          signal: controller.signal,
          headers,
        }
        if (requestOptions.body !== undefined) fetchOptions.body = requestOptions.body
        res = await this.fetchImpl(url, fetchOptions)
      } catch (err) {
        const aborted = controller.signal.aborted || (err && (err.name === 'AbortError' || err.code === 'ABORT_ERR'))
        throw new ToolError(502, `${label}：${aborted ? '请求超时' : shortError(err)}`)
      }
      if (!res || typeof res !== 'object') throw new ToolError(502, `${label}：响应无效`)
      const status = Number(res.status)
      const ok =
        typeof res.ok === 'boolean' ? res.ok : Number.isFinite(status) && status > 0 ? status >= 200 && status < 300 : true
      let data = null
      let readFailed = false
      try {
        if (typeof res.json === 'function') data = await res.json()
        else if (typeof res.text === 'function') {
          const text = await res.text()
          data = text ? JSON.parse(text) : null
        } else readFailed = true
      } catch (_) {
        readFailed = true
      }
      if (!ok) {
        const why = (isPlainObject(data) && (data.message || data.error || data.msg)) || `HTTP ${status || '错误'}`
        throw new ToolError(502, `${label}：${str(why)}`)
      }
      if (readFailed) {
        if (controller.signal.aborted) throw new ToolError(502, `${label}：请求超时`)
        throw new ToolError(502, `${label}：返回数据格式错误`)
      }
      return data
    } finally {
      clearTimeout(timer)
    }
  }

  async _fetchJson(url, timeoutMs, label) {
    return this._requestJson(url, {}, timeoutMs, label)
  }

  async lookupIp(rawIp = '', lang = 'zh-CN') {
    if (rawIp !== undefined && rawIp !== null && typeof rawIp !== 'string') {
      throw new ToolError(400, '请输入有效的 IP 地址')
    }
    const rawTrimmed = typeof rawIp === 'string' ? rawIp.trim() : ''
    let ip = rawTrimmed
    if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1).trim()
    if (rawTrimmed && net.isIP(ip) === 0) throw new ToolError(400, '请输入有效的 IP 地址')

    const base = str(this.geoBase || 'https://ipwho.is').replace(/\/+$/, '')
    const language = geoLanguage(lang)
    const url = ip ? `${base}/${encodeURIComponent(ip)}?lang=${language}` : `${base}/?lang=${language}`
    const data = await this._fetchJson(url, 10000, 'IP 查询失败')
    if (!isPlainObject(data)) throw new ToolError(502, 'IP 查询失败：返回数据无效')
    if (data.success === false) throw new ToolError(502, `IP 查询失败：${str(data.message || data.error) || '查询未成功'}`)

    const country = str(data.country)
    const province = str(data.region)
    const city = str(data.city)
    const connection = isPlainObject(data.connection) ? data.connection : {}
    const isp = str(connection.isp || connection.org || data.isp)
    return {
      ip: str(data.ip) || ip,
      country,
      province,
      city,
      district: str(data.district),
      isp,
      location: asLocationParts(country, province, city),
      is_china_ip: str(data.country_code || data.countryCode).toUpperCase() === 'CN' || country === '中国' || country === 'China',
    }
  }

  _lookupViaProxy(proxyPort, lang = 'zh-CN') {
    return new Promise((resolve, reject) => {
      let done = false
      let req = null
      let timer = null
      const finish = (err, data) => {
        if (done) return
        done = true
        if (timer) clearTimeout(timer)
        try {
          if (req && !req.destroyed) req.destroy()
        } catch (_) {
          /* ignore */
        }
        if (err) reject(err)
        else resolve(data)
      }
      try {
        req = http.request(
          {
            host: '127.0.0.1',
            port: proxyPort,
            method: 'GET',
            path: buildProxyRequestTarget(lang),
            headers: { Host: 'ip-api.com', Connection: 'close' },
            agent: false,
          },
          (res) => {
            const chunks = []
            let size = 0
            res.on('data', (chunk) => {
              size += chunk.length
              if (size > 1_000_000) return finish(new Error('响应数据过大'))
              chunks.push(chunk)
            })
            res.on('end', () => {
              if (res.statusCode !== 200) return finish(new Error(`HTTP ${res.statusCode}`))
              let data
              try {
                data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
              } catch (_) {
                return finish(new Error('响应数据格式错误'))
              }
              finish(null, data)
            })
            res.on('error', (err) => finish(err))
          },
        )
      } catch (err) {
        finish(err)
        return
      }
      timer = setTimeout(() => finish(new Error('请求超时')), 10000)
      req.on('error', (err) => finish(err))
      req.end()
    })
  }

  async myIp(options = {}) {
    const opts = isPlainObject(options) ? options : {}
    const proxyPort = parseProxyPort(opts.proxyPort)
    const language = geoLanguage(opts.lang)
    if (proxyPort) {
      try {
        const data = await this._lookupViaProxy(proxyPort, language)
        if (isPlainObject(data) && data.status === 'success') {
          const country = str(data.country)
          const province = str(data.regionName)
          const city = str(data.city)
          return {
            ip: str(data.query),
            country,
            province,
            city,
            district: str(data.district),
            isp: str(data.isp),
            location: asLocationParts(country, province, city),
            is_china_ip: str(data.countryCode).toUpperCase() === 'CN' || country === '中国' || country === 'China',
            via_proxy: true,
          }
        }
      } catch (_) {
        /* 代理路径失败，回退直连 */
      }
    }
    if(opts.requireProxy) throw new ToolError(502,'代理出口查询失败，已阻止自动直连')
    const direct = await this.lookupIp('', language)
    return { ...direct, via_proxy: false }
  }

  // ---- DNS 泄漏检测 ---------------------------------------------------------

  async dnsLeak(options = {}) {
    const opts = isPlainObject(options) ? options : {}
    if (typeof opts.queryDns !== 'function') throw new ToolError(400, '缺少 DNS 查询函数 queryDns')

    const proxyPort = parseProxyPort(opts.proxyPort)
    const signal = opts.signal || new AbortController().signal
    const base = new URL(this.leakBase).origin
    const get = (url, timeout) => readLeakEndpoint(url, proxyPort, signal, timeout)
    const fail = message => { throw new ToolError(502, 'DNS 泄漏检测失败：' + message) }
    signal.throwIfAborted()
    const runId = await get(base + '/id', 8000)
    if (!/^[a-zA-Z0-9]{8,48}$/.test(runId)) fail('bash.ws 未返回有效的测试 ID')

    // bash.ws CLI protocol v1.5.0. IPv4-only and IPv6-only nodes are valid.
    // The result endpoint also reports the requester when registration is unavailable.
    await Promise.allSettled(['ipv4', 'ipv6'].map(family => {
      const host = base === 'https://bash.ws' ? 'https://' + family + '.bash.ws' : base
      return get(host + '/myip/test/' + runId, 4500)
    }))
    signal.throwIfAborted()
    const queries = await Promise.allSettled(Array.from({ length: 8 }, async (_, index) =>
      opts.queryDns(`${index + 1}.${runId}.bash.ws`)))
    signal.throwIfAborted()
    const successful = queries.filter(q => q.status === 'fulfilled' && isPlainObject(q.value)).map(q => q.value)
    if (!successful.length) fail('核心 DNS 查询全部失败，请检查上游解析器和节点连接')
    const matchedRule = successful.map(info => info.matchedRule).filter(Boolean).at(-1)
    const dnsServer = successful.map(info => info.dnsServer).filter(Boolean).at(-1)
    const dnsServerType = successful.map(info => info.dnsServerType).filter(Boolean).at(-1)
    const viaProxy = successful.every(info => /^dns-proxy(?:-\d+)?$/.test(info.dnsServer))
    const viaDirect = successful.some(info => info.direct || /^dns-direct(?:-\d+)?$/.test(info.dnsServer))

    let clientIp = ''
    let serviceConclusion = ''
    const servers = []
    for (let attempt = 0; attempt < 2; attempt++) {
      const wait = attempt ? 1000 : 2000
      if (opts.signal) {
        await require('node:timers/promises').setTimeout(wait, undefined, { signal }).catch(err => {
          signal.throwIfAborted()
          throw err
        })
      } else await this.sleep(wait)
      signal.throwIfAborted()
      const body = await get(`${base}/dnsleak/test/${runId}?json=2`, 6500)
      let data
      try { data = JSON.parse(body) } catch { fail('bash.ws 返回数据格式无效') }
      if (data?.error) fail(str(data.error).slice(0, 180))
      const entries = Array.isArray(data) ? data : data?.dns
      if (!Array.isArray(entries)) fail('bash.ws 返回数据格式无效')
      const errorEntry = entries.find(entry => entry?.type === 'error')
      if (errorEntry) {
        if (!attempt && /no dns servers found/i.test(errorEntry.text)) continue
        fail(str(errorEntry.text || 'bash.ws 未返回解析服务器').slice(0, 180))
      }
      if (net.isIP(data.ip)) clientIp = data.ip
      for (const entry of entries) {
        if (!isPlainObject(entry)) continue
        const type = str(entry.type).trim().toLowerCase()
        if (type === 'conclusion') {
          serviceConclusion = str(entry.text || entry.ip || entry.message).trim()
          continue
        }
        const ip = str(entry.ip).trim()
        if (!net.isIP(ip)) continue
        if (type === 'ip') {
          if (!clientIp) clientIp = ip
          continue
        }
        // Only explicitly typed resolver rows (or entries in a legacy dns array)
        // count. An untyped IP in the top-level array may be the HTTP client.
        if (type !== 'dns' && (type || Array.isArray(data))) continue
        if (servers.some(server => server.ip === ip)) continue
        const country = str(entry.country_name || entry.country || '').trim()
        const ispParts = [entry.isp, entry.asn_name, entry.asn, entry.org].filter(Boolean).map(str)
        servers.push({ ip, country, isp: ispParts[0] || '', is_china: isChinaText(country, ispParts.join(' ')) })
      }
      if (servers.length) break
    }
    signal.throwIfAborted()
    if (!servers.length) fail('bash.ws 未返回有效的 DNS 服务器记录，请稍后重试')
    if (!clientIp) fail('bash.ws 未返回有效的客户端出口 IP')
    const chinaServers = servers.filter(server => server.is_china)
    // A resolver's address or location alone cannot establish the route.
    const incomplete = successful.length !== queries.length || !viaProxy || servers.some(server => !server.country)
    const serviceWarning = /may be leaking|dns leak detected/i.test(serviceConclusion)
    const leaked = viaDirect ? true : incomplete || chinaServers.length || serviceWarning ? null : false
    const conclusion = viaDirect ? '核心使用了直连 DNS，可能存在泄漏'
      : incomplete ? '核心查询或解析器信息不完整'
      : viaProxy && leaked === null ? '核心使用了代理 DNS，解析器归属仍需核实'
      : '核心使用了代理 DNS，本次未发现直连迹象'
    const details = '解析器的 IP 和位置仅供参考，不能单独证明是否泄漏。'

    const result = {
      run_id: runId,
      // test_id 保留为 run_id 的别名，兼容旧 UI 字段读取。
      test_id: runId,
      client_ip: clientIp,
      servers,
      leaked,
      conclusion,
      details,
    }
    if (serviceConclusion) result.service_conclusion = serviceConclusion
    if (matchedRule) result.matched_rule = matchedRule
    if (dnsServer) result.dns_server = dnsServer
    if (dnsServerType) result.dns_server_type = dnsServerType
    result.tested_at = this._nowIso()
    return result
  }

  // ---- 下载测速（直连） -----------------------------------------------------

  async speedTest(options = {}) {
    const opts = isPlainObject(options) ? options : {}
    const mode = isBlank(opts.mode) ? 'direct' : String(opts.mode).trim().toLowerCase()
    if (mode !== 'direct') throw new ToolError(400, '仅支持直连测速模式')

    let rawUrl = opts.url
    if (isBlank(rawUrl)) rawUrl = DEFAULT_SPEED_URL
    if (typeof rawUrl !== 'string' || rawUrl.trim().length > 1000) {
      throw new ToolError(400, '测速地址仅支持 http/https')
    }
    const trimmed = rawUrl.trim()
    let parsed
    try {
      parsed = new URL(trimmed)
    } catch (_) {
      throw new ToolError(400, '测速地址仅支持 http/https')
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new ToolError(400, '测速地址仅支持 http/https')
    }

    let info
    try {
      info = await downloadFile(trimmed, 20000, MAX_DOWNLOAD_BYTES)
    } catch (err) {
      throw new ToolError(502, `下载测速失败：${shortError(err)}`)
    }
    const durationMs = Math.max(1, round1(info.durationMs))
    const mbps = round2((info.bytes * 8) / 1e6 / (durationMs / 1000))
    if (!Number.isFinite(mbps)) throw new ToolError(502, '下载测速失败：无效的测速结果')
    return {
      mode: 'direct',
      download_mbps: mbps,
      download_bytes: info.bytes,
      duration_ms: durationMs,
      ttfb_ms: round1(info.ttfbMs),
      url: info.finalUrl,
      tested_at: this._nowIso(),
    }
  }

  // ---- 证书检测 -------------------------------------------------------------

  async certCheck(options = {}) {
    const opts = isPlainObject(options) ? options : {}
    const rawHost = opts.host
    if (typeof rawHost !== 'string' || !rawHost.trim()) throw new ToolError(400, HOST_ERROR)
    let host = rawHost.trim()
    let port = parsePortNumber(opts.port, 443)

    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(host)) {
      let url
      try {
        url = new URL(host)
      } catch (_) {
        throw new ToolError(400, HOST_ERROR)
      }
      if (!url.hostname) throw new ToolError(400, HOST_ERROR)
      host = url.hostname
      if (url.port) {
        const parsedPort = Number(url.port)
        if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
          throw new ToolError(400, '端口必须是 1-65535 之间的整数')
        }
        port = parsedPort
      }
    }
    host = validateHost(host)

    const timeoutMs = 8000
    return new Promise((resolve, reject) => {
      let settled = false
      let socket = null
      const finishError = (reason) => {
        if (settled) return
        settled = true
        try {
          if (socket) socket.destroy()
        } catch (_) {
          /* ignore */
        }
        reject(new ToolError(502, `证书检测失败：${reason}`))
      }

      const onSecure = () => {
        if (settled) return
        try {
          const cert = socket.getPeerCertificate(true)
          if (!cert || !cert.valid_to) throw new Error('未获取到服务器证书')
          const validToRaw = str(cert.valid_to)
          const validToMs = new Date(validToRaw).getTime()
          const daysRemaining = Number.isFinite(validToMs)
            ? Math.floor((validToMs - this._nowMs()) / 86400000)
            : 0
          const san =
            cert.subjectaltname !== undefined && cert.subjectaltname !== null
              ? String(cert.subjectaltname)
                  .split(', ')
                  .map((item) => item.trim())
                  .filter(Boolean)
              : []
          const cipher = socket.getCipher() || {}
          const result = {
            host,
            port,
            subject: pickCertificateName(cert.subject),
            issuer: pickCertificateName(cert.issuer),
            valid_from: toIsoOrRaw(cert.valid_from),
            valid_to: toIsoOrRaw(validToRaw),
            days_remaining: daysRemaining,
            serial: str(cert.serialNumber),
            san,
            protocol: str(socket.getProtocol()),
            cipher: str(cipher.name || cipher.standardName),
            authorized: !!socket.authorized,
          }
          settled = true
          try {
            socket.destroy()
          } catch (_) {
            /* ignore */
          }
          resolve(result)
        } catch (err) {
          finishError(shortError(err))
        }
      }

      try {
        socket = tls.connect(
          {
            host,
            port,
            servername: net.isIP(host) ? undefined : host,
            rejectUnauthorized: false,
            timeout: timeoutMs,
          },
          onSecure,
        )
      } catch (err) {
        finishError(shortError(err))
        return
      }
      socket.once('timeout', () => finishError('连接超时'))
      socket.once('error', (err) => finishError(shortError(err)))
    })
  }

  // ---- 编解码 / 哈希 / AES / JWT / UUID -------------------------------------

  cryptoOp(action, payload) {
    const act = typeof action === 'string' ? action.trim().toLowerCase() : ''
    const data = payload === undefined || payload === null ? {} : payload
    if (!isPlainObject(data)) throw new ToolError(400, '参数格式错误')

    switch (act) {
      case 'base64/encode': {
        const text = data.text
        if (typeof text !== 'string' || text.length === 0) throw new ToolError(400, '请输入要编码的文本')
        return { success: true, result: Buffer.from(text, 'utf8').toString('base64') }
      }
      case 'base64/decode': {
        const cleaned = parseCryptoBase64(data.encoded)
        if (cleaned === null) throw new ToolError(400, 'Base64 解码失败：无效的编码')
        return { success: true, result: Buffer.from(cleaned, 'base64').toString('utf8') }
      }
      case 'url/encode': {
        const text = data.text
        if (typeof text !== 'string') throw new ToolError(400, '请输入要编码的文本')
        try {
          return { success: true, result: encodeURIComponent(text) }
        } catch (err) {
          throw new ToolError(400, `URL 编码失败：${shortError(err)}`)
        }
      }
      case 'url/decode': {
        const encoded = data.encoded
        if (typeof encoded !== 'string') throw new ToolError(400, 'URL 解码失败：无效的编码')
        try {
          return { success: true, result: decodeURIComponent(encoded) }
        } catch (err) {
          throw new ToolError(400, `URL 解码失败：${shortError(err)}`)
        }
      }
      case 'hash/md5': {
        const text = data.text
        if (typeof text !== 'string' || text.length === 0) throw new ToolError(400, '请输入要处理的文本')
        return { success: true, result: crypto.createHash('md5').update(text, 'utf8').digest('hex') }
      }
      case 'hash/sha256': {
        const text = data.text
        if (typeof text !== 'string' || text.length === 0) throw new ToolError(400, '请输入要处理的文本')
        return { success: true, result: crypto.createHash('sha256').update(text, 'utf8').digest('hex') }
      }
      case 'aes/encrypt': {
        const text = data.text
        const key = data.key
        if (typeof text !== 'string') throw new ToolError(400, '请输入要加密的文本')
        if (typeof key !== 'string' || key.length === 0) throw new ToolError(400, '请输入加密密钥')
        const keyBuffer = crypto.createHash('sha256').update(key, 'utf8').digest()
        const nonce = crypto.randomBytes(12)
        const cipher = crypto.createCipheriv('aes-256-gcm', keyBuffer, nonce)
        const ciphertext = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
        const tag = cipher.getAuthTag()
        return { success: true, result: Buffer.concat([nonce, ciphertext, tag]).toString('base64') }
      }
      case 'aes/decrypt': {
        const encrypted = data.encrypted
        const key = data.key
        if (typeof key !== 'string' || key.length === 0) throw new ToolError(400, 'AES 解密失败：密钥不能为空')
        const cleaned = parseCryptoBase64(encrypted)
        if (cleaned === null) throw new ToolError(400, 'AES 解密失败：无效的编码')
        const payloadBuffer = Buffer.from(cleaned, 'base64')
        if (payloadBuffer.length < 28) throw new ToolError(400, 'AES 解密失败：密文长度不足')
        const nonce = payloadBuffer.subarray(0, 12)
        const tag = payloadBuffer.subarray(payloadBuffer.length - 16)
        const ciphertext = payloadBuffer.subarray(12, payloadBuffer.length - 16)
        try {
          const keyBuffer = crypto.createHash('sha256').update(key, 'utf8').digest()
          const decipher = crypto.createDecipheriv('aes-256-gcm', keyBuffer, nonce)
          decipher.setAuthTag(tag)
          const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()])
          return { success: true, result: plaintext.toString('utf8') }
        } catch (_) {
          throw new ToolError(400, 'AES 解密失败：密钥错误或密文已损坏')
        }
      }
      case 'jwt/encode': {
        const payload = data.payload
        const secret = data.secret
        if (!isPlainObject(payload)) throw new ToolError(400, 'JWT 载荷必须是对象')
        if (typeof secret !== 'string' || secret.length === 0) throw new ToolError(400, '请输入 JWT 密钥')
        let expiresIn = 0
        if (!isBlank(data.expires_in)) {
          const raw = data.expires_in
          const numeric = typeof raw === 'number' || typeof raw === 'string'
          const n = numeric ? numberValue(raw) : NaN
          if (!Number.isInteger(n) || n < 0 || n > 31536000) {
            throw new ToolError(400, '过期时间必须是 0-31536000 之间的整数')
          }
          expiresIn = n
        }
        const iat = Math.floor(this._nowMs() / 1000)
        const claims = { ...payload, iat }
        if (expiresIn > 0) claims.exp = iat + expiresIn
        try {
          const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
          const body = base64UrlEncode(JSON.stringify(claims))
          const signature = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url')
          return { success: true, result: `${header}.${body}.${signature}` }
        } catch (err) {
          throw new ToolError(400, `JWT 编码失败：${shortError(err)}`)
        }
      }
      case 'jwt/decode': {
        const rawToken = data.token
        if (typeof rawToken !== 'string' || rawToken.trim() === '') throw new ToolError(400, '请输入 JWT Token')
        const token = rawToken.trim()
        const parts = token.split('.')
        if (parts.length !== 3 || parts.some((part) => !part)) throw new ToolError(400, 'JWT 格式无效')
        const [headerPart, payloadPart, signaturePart] = parts
        let header
        let jwtPayload
        try {
          if (!/^[A-Za-z0-9_-]+$/.test(headerPart) || !/^[A-Za-z0-9_-]+$/.test(payloadPart)) {
            throw new Error('非法字符')
          }
          header = JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8'))
          jwtPayload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'))
        } catch (_) {
          throw new ToolError(400, 'JWT 解析失败：Token 编码或 JSON 无效')
        }
        if (!isPlainObject(header) || header.alg !== 'HS256') throw new ToolError(400, '仅支持 HS256 JWT')
        if (!isPlainObject(jwtPayload)) throw new ToolError(400, 'JWT 解析失败：载荷必须是对象')

        const secret = data.secret
        if (secret !== undefined && secret !== null && secret !== '') {
          if (typeof secret !== 'string') throw new ToolError(400, 'JWT 密钥必须是字符串')
          let expected
          let actual
          try {
            expected = crypto.createHmac('sha256', secret).update(`${headerPart}.${payloadPart}`).digest()
            if (!/^[A-Za-z0-9_-]+$/.test(signaturePart)) throw new Error('签名格式无效')
            actual = Buffer.from(signaturePart, 'base64url')
          } catch (_) {
            throw new ToolError(400, 'JWT 签名验证失败')
          }
          if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
            throw new ToolError(400, 'JWT 签名验证失败')
          }
        }

        const expRaw = jwtPayload.exp
        const expNum =
          typeof expRaw === 'number'
            ? expRaw
            : typeof expRaw === 'string' && expRaw.trim() !== ''
              ? Number(expRaw)
              : NaN
        if (Number.isFinite(expNum) && expNum * 1000 < this._nowMs()) throw new ToolError(400, 'JWT 已过期')
        return { success: true, data: jwtPayload }
      }
      default:
        throw new ToolError(400, `不支持的加密操作：${act || str(action) || '未知'}`)
    }
  }

  cryptoUuid(count = 1) {
    const parsed = numberValue(count)
    let total = 1
    if (Number.isInteger(parsed) && parsed >= 1) total = Math.min(20, parsed)
    else if (Number.isInteger(parsed) && parsed < 1) total = 1
    const data = Array.from({ length: total }, () => crypto.randomUUID())
    return { success: true, result: data.join('\n'), data }
  }
}

module.exports = { NetworkTools, ToolError }
