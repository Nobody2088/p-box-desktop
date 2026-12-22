'use strict'

/**
 * PBox 桌面端网络测速引擎（多源：Cloudflare / Ookla / Netflix Fast.com）
 *
 * 纯 Node 内置模块实现（无第三方依赖，兼容 Node 20 与 Electron 主进程）：
 * - 自实现 HTTP/1.1 客户端（直连 / 本地 HTTP 混合代理绝对形式 / CONNECT 隧道 + TLS）
 * - 自实现 RFC6455 WebSocket 客户端（握手、掩码帧、分片、ping/pong/close）
 * - 多线程下载 / 上传、延迟 / 抖动采样、实时进度、停止 / 取消、历史持久化
 *
 * 所有面向用户的校验 / 上游错误均为 SpeedTestError（status + 中文 message）。
 */

const crypto = require('node:crypto')
const fs = require('node:fs')
const net = require('node:net')
const path = require('node:path')
const tls = require('node:tls')
const zlib = require('node:zlib')
const { performance } = require('node:perf_hooks')

const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

const DEFAULT_CLOUDFLARE_BASE = 'https://speed.cloudflare.com'
const DEFAULT_OOKLA_API_URL =
  'https://www.speedtest.net/api/js/servers?engine=js&https_functional=true&limit=10'
const DEFAULT_FASTCOM_BASE = 'https://fast.com'
const DEFAULT_FASTCOM_API_BASE = 'https://api.fast.com/netflix/speedtest/v2'
const DEFAULT_FASTCOM_TOKEN = 'YXNkZmFzZGxmbnNkYWZoYXNkZmhrYWxm'

const THREAD_OPTIONS = [10, 50, 100, 200]
const DURATION_OPTIONS = [5, 10, 15]
const DEFAULT_DURATION = 10
const MAX_DURATION_SEC = 15
const MAX_HISTORY = 20
const MIN_THREADS = 1
const MAX_THREADS = 200

const TICK_MS = 250
const MAX_SAMPLES = 240
const CLOUDFLARE_PING_COUNT = 3
const CLOUDFLARE_DOWNLOAD_BYTES = 50000000
const UPLOAD_REQUEST_BYTES = 16 * 1024 * 1024
const UPLOAD_CHUNK_BYTES = 64 * 1024
const OOKLA_PING_COUNT = 20
const OOKLA_CONNECTIONS = 4
const OOKLA_DOWNLOAD_PACKET = 1000000
const OOKLA_UPLOAD_PACKET = 500000
const OOKLA_SERVER_CACHE_TTL_MS = 3 * 60 * 1000
const OOKLA_MAX_SERVERS = 10
const OOKLA_PING_TIMEOUT_MS = 5000
const FASTCOM_PING_COUNT = 3
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

// 各阶段整体进度区间：ping 0–5，download 5–52.5，upload 52.5–100。
const PING_OVERALL_END = 5
const DOWNLOAD_OVERALL_START = 5
const DOWNLOAD_OVERALL_END = 52.5
const UPLOAD_OVERALL_START = 52.5

const SOURCES = [
  {
    id: 'cloudflare',
    name: 'Cloudflare',
    description: 'Cloudflare 全球 CDN 节点，多线程下载与上传测速，稳定通用，推荐日常使用。',
    supports_upload: true,
    supports_threads: true,
    supports_server_select: false,
    direct_supported: true,
    recommended_threads: 50,
  },
  {
    id: 'ookla',
    name: 'Ookla Speedtest',
    description: 'Ookla Speedtest 官方节点，4 连接 WebSocket 测速，支持选择测速服务器，贴近真实宽带体验。',
    supports_upload: true,
    supports_threads: false,
    supports_server_select: true,
    direct_supported: true,
    recommended_threads: 4,
  },
  {
    id: 'fastcom',
    name: 'Netflix Fast.com',
    description: 'Netflix Fast.com 测速（仅代理模式），多线程下载并复用 Cloudflare 上传，适合检测流媒体线路质量。',
    supports_upload: true,
    supports_threads: true,
    supports_server_select: false,
    direct_supported: false,
    recommended_threads: 100,
  },
]

// ---------------------------------------------------------------------------
// 错误与基础工具
// ---------------------------------------------------------------------------

class SpeedTestError extends Error {
  constructor(status, message) {
    super(message)
    this.name = 'SpeedTestError'
    this.status = Number.isFinite(Number(status)) ? Number(status) : 500
  }
}

function abortError() {
  const err = new Error('测速已中止')
  err.code = 'ABORTED'
  return err
}

function isAbortError(err) {
  return !!(err && (err.code === 'ABORTED' || err.name === 'AbortError'))
}

function monoNow() {
  return performance.now()
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function round1(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  return Number(n.toFixed(1))
}

function round2(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  return Number(n.toFixed(2))
}

function cloneJson(value) {
  if (value === undefined) return undefined
  return JSON.parse(JSON.stringify(value))
}

function avg(values) {
  if (!values.length) return 0
  let sum = 0
  for (const v of values) sum += v
  return sum / values.length
}

function randomHex(bytes = 3) {
  return crypto.randomBytes(bytes).toString('hex')
}

function makeId(prefix = 'st') {
  return `${prefix}_${Date.now()}_${randomHex(3)}`
}

function formatSeconds(sec) {
  return Number.isInteger(sec) ? String(sec) : String(round2(sec))
}

function cleanHostname(hostname) {
  return String(hostname || '').replace(/^\[|\]$/g, '')
}

function isLoopbackHost(hostname) {
  const h = cleanHostname(hostname).toLowerCase()
  return h === 'localhost' || h === '::1' || h === '127.0.0.1' || /^127\./.test(h)
}

/**
 * host[:port] → { hostname, port }；IPv6 可写成 [::1]:8080。
 */
function splitHostPort(host, defaultPort = 443) {
  const text = String(host || '').trim()
  if (!text) return { hostname: '', port: defaultPort }
  if (text.startsWith('[')) {
    const end = text.indexOf(']')
    if (end > 0) {
      const hostname = text.slice(1, end)
      const rest = text.slice(end + 1)
      if (rest.startsWith(':') && /^\d+$/.test(rest.slice(1))) {
        const p = Number(rest.slice(1))
        if (p > 0 && p <= 65535) return { hostname, port: p }
      }
      return { hostname, port: defaultPort }
    }
  }
  const first = text.indexOf(':')
  const last = text.lastIndexOf(':')
  if (first > 0 && first === last) {
    const portText = text.slice(last + 1)
    if (/^\d+$/.test(portText)) {
      const p = Number(portText)
      if (p > 0 && p <= 65535) return { hostname: text.slice(0, last), port: p }
    }
  }
  return { hostname: text, port: defaultPort }
}

function describeNetError(err) {
  if (!err) return '未知错误'
  if (isAbortError(err)) return '已中止'
  const code = String(err.code || '')
  const map = {
    ECONNREFUSED: '连接被拒绝',
    ECONNRESET: '连接被重置',
    ETIMEDOUT: '连接超时',
    EHOSTUNREACH: '主机不可达',
    ENETUNREACH: '网络不可达',
    ENOTFOUND: '域名解析失败',
    EAI_AGAIN: '域名解析超时',
    EPIPE: '连接已断开',
    EPROTO: 'TLS 协议错误',
    ERR_TLS_CERT_ALTNAME_INVALID: 'TLS 证书校验失败',
    DEPTH_ZERO_SELF_SIGNED_CERT: 'TLS 自签名证书校验失败',
    SELF_SIGNED_CERT_IN_CHAIN: 'TLS 证书链校验失败',
    UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'TLS 证书校验失败',
    ERR_SSL_WRONG_VERSION_NUMBER: 'TLS 协议版本不匹配',
    HPE_INVALID_CONSTANT: 'HTTP 响应格式异常',
  }
  const base = map[code]
  if (base) return `${base}（${code}）`
  let msg = err.message ? String(err.message) : String(err)
  msg = msg.replace(/^Error:\s*/, '').trim()
  if (msg.length > 180) msg = `${msg.slice(0, 180)}…`
  return msg || '网络请求失败'
}

function normalizeErrorForJob(err) {
  if (err instanceof SpeedTestError) return err
  const message = isAbortError(err) ? '测速已中止' : describeNetError(err)
  return new Error(/[\u4e00-\u9fa5]/.test(message) ? message : `测速失败：${message}`)
}

// ---------------------------------------------------------------------------
// 异步 / 定时辅助
// ---------------------------------------------------------------------------

function trackSocket(job, socket) {
  if (!job) return
  job._sockets.add(socket)
  socket.once('close', () => {
    job._sockets.delete(socket)
  })
}

/**
 * job 中止时可被打断的 sleep；正常睡满返回 true，被中止 / 阶段结束返回 false。
 */
function abortableSleep(job, ms) {
  return new Promise((resolve) => {
    if (!job || job._abort || job._phaseOver) {
      resolve(false)
      return
    }
    let done = false
    let timer = null
    let offAbort = null
    const notify = () => finish(false)
    const finish = (ok) => {
      if (done) return
      done = true
      if (timer) clearTimeout(timer)
      if (offAbort) {
        offAbort()
        offAbort = null
      }
      if (job._phaseWaiters) job._phaseWaiters.delete(notify)
      resolve(ok)
    }
    if (job._phaseWaiters) job._phaseWaiters.add(notify)
    if (job._onAbort) offAbort = job._onAbort(() => finish(false))
    timer = setTimeout(() => finish(true), Math.max(0, ms))
    timer.unref?.()
  })
}

function sleep(ms) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms)
    t.unref?.()
  })
}

function waitAny(promises) {
  return new Promise((resolve) => {
    let left = promises.length
    if (!left) {
      resolve()
      return
    }
    for (const p of promises) {
      Promise.resolve(p).then(
        () => {
          if (--left === 0) resolve()
        },
        () => {
          if (--left === 0) resolve()
        },
      )
    }
  })
}

async function mapWithConcurrency(items, limit, fn) {
  const list = Array.isArray(items) ? items : []
  const results = new Array(list.length)
  let next = 0
  const count = Math.min(Math.max(1, Number(limit) || 1), Math.max(1, list.length))
  const runners = Array.from({ length: count }, async () => {
    for (;;) {
      const index = next++
      if (index >= list.length) return
      results[index] = await fn(list[index], index)
    }
  })
  await Promise.all(runners)
  return results
}

// ---------------------------------------------------------------------------
// 原始 HTTP/1.1 客户端（支持直连 / 本地 HTTP 混合代理 / CONNECT 隧道 + TLS）
// ---------------------------------------------------------------------------

/**
 * 建立一个到目标的 TCP/TLS 连接。
 * - direct：直连目标；
 * - proxy + http：连接本地 HTTP 代理，调用方使用绝对形式请求行；
 * - proxy + (https 或 opts.tunnel)：先向代理发 CONNECT，再按需 TLS。
 */
function openSocket(url, opts = {}) {
  const job = opts.job || null
  const mode = opts.mode === 'proxy' ? 'proxy' : 'direct'
  const proxyPort = Number(opts.proxyPort) || 0
  const isTls = url.protocol === 'https:' || url.protocol === 'wss:'
  const host = cleanHostname(url.hostname)
  const port = Number(url.port) || (isTls ? 443 : 80)
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 15000
  const useTunnel = mode === 'proxy' && proxyPort > 0 && (isTls || opts.tunnel === true)
  const useProxyPlain = mode === 'proxy' && proxyPort > 0 && !useTunnel

  return new Promise((resolve, reject) => {
    if (job && job._abort) {
      reject(abortError())
      return
    }
    let settled = false
    let socket = null
    let timer = null
    let abortOff = null

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      if (abortOff) {
        abortOff()
        abortOff = null
      }
    }
    const finishFail = (err) => {
      if (settled) return
      settled = true
      cleanup()
      try {
        socket?.destroy()
      } catch (_) {
        /* ignore */
      }
      reject(err)
    }
    const finishOk = (sock) => {
      if (settled) {
        try {
          sock.destroy()
        } catch (_) {
          /* ignore */
        }
        return
      }
      settled = true
      cleanup()
      resolve(sock)
    }
    const friendly = (err) => new Error(describeNetError(err))

    timer = setTimeout(
      () => finishFail(new Error(`连接超时（${Math.max(1, Math.round(timeoutMs / 1000))} 秒）`)),
      timeoutMs,
    )
    timer.unref?.()
    if (job) abortOff = job._onAbort(() => finishFail(abortError()))

    try {
      if (useTunnel) {
        const proxySock = net.connect({ host: '127.0.0.1', port: proxyPort })
        socket = proxySock
        trackSocket(job, proxySock)
        proxySock.once('error', (err) => finishFail(friendly(err)))
        proxySock.once('close', () => {
          if (!settled) finishFail(job && job._abort ? abortError() : new Error('代理连接已关闭'))
        })
        proxySock.once('connect', () => {
          try {
            proxySock.write(
              `CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\nUser-Agent: ${USER_AGENT}\r\nProxy-Connection: keep-alive\r\n\r\n`,
            )
          } catch (err) {
            finishFail(friendly(err))
            return
          }
          let buf = Buffer.alloc(0)
          const onData = (chunk) => {
            buf = buf.length ? Buffer.concat([buf, chunk]) : chunk
            const idx = buf.indexOf('\r\n\r\n')
            if (idx < 0) {
              if (buf.length > 65536) finishFail(new Error('代理 CONNECT 响应异常'))
              return
            }
            proxySock.removeListener('data', onData)
            const headText = buf.subarray(0, idx).toString('latin1')
            const rest = buf.subarray(idx + 4)
            const m = /^HTTP\/\d(?:\.\d)?\s+(\d{3})\b/.exec(headText)
            const status = m ? Number(m[1]) : 0
            if (status < 200 || status >= 300) {
              finishFail(new Error(`代理连接目标失败（CONNECT HTTP ${status || '无效'}）`))
              return
            }
            // CONNECT 成功后底层 proxySock 的错误由 TLS / 上层 socket 处理，避免未监听 error 崩溃。
            proxySock.on('error', () => {})
            if (isTls) {
              if (rest.length) proxySock.unshift(rest)
              let tlsSock
              try {
                tlsSock = tls.connect({
                  socket: proxySock,
                  servername: net.isIP(host) ? undefined : host,
                  rejectUnauthorized: opts.insecureTls ? false : true,
                })
              } catch (err) {
                finishFail(new Error(`TLS 握手失败：${describeNetError(err)}`))
                return
              }
              socket = tlsSock
              trackSocket(job, tlsSock)
              const onTlsError = (err) => finishFail(new Error(`TLS 握手失败：${describeNetError(err)}`))
              tlsSock.once('error', onTlsError)
              tlsSock.once('secureConnect', () => {
                tlsSock.removeListener('error', onTlsError)
                finishOk(tlsSock)
              })
            } else {
              if (rest.length) proxySock.unshift(rest)
              finishOk(proxySock)
            }
          }
          proxySock.on('data', onData)
        })
      } else if (useProxyPlain) {
        const proxySock = net.connect({ host: '127.0.0.1', port: proxyPort })
        socket = proxySock
        trackSocket(job, proxySock)
        const onErr = (err) => finishFail(friendly(err))
        proxySock.once('error', onErr)
        proxySock.once('close', () => {
          if (!settled) finishFail(job && job._abort ? abortError() : new Error('代理连接已关闭'))
        })
        proxySock.once('connect', () => {
          proxySock.removeListener('error', onErr)
          finishOk(proxySock)
        })
      } else if (isTls) {
        let tlsSock
        try {
          tlsSock = tls.connect({
            host,
            port,
            servername: net.isIP(host) ? undefined : host,
            rejectUnauthorized: opts.insecureTls ? false : true,
          })
        } catch (err) {
          finishFail(new Error(`TLS 连接失败：${describeNetError(err)}`))
          return
        }
        socket = tlsSock
        trackSocket(job, tlsSock)
        const onErr = (err) => finishFail(new Error(describeNetError(err)))
        tlsSock.once('error', onErr)
        // 连接建立前被 destroy（如阶段结束 / 取消）时不会触发 error，必须监听 close 以免 Promise 悬挂。
        tlsSock.once('close', () => {
          if (!settled) finishFail(job && job._abort ? abortError() : new Error('连接已关闭'))
        })
        tlsSock.once('secureConnect', () => {
          tlsSock.removeListener('error', onErr)
          finishOk(tlsSock)
        })
      } else {
        const sock = net.connect({ host, port })
        socket = sock
        trackSocket(job, sock)
        const onErr = (err) => finishFail(friendly(err))
        sock.once('error', onErr)
        // 连接建立前被 destroy（如阶段结束 / 取消）时不会触发 error，必须监听 close 以免 Promise 悬挂。
        sock.once('close', () => {
          if (!settled) finishFail(job && job._abort ? abortError() : new Error('连接已关闭'))
        })
        sock.once('connect', () => {
          sock.removeListener('error', onErr)
          finishOk(sock)
        })
      }
    } catch (err) {
      finishFail(friendly(err))
    }
  })
}

