'use strict'
const { BlockList, isIP } = require('node:net')
const dns = require('node:dns/promises')
const https = require('node:https')
const { createHash } = require('node:crypto')
const { runtimeOutbound } = require('./config/nodes.cjs')
const egress = require('./config/egress.cjs')
const mieru = require('./config/mieru-front.cjs')
const probe = require('./node-probe.cjs')
const { normalizePlace } = require('./place-names.cjs')
const { countryForIp } = require('./node-country.cjs')

// Do not report local, documentation, transition, benchmark or multicast addresses as public exits.
const special = new BlockList()
for (const range of ['0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16',
  '172.16.0.0/12','192.0.0.0/24','192.0.2.0/24','192.88.99.0/24','192.168.0.0/16',
  '198.18.0.0/15','198.51.100.0/24','203.0.113.0/24','224.0.0.0/3',
  '2001::/23','2001:db8::/32','2002::/16','3fff::/20']) {
  const [ip, prefix] = range.split('/')
  special.addSubnet(ip, Number(prefix), isIP(ip) === 6 ? 'ipv6' : 'ipv4')
}
function publicIp(ip) {
  if (typeof ip !== 'string' || ip.includes('%')) return false
  if (isIP(ip) === 4) return !special.check(ip)
  return isIP(ip) === 6 && /^[23][a-f0-9]{3}:/i.test(ip) && !special.check(ip, 'ipv6')
}

const GEO_FIELDS = 'success,ip,country,country_code,city'
function geoLanguage(lang) {
  return String(lang || '').toLowerCase().startsWith('en') ? 'en' : 'zh-CN'
}

// Classify an outbound failure reported by the isolated core itself. These are
// node/path failures, not query-provider failures; never show raw core lines.
function classifyPathFailure(classification, line = '') {
  const stage = /xhttp stage=([a-z-]+)/i.exec(String(line))?.[1]?.toLowerCase()
  if (stage === 'tls') return 'path_tls'
  if (stage === 'dial' || stage === 'create') return 'path_timeout'
  if (classification === 'reality') return 'path_reality'
  if (classification === 'tls') return 'path_tls'
  if (classification === 'dns' || classification === 'ipv6') return 'path_dns'
  if (classification === 'timeout' || classification === 'core') return 'path_timeout'
  return 'path_connection'
}

async function requestJson(url, agent, signal) {
  signal.throwIfAborted()
  const res = await new Promise((resolve, reject) => {
    https.get(url, {
      agent, signal,
      headers: { Accept: 'application/json', 'User-Agent': 'P-BOX Desktop', 'Cache-Control': 'no-cache', Connection: 'close' },
    }, resolve).on('error', reject)
  })
  if (res.statusCode === 429) {
    const retry = res.headers['retry-after']
    const wait = /^\d+$/.test(retry) ? Number(retry)*1000 : Date.parse(retry)-Date.now()
    res.destroy()
    throw Object.assign(Error('rate'), { code:'IP_RATE', wait:Math.min(300000,Math.max(1000,wait || 30000)) })
  }
  if (res.statusCode !== 200 || !/^application\/json\b/i.test(res.headers['content-type'] || '')) {
    res.destroy()
    throw Error('response')
  }
  const chunks = []
  let bytes = 0
  for await (const chunk of res) {
    bytes += Buffer.byteLength(chunk)
    if (bytes > 4096) throw Error('length')
    chunks.push(Buffer.from(chunk))
  }
  signal.throwIfAborted()
  if (!res.complete) throw Error('response')
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

// Short-lived, bounded process-local data. Never cache an exit address or
// keep node configurations in a persistent key.
const sessions = new WeakMap()
function remember(map, key, value) {
  if (map.size >= 128) map.delete(map.keys().next().value)
  map.set(key, value)
}

// Try one service at a time, always over the same fixed outbound. The sum
// of deadlines fits the overall budget including temporary core startup.
async function exitDetails(port, signal = AbortSignal.timeout(26000), lang = 'zh-CN', cooldown = new Map(), pathId = '', nodePath = null) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('port')
  const primary = `https://ipwho.is/?lang=${geoLanguage(lang)}&fields=${GEO_FIELDS}`
  // Give the first provider enough time for a slow mobile/transoceanic node
  // (the old working implementation allowed 8s). The core reports node-level
  // failures independently; those abort the current attempt and skip fallbacks.
  const providers = [[primary,16000], ['https://api64.ipify.org/?format=json',3500],
    ['https://ipinfo.io/json',3500], ['https://ipapi.co/json/',3500]]
  let lastError
  for (const [url,ms] of providers) {
    signal.throwIfAborted()
    const key = pathId+':'+new URL(url).hostname
    if (cooldown.get(key)>Date.now()) continue
    const deadline = AbortSignal.timeout(ms)
    const agent = probe.agentFor(port, ms)
    // agent-base otherwise infers the protocol from a JS stack trace.
    agent.protocol = 'https:'
    try {
      const attemptSignal = nodePath?.abort
        ? AbortSignal.any([signal, deadline, nodePath.abort.signal])
        : AbortSignal.any([signal, deadline])
      const result = await requestJson(url, agent, attemptSignal)
      if (!publicIp(result?.ip) || result.error || result.success === false || (url === primary && result.success !== true)) throw Error('response')
      if (url === primary) return { ip: result.ip, geo: normalizePlace(result, geoLanguage(lang)) }
      // Never submit a measured exit to a direct location lookup.
      const countryCode = countryForIp(result.ip)
      return { ip: result.ip, geo: countryCode ? { countryCode, city:'', country:'' } : null }
    } catch (err) {
      signal.throwIfAborted()
      if (nodePath?.state?.reason) {
        throw Object.assign(Error('node path failure'), { code:'IP_PATH', pathReason:nodePath.state.reason })
      }
      if (err.code === 'IP_RATE') {
        remember(cooldown,key,Date.now()+err.wait)
        lastError = err
      } else if (nodePath && /Proxy connection timed out|SOCKS5?.*(?:timeout|refused|closed)/i.test(String(err?.message||''))) {
        // The local SOCKS request never established a tunnel. Trying another
        // provider through the same broken path only multiplies the wait.
        throw Object.assign(Error('node path failure'), { code:'IP_PATH', pathReason:'path_timeout' })
      }
      else lastError = deadline.aborted ? deadline.reason : err
    } finally { agent.destroy() }
  }
  // A mixed set of timeouts, invalid replies and 429s does not prove rate limiting.
  throw lastError || Object.assign(Error('rate'),{code:'IP_RATE'})
}

