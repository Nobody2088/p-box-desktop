'use strict'
const { BlockList, isIP } = require('node:net')
const dns = require('node:dns/promises')
const https = require('node:https')
const { runtimeOutbound } = require('./config/nodes.cjs')
const egress = require('./config/egress.cjs')
const mieru = require('./config/mieru-front.cjs')
const probe = require('./node-probe.cjs')
const { normalizePlace } = require('./place-names.cjs')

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

async function requestIpwho(url, options, signal) {
  const res = await new Promise((resolve, reject) => {
    https.get(url, {
      ...options, signal,
      headers: { Accept: 'application/json', Connection: 'close' },
    }, resolve).on('error', reject)
  })
  if (res.statusCode !== 200 || !/^application\/json\b/i.test(res.headers['content-type'] || '')) {
    res.destroy()
    throw Error('response')
  }
  let data = ''
  for await (const chunk of res) {
    data += chunk.toString()
    if (data.length > 4096) throw Error('length')
  }
  if (!res.complete) throw Error('response')
  const result = JSON.parse(data)
  if (result?.success !== true) throw Error('response')
  return result
}

// Exit address and its geolocation come from the same request through the
// node, so the displayed city always belongs to the measured exit IP.
async function exitDetails(port, signal, lang = 'zh-CN') {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('port')
  const agent = probe.agentFor(port, 8000)
  try {
    const result = await requestIpwho(
      `https://ipwho.is/?lang=${geoLanguage(lang)}&fields=${GEO_FIELDS}`,
      { agent },
      signal,
    )
    if (!publicIp(result.ip)) throw Error('address')
    return { ip: result.ip, geo: normalizePlace(result, geoLanguage(lang)) }
  } finally { agent.destroy() }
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
    const result = await requestIpwho(
      `https://ipwho.is/${encodeURIComponent(ip)}?lang=${language}&fields=${GEO_FIELDS}`,
      { agent: false },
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

async function inspect(engine, id, current, socket, lang = 'zh-CN') {
  const controller = new AbortController()
  const timeout = AbortSignal.timeout(14000)
  const signal = AbortSignal.any([controller.signal, engine._probeAbort.signal, timeout])
  const cancel = () => controller.abort()
  socket?.once('close', cancel)
  try {
    const path = await pathFor(engine, id, current)
    const child = engine.child
    const entry = path[0].server
    const target = path.at(-1).server
    const entryCandidates = candidates(entry)
    const targetCandidates = target !== entry ? candidates(target) : Promise.resolve([])
    const exitProbe = engine._withProbeCore([path.at(-1)], ([port]) => exitDetails(port, signal, lang), signal, [],
      (_, ...args) => fixedConfig(path, ...args)).catch(() => null)
    const [entryIps, targetIps, exitInfo, entryGeo, targetGeo] = await Promise.all([
      entryCandidates, targetCandidates,
      exitProbe,
      entryCandidates.then(ips => ips[0] ? lookupPlace(ips[0], lang, signal) : null),
      targetCandidates.then(ips => ips[0] ? lookupPlace(ips[0], lang, signal) : null),
    ])
    const exit = exitInfo?.ip || null
    const hops = path.length - 1
    if ((current && engine.child !== child) || JSON.stringify(path) !== JSON.stringify(await pathFor(engine, id, current))) throw Error('changed')
    return { entryIps, targetIps: entry === target ? entryIps : targetIps, hops,
      candidate:!isIP(entry), targetCandidate:!isIP(target), exit, error:exit ? null : timeout.aborted ? 'timeout' : 'failed',
      entryGeo, targetGeo: hops > 0 ? (target === entry ? entryGeo : targetGeo) : null,
      exitGeo: exitInfo?.geo || null }
  } finally { socket?.off('close', cancel) }
}
module.exports = { inspect, exitAddress, exitDetails, lookupPlace, publicIp, pathFor, fixedConfig, candidates }