function decodeContent(raw, headers) {
  const enc = String((headers && headers['content-encoding']) || '').toLowerCase()
  try {
    if (enc.includes('gzip')) return zlib.gunzipSync(raw)
    if (enc.includes('deflate')) return zlib.inflateSync(raw)
    if (enc.includes('br')) return zlib.brotliDecompressSync(raw)
  } catch (_) {
    return raw
  }
  return raw
}

/**
 * 读取并解析 HTTP/1.1 响应（chunked / Content-Length / 读到连接关闭）。
 * onData 返回 false 表示客户端主动停止（按 stopped:true 正常返回）。
 */
function readResponse(socket, opts = {}) {
  const job = opts.job || null
  const collect = !!opts.collect
  const maxBytes = Number(opts.maxBytes) > 0 ? Number(opts.maxBytes) : collect ? 8 * 1024 * 1024 : Infinity
  const headerTimeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 15000
  const idleTimeoutMs = Number(opts.idleTimeoutMs) > 0 ? Number(opts.idleTimeoutMs) : Math.max(headerTimeoutMs, 15000)

  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0)
    let state = 'head'
    let status = 0
    let headers = {}
    let bodyBytes = 0
    const chunks = collect ? [] : null
    let settled = false
    let headerTimer = null
    let idleTimer = null
    let remaining = 0
    let chunkRemaining = 0

    const isAborted = () => !!(job && job._abort)
    const isStopped = () => {
      if (isAborted()) return false
      if (typeof opts.isStopped === 'function') {
        try {
          return !!opts.isStopped()
        } catch (_) {
          return false
        }
      }
      return false
    }
    const clearTimers = () => {
      if (headerTimer) {
        clearTimeout(headerTimer)
        headerTimer = null
      }
      if (idleTimer) {
        clearTimeout(idleTimer)
        idleTimer = null
      }
    }
    const removeListeners = () => {
      socket.removeListener('data', onRaw)
      socket.removeListener('error', onError)
      socket.removeListener('close', onClose)
      socket.removeListener('end', onEnd)
    }
    const finish = (extra = {}) => {
      if (settled) return
      settled = true
      clearTimers()
      removeListeners()
      let body
      if (collect) {
        const raw = chunks.length ? Buffer.concat(chunks) : Buffer.alloc(0)
        body = decodeContent(raw, headers)
      }
      const result = { status, headers, bytes: bodyBytes, stopped: false, ...extra }
      if (collect) result.body = body
      resolve(result)
    }
    const fail = (err) => {
      if (settled) return
      settled = true
      clearTimers()
      removeListeners()
      reject(err)
    }
    const resetIdle = () => {
      if (idleTimer) clearTimeout(idleTimer)
      idleTimer = setTimeout(() => fail(new Error('读取测速响应超时')), idleTimeoutMs)
      idleTimer.unref?.()
    }
    const deliver = (chunk) => {
      if (!chunk || !chunk.length) return true
      bodyBytes += chunk.length
      if (collect) {
        if (bodyBytes > maxBytes) {
          fail(new Error('响应内容过大'))
          return false
        }
        chunks.push(chunk)
      }
      if (typeof opts.onData === 'function') {
        let ret
        try {
          ret = opts.onData(chunk)
        } catch (err) {
          fail(err instanceof Error ? err : new Error(String(err)))
          return false
        }
        if (ret === false) {
          finish({ stopped: true })
          return false
        }
      }
      return true
    }

    const processBuffer = () => {
      let guard = 0
      while (!settled) {
        if (++guard > 20000) throw new Error('响应解析异常')
        if (state === 'head') {
          const idx = buf.indexOf('\r\n\r\n')
          if (idx < 0) {
            if (buf.length > 65536) throw new Error('响应头过大')
            return
          }
          const headText = buf.subarray(0, idx).toString('latin1')
          buf = buf.subarray(idx + 4)
          const lines = headText.split('\r\n')
          const m = /^HTTP\/\d(?:\.\d)?\s+(\d{3})(?:\s+(.*))?$/.exec(lines.shift() || '')
          if (!m) throw new Error('无效的 HTTP 响应')
          const code = Number(m[1])
          if (code >= 100 && code < 200 && code !== 101) continue
          status = code
          headers = {}
          for (const line of lines) {
            const p = line.indexOf(':')
            if (p <= 0) continue
            const k = line.slice(0, p).trim().toLowerCase()
            const v = line.slice(p + 1).trim()
            headers[k] = headers[k] !== undefined ? `${headers[k]}, ${v}` : v
          }
          if (headerTimer) {
            clearTimeout(headerTimer)
            headerTimer = null
          }
          resetIdle()
          let stopHere = false
          if (typeof opts.onHeaders === 'function') {
            let ret
            ret = opts.onHeaders(status, headers)
            if (ret === false) stopHere = true
          }
          if (stopHere) {
            finish({ stopped: true })
            return
          }
          if (opts.method === 'HEAD' || status === 204 || status === 304) {
            finish()
            return
          }
          const te = String(headers['transfer-encoding'] || '').toLowerCase()
          if (te.includes('chunked')) {
            state = 'chunk-size'
          } else if (headers['content-length'] !== undefined) {
            const n = Number(headers['content-length'])
            if (!Number.isFinite(n) || n < 0) throw new Error('无效的 Content-Length')
            if (n === 0) {
              finish()
              return
            }
            remaining = n
            state = 'body-length'
          } else {
            state = 'body-close'
          }
          continue
        }
        if (state === 'chunk-size') {
          const idx = buf.indexOf('\r\n')
          if (idx < 0) {
            if (buf.length > 4096) throw new Error('无效的分块响应')
            return
          }
          const line = buf.subarray(0, idx).toString('latin1').trim()
          buf = buf.subarray(idx + 2)
          const sizeHex = line.split(';')[0].trim()
          if (!/^[0-9a-fA-F]+$/.test(sizeHex)) throw new Error('无效的分块长度')
          const size = parseInt(sizeHex, 16)
          if (!Number.isFinite(size) || size < 0) throw new Error('无效的分块长度')
          if (size === 0) {
            state = 'trailers'
          } else {
            chunkRemaining = size
            state = 'chunk-data'
          }
          continue
        }
        if (state === 'trailers') {
          if (buf.length < 2) return
          if (buf[0] === 0x0d && buf[1] === 0x0a) {
            finish()
            return
          }
          const idx = buf.indexOf('\r\n\r\n')
          if (idx < 0) {
            if (buf.length > 16384) throw new Error('无效的分块尾部')
            return
          }
          buf = buf.subarray(idx + 4)
          finish()
          return
        }
        if (state === 'chunk-data') {
          if (!buf.length) return
          const n = Math.min(chunkRemaining, buf.length)
          const part = buf.subarray(0, n)
          buf = buf.subarray(n)
          chunkRemaining -= n
          if (chunkRemaining === 0) state = 'chunk-crlf'
          if (!deliver(part)) return
          continue
        }
        if (state === 'chunk-crlf') {
          if (buf.length < 2) return
          if (buf[0] === 0x0d && buf[1] === 0x0a) {
            buf = buf.subarray(2)
            state = 'chunk-size'
            continue
          }
          throw new Error('无效的分块响应格式')
        }
        if (state === 'body-length') {
          if (!buf.length) return
          const n = Math.min(remaining, buf.length)
          const part = buf.subarray(0, n)
          buf = buf.subarray(n)
          remaining -= n
          if (remaining === 0) {
            if (!deliver(part)) return
            finish()
            return
          }
          if (!deliver(part)) return
          continue
        }
        if (state === 'body-close') {
          if (!buf.length) return
          const part = buf
          buf = Buffer.alloc(0)
          if (!deliver(part)) return
          return
        }
        return
      }
    }

    const onRaw = (chunk) => {
      if (settled) return
      resetIdle()
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk
      try {
        processBuffer()
      } catch (err) {
        fail(err instanceof Error ? err : new Error(String(err)))
      }
    }
    const onError = (err) => {
      if (settled) return
      if (isAborted()) {
        fail(abortError())
        return
      }
      if (isStopped()) {
        finish({ stopped: true })
        return
      }
      fail(new Error(describeNetError(err)))
    }
    const onClose = () => {
      if (settled) return
      if (state === 'body-close') {
        finish()
        return
      }
      if (isAborted()) {
        fail(abortError())
        return
      }
      if (isStopped()) {
        finish({ stopped: true })
        return
      }
      fail(new Error('连接已关闭'))
    }
    const onEnd = () => {
      if (settled) return
      if (state === 'body-close') finish()
    }

    socket.on('data', onRaw)
    socket.on('error', onError)
    socket.on('close', onClose)
    socket.on('end', onEnd)
    headerTimer = setTimeout(() => fail(new Error('等待测速响应超时')), headerTimeoutMs)
    headerTimer.unref?.()
  })
}

/**
 * 发起一次 HTTP/1.1 请求。
 * opts: { method, headers, mode, proxyPort, job, body (Buffer|string), bodyLength, writeBody(writer),
 *         collect, maxBytes, timeoutMs, idleTimeoutMs, onHeaders(status, headers), onData(chunk),
 *         isStopped(), insecureTls, tunnel }
 * 返回 { status, headers, body?, bytes, stopped }；网络/超时错误抛 Error（中文消息）。
 */
async function httpRequest(urlInput, opts = {}) {
  const url = urlInput instanceof URL ? urlInput : new URL(String(urlInput))
  const job = opts.job || null
  const mode = opts.mode === 'proxy' ? 'proxy' : 'direct'
  const proxyPort = Number(opts.proxyPort) || 0
  const isTls = url.protocol === 'https:'
  const useTunnel = mode === 'proxy' && proxyPort > 0 && isTls
  const connectTimeout = Number(opts.connectTimeoutMs) > 0 ? Number(opts.connectTimeoutMs) : 15000
  const socket = await openSocket(url, {
    mode,
    proxyPort,
    job,
    timeoutMs: connectTimeout,
    insecureTls: opts.insecureTls,
    tunnel: opts.tunnel === true,
  })
  if (job && job._abort) {
    try {
      socket.destroy()
    } catch (_) {
      /* ignore */
    }
    throw abortError()
  }

  const method = String(opts.method || 'GET').toUpperCase()
  const headers = {
    Host: url.host,
    'User-Agent': opts.userAgent || USER_AGENT,
    Accept: '*/*',
    'Accept-Encoding': 'identity',
    Connection: 'close',
  }
  if (mode === 'proxy' && proxyPort > 0 && !useTunnel) headers['Proxy-Connection'] = 'close'
  if (opts.headers && typeof opts.headers === 'object') {
    for (const [k, v] of Object.entries(opts.headers)) {
      if (v !== undefined && v !== null) headers[k] = String(v)
    }
  }
  let bodyBuffer = null
  let bodyLength = opts.bodyLength
  if (typeof opts.body === 'string' || Buffer.isBuffer(opts.body)) {
    bodyBuffer = Buffer.isBuffer(opts.body) ? opts.body : Buffer.from(opts.body, 'utf8')
    if (bodyLength === undefined || bodyLength === null) bodyLength = bodyBuffer.length
  }
  if (bodyLength !== undefined && bodyLength !== null) headers['Content-Length'] = String(bodyLength)
  else if (method === 'POST' || method === 'PUT') headers['Content-Length'] = '0'

  const target =
    mode === 'proxy' && proxyPort > 0 && !useTunnel ? url.href : `${url.pathname || '/'}${url.search || ''}`
  const headLines = [`${method} ${target} HTTP/1.1`]
  for (const [k, v] of Object.entries(headers)) headLines.push(`${k}: ${v}`)
  const head = Buffer.from(`${headLines.join('\r\n')}\r\n\r\n`, 'latin1')

  const isStoppedCb = () => {
    if (job && job._abort) return false
    if (typeof opts.isStopped === 'function') {
      try {
        return !!opts.isStopped()
      } catch (_) {
        return false
      }
    }
    return false
  }

  const responsePromise = readResponse(socket, {
    job,
    collect: !!opts.collect,
    maxBytes: opts.maxBytes,
    timeoutMs: opts.timeoutMs,
    idleTimeoutMs: opts.idleTimeoutMs,
    onHeaders: opts.onHeaders,
    onData: opts.onData,
    method,
    isStopped: isStoppedCb,
  })
  // 避免在上面的写入逻辑抛错前产生未处理拒绝。
  responsePromise.catch(() => {})

  const writeChunk = (buf) =>
    new Promise((resolve) => {
      if (socket.destroyed || !socket.writable) {
        resolve(false)
        return
      }
      let done = false
      const settle = (ok) => {
        if (done) return
        done = true
        resolve(ok)
      }
      try {
        socket.write(buf, (err) => settle(!err))
      } catch (_) {
        settle(false)
      }
    })
  const writer = {
    write: (buf) => writeChunk(buf),
    get bufferedAmount() {
      return socket.writableLength || 0
    },
    get destroyed() {
      return socket.destroyed
    },
  }
  let writerFailed = null
  const writerDone = (async () => {
    try {
      if (!(await writeChunk(head))) return
      if (typeof opts.writeBody === 'function') {
        await opts.writeBody(writer)
      } else if (bodyBuffer) {
        await writeChunk(bodyBuffer)
      }
    } catch (err) {
      writerFailed = err
    }
  })()

  let result
  try {
    result = await responsePromise
  } catch (err) {
    try {
      socket.destroy()
    } catch (_) {
      /* ignore */
    }
    await writerDone
    throw err
  }
  // 响应已结束（完整或由调用方 / 阶段中止）：销毁 socket 以唤醒仍在写的 body。
  try {
    socket.destroy()
  } catch (_) {
    /* ignore */
  }
  await writerDone
  if (writerFailed && !result.stopped && !(job && job._abort)) {
    // 写请求体失败但响应没来得及体现：视为网络错误。
    throw new Error(describeNetError(writerFailed))
  }
  return result
}