async function exitAddress(port, signal) {
  return (await exitDetails(port, signal)).ip
}

// Entry candidates are server-side addresses, not a measured exit. They are
// geolocated directly and best-effort: failure must never hide the IP itself.
async function lookupPlace(ip, lang = 'zh-CN', signal, timeoutMs = 4000) {
  if (!publicIp(ip)) return null
  const timeout = AbortSignal.timeout(timeoutMs)
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
  try {
    const language = geoLanguage(lang)
    const result = await requestJson(
      `https://ipwho.is/${encodeURIComponent(ip)}?lang=${language}&fields=${GEO_FIELDS}`,
      false,
      requestSignal,
    )
    if (result.ip !== ip) return null
    return normalizePlace(result, language)
  } catch {
    return null
  }
}

async function candidates(server) {
  if (isIP(server)) return [server]
  let timer
  try {
    const answers = await Promise.race([
      dns.lookup(server, { all: true, verbatim: true }),
      new Promise(resolve => { timer = setTimeout(() => resolve([]), 3000) })
    ])
    return [...new Set(answers.map(a => a.address).filter(ip => isIP(ip)))].slice(0, 12)
  } catch { return [] } finally { clearTimeout(timer) }
}

// Probe a fixed path, with no selector or alternative direct outbound.
async function pathFor(engine, id, current) {
  const state = engine.state
  const find = key => state.nodes.find(n => n.id === key && n.enabled !== false)
  const node = find(id)
  if (!node) throw Error('node')
  const subscriptionFronts = mieru.resolve(state)
  const front = mieru.frontFor(subscriptionFronts, node)
  const hops = front ? [front] : []
  if (current) {
    const p = state.egress
    if (!engine.running || engine.settings.mode === 'direct') throw Error('offline')
    const following = egress.following(p)
    if (following && p.enabled && p.strategy !== 'failover') throw Error('balanced')
    const res = await engine._coreRequest('GET', '/proxies', {timeout:2000})
    const proxies = res.data?.proxies
    const selected = proxies?.proxy?.now
    const tag = following ? proxies?.['proxy-main']?.now : selected
    if (res.status !== 200 || !tag || following !== (selected === 'proxy-main') ||
        (engine._egressAliases?.get(tag) || tag) !== node.name) throw Error('changed')
    if (following && p.frontEnabled) {
      if (front || !p.fronts.length) throw Error('front')
      for (const key of p.fronts) {
        const hop = find(key)
        if (!hop || mieru.frontFor(subscriptionFronts, hop)) throw Error('front')
        hops.push(hop)
      }
    }
  }
  const path = [...hops, node]
  if (new Set(path.map(n => n.id)).size !== path.length ||
      path.some(n => !n.config?.server || n.config.detour || ['direct','block','dns','selector','urltest','loadbalance','failover'].includes(n.config.type))) throw Error('invalid')
  return path.map(n => ({id:n.id, server:n.config.server, config:structuredClone(runtimeOutbound(n))}))
}

function fixedConfig(path, ports, controller, secret) {
  const config = probe.config([path.at(-1)], ports, controller, secret)
  config.outbounds = path.map(({config}, i) => ({
    ...config, tag: i === path.length - 1 ? 'out-0' : 'hop-' + i,
    ...(i ? {detour:'hop-' + (i - 1)} : {})
  })).reverse()
  if (!config.dns && config.outbounds.some(o=>o.tls?.ech?.enabled&&!o.tls.ech.config?.length)) {
    config.dns={servers:[{type:'local',tag:'ech-local'}]}
    config.route.default_domain_resolver='ech-local'
  }
  return config
}

async function measure(engine, path, lang, signal, session, pathId) {
    async function location(ips) {
      if (!ips[0]) return null
      const key = lang+':'+ips[0]
      const hit = session.places.get(key)
      if (hit?.until>Date.now()) return hit.value
      const value = await lookupPlace(ips[0],lang,signal)
      if (value) remember(session.places,key,{value,until:Date.now()+600000})
      return value
    }
    const entry = path[0].server
    const target = path.at(-1).server
    const entryCandidates = candidates(entry)
    const targetCandidates = target !== entry ? candidates(target) : Promise.resolve([])
    const failures = []
    let reason, measuring = false
    const nodePathState = {}
    const nodePathAbort = new AbortController()
    const onFailure = (index, classification, line) => {
      if (index !== 0 || nodePathState.reason) return
      nodePathState.reason = classifyPathFailure(classification, line)
      nodePathAbort.abort()
    }
    const exitProbe = engine._withProbeCore([path.at(-1)], ([port]) => {
      measuring = true
      return exitDetails(port, signal, lang, session.cooldown, pathId, { abort:nodePathAbort, state:nodePathState })
    }, signal, failures, (_, ...args) => fixedConfig(path, ...args), onFailure).catch(err => {
      // Only return a fixed category; a raw exception may include a server or credential.
      if (err?.code === 'IP_PATH') reason = err.pathReason || 'path_connection'
      else if (signal.aborted || err?.name === 'TimeoutError' || err?.code === 'ETIMEDOUT') reason = 'timeout'
      else if (err?.code === 'IP_RATE') reason = 'rate'
      else if (err?.code === 'PROBE_CONFIG') reason = 'config'
      else if (Object.hasOwn(probe.failureLabels, failures[0])) reason = classifyPathFailure(failures[0], '')
      else if (err?.code === 'PROBE_CORE' || !measuring) reason = 'core'
      else if (/^ERR_(TLS|SSL)|CERT_/.test(err?.code || '')) reason = 'tls'
      else reason = 'provider'
      return null
    })
    const [entryIps, targetIps, exitInfo, entryGeo, targetGeo] = await Promise.all([
      entryCandidates, targetCandidates,
      exitProbe,
      entryCandidates.then(location), targetCandidates.then(location),
    ])
    const exit = exitInfo?.ip || null
    const hops = path.length - 1
    return { entryIps, targetIps: entry === target ? entryIps : targetIps, hops,
      candidate:!isIP(entry), targetCandidate:!isIP(target), exit, reason, error:exit ? null : reason === 'timeout' ? 'timeout' : 'failed',
      entryGeo, targetGeo: hops > 0 ? (target === entry ? entryGeo : targetGeo) : null,
      exitGeo: exitInfo?.geo || null }
}

async function inspect(engine, id, current, socket, lang = 'zh-CN') {
  let session = sessions.get(engine)
  if (!session) {
    session = { jobs:new Map(), places:new Map(), cooldown:new Map() }
    sessions.set(engine,session)
  }
  let job, cancelled = false
  const cancel = () => {
    if (cancelled) return
    cancelled = true
    if (job && --job.users===0) job.controller.abort()
  }
  socket?.once('close',cancel)
  try {
    const child = engine.child
    const path = await pathFor(engine,id,current)
    if (cancelled || socket?.destroyed || (current && child!==engine.child)) throw Error('changed')
    const pathId = createHash('sha256').update(JSON.stringify(path)).digest('hex')
    const language = geoLanguage(lang), key = pathId+':'+language
    job = session.jobs.get(key)
    if (!job || job.child!==child || job.controller.signal.aborted) {
      const controller = new AbortController()
      const signal = AbortSignal.any([controller.signal, engine._probeAbort.signal, AbortSignal.timeout(28000)])
      job = { controller, child, users:0 }
      job.promise = measure(engine,path,language,signal,session,pathId).finally(()=>{
        if (session.jobs.get(key)===job) session.jobs.delete(key)
      })
      session.jobs.set(key,job)
    }
    job.users++
    const result = await job.promise
    engine._probeAbort.signal.throwIfAborted()
    if (cancelled || JSON.stringify(path)!==JSON.stringify(await pathFor(engine,id,current)) ||
        (current && child!==engine.child)) throw Error('changed')
    return result
  } finally {
    socket?.off('close',cancel)
    if (job && !cancelled) job.users--
  }
}
module.exports = { inspect, exitAddress, exitDetails, lookupPlace, publicIp, pathFor, fixedConfig, candidates }