/**
 * 带重定向跟随的缓冲区请求（用于 API / HTML / JS 小响应）。
 */
async function fetchBuffer(job, urlInput, opts = {}) {
  let url = urlInput instanceof URL ? urlInput : new URL(String(urlInput))
  const maxRedirects = Number.isInteger(opts.maxRedirects) ? opts.maxRedirects : 3
  let method = String(opts.method || 'GET').toUpperCase()
  for (let i = 0; i <= maxRedirects; i++) {
    const res = await httpRequest(url, {
      mode: opts.mode,
      proxyPort: opts.proxyPort,
      job,
      method,
      headers: opts.headers,
      collect: true,
      maxBytes: opts.maxBytes || 4 * 1024 * 1024,
      timeoutMs: opts.timeoutMs || 15000,
      idleTimeoutMs: opts.idleTimeoutMs,
      isStopped: () => !!(job && job._abort),
    })
    if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.location) {
      if (i === maxRedirects) throw new Error('重定向次数过多')
      let next
      try {
        next = new URL(res.headers.location, url)
      } catch (_) {
        throw new Error('重定向地址无效')
      }
      if (next.protocol !== 'http:' && next.protocol !== 'https:') throw new Error('重定向目标协议不受支持')
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) method = 'GET'
      url = next
      continue
    }
    return { ...res, finalUrl: url.href }
  }
  throw new Error('重定向次数过多')
}

// ---------------------------------------------------------------------------
// RFC6455 WebSocket 客户端
// ---------------------------------------------------------------------------

function encodeWsFrame(opcode, payload, mask) {
  const len = payload.length
  let headerLen = 2
  if (len >= 126 && len <= 0xffff) headerLen += 2
  else if (len > 0xffff) headerLen += 8
  if (mask) headerLen += 4
  const frame = Buffer.allocUnsafe(headerLen + len)
  frame[0] = 0x80 | (opcode & 0x0f)
  let off = 2
  if (len < 126) {
    frame[1] = (mask ? 0x80 : 0) | len
  } else if (len <= 0xffff) {
    frame[1] = (mask ? 0x80 : 0) | 126
    frame.writeUInt16BE(len, 2)
    off = 4
  } else {
    frame[1] = (mask ? 0x80 : 0) | 127
    frame.writeBigUInt64BE(BigInt(len), 2)
    off = 10
  }
  if (mask) {
    const key = crypto.randomBytes(4)
    key.copy(frame, off)
    off += 4
    for (let i = 0; i < len; i++) frame[off + i] = payload[i] ^ key[i & 3]
  } else {
    payload.copy(frame, off)
  }
  return frame
}

class MiniWs {
  constructor(socket, job) {
    this._socket = socket
    this._job = job || null
    this._closed = false
    this._buf = Buffer.alloc(0)
    this._fragments = []
    this._fragOpcode = 0
    this._waiters = []
    this._pendingSends = new Set()
    this._lastError = null
    this.onmessage = null
    this.onclose = null
    this.onerror = null
    this._onData = (chunk) => this._handleData(chunk)
    this._onError = (err) => {
      this._lastError = err
      this._shutdown(new Error(`WebSocket 连接错误：${describeNetError(err)}`))
      try {
        this._socket.destroy()
      } catch (_) {
        /* ignore */
      }
    }
    this._onClose = () => this._handleSocketClose()
    socket.on('data', this._onData)
    socket.on('error', this._onError)
    socket.on('close', this._onClose)
  }

  _shutdown(err) {
    if (this._closed) return
    this._closed = true
    const closeErr = err || new Error('WebSocket 连接已关闭')
    for (const w of this._waiters) {
      clearTimeout(w.timer)
      try {
        w.reject(closeErr)
      } catch (_) {
        /* ignore */
      }
    }
    this._waiters = []
    for (const entry of Array.from(this._pendingSends)) {
      try {
        entry.reject(closeErr)
      } catch (_) {
        /* ignore */
      }
    }
    this._pendingSends.clear()
    try {
      if (typeof this.onclose === 'function') this.onclose(err || null)
    } catch (_) {
      /* ignore */
    }
  }

  _handleSocketClose() {
    if (this._closed) return
    this._shutdown(this._lastError ? new Error(`WebSocket 连接已关闭：${describeNetError(this._lastError)}`) : null)
  }

  send(data, opts = {}) {
    if (this._closed || this._socket.destroyed) {
      return Promise.reject(new Error('WebSocket 连接已关闭'))
    }
    const opcode = opts.opcode !== undefined ? opts.opcode : opts.binary ? 0x2 : 0x1
    let payload
    if (typeof data === 'string') payload = Buffer.from(data, 'utf8')
    else if (Buffer.isBuffer(data)) payload = data
    else if (data instanceof Uint8Array) payload = Buffer.from(data)
    else payload = Buffer.from(String(data), 'utf8')
    let frame
    try {
      frame = encodeWsFrame(opcode, payload, true)
    } catch (err) {
      return Promise.reject(err)
    }
    return new Promise((resolve, reject) => {
      let done = false
      const entry = {}
      const settle = (err) => {
        if (done) return
        done = true
        this._pendingSends.delete(entry)
        if (err) reject(err)
        else resolve()
      }
      entry.reject = (err) => settle(err || new Error('WebSocket 连接已关闭'))
      this._pendingSends.add(entry)
      try {
        this._socket.write(frame, (err) => settle(err || null))
      } catch (err) {
        settle(err)
      }
    })
  }

  /** 等待下一条满足 predicate 的消息（不触发 onmessage 时用于 HI / PING）。 */
  nextMessage(timeoutMs, predicate) {
    if (this._closed) return Promise.reject(new Error('WebSocket 连接已关闭'))
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject, predicate, timer: null }
      waiter.timer = setTimeout(() => {
        const i = this._waiters.indexOf(waiter)
        if (i >= 0) this._waiters.splice(i, 1)
        reject(new Error('等待 WebSocket 消息超时'))
      }, Math.max(1, Number(timeoutMs) || 5000))
      waiter.timer.unref?.()
      this._waiters.push(waiter)
    })
  }

  /** 发送 Close 帧并结束连接（尽力而为，不等待对端回包）。 */
  close(code = 1000) {
    if (this._closed) return
    try {
      const p = Buffer.alloc(2)
      p.writeUInt16BE(code, 0)
      this._socket.write(encodeWsFrame(0x8, p, true))
    } catch (_) {
      /* ignore */
    }
    this._shutdown(null)
    try {
      this._socket.end()
    } catch (_) {
      /* ignore */
    }
    const t = setTimeout(() => {
      try {
        this._socket.destroy()
      } catch (_) {
        /* ignore */
      }
    }, 250)
    t.unref?.()
  }

  destroy() {
    if (!this._closed) this._shutdown(new Error('WebSocket 连接已关闭'))
    try {
      this._socket.destroy()
    } catch (_) {
      /* ignore */
    }
  }

  _deliverMessage(opcode, payload) {
    const isBinary = opcode === 0x2
    for (let i = 0; i < this._waiters.length; i++) {
      const w = this._waiters[i]
      let matched = true
      if (typeof w.predicate === 'function') {
        try {
          matched = !!w.predicate(payload, isBinary)
        } catch (_) {
          matched = false
        }
      }
      if (matched) {
        this._waiters.splice(i, 1)
        clearTimeout(w.timer)
        w.resolve({ data: payload, binary: isBinary })
        break
      }
    }
    if (typeof this.onmessage === 'function') {
      try {
        this.onmessage(payload, isBinary)
      } catch (err) {
        try {
          if (typeof this.onerror === 'function') this.onerror(err)
        } catch (_) {
          /* ignore */
        }
      }
    }
  }

  _handleData(chunk) {
    if (!chunk || !chunk.length) return
    this._buf = this._buf.length ? Buffer.concat([this._buf, chunk]) : chunk
    try {
      this._drainFrames()
    } catch (err) {
      this._lastError = err instanceof Error ? err : new Error(String(err))
      this._shutdown(this._lastError)
      try {
        this._socket.destroy()
      } catch (_) {
        /* ignore */
      }
    }
  }

  _drainFrames() {
    const MAX_MESSAGE = 64 * 1024 * 1024
    for (;;) {
      if (this._closed) return
      const buf = this._buf
      if (buf.length < 2) return
      const b0 = buf[0]
      const b1 = buf[1]
      const fin = (b0 & 0x80) !== 0
      const rsv = b0 & 0x70
      const opcode = b0 & 0x0f
      const masked = (b1 & 0x80) !== 0
      let len = b1 & 0x7f
      let offset = 2
      if (rsv !== 0) throw new Error('WebSocket 帧格式错误')
      if (len === 126) {
        if (buf.length < 4) return
        len = buf.readUInt16BE(2)
        offset = 4
      } else if (len === 127) {
        if (buf.length < 10) return
        const big = buf.readBigUInt64BE(2)
        if (big > BigInt(MAX_MESSAGE)) throw new Error('WebSocket 消息过大')
        len = Number(big)
        offset = 10
      }
      if (len > MAX_MESSAGE) throw new Error('WebSocket 消息过大')
      let maskKey = null
      if (masked) {
        if (buf.length < offset + 4) return
        maskKey = buf.subarray(offset, offset + 4)
        offset += 4
      }
      if (buf.length < offset + len) return
      let payload = buf.subarray(offset, offset + len)
      this._buf = buf.subarray(offset + len)
      if (masked && maskKey) {
        const unmasked = Buffer.allocUnsafe(payload.length)
        for (let i = 0; i < payload.length; i++) unmasked[i] = payload[i] ^ maskKey[i & 3]
        payload = unmasked
      }
      if (opcode === 0x8) {
        let code = 1000
        if (payload.length >= 2) code = payload.readUInt16BE(0)
        try {
          const p = Buffer.alloc(2)
          p.writeUInt16BE(code === 1005 || code === 1006 ? 1000 : code, 0)
          this._socket.write(encodeWsFrame(0x8, p, true))
        } catch (_) {
          /* ignore */
        }
        this._shutdown(null)
        try {
          this._socket.end()
          this._socket.destroy()
        } catch (_) {
          /* ignore */
        }
        return
      }
      if (opcode === 0x9) {
        try {
          this._socket.write(encodeWsFrame(0xa, payload, true))
        } catch (_) {
          /* ignore */
        }
        continue
      }
      if (opcode === 0xa) continue
      if (opcode === 0x1 || opcode === 0x2) {
        if (this._fragments.length) {
          this._fragments = []
          this._fragOpcode = 0
        }
        if (fin) {
          this._deliverMessage(opcode, payload)
        } else {
          this._fragOpcode = opcode
          this._fragments = [payload]
        }
        continue
      }
      if (opcode === 0x0) {
        if (!this._fragments.length) throw new Error('WebSocket 续帧错误')
        this._fragments.push(payload)
        if (fin) {
          const full = Buffer.concat(this._fragments)
          const op = this._fragOpcode
          this._fragments = []
          this._fragOpcode = 0
          if (full.length > MAX_MESSAGE) throw new Error('WebSocket 消息过大')
          this._deliverMessage(op, full)
        }
        continue
      }
      throw new Error(`不支持的 WebSocket 帧类型（${opcode}）`)
    }
  }
}

/**
 * 打开一个 WebSocket 连接（ws:// 或 wss://；代理模式下统一走 CONNECT 隧道，wss 再 TLS）。
 * 返回 MiniWs；握手失败抛中文 Error。
 */
async function openWebSocket(urlInput, opts = {}) {
  const url = urlInput instanceof URL ? urlInput : new URL(String(urlInput))
  const job = opts.job || null
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 10000
  const socket = await openSocket(url, {
    mode: opts.mode,
    proxyPort: opts.proxyPort,
    job,
    timeoutMs,
    insecureTls: opts.insecureTls !== false,
    tunnel: true,
  })
  if (job && job._abort) {
    try {
      socket.destroy()
    } catch (_) {
      /* ignore */
    }
    throw abortError()
  }
  const key = crypto.randomBytes(16).toString('base64')
  const target = `${url.pathname || '/'}${url.search || ''}`
  const reqHead = [
    `GET ${target} HTTP/1.1`,
    `Host: ${url.host}`,
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Key: ${key}`,
    'Sec-WebSocket-Version: 13',
    `User-Agent: ${USER_AGENT}`,
    'Accept: */*',
    'Pragma: no-cache',
    'Cache-Control: no-cache',
    '',
    '',
  ].join('\r\n')

  return new Promise((resolve, reject) => {
    let settled = false
    let buf = Buffer.alloc(0)
    let timer = null
    let abortOff = null
    const cleanup = () => {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      if (abortOff) {
        abortOff()
        abortOff = null
      }
      socket.removeListener('data', onData)
      socket.removeListener('error', onError)
      socket.removeListener('close', onClose)
    }
    const fail = (err) => {
      if (settled) return
      settled = true
      cleanup()
      try {
        socket.destroy()
      } catch (_) {
        /* ignore */
      }
      reject(err)
    }
    const onError = (err) => fail(new Error(`WebSocket 连接失败：${describeNetError(err)}`))
    const onClose = () => {
      if (!settled) fail(new Error('WebSocket 连接已关闭'))
    }
    const onData = (chunk) => {
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk
      const idx = buf.indexOf('\r\n\r\n')
      if (idx < 0) {
        if (buf.length > 65536) fail(new Error('WebSocket 握手响应过大'))
        return
      }
      const headText = buf.subarray(0, idx).toString('latin1')
      const rest = buf.subarray(idx + 4)
      const lines = headText.split('\r\n')
      const m = /^HTTP\/\d(?:\.\d)?\s+(\d{3})/.exec(lines.shift() || '')
      const status = m ? Number(m[1]) : 0
      if (status !== 101) {
        fail(new Error(`WebSocket 握手失败（HTTP ${status || '无效'}）`))
        return
      }
      settled = true
      cleanup()
      let ws
      try {
        ws = new MiniWs(socket, job)
      } catch (err) {
        try {
          socket.destroy()
        } catch (_) {
          /* ignore */
        }
        reject(err)
        return
      }
      resolve(ws)
      // 握手响应之后可能紧跟第一帧（如服务端主动发送），交给 MiniWs 解析。
      if (rest.length) ws._handleData(rest)
    }
    socket.on('data', onData)
    socket.on('error', onError)
    socket.once('close', onClose)
    timer = setTimeout(() => fail(new Error('WebSocket 握手超时')), timeoutMs)
    timer.unref?.()
    if (job) abortOff = job._onAbort(() => fail(abortError()))
    try {
      socket.write(reqHead)
    } catch (err) {
      fail(new Error(`WebSocket 握手失败：${describeNetError(err)}`))
    }
  })
}

// ---------------------------------------------------------------------------
// 测速数据 / 上传辅助
// ---------------------------------------------------------------------------

let _uploadChunk = null
function getUploadChunk() {
  if (!_uploadChunk) {
    _uploadChunk = Buffer.allocUnsafe(UPLOAD_CHUNK_BYTES)
    const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
    for (let i = 0; i < _uploadChunk.length; i++) _uploadChunk[i] = alphabet.charCodeAt(i % alphabet.length)
  }
  return _uploadChunk
}

let _ooklaUploadPayload = null
function getOoklaUploadPayload() {
  if (!_ooklaUploadPayload) {
    const prefix = `UPLOAD ${OOKLA_UPLOAD_PACKET} `
    const buf = Buffer.allocUnsafe(OOKLA_UPLOAD_PACKET)
    buf.write(prefix, 0, 'latin1')
    const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
    for (let i = prefix.length; i < buf.length; i++) buf[i] = alphabet.charCodeAt(i % alphabet.length)
    _ooklaUploadPayload = buf
  }
  return _ooklaUploadPayload
}

/**
 * 流式写上传 body：写入成功（已交给 socket）后计数；阶段结束 / 中止时尽快停止。
 * reqState.bytes 记录本次请求已计入的字节，若该请求最终失败（非 2xx / 网络错误）会在 worker 中扣回。
 */
async function writeUploadBody(job, writer, totalBytes, chunk, reqState) {
  let remaining = totalBytes
  while (remaining > 0) {
    if (job._abort || job._phaseOver) return
    const n = Math.min(remaining, chunk.length)
    const buf = n === chunk.length ? chunk : chunk.subarray(0, n)
    const ok = await writer.write(buf)
    if (!ok) return
    job.upload_bytes += n
    if (reqState) reqState.bytes += n
    remaining -= n
  }
}

async function writeOoklaPayload(job, ws, payload) {
  try {
    await ws.send(payload)
  } catch (_) {
    return false
  }
  return true
}

function ooklaServerFields(meta) {
  const host = String((meta && meta.host) || '').trim()
  const name = String((meta && meta.name) || '').trim()
  const sponsor = String((meta && meta.sponsor) || '').trim()
  let server
  if (sponsor && name && sponsor !== name) server = `${sponsor} · ${name}`
  else server = sponsor || name || host
  const location = name || host
  return { server: server || host, server_location: location || 'Ookla' }
}

/** 直接 TCP / 经代理 CONNECT 的连通性探测，返回毫秒（>=1），不可达 -1。 */
function tcpProbe(hostname, port, opts = {}) {
  return new Promise((resolve) => {
    const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 3000
    const mode = opts.mode === 'proxy' ? 'proxy' : 'direct'
    const proxyPort = Number(opts.proxyPort) || 0
    let done = false
    let socket = null
    let timer = null
    const finish = (latency) => {
      if (done) return
      done = true
      if (timer) clearTimeout(timer)
      try {
        socket?.destroy()
      } catch (_) {
        /* ignore */
      }
      resolve(latency)
    }
    const start = monoNow()
    timer = setTimeout(() => finish(-1), timeoutMs)
    timer.unref?.()
    try {
      if (mode === 'proxy' && proxyPort > 0) {
        socket = net.connect({ host: '127.0.0.1', port: proxyPort })
        let buf = Buffer.alloc(0)
        socket.once('error', () => finish(-1))
        socket.once('close', () => finish(-1))
        socket.once('connect', () => {
          try {
            socket.write(
              `CONNECT ${hostname}:${port} HTTP/1.1\r\nHost: ${hostname}:${port}\r\nUser-Agent: ${USER_AGENT}\r\nProxy-Connection: close\r\n\r\n`,
            )
          } catch (_) {
            finish(-1)
          }
        })
        socket.on('data', (chunk) => {
          buf = buf.length ? Buffer.concat([buf, chunk]) : chunk
          const idx = buf.indexOf('\r\n\r\n')
          if (idx < 0) {
            if (buf.length > 8192) finish(-1)
            return
          }
          const m = /^HTTP\/\d(?:\.\d)?\s+(\d{3})/.exec(buf.subarray(0, idx).toString('latin1'))
          const status = m ? Number(m[1]) : 0
          if (status >= 200 && status < 300) {
            if (opts.tlsProbe) {
              // Some mixed proxies (incl. PBox / sing-box) acknowledge CONNECT
              // before the upstream TCP handshake completes, so a bare CONNECT
              // RTT reads ~1ms. Finish a TLS handshake for real ordering.
              try {
                const tlsSocket = tls.connect({ socket, servername: hostname, rejectUnauthorized: false })
                socket = tlsSocket
                // PBox 混合代理（sing-box）会在上游 TCP 真正连通前先回 CONNECT 200，
                // 因此这里的耗时 ≈ 上游建连 + TLS 握手 ≈ 3 个 RTT；折算成近似 RTT 供列表排序与展示。
                tlsSocket.once('secureConnect', () =>
                  finish(Math.max(1, Math.round((monoNow() - start) / 3))),
                )
                tlsSocket.once('error', () => finish(-1))
                tlsSocket.once('close', () => finish(-1))
              } catch (_) {
                finish(-1)
              }
            } else {
              finish(Math.max(1, Math.round(monoNow() - start)))
            }
          } else finish(-1)
        })
      } else {
        socket = net.connect({ host: hostname, port })
        socket.once('error', () => finish(-1))
        socket.once('close', () => finish(-1))
        socket.once('connect', () => finish(Math.max(1, Math.round(monoNow() - start))))
      }
    } catch (_) {
      finish(-1)
    }
  })
}

// ---------------------------------------------------------------------------
// SpeedTestService
// ---------------------------------------------------------------------------

class SpeedTestService {
  constructor(options = {}) {
    const opts = options && typeof options === 'object' ? options : {}
    this._proxyPortFn = typeof opts.proxyPort === 'function' ? opts.proxyPort : () => 0
    this._historyFile =
      typeof opts.historyFile === 'string' && opts.historyFile.trim() ? opts.historyFile.trim() : null
    this._logFn = typeof opts.log === 'function' ? opts.log : () => {}
    this._nowFn = typeof opts.now === 'function' ? opts.now : () => new Date()
    this._cloudflareBase = String(opts.cloudflareBase || DEFAULT_CLOUDFLARE_BASE).replace(/\/+$/, '')
    this._ooklaApiUrl = String(opts.ooklaApiUrl || DEFAULT_OOKLA_API_URL)
    this._fastComBase = String(opts.fastComBase || DEFAULT_FASTCOM_BASE).replace(/\/+$/, '')
    this._fastComApiBase = String(opts.fastComApiBase || DEFAULT_FASTCOM_API_BASE)
    this._fastComFallbackToken = String(opts.fastComFallbackToken || DEFAULT_FASTCOM_TOKEN)
    this._ooklaWsProtocol =
      opts.ooklaWsProtocol === 'ws' || opts.ooklaWsProtocol === 'wss' ? opts.ooklaWsProtocol : 'auto'
    const minDur = Number(opts.minDurationSec)
    this._minDurationSec = Number.isFinite(minDur) && minDur > 0 ? minDur : 5
    const maxHist = Number(opts.maxHistory)
    this._maxHistory = Number.isInteger(maxHist) && maxHist > 0 ? maxHist : MAX_HISTORY

    this._job = null
    this._active = null
    this._history = []
    this._ooklaCache = new Map()
    this._ooklaRawCache = null

    this._loadHistory()
  }

  _log(message) {
    try {
      this._logFn(`[SpeedTest] ${message}`)
    } catch (_) {
      /* 日志不得影响测速 */
    }
  }

  _nowIso() {
    try {
      const d = this._nowFn()
      const date = d instanceof Date ? d : new Date(d)
      if (!Number.isNaN(date.getTime())) return date.toISOString()
    } catch (_) {
      /* ignore */
    }
    return new Date().toISOString()
  }

  _proxyPortValue() {
    try {
      const p = Number(this._proxyPortFn())
      if (Number.isFinite(p) && p > 0) return Math.floor(p)
    } catch (_) {
      /* ignore */
    }
    return 0
  }

  _ooklaWsUrl(host) {
    const trimmed = String(host || '').trim()
    const parsed = splitHostPort(trimmed, 443)
    let proto = this._ooklaWsProtocol
    if (proto !== 'ws' && proto !== 'wss') proto = isLoopbackHost(parsed.hostname) ? 'ws' : 'wss'
    const defaultPort = proto === 'wss' ? 443 : 80
    const hostForUrl = parsed.hostname.includes(':') ? `[${parsed.hostname}]` : parsed.hostname
    const portPart = parsed.port === defaultPort ? '' : `:${parsed.port}`
    return new URL(`${proto}://${hostForUrl}${portPart}/ws`)
  }

  // -------------------------------------------------------------------------
  // 选项
  // -------------------------------------------------------------------------

  getOptions() {
    return cloneJson({
      sources: SOURCES,
      default_source: 'cloudflare',
      thread_options: THREAD_OPTIONS,
      duration_options: DURATION_OPTIONS,
      default_duration: DEFAULT_DURATION,
      history_limit: this._maxHistory,
    })
  }

  // -------------------------------------------------------------------------
  // 历史持久化
  // -------------------------------------------------------------------------

  _loadHistory() {
    if (!this._historyFile) return
    try {
      const raw = fs.readFileSync(this._historyFile, 'utf8')
      const parsed = JSON.parse(raw)
      const items = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.items) ? parsed.items : []
      const valid = items.filter(
        (item) =>
          item &&
          typeof item === 'object' &&
          typeof item.id === 'string' &&
          item.id.length > 0 &&
          typeof item.timestamp === 'string',
      )
      this._history = valid.slice(0, this._maxHistory).map((item) => cloneJson(item))
    } catch (err) {
      this._history = []
      if (err && err.code !== 'ENOENT') {
        this._log(`读取测速历史失败，已忽略损坏文件：${describeNetError(err)}`)
      }
    }
  }

  _persistHistory() {
    if (!this._historyFile) return true
    let tmp = null
    try {
      const dir = path.dirname(this._historyFile)
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
      tmp = `${this._historyFile}.${process.pid}.${randomHex(4)}.tmp`
      fs.writeFileSync(tmp, JSON.stringify({ items: this._history }, null, 2), { mode: 0o600 })
      try {
        fs.chmodSync(tmp, 0o600)
      } catch (_) {
        /* ignore */
      }
      fs.renameSync(tmp, this._historyFile)
      try {
        fs.chmodSync(this._historyFile, 0o600)
      } catch (_) {
        /* ignore */
      }
      return true
    } catch (err) {
      this._log(`保存测速历史失败：${describeNetError(err)}`)
      if (tmp) {
        try {
          fs.unlinkSync(tmp)
        } catch (_) {
          /* ignore */
        }
      }
      return false
    }
  }

  _addHistory(result) {
    this._history.unshift(cloneJson(result))
    if (this._history.length > this._maxHistory) this._history.length = this._maxHistory
    this._persistHistory()
  }

  getHistory() {
    return { items: cloneJson(this._history) }
  }

  async deleteHistory(id) {
    const target = String(id === undefined || id === null ? '' : id)
    const index = this._history.findIndex((item) => item && item.id === target)
    if (index < 0) throw new SpeedTestError(404, '测速历史记录不存在')
    this._history.splice(index, 1)
    this._persistHistory()
    return { items: cloneJson(this._history) }
  }

  async clearHistory() {
    this._history = []
    this._persistHistory()
    return { items: [] }
  }

  // -------------------------------------------------------------------------
  // 输入校验与任务快照
  // -------------------------------------------------------------------------

  _normalizeStartInput(input) {
    let raw = input
    if (raw === undefined || raw === null) raw = {}
    if (typeof raw !== 'object' || Array.isArray(raw)) {
      throw new SpeedTestError(400, '测速参数无效')
    }

    let mode = raw.mode
    if (mode === undefined || mode === null || mode === '') mode = 'direct'
    if (mode !== 'proxy' && mode !== 'direct') {
      throw new SpeedTestError(400, '测速模式无效，仅支持 proxy 或 direct')
    }

    let source = raw.source
    if (source === undefined || source === null || source === '') source = 'cloudflare'
    const sourceMeta = typeof source === 'string' ? SOURCES.find((s) => s.id === source) : null
    if (!sourceMeta) {
      throw new SpeedTestError(400, `不支持的测速来源：${String(source)}`)
    }

    let threadCount = sourceMeta.recommended_threads
    if (source === 'ookla') {
      threadCount = 4
    } else if (raw.threads !== undefined && raw.threads !== null && raw.threads !== '') {
      const n = Number(raw.threads)
      if (!Number.isInteger(n) || n < MIN_THREADS || n > MAX_THREADS) {
        throw new SpeedTestError(400, `线程数需为 ${MIN_THREADS}–${MAX_THREADS} 的整数`)
      }
      threadCount = n
    }

    let duration = DEFAULT_DURATION
    if (raw.duration !== undefined && raw.duration !== null && raw.duration !== '') {
      const n = Number(raw.duration)
      if (!Number.isFinite(n) || n < this._minDurationSec || n > MAX_DURATION_SEC) {
        throw new SpeedTestError(
          400,
          `测速时长需在 ${formatSeconds(this._minDurationSec)}–${MAX_DURATION_SEC} 秒之间`,
        )
      }
      duration = n
    }

    let serverHost = ''
    if (raw.server_host !== undefined && raw.server_host !== null && raw.server_host !== '') {
      if (typeof raw.server_host !== 'string') throw new SpeedTestError(400, '测速服务器地址无效')
      const h = raw.server_host.trim()
      if (h.length > 255 || !/^[A-Za-z0-9._:\-\[\]]+$/.test(h)) {
        throw new SpeedTestError(400, '测速服务器地址无效')
      }
      serverHost = h
    }

    return { mode, source, sourceMeta, threads: threadCount, duration, serverHost }
  }

  _snapshotJob(job) {
    return {
      test_id: job.test_id,
      status: job.status,
      phase: job.phase,
      progress: job.progress,
      overall_progress: job.overall_progress,
      current_mbps: job.current_mbps,
      latency_ms: job.latency_ms,
      jitter_ms: job.jitter_ms,
      min_latency_ms: job.min_latency_ms,
      max_latency_ms: job.max_latency_ms,
      download_mbps: job.download_mbps,
      upload_mbps: job.upload_mbps,
      peak_download_mbps: job.peak_download_mbps,
      peak_upload_mbps: job.peak_upload_mbps,
      download_bytes: job.download_bytes,
      upload_bytes: job.upload_bytes,
      mode: job.mode,
      source: job.source,
      source_name: job.source_name,
      threads: job.threads,
      duration_sec: job.duration_sec,
      server: job.server,
      server_location: job.server_location,
      samples: job.samples.map((s) => ({ t: s.t, phase: s.phase, mbps: s.mbps })),
      elapsed_ms: job.elapsed_ms,
      result: job.result
        ? {
            id: job.result.id,
            source: job.result.source,
            source_name: job.result.source_name,
            mode: job.result.mode,
            ping: job.result.ping,
            jitter: job.result.jitter,
            download_mbps: job.result.download_mbps,
            upload_mbps: job.result.upload_mbps,
            threads: job.result.threads,
            duration_sec: job.result.duration_sec,
            download_bytes: job.result.download_bytes,
            upload_bytes: job.result.upload_bytes,
            peak_download_mbps: job.result.peak_download_mbps,
            peak_upload_mbps: job.result.peak_upload_mbps,
            server: job.result.server,
            server_location: job.result.server_location,
            timestamp: job.result.timestamp,
          }
        : null,
      error: job.error,
      started_at: job.started_at,
      updated_at: job.updated_at,
    }
  }

  // -------------------------------------------------------------------------
  // 任务状态 / 停止 / 取消
  // -------------------------------------------------------------------------

  getStatus(testId) {
    if (testId !== undefined && testId !== null && String(testId) !== '') {
      const job = this._job
      if (!job || job.test_id !== String(testId)) throw new SpeedTestError(404, '测速任务不存在或已过期')
      return this._snapshotJob(job)
    }
    if (!this._job) throw new SpeedTestError(404, '当前没有测速任务')
    return this._snapshotJob(this._job)
  }

  status(testId) {
    return this.getStatus(testId)
  }

  async stop(testId) {
    if (testId !== undefined && testId !== null && String(testId) !== '') {
      const current = this._job
      if (!current || current.test_id !== String(testId)) {
        throw new SpeedTestError(404, '测速任务不存在或已过期')
      }
    }
    const active = this._active
    if (!active || active.status !== 'running') {
      throw new SpeedTestError(404, '当前没有正在运行的测速')
    }
    this._abortJob(active, '用户停止测速')
    await this._waitJobSettled(active, 1000)
    return this._snapshotJob(active)
  }

  async cancelAll(reason = '测速已中止') {
    const active = this._active
    if (!active || active.status !== 'running') {
      return active ? this._snapshotJob(active) : null
    }
    const why = reason === undefined || reason === null || String(reason).trim() === '' ? '测速已中止' : String(reason)
    this._abortJob(active, why)
    await this._waitJobSettled(active, 1000)
    return this._snapshotJob(active)
  }

  _onJobAbort(job, fn) {
    if (job._abort) {
      try {
        fn()
      } catch (_) {
        /* ignore */
      }
      return () => {}
    }
    job._abortWaiters.add(fn)
    return () => job._abortWaiters.delete(fn)
  }

  _abortJob(job, reason) {
    if (!job || job._abort) return
    job._abort = true
    job._abortReason = reason || '测速已中止'
    job.status = 'cancelled'
    job.phase = 'cancelled'
    job.current_mbps = 0
    job.error = null
    job.result = null
    job._finalized = true
    job._phaseOver = true
    job.elapsed_ms = Math.max(0, Math.round(monoNow() - job._startedMono))
    job.updated_at = this._nowIso()
    this._stopTicker(job)
    for (const fn of Array.from(job._abortWaiters)) {
      try {
        fn()
      } catch (_) {
        /* ignore */
      }
    }
    job._abortWaiters.clear()
    for (const fn of Array.from(job._phaseWaiters)) {
      try {
        fn()
      } catch (_) {
        /* ignore */
      }
    }
    job._phaseWaiters.clear()
    for (const t of Array.from(job._timers)) {
      try {
        clearTimeout(t)
      } catch (_) {
        /* ignore */
      }
    }
    job._timers.clear()
    for (const s of Array.from(job._sockets)) {
      try {
        s.destroy()
      } catch (_) {
        /* ignore */
      }
    }
    job._sockets.clear()
    this._log(`测速已取消：${job._abortReason}`)
  }

  async _waitJobSettled(job, timeoutMs) {
    const run = job._runPromise || Promise.resolve()
    let timer = null
    try {
      await Promise.race([
        run.then(
          () => {},
          () => {},
        ),
        new Promise((resolve) => {
          timer = setTimeout(resolve, timeoutMs)
          timer.unref?.()
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
    this._cleanupJob(job)
  }

  _cleanupJob(job) {
    if (!job) return
    this._stopTicker(job)
    if (job._phaseTimer) {
      try {
        clearTimeout(job._phaseTimer)
      } catch (_) {
        /* ignore */
      }
      job._phaseTimer = null
    }
    for (const t of Array.from(job._timers)) {
      try {
        clearTimeout(t)
      } catch (_) {
        /* ignore */
      }
    }
    job._timers.clear()
    for (const s of Array.from(job._sockets)) {
      try {
        s.destroy()
      } catch (_) {
        /* ignore */
      }
    }
    job._sockets.clear()
    if (this._active === job) this._active = null
  }

  _failJob(job, err) {
    if (job._abort || job.status !== 'running' || job._finalized) return
    job._finalized = true
    job.elapsed_ms = Math.max(0, Math.round(monoNow() - job._startedMono))
    let message = err && err.message ? String(err.message) : '测速失败：未知错误'
    if (!/[\u4e00-\u9fa5]/.test(message)) message = `测速失败：${message}`
    job.status = 'error'
    job.phase = 'error'
    job.current_mbps = 0
    job.error = message
    job.result = null
    job.updated_at = this._nowIso()
    this._log(`测速失败：${message}`)
  }

  _finishJob(job) {
    if (job._abort || job.status !== 'running' || job._finalized) return
    job._finalized = true
    const now = monoNow()
    job.elapsed_ms = Math.max(0, Math.round(now - job._startedMono))
    job.status = 'complete'
    job.phase = 'complete'
    job.progress = 100
    job.overall_progress = 100
    job.current_mbps = 0
    job.error = null
    const result = {
      id: makeId('st'),
      source: job.source,
      source_name: job.source_name,
      mode: job.mode,
      ping: round1(job.latency_ms === null ? 0 : job.latency_ms),
      jitter: round1(job.jitter_ms === null ? 0 : job.jitter_ms),
      download_mbps: round2(job.download_mbps),
      upload_mbps: round2(job.upload_mbps),
      threads: job.threads,
      duration_sec: job.duration_sec,
      download_bytes: Math.round(job.download_bytes),
      upload_bytes: Math.round(job.upload_bytes),
      peak_download_mbps: round2(job.peak_download_mbps),
      peak_upload_mbps: round2(job.peak_upload_mbps),
      server: job.server || '',
      server_location: job.server_location || '',
      timestamp: this._nowIso(),
    }
    job.result = result
    job.updated_at = this._nowIso()
    this._addHistory(result)
    this._log(
      `测速完成：${result.source_name} 下载 ${result.download_mbps} Mbps，上传 ${result.upload_mbps} Mbps，延迟 ${result.ping} ms，抖动 ${result.jitter} ms`,
    )
  }

  // -------------------------------------------------------------------------
  // 实时采样 / 进度
  // -------------------------------------------------------------------------

  _setPingProgress(job, pct, updates) {
    if (job._abort) return
    const p = clamp(Number(pct) || 0, 0, 100)
    job.progress = round1(p)
    job.overall_progress = round1((p / 100) * PING_OVERALL_END)
    if (updates && typeof updates === 'object') {
      if (updates.latency_ms !== undefined) job.latency_ms = updates.latency_ms
      if (updates.jitter_ms !== undefined) job.jitter_ms = updates.jitter_ms
      if (updates.min_latency_ms !== undefined) job.min_latency_ms = updates.min_latency_ms
      if (updates.max_latency_ms !== undefined) job.max_latency_ms = updates.max_latency_ms
    }
    job.elapsed_ms = Math.max(0, Math.round(monoNow() - job._startedMono))
    job.updated_at = this._nowIso()
  }

  _startTicker(job) {
    this._stopTicker(job)
    job._ticker = setInterval(() => {
      try {
        this._tickJob(job)
      } catch (_) {
        /* 采样失败不能影响测速 */
      }
    }, TICK_MS)
    job._ticker.unref?.()
  }

  _stopTicker(job) {
    if (job && job._ticker) {
      clearInterval(job._ticker)
      job._ticker = null
    }
  }

  _tickJob(job) {
    if (!job || job.status !== 'running') return
    const mono = monoNow()
    job.elapsed_ms = Math.max(0, Math.round(mono - job._startedMono))
    job.updated_at = this._nowIso()
    if (job.phase !== 'download' && job.phase !== 'upload') return
    if (!job._phaseStartMono) return
    const isDown = job.phase === 'download'
    const bytesKey = isDown ? 'download_bytes' : 'upload_bytes'
    const avgKey = isDown ? 'download_mbps' : 'upload_mbps'
    const peakKey = isDown ? 'peak_download_mbps' : 'peak_upload_mbps'
    const durMs = Math.max(1, job._durationSec * 1000)
    const elapsedPhase = Math.max(0, mono - job._phaseStartMono)
    const base = job._phaseBaseBytes || 0
    const cur = Math.max(0, job[bytesKey] - base)
    const hist = job._bytesHist
    hist.push({ t: mono, bytes: cur })
    // 只保留最近约 1 秒的字节历史，避免无限增长。
    while (hist.length > 2 && mono - hist[1].t >= 1000) hist.shift()
    let ref = hist[0]
    for (let i = 0; i < hist.length; i++) {
      if (mono - hist[i].t >= 500) ref = hist[i]
      else break
    }
    const dt = (mono - ref.t) / 1000
    const instant = dt > 0.04 ? Math.max(0, ((cur - ref.bytes) * 8) / dt / 1e6) : 0
    job.current_mbps = round2(instant)
    if (job.current_mbps > job[peakKey]) job[peakKey] = job.current_mbps
    job[avgKey] = round2(elapsedPhase > 0 ? (cur * 8) / (elapsedPhase / 1000) / 1e6 : 0)
    job.progress = round1(clamp((elapsedPhase / durMs) * 100, 0, 100))
    job.overall_progress = round1(
      isDown
        ? DOWNLOAD_OVERALL_START + (job.progress / 100) * (DOWNLOAD_OVERALL_END - DOWNLOAD_OVERALL_START)
        : UPLOAD_OVERALL_START + (job.progress / 100) * (100 - UPLOAD_OVERALL_START),
    )
    if (job.samples.length < MAX_SAMPLES) {
      job.samples.push({
        t: Math.max(0, Math.round(mono - job._startedMono)),
        phase: job.phase,
        mbps: round2(instant),
      })
    }
  }

  // -------------------------------------------------------------------------
  // 阶段执行器
  // -------------------------------------------------------------------------

  async _runPingPhase(job, fn) {
    if (job._abort) throw abortError()
    job.phase = 'ping'
    job.progress = 0
    job.overall_progress = 0
    job.current_mbps = 0
    job._phaseStartMono = monoNow()
    job._phaseOver = false
    job.updated_at = this._nowIso()
    job.elapsed_ms = Math.max(0, Math.round(monoNow() - job._startedMono))
    const label =
      job.source === 'cloudflare'
        ? '延迟测试（Cloudflare）'
        : job.source === 'ookla'
          ? '延迟测试（Ookla）'
          : 'Fast.com 服务器解析与延迟测试'
    this._log(`阶段：${label}`)
    const info = await fn()
    if (job._abort) throw abortError()
    if (info && info.server !== undefined && info.server) job.server = String(info.server)
    if (info && info.server_location !== undefined) job.server_location = String(info.server_location || '')
    const latencies = info && Array.isArray(info.latencies) ? info.latencies.filter((n) => Number.isFinite(n) && n >= 0) : []
    if (!latencies.length) throw new SpeedTestError(502, '延迟测试失败：未获得有效延迟数据')
    const mean = avg(latencies)
    let jitter = 0
    if (latencies.length > 1) {
      let sum = 0
      for (let i = 1; i < latencies.length; i++) sum += Math.abs(latencies[i] - latencies[i - 1])
      jitter = sum / (latencies.length - 1)
    }
    job.latency_ms = Math.max(0.1, round1(mean))
    job.jitter_ms = round1(jitter)
    job.min_latency_ms = Math.max(0.1, round1(Math.min(...latencies)))
    job.max_latency_ms = Math.max(0.1, round1(Math.max(...latencies)))
    job.progress = 100
    job.overall_progress = PING_OVERALL_END
    job.updated_at = this._nowIso()
    job.elapsed_ms = Math.max(0, Math.round(monoNow() - job._startedMono))
    this._log(
      `延迟测试完成：平均 ${job.latency_ms} ms，抖动 ${job.jitter_ms} ms，最低 ${job.min_latency_ms} ms，最高 ${job.max_latency_ms} ms${job.server ? `，服务器 ${job.server}` : ''}`,
    )
    return info
  }

  _currentLatencyUpdates(latencies) {
    if (!latencies || !latencies.length) return undefined
    return {
      latency_ms: Math.max(0.1, round1(avg(latencies))),
      min_latency_ms: Math.max(0.1, round1(Math.min(...latencies))),
      max_latency_ms: Math.max(0.1, round1(Math.max(...latencies))),
    }
  }

  async _runMeasuredPhase(job, phase, fn) {
    if (job._abort) throw abortError()
    const isDownload = phase === 'download'
    const bytesKey = isDownload ? 'download_bytes' : 'upload_bytes'
    const avgKey = isDownload ? 'download_mbps' : 'upload_mbps'
    const peakKey = isDownload ? 'peak_download_mbps' : 'peak_upload_mbps'
    const baseBytes = job[bytesKey]
    job.phase = phase
    job.progress = 0
    job.overall_progress = isDownload ? DOWNLOAD_OVERALL_START : UPLOAD_OVERALL_START
    job.current_mbps = 0
    job._phaseStartMono = monoNow()
    job._phaseBaseBytes = baseBytes
    job._phaseOver = false
    job._phaseWaiters = new Set()
    job._bytesHist = [{ t: job._phaseStartMono, bytes: 0 }]
    job._phaseDeadline = job._phaseStartMono + job._durationSec * 1000
    job.updated_at = this._nowIso()
    job.elapsed_ms = Math.max(0, Math.round(job._phaseStartMono - job._startedMono))
    this._log(
      isDownload
        ? `阶段：下载测速（${job.threads} 线程，${formatSeconds(job._durationSec)} 秒）`
        : `阶段：上传测速（${job.threads} 线程，${formatSeconds(job._durationSec)} 秒）`,
    )

    const stopPhase = () => {
      if (job._phaseOver) return
      job._phaseOver = true
      for (const s of Array.from(job._sockets)) {
        try {
          s.destroy()
        } catch (_) {
          /* ignore */
        }
      }
      for (const wake of Array.from(job._phaseWaiters)) {
        try {
          wake()
        } catch (_) {
          /* ignore */
        }
      }
      job._phaseWaiters.clear()
    }
    const timer = setTimeout(stopPhase, Math.max(1, job._durationSec * 1000))
    timer.unref?.()
    job._timers.add(timer)
    job._phaseTimer = timer
    job._stopPhase = stopPhase

    let phaseErr = null
    let startErr = null
    try {
      await fn({
        bytesNow: () => Math.max(0, job[bytesKey] - baseBytes),
        stopPhase,
        isOver: () => job._phaseOver || job._abort,
        waitPhaseOver: () =>
          new Promise((resolve) => {
            if (job._phaseOver || job._abort) {
              resolve()
              return
            }
            job._phaseWaiters.add(resolve)
          }),
      })
    } catch (err) {
      if (isAbortError(err) || job._abort) phaseErr = abortError()
      else startErr = err
    }
    job._timers.delete(timer)
    clearTimeout(timer)
    if (job._phaseTimer === timer) job._phaseTimer = null
    stopPhase()
    for (const wake of Array.from(job._phaseWaiters)) {
      try {
        wake()
      } catch (_) {
        /* ignore */
      }
    }
    job._phaseWaiters.clear()
    if (phaseErr) throw phaseErr
    if (startErr) {
      if (isAbortError(startErr) || job._abort) throw abortError()
      throw startErr
    }
    if (job._abort) throw abortError()

    const elapsedMs = Math.max(1, monoNow() - job._phaseStartMono)
    const bytes = Math.max(0, Math.round(job[bytesKey] - baseBytes))
    if (bytes <= 0) {
      throw new SpeedTestError(502, isDownload ? '下载测速失败：未收到数据' : '上传测速失败：未收到数据')
    }
    const avgMbps = round2((bytes * 8) / (elapsedMs / 1000) / 1e6)
    job[avgKey] = avgMbps
    if (avgMbps > job[peakKey]) job[peakKey] = avgMbps
    job.current_mbps = 0
    job.progress = 100
    job.overall_progress = isDownload ? DOWNLOAD_OVERALL_END : 100
    job.updated_at = this._nowIso()
    job.elapsed_ms = Math.max(0, Math.round(monoNow() - job._startedMono))
    this._log(
      isDownload
        ? `下载测速完成：${avgMbps} Mbps（${(bytes / 1048576).toFixed(2)} MB，耗时 ${(elapsedMs / 1000).toFixed(2)} 秒，峰值 ${job[peakKey]} Mbps）`
        : `上传测速完成：${avgMbps} Mbps（${(bytes / 1048576).toFixed(2)} MB，耗时 ${(elapsedMs / 1000).toFixed(2)} 秒，峰值 ${job[peakKey]} Mbps）`,
    )
    return { bytes, elapsedMs, mbps: avgMbps }
  }

  // -------------------------------------------------------------------------
  // 启动 / 执行调度
  // -------------------------------------------------------------------------

  async start(input) {
    const opts = this._normalizeStartInput(input)

    const current = this._active
    if (current && current.status === 'running') {
      throw new SpeedTestError(409, '已有测速正在进行，请先停止或等待完成')
    }
    if (opts.source === 'fastcom' && opts.mode === 'direct') {
      throw new SpeedTestError(400, 'Fast.com 测速仅支持当前代理模式')
    }
    let proxyPort = 0
    if (opts.mode === 'proxy') {
      proxyPort = this._proxyPortValue()
      if (!proxyPort) throw new SpeedTestError(400, '请先连接节点后再使用代理测速')
    }

    const startedAt = this._nowIso()
    const startedMono = monoNow()
    const testId = makeId('st')
    let defaultServer = ''
    let defaultLocation = ''
    if (opts.source === 'cloudflare') {
      defaultServer = 'speed.cloudflare.com'
      defaultLocation = 'Cloudflare CDN'
    } else if (opts.source === 'fastcom') {
      defaultServer = 'fast.com'
      defaultLocation = ''
    } else {
      defaultServer = opts.serverHost || ''
      defaultLocation = ''
    }

    const job = {
      test_id: testId,
      status: 'running',
      phase: 'ping',
      progress: 0,
      overall_progress: 0,
      current_mbps: 0,
      latency_ms: null,
      jitter_ms: null,
      min_latency_ms: null,
      max_latency_ms: null,
      download_mbps: 0,
      upload_mbps: 0,
      peak_download_mbps: 0,
      peak_upload_mbps: 0,
      download_bytes: 0,
      upload_bytes: 0,
      mode: opts.mode,
      source: opts.source,
      source_name: opts.sourceMeta.name,
      threads: opts.threads,
      duration_sec: opts.duration,
      server: defaultServer,
      server_location: defaultLocation,
      samples: [],
      elapsed_ms: 0,
      result: null,
      error: null,
      started_at: startedAt,
      updated_at: startedAt,

      // —— 内部状态（永不进入快照）
      _source: opts.source,
      _mode: opts.mode,
      _threads: opts.threads,
      _durationSec: opts.duration,
      _serverHost: opts.serverHost || '',
      _proxyPort: proxyPort,
      _startedMono: startedMono,
      _phaseStartMono: startedMono,
      _phaseDeadline: startedMono,
      _phaseOver: false,
      _phaseTimer: null,
      _phaseBaseBytes: 0,
      _phaseWaiters: new Set(),
      _abort: false,
      _abortReason: '',
      _abortWaiters: new Set(),
      _sockets: new Set(),
      _timers: new Set(),
      _bytesHist: [],
      _ticker: null,
      _workerErrors: [],
      _finalized: false,
      _runPromise: null,
      _ooklaServer: null,
      _stopPhase: null,
      _onAbort: null,
    }
    job._onAbort = (fn) => this._onJobAbort(job, fn)

    this._job = job
    this._active = job
    this._log(
      `开始测速：${opts.sourceMeta.name}，${opts.mode === 'proxy' ? '代理' : '直连'}模式，线程 ${job.threads}，时长 ${formatSeconds(job.duration_sec)} 秒`,
    )
    this._startTicker(job)
    job._runPromise = this._runJob(job)
    // 兜底：即使内部出现意外，也不产生未处理的 Promise 拒绝。
    job._runPromise.catch(() => {})
    return this._snapshotJob(job)
  }

  _runJob(job) {
    return (async () => {
      try {
        await this._executeJob(job)
        if (job._abort) return
        this._finishJob(job)
      } catch (err) {
        if (job._abort || job.status === 'cancelled') return
        this._failJob(job, err)
      } finally {
        this._cleanupJob(job)
      }
    })()
  }

  async _executeJob(job) {
    if (job._source === 'cloudflare') return this._executeCloudflare(job)
    if (job._source === 'ookla') return this._executeOokla(job)
    if (job._source === 'fastcom') return this._executeFastcom(job)
    throw new SpeedTestError(400, '不支持的测速来源')
  }

  // -------------------------------------------------------------------------
  // Cloudflare
  // -------------------------------------------------------------------------

  async _executeCloudflare(job) {
    await this._runPingPhase(job, () => this._cloudflarePing(job))
    await this._runMeasuredPhase(job, 'download', () => this._cloudflareDownloadPhase(job))
    await this._runMeasuredPhase(job, 'upload', () => this._cloudflareUploadPhase(job))
  }

  async _cloudflarePing(job) {
    const pingUrl = new URL(`${this._cloudflareBase}/__down?bytes=1`)
    const ctx = { mode: job._mode, proxyPort: job._proxyPort, job }
    const headers = { Accept: '*/*' }
    this._setPingProgress(job, 6)

    // 预热请求（忽略状态码；网络不可达时直接失败）。
    try {
      await httpRequest(pingUrl, {
        ...ctx,
        timeoutMs: 10000,
        headers,
        isStopped: () => false,
        onHeaders: () => true,
        onData: () => true,
      })
    } catch (err) {
      if (job._abort || isAbortError(err)) throw abortError()
      throw new SpeedTestError(502, `延迟测试失败：无法连接测速服务器（${describeNetError(err)}）`)
    }
    if (job._abort) throw abortError()
    this._setPingProgress(job, 15)

    const latencies = []
    let lastStatus = 0
    for (let i = 0; i < CLOUDFLARE_PING_COUNT; i++) {
      if (job._abort) throw abortError()
      const t0 = monoNow()
      try {
        const res = await httpRequest(pingUrl, {
          ...ctx,
          timeoutMs: 10000,
          headers,
          isStopped: () => false,
          onHeaders: (status) => {
            lastStatus = status
            return status >= 200 && status < 300
          },
          onData: () => true,
        })
        if (!res.stopped && res.status >= 200 && res.status < 300) {
          latencies.push(Math.max(0, monoNow() - t0))
        }
      } catch (err) {
        if (job._abort || isAbortError(err)) throw abortError()
      }
      const pct = 15 + ((i + 1) / CLOUDFLARE_PING_COUNT) * 85
      this._setPingProgress(job, pct, this._currentLatencyUpdates(latencies))
    }
    if (!latencies.length) {
      throw new SpeedTestError(
        502,
        `延迟测试失败：测速服务器无响应${lastStatus ? `（HTTP ${lastStatus}）` : ''}`,
      )
    }
    return { latencies, server: 'speed.cloudflare.com', server_location: 'Cloudflare CDN' }
  }

  async _cloudflareDownloadPhase(job) {
    const workers = clamp(Math.floor(job._threads) || 1, 1, 16)
    const url = new URL(`${this._cloudflareBase}/__down?bytes=${CLOUDFLARE_DOWNLOAD_BYTES}`)
    const ctx = { mode: job._mode, proxyPort: job._proxyPort, job }
    const errLabel = (res) => `HTTP ${res.status || 0}`

    const worker = async () => {
      while (!job._phaseOver && !job._abort) {
        let res
        try {
          res = await httpRequest(url, {
            ...ctx,
            method: 'GET',
            headers: { Accept: '*/*', Referer: 'https://speed.cloudflare.com/' },
            timeoutMs: 10000,
            idleTimeoutMs: 10000,
            isStopped: () => job._phaseOver || job._abort,
            onHeaders: (status) => status >= 200 && status < 300,
            onData: (chunk) => {
              if (job._phaseOver || job._abort) return false
              job.download_bytes += chunk.length
              return true
            },
          })
        } catch (err) {
          if (job._abort || job._phaseOver) return
          job._workerErrors.push(describeNetError(err))
          if (!(await abortableSleep(job, 300))) return
          continue
        }
        if (job._phaseOver || job._abort) return
        if (res.stopped) {
          if (res.status >= 200 && res.status < 300) {
            // 仅可能由阶段结束 / 中止引起。
            if (job._phaseOver || job._abort) return
            continue
          }
          job._workerErrors.push(errLabel(res))
          if (!(await abortableSleep(job, 300))) return
          continue
        }
        // 正常读完一个响应（在截止前）：当服务器返回内容小于预期时继续下一次请求。
        if (!res.bytes) {
          if (!(await abortableSleep(job, 30))) return
        }
      }
    }
    await Promise.all(
      Array.from({ length: workers }, () =>
        worker().catch((err) => {
          if (!job._abort && !job._phaseOver) job._workerErrors.push(describeNetError(err))
        }),
      ),
    )
  }

  async _cloudflareUploadPhase(job) {
    const workers = clamp(Math.max(3, Math.floor(job._threads / 10)), 3, 16)
    const url = new URL(`${this._cloudflareBase}/__up`)
    const chunk = getUploadChunk()
    const ctx = { mode: job._mode, proxyPort: job._proxyPort, job }
    const timeoutMs = Math.max(20000, job._durationSec * 1000 + 15000)

    const worker = async () => {
      while (!job._phaseOver && !job._abort) {
        let res
        // 该请求已计入 upload_bytes 的字节；若请求失败（非 2xx / 网络错误）则扣回，
        // 避免“全部上传请求都被拒绝”时误报有效上传速度。
        const reqState = { bytes: 0 }
        const refund = () => {
          if (reqState.bytes > 0) {
            job.upload_bytes = Math.max(0, job.upload_bytes - reqState.bytes)
            reqState.bytes = 0
          }
        }
        try {
          res = await httpRequest(url, {
            ...ctx,
            method: 'POST',
            bodyLength: UPLOAD_REQUEST_BYTES,
            headers: {
              'Content-Type': 'application/octet-stream',
              Accept: '*/*',
              Referer: 'https://speed.cloudflare.com/',
            },
            timeoutMs,
            idleTimeoutMs: timeoutMs,
            writeBody: (writer) => writeUploadBody(job, writer, UPLOAD_REQUEST_BYTES, chunk, reqState),
            isStopped: () => job._phaseOver || job._abort,
            onHeaders: (status) => status >= 200 && status < 300,
            onData: () => true,
          })
        } catch (err) {
          if (job._abort || job._phaseOver) return
          refund()
          job._workerErrors.push(describeNetError(err))
          if (!(await abortableSleep(job, 300))) return
          continue
        }
        if (job._abort || job._phaseOver) return
        if (res.stopped) {
          if (res.status >= 200 && res.status < 300) {
            if (job._phaseOver || job._abort) return
            continue
          }
          refund()
          job._workerErrors.push(`HTTP ${res.status || 0}`)
          if (!(await abortableSleep(job, 300))) return
          continue
        }
        if (res.status < 200 || res.status >= 300) refund()
      }
    }
    await Promise.all(
      Array.from({ length: workers }, () =>
        worker().catch((err) => {
          if (!job._abort && !job._phaseOver) job._workerErrors.push(describeNetError(err))
        }),
      ),
    )
  }

  // -------------------------------------------------------------------------
  // Fast.com（仅代理模式；下载走 Fast.com 目标，上行走 Cloudflare __up）
  // -------------------------------------------------------------------------

  async _executeFastcom(job) {
    let info = null
    await this._runPingPhase(job, async () => {
      info = await this._fastcomResolve(job)
      if (job._abort) throw abortError()
      return this._fastcomPing(job, info)
    })
    if (!info) throw new SpeedTestError(502, 'Fast.com 测速初始化失败')
    job.server = info.server
    job.server_location = info.server_location
    await this._runMeasuredPhase(job, 'download', () => this._fastcomDownloadPhase(job, info))
    await this._runMeasuredPhase(job, 'upload', () => this._cloudflareUploadPhase(job))
  }

  async _fastcomFetchText(job, url, headers = {}) {
    const res = await fetchBuffer(job, url, {
      mode: job._mode,
      proxyPort: job._proxyPort,
      headers: {
        Accept: '*/*',
        Referer: 'https://fast.com/',
        Origin: 'https://fast.com',
        ...headers,
      },
      timeoutMs: 15000,
      maxBytes: 4 * 1024 * 1024,
    })
    if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status}`)
    return res.body.toString('utf8')
  }

  async _fastcomResolve(job) {
    const base = this._fastComBase
    this._setPingProgress(job, 5)
    let token = ''
    let dynamic = false
    try {
      const html = await this._fastcomFetchText(job, `${base}/`, {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      })
      let src = ''
      let m = /<script[^>]+src=["']([^"']*app-[a-z0-9]+\.js[^"']*)["']/i.exec(html)
      if (!m) m = /<script[^>]+src=["']([^"']+\.js(?:\?[^"']*)?)["']/i.exec(html)
      if (m && m[1]) src = m[1]
      if (src) {
        let jsUrl = ''
        try {
          jsUrl = new URL(src, `${base}/`).href
        } catch (_) {
          jsUrl = ''
        }
        if (jsUrl) {
          try {
            const js = await this._fastcomFetchText(job, jsUrl, { Accept: '*/*' })
            const tm = /["']?token["']?\s*:\s*["']([^"']+)["']/.exec(js)
            if (tm && tm[1]) {
              token = tm[1]
              dynamic = true
            }
          } catch (err) {
            if (job._abort || isAbortError(err)) throw abortError()
            this._log('Fast.com JS 获取失败，尝试使用内置 token')
          }
        }
      }
    } catch (err) {
      if (job._abort || isAbortError(err)) throw abortError()
      this._log('Fast.com 首页获取失败，尝试使用内置 token')
    }
    if (!token) token = this._fastComFallbackToken
    this._log(dynamic ? 'Fast.com 动态 token 获取成功' : 'Fast.com 使用内置回退 token')
    this._setPingProgress(job, 12)

    const apiUrl = new URL(this._fastComApiBase)
    apiUrl.searchParams.set('https', 'true')
    apiUrl.searchParams.set('token', token)
    apiUrl.searchParams.set('urlCount', '5')
    let res
    try {
      res = await fetchBuffer(job, apiUrl.href, {
        mode: job._mode,
        proxyPort: job._proxyPort,
        headers: { Accept: 'application/json', Origin: 'https://fast.com', Referer: 'https://fast.com/' },
        timeoutMs: 15000,
        maxBytes: 2 * 1024 * 1024,
      })
    } catch (err) {
      if (job._abort || isAbortError(err)) throw abortError()
      throw new SpeedTestError(502, `Fast.com 测速服务器请求失败：${describeNetError(err)}`)
    }
    if (res.status === 403) {
      throw new SpeedTestError(
        502,
        'Fast.com 拒绝服务（HTTP 403），当前节点可能被 Netflix 限制，请更换节点或改用 Cloudflare 测速',
      )
    }
    if (res.status < 200 || res.status >= 300) {
      throw new SpeedTestError(502, `Fast.com 测速接口返回异常状态码（HTTP ${res.status}）`)
    }
    let data
    try {
      data = JSON.parse(res.body.toString('utf8'))
    } catch (_) {
      throw new SpeedTestError(502, 'Fast.com 响应解析失败')
    }
    const rawTargets = data && Array.isArray(data.targets) ? data.targets : []
    const targets = []
    for (const t of rawTargets) {
      if (!t || typeof t.url !== 'string' || !/^https?:\/\//i.test(t.url)) continue
      try {
        targets.push({ url: new URL(t.url), rawUrl: t.url, name: t.name || '', location: t.location || null })
      } catch (_) {
        /* 跳过无效目标 */
      }
      if (targets.length >= 5) break
    }
    if (!targets.length) throw new SpeedTestError(502, 'Fast.com 未返回可用的测速服务器')

    const first = targets[0]
    let location = ''
    const loc = first.location
    if (loc && typeof loc === 'object') {
      const parts = [loc.city, loc.country]
        .map((x) => (typeof x === 'string' ? x.trim() : ''))
        .filter(Boolean)
      if (parts.length) location = parts.join(', ')
    }
    if (!location && typeof first.name === 'string' && first.name.trim()) location = first.name.trim()
    if (!location) location = 'Netflix Fast.com'
    const server = first.url.host || 'fast.com'
    this._log(`Fast.com 已分配 ${targets.length} 个测速目标`)
    return { token, targets, server, server_location: location }
  }

  async _fastcomPing(job, info) {
    const firstUrl = info.targets[0].url
    const ctx = { mode: job._mode, proxyPort: job._proxyPort, job }
    const headers = {
      Accept: '*/*',
      Range: 'bytes=0-1023',
      Origin: 'https://fast.com',
      Referer: 'https://fast.com/',
    }
    this._setPingProgress(job, 18)
    // 预热（忽略失败与状态码）。
    try {
      await httpRequest(firstUrl, {
        ...ctx,
        timeoutMs: 10000,
        headers,
        isStopped: () => job._abort,
        onHeaders: () => true,
        onData: () => false,
      })
    } catch (err) {
      if (job._abort || isAbortError(err)) throw abortError()
    }
    if (job._abort) throw abortError()
    this._setPingProgress(job, 22)

    const latencies = []
    let lastStatus = 0
    for (let i = 0; i < FASTCOM_PING_COUNT; i++) {
      if (job._abort) throw abortError()
      const t0 = monoNow()
      let firstAt = 0
      try {
        const res = await httpRequest(firstUrl, {
          ...ctx,
          timeoutMs: 10000,
          headers,
          isStopped: () => job._abort,
          onHeaders: (status) => {
            lastStatus = status
            return status >= 200 && status < 400
          },
          onData: () => {
            if (!firstAt) firstAt = monoNow()
            return false
          },
        })
        lastStatus = res.status
        if (res.status >= 200 && res.status < 400) {
          const t1 = firstAt || monoNow()
          latencies.push(Math.max(0, t1 - t0))
        }
      } catch (err) {
        if (job._abort || isAbortError(err)) throw abortError()
      }
      const pct = 22 + ((i + 1) / FASTCOM_PING_COUNT) * 78
      this._setPingProgress(job, pct, this._currentLatencyUpdates(latencies))
    }
    if (!latencies.length) {
      throw new SpeedTestError(
        502,
        `延迟测试失败：Fast.com 测速目标无响应${lastStatus ? `（HTTP ${lastStatus}）` : ''}`,
      )
    }
    return { latencies, server: info.server, server_location: info.server_location }
  }

  async _fastcomDownloadPhase(job, info) {
    const targets = info.targets
    const workers = clamp(Math.floor(job._threads) || 1, 1, 100)
    const ctx = { mode: job._mode, proxyPort: job._proxyPort, job }
    const headers = { Accept: '*/*', Origin: 'https://fast.com', Referer: 'https://fast.com/' }

    const worker = async (idx) => {
      let ti = idx % targets.length
      let redirects = 0
      while (!job._phaseOver && !job._abort) {
        const target = targets[ti]
        let res
        let redirectTo = null
        try {
          res = await httpRequest(target.url, {
            ...ctx,
            method: 'GET',
            headers,
            timeoutMs: 10000,
            idleTimeoutMs: 10000,
            isStopped: () => job._phaseOver || job._abort,
            onHeaders: (status, h) => {
              if (status >= 300 && status < 400 && h.location) {
                try {
                  redirectTo = new URL(h.location, target.url)
                } catch (_) {
                  redirectTo = null
                }
                return false
              }
              return status >= 200 && status < 300
            },
            onData: (chunk) => {
              if (job._phaseOver || job._abort) return false
              job.download_bytes += chunk.length
              return true
            },
          })
        } catch (err) {
          if (job._abort || job._phaseOver) return
          job._workerErrors.push(describeNetError(err))
          ti = (ti + 1) % targets.length
          if (!(await abortableSleep(job, 300))) return
          continue
        }
        if (job._abort || job._phaseOver) return
        if (redirectTo && redirects < 3) {
          targets[ti] = { ...target, url: redirectTo, rawUrl: redirectTo.href }
          redirects++
          continue
        }
        if (res.stopped) {
          if (res.status >= 200 && res.status < 300) {
            if (job._phaseOver || job._abort) return
            ti = (ti + 1) % targets.length
            continue
          }
          job._workerErrors.push(`HTTP ${res.status || 0}`)
          ti = (ti + 1) % targets.length
          if (!(await abortableSleep(job, 300))) return
          continue
        }
        redirects = 0
        ti = (ti + 1) % targets.length
        if (!res.bytes) {
          if (!(await abortableSleep(job, 30))) return
        }
      }
    }
    await Promise.all(
      Array.from({ length: workers }, (_, i) =>
        worker(i).catch((err) => {
          if (!job._abort && !job._phaseOver) job._workerErrors.push(describeNetError(err))
        }),
      ),
    )
  }

  // -------------------------------------------------------------------------
  // Ookla
  // -------------------------------------------------------------------------

  async _fetchOoklaRaw({ mode, proxyPort, job }) {
    let url
    try {
      url = new URL(this._ooklaApiUrl)
    } catch (_) {
      throw new Error('服务器列表地址无效')
    }
    let res
    res = await httpRequest(url, {
      mode,
      proxyPort,
      job: job || null,
      collect: true,
      maxBytes: 2 * 1024 * 1024,
      timeoutMs: 15000,
      headers: {
        Accept: 'application/json, text/plain, */*',
        Referer: 'https://www.speedtest.net/',
      },
      isStopped: () => !!(job && (job._phaseOver || job._abort)),
    })
    if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status}`)
    let data
    try {
      data = JSON.parse(res.body.toString('utf8'))
    } catch (_) {
      throw new Error('返回内容不是有效的 JSON')
    }
    if (!Array.isArray(data)) throw new Error('返回格式无效')
    const servers = []
    for (const item of data) {
      if (!item || typeof item.host !== 'string' || !item.host.trim()) continue
      servers.push({
        id: item.id !== undefined && item.id !== null ? item.id : '',
        host: item.host.trim(),
        name: typeof item.name === 'string' ? item.name : '',
        sponsor: typeof item.sponsor === 'string' ? item.sponsor : '',
        cc: typeof item.cc === 'string' ? item.cc : '',
      })
      if (servers.length >= OOKLA_MAX_SERVERS) break
    }
    if (!servers.length) throw new Error('未返回可用服务器')
    return servers
  }

  /**
   * 获取 Ookla 服务器原始列表：代理模式先走代理；失败（如 403）自动回退直连。
   */
  async _fetchOoklaWithFallback({ mode, proxyPort, job }) {
    if (mode !== 'proxy' || !(proxyPort > 0)) {
      try {
        const servers = await this._fetchOoklaRaw({ mode: 'direct', proxyPort: 0, job })
        return { servers, fetched_via: 'direct', fallback: false, note: '' }
      } catch (err) {
        if (job && (job._abort || isAbortError(err))) throw abortError()
        throw new Error(`直连获取失败：${describeNetError(err)}`)
      }
    }
    let proxyReason = ''
    try {
      const servers = await this._fetchOoklaRaw({ mode: 'proxy', proxyPort, job })
      return { servers, fetched_via: 'proxy', fallback: false, note: '' }
    } catch (err) {
      if (job && (job._abort || isAbortError(err))) throw abortError()
      proxyReason = describeNetError(err)
    }
    this._log(`代理获取 Ookla 服务器列表失败（${proxyReason}），回退直连获取列表`)
    try {
      const servers = await this._fetchOoklaRaw({ mode: 'direct', proxyPort: 0, job })
      return {
        servers,
        fetched_via: 'direct',
        fallback: true,
        note: `代理获取服务器列表失败（${proxyReason}），已回退直连获取列表；测速流量仍按所选模式进行`,
      }
    } catch (err) {
      if (job && (job._abort || isAbortError(err))) throw abortError()
      throw new Error(`代理获取失败：${proxyReason}；直连回退也失败：${describeNetError(err)}`)
    }
  }

  async listServers(opts = {}) {
    const options = opts && typeof opts === 'object' ? opts : {}
    let mode = options.mode
    if (mode === undefined || mode === null || mode === '') mode = 'proxy'
    if (mode !== 'proxy' && mode !== 'direct') {
      throw new SpeedTestError(400, '测速模式无效，仅支持 proxy 或 direct')
    }
    const force =
      options.force === true || options.force === 1 || options.force === '1' || options.force === 'true'
    let proxyPort = 0
    if (mode === 'proxy') {
      proxyPort = this._proxyPortValue()
      if (!proxyPort) throw new SpeedTestError(400, '请先连接节点后再使用代理测速')
    }

    const nowMs = Date.now()
    const cachedEntry = this._ooklaCache.get(mode)
    if (!force && cachedEntry && nowMs - cachedEntry.fetchedAt < OOKLA_SERVER_CACHE_TTL_MS) {
      return this._ooklaListResult(mode, cachedEntry, true)
    }

    this._log(`获取 Ookla 测速服务器列表（${mode === 'proxy' ? '代理' : '直连'}）`)
    const fetchedAtMs = Date.now()
    const fetchedAtIso = this._nowIso()
    let fetched
    try {
      fetched = await this._fetchOoklaWithFallback({ mode, proxyPort, job: null })
    } catch (err) {
      if (err instanceof SpeedTestError) throw err
      throw new SpeedTestError(502, `获取 Ookla 测速服务器失败：${describeNetError(err)}`)
    }
    const rawServers = fetched.servers
    this._ooklaRawCache = rawServers.map((s) => ({ ...s }))

    // 并发（最多 8 个）探测 TCP 连通性并计算延迟。
    const pinged = await mapWithConcurrency(rawServers, 8, async (server) => {
      const hp = splitHostPort(server.host, 443)
      let latency = -1
      if (hp.hostname) {
        const tlsProbe = mode === 'proxy' && !/^(127\.|localhost$|\[?::1\]?$)/i.test(hp.hostname)
        latency = await tcpProbe(hp.hostname, hp.port, { mode, proxyPort, timeoutMs: 3000, tlsProbe })
      }
      return { ...server, latency }
    })
    pinged.sort((a, b) => {
      const ar = a.latency >= 0
      const br = b.latency >= 0
      if (ar && br) return a.latency - b.latency
      if (ar) return -1
      if (br) return 1
      return 0
    })
    const entry = {
      servers: pinged,
      fetchedAt: fetchedAtMs,
      fetchedAtIso,
      fetchedVia: fetched.fetched_via,
      fallback: !!fetched.fallback,
      note: fetched.note || '',
      raw: rawServers.map((s) => ({ ...s })),
    }
    this._ooklaCache.set(mode, entry)
    const reachable = pinged.filter((s) => s.latency >= 0).length
    this._log(
      `Ookla 服务器列表：${pinged.length} 个服务器，${reachable} 个可达${fetched.fallback ? '（列表由直连回退获取）' : ''}`,
    )
    return this._ooklaListResult(mode, entry, false)
  }

  _ooklaListResult(mode, entry, cached) {
    const out = {
      mode,
      servers: cloneJson(entry.servers),
      cached: !!cached,
      fetched_at: entry.fetchedAtIso,
      fetched_via: entry.fetchedVia || mode,
      fallback: !!entry.fallback,
    }
    if (entry.note) out.note = entry.note
    return out
  }

  _findOoklaMeta(host) {
    const target = String(host || '').trim()
    if (!target) return null
    if (this._ooklaRawCache) {
      const hit = this._ooklaRawCache.find((s) => s.host === target)
      if (hit) return { ...hit }
    }
    for (const entry of this._ooklaCache.values()) {
      const hit = (entry.raw || []).find((s) => s.host === target)
      if (hit) return { ...hit }
    }
    return null
  }

  async _ooklaCandidates(job) {
    if (job._serverHost) {
      const meta =
        this._findOoklaMeta(job._serverHost) || {
          id: '',
          host: job._serverHost,
          name: job._serverHost,
          sponsor: '',
          cc: '',
        }
      return { candidates: [meta], explicit: true }
    }
    let listed
    try {
      listed = await this.listServers({ mode: job._mode, force: false })
    } catch (err) {
      if (err instanceof SpeedTestError) throw err
      throw new SpeedTestError(502, `获取 Ookla 测速服务器失败：${describeNetError(err)}`)
    }
    const servers = Array.isArray(listed.servers) ? listed.servers : []
    if (!servers.length) throw new SpeedTestError(502, '没有可用的 Ookla 测速服务器')
    const reachable = servers.filter((s) => s.latency >= 0).sort((a, b) => a.latency - b.latency)
    const unreachable = servers.filter((s) => s.latency < 0)
    // 可达服务器优先（延迟升序），随后保留少量不可达服务器用于 WS 握手兜底。
    const candidates = [...reachable, ...unreachable].slice(0, 5)
    return { candidates, explicit: false }
  }

  async _openOoklaWs(job, wsUrl) {
    const ws = await openWebSocket(wsUrl, {
      job,
      mode: job._mode,
      proxyPort: job._proxyPort,
      timeoutMs: 10000,
      insecureTls: true,
    })
    try {
      if (job._abort) throw abortError()
      await ws.send('HI')
      await ws.nextMessage(10000)
      return ws
    } catch (err) {
      try {
        ws.destroy()
      } catch (_) {
        /* ignore */
      }
      if (job._abort || isAbortError(err)) throw abortError()
      throw new Error(`HI 握手失败：${describeNetError(err)}`)
    }
  }

  async _ooklaPing(job, meta) {
    const wsUrl = this._ooklaWsUrl(meta.host)
    const ws = await this._openOoklaWs(job, wsUrl)
    try {
      const latencies = []
      let failures = 0
      for (let i = 0; i < OOKLA_PING_COUNT; i++) {
        if (job._abort) throw abortError()
        const t0 = monoNow()
        let got = false
        try {
          await ws.send(`PING ${Date.now()}`)
          await ws.nextMessage(OOKLA_PING_TIMEOUT_MS, (data, isBinary) => {
            if (isBinary || !data || !data.length) return false
            return data.toString('utf8').trim().startsWith('PONG')
          })
          latencies.push(Math.max(0, monoNow() - t0))
          got = true
        } catch (err) {
          if (job._abort || isAbortError(err)) throw abortError()
          if (err && err.message === 'WebSocket 连接已关闭') throw new Error('WebSocket 连接已关闭')
        }
        if (!got) failures++
        const pct = ((i + 1) / OOKLA_PING_COUNT) * 100
        this._setPingProgress(job, pct, this._currentLatencyUpdates(latencies))
        if (failures >= 3 && latencies.length === 0) break
        if (failures >= 6) break
        // 后续 PING 失败过多时提前结束，避免长时间卡在坏连接上。
      }
      if (!latencies.length) throw new Error('全部 PING 请求均未收到 PONG 响应')
      const fields = ooklaServerFields(meta)
      return { latencies, ...fields }
    } finally {
      try {
        ws.close()
      } catch (_) {
        /* ignore */
      }
    }
  }

  async _ooklaPingPhase(job) {
    const { candidates, explicit } = await this._ooklaCandidates(job)
    if (!candidates.length) throw new SpeedTestError(502, '没有可用的 Ookla 测速服务器')
    const tried = []
    for (const meta of candidates) {
      if (job._abort) throw abortError()
      const fields = ooklaServerFields(meta)
      job.server = fields.server
      job.server_location = fields.server_location
      job.updated_at = this._nowIso()
      try {
        this._log(`尝试 Ookla 服务器：${fields.server}${fields.server_location && fields.server_location !== fields.server ? `（${fields.server_location}）` : ''}`)
        const res = await this._ooklaPing(job, meta)
        job._ooklaServer = meta
        job.server = res.server
        job.server_location = res.server_location
        job.updated_at = this._nowIso()
        return res
      } catch (err) {
        if (job._abort || isAbortError(err)) throw abortError()
        tried.push(`${fields.server || meta.host}：${err.message || describeNetError(err)}`)
        if (explicit) break
      }
    }
    const detail = tried.length ? tried[0] : '无可用服务器'
    throw new SpeedTestError(502, `延迟测试失败：无法连接 Ookla 测速服务器（${detail}）`)
  }

  async _openOoklaConnections(job, wsUrl, count) {
    const attempt = async () => {
      if (job._abort) return null
      try {
        return await this._openOoklaWs(job, wsUrl)
      } catch (err) {
        if (job._abort || isAbortError(err)) return null
        job._workerErrors.push(describeNetError(err))
        return null
      }
    }
    const results = await Promise.all(Array.from({ length: count }, () => attempt()))
    return results.filter(Boolean)
  }

  async _ooklaDownloadPhase(job) {
    const meta = job._ooklaServer
    if (!meta) throw new SpeedTestError(502, 'Ookla 测速服务器未选择')
    const wsUrl = this._ooklaWsUrl(meta.host)
    const wsList = await this._openOoklaConnections(job, wsUrl, OOKLA_CONNECTIONS)
    if (job._abort) {
      for (const ws of wsList) {
        try {
          ws.destroy()
        } catch (_) {
          /* ignore */
        }
      }
      throw abortError()
    }
    if (!wsList.length) throw new SpeedTestError(502, '下载测速失败：无法建立 Ookla 连接')

    let running = true
    for (const ws of wsList) {
      let inflight = false
      let wantMore = true
      const sendNext = () => {
        if (!running || inflight || !wantMore) return
        wantMore = false
        inflight = true
        ws.send(`DOWNLOAD ${OOKLA_DOWNLOAD_PACKET}`).then(
          () => {
            inflight = false
            if (wantMore && running) sendNext()
          },
          () => {
            inflight = false
          },
        )
      }
      ws.onmessage = (payload) => {
        if (!running) return
        job.download_bytes += payload.length
        wantMore = true
        sendNext()
      }
      sendNext()
    }

    await new Promise((resolve) => {
      if (job._phaseOver || job._abort) {
        resolve()
        return
      }
      const wake = () => resolve()
      job._phaseWaiters.add(wake)
    })
    running = false
    for (const ws of wsList) {
      try {
        ws.destroy()
      } catch (_) {
        /* ignore */
      }
    }
  }

  _ooklaUploadPump(job, ws, payload) {
    const MAX_INFLIGHT = 4
    let inflight = 0
    let wake = null
    const pending = new Set()
    const notify = () => {
      if (wake) {
        const w = wake
        wake = null
        w()
      }
    }
    const waitWake = () =>
      new Promise((resolve) => {
        wake = resolve
        const t = setTimeout(resolve, 5)
        t.unref?.()
      })
    ws.onmessage = () => {}
    ws.onclose = () => notify()

    return (async () => {
      while (!job._phaseOver && !job._abort) {
        while (inflight >= MAX_INFLIGHT && !job._phaseOver && !job._abort) {
          await waitWake()
        }
        if (job._phaseOver || job._abort) break
        inflight++
        const p = ws
          .send(payload)
          .then(
            () => {
              job.upload_bytes += payload.length
            },
            () => {},
          )
          .finally(() => {
            inflight--
            pending.delete(p)
            notify()
          })
        pending.add(p)
      }
      await Promise.allSettled(Array.from(pending))
    })()
  }

  async _ooklaUploadPhase(job) {
    const meta = job._ooklaServer
    if (!meta) throw new SpeedTestError(502, 'Ookla 测速服务器未选择')
    const wsUrl = this._ooklaWsUrl(meta.host)
    const payload = getOoklaUploadPayload()
    const wsList = await this._openOoklaConnections(job, wsUrl, OOKLA_CONNECTIONS)
    if (job._abort) {
      for (const ws of wsList) {
        try {
          ws.destroy()
        } catch (_) {
          /* ignore */
        }
      }
      throw abortError()
    }
    if (!wsList.length) throw new SpeedTestError(502, '上传测速失败：无法建立 Ookla 连接')
    const pumps = wsList.map((ws) => this._ooklaUploadPump(job, ws, payload))
    await new Promise((resolve) => {
      if (job._phaseOver || job._abort) {
        resolve()
        return
      }
      const wake = () => resolve()
      job._phaseWaiters.add(wake)
    })
    for (const ws of wsList) {
      try {
        ws.destroy()
      } catch (_) {
        /* ignore */
      }
    }
    await Promise.allSettled(pumps)
  }

  async _executeOokla(job) {
    job.threads = OOKLA_CONNECTIONS
    job._threads = OOKLA_CONNECTIONS
    await this._runPingPhase(job, () => this._ooklaPingPhase(job))
    await this._runMeasuredPhase(job, 'download', () => this._ooklaDownloadPhase(job))
    await this._runMeasuredPhase(job, 'upload', () => this._ooklaUploadPhase(job))
  }
}

module.exports = { SpeedTestService, SpeedTestError }
