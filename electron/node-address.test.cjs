'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const net = require('node:net')
const https = require('node:https')
const { Readable } = require('node:stream')
const { EventEmitter } = require('node:events')
const { StandaloneEngine } = require('./engine.cjs')
const { inspect, publicIp, pathFor, fixedConfig, candidates, exitAddress, lookupPlace } = require('./node-address.cjs')
const { normalizeCityName, normalizePlace } = require('./place-names.cjs')

const node = (id, type = 'socks') => ({
  id, name: id, type, enabled: true, server: '127.0.0.1',
  config:{type,server:'127.0.0.1',server_port:1}
})
function engine() {
  const state = {nodes:[node('a'),node('b'),node('c')],subscriptions:[]}
  return {state,running:true,settings:{mode:'rule'},_probeAbort:new AbortController(),_probePorts:new Set(),
    _coreRequest:async () => ({status:200,data:{proxies:{proxy:{now:'a'}}}})}
}

test('validates public v4/v6 without accepting private or reserved exits', async () => {
  for (const ip of ['8.8.8.8','2606:4700:4700::1111']) assert(publicIp(ip))
  for (const ip of [undefined,'','not-ip','127.0.0.1','0.0.0.0','10.0.1.2','192.168.1.1','198.18.0.1','100.65.3.1','203.0.113.1','255.255.255.255','::1','::ffff:8.8.8.8','fe80::1%en0','fc00::','2001:db8::9','2002::1']) assert(!publicIp(ip))
  assert.deepEqual(await candidates('::1'),['::1'])
})

test('place names are normalized to simplified Chinese while English stays unchanged', () => {
  for (const [input, lang, expected] of [
    ['東京都', 'zh-CN', '东京'], ['Tokyo', 'en', 'Tokyo'], ['臺北市', 'zh-CN', '台北'],
    ['聖荷西', 'zh-CN', '圣何塞'], ['舊金山', 'zh-CN', '旧金山'], ['首爾', 'zh-CN', '首尔'],
    ['大聖保羅都會區', 'zh-CN', '圣保罗'], ['橫濱', 'zh-CN', '横滨'],
    ['神奈川縣', 'zh-CN', '神奈川'], ['京都府', 'zh-CN', '京都'], ['北海道', 'zh-CN', '北海道'],
  ]) {
    assert.equal(normalizeCityName(input, lang), expected)
  }
  assert.deepEqual(normalizePlace({ success:true, country:'日本', country_code:'JP', city:'東京都' }, 'zh-CN'),
    { country:'日本', countryCode:'JP', city:'东京' })
  assert.equal(normalizePlace({ success:false }, 'zh-CN'), null)
  assert.equal(normalizePlace({ success:true, country_code:'ZZ' }, 'zh-CN').city, '')
})

test('entry location lookup is direct, language-aware and best-effort', async t => {
  const calls = []
  t.mock.method(https, 'get', (url, options, cb) => {
    calls.push({ url: String(url), agent: options.agent })
    const english = String(url).includes('lang=en')
    const parsed = new URL(String(url))
    const ip = parsed.pathname === '/' ? '177.3.92.6' : decodeURIComponent(parsed.pathname.slice(1))
    const body = ip === '104.206.10.171'
      ? { success:true, ip, country:'美国', country_code:'US', city:'洛杉磯' }
      : english
        ? { success:true, ip, country:'Japan', country_code:'JP', city:'Tokyo' }
        : { success:true, ip, country:'日本', country_code:'JP', city:'東京都' }
    const res = Readable.from([JSON.stringify(body)])
    Object.assign(res, { statusCode:200, headers:{'content-type':'application/json'}, complete:true })
    cb(res)
    return new EventEmitter()
  })
  assert.equal(await lookupPlace('127.0.0.1', 'zh-CN'), null)
  assert.equal(calls.length, 0)
  assert.deepEqual(await lookupPlace('177.3.92.6', 'zh-CN'),
    { country:'日本', countryCode:'JP', city:'东京' })
  assert.deepEqual(await lookupPlace('177.3.92.6', 'en-US'),
    { country:'Japan', countryCode:'JP', city:'Tokyo' })
  assert.deepEqual(await lookupPlace('104.206.10.171', 'zh-CN'),
    { country:'美国', countryCode:'US', city:'洛杉矶' })
  assert.equal(calls.length, 3)
  assert.equal(calls.every(call => call.agent === false), true)
  assert.match(calls[0].url, /\/177\.3\.92\.6\?lang=zh-CN&fields=success,ip,country,country_code,city$/)
  assert.match(calls[1].url, /lang=en&fields=success,ip,country,country_code,city$/)
})

test('inspect reports entry and measured exit locations from separate requests', async t => {
  const e = engine()
  const publicNode = { ...node('a'), server:'177.3.92.6', config:{ type:'socks', server:'177.3.92.6', server_port:1 } }
  e.state.nodes = [publicNode, node('b'), node('c')]
  e._withProbeCore = async (_path, fn) => fn([23450])
  const calls = []
  t.mock.method(https, 'get', (url, options, cb) => {
    calls.push({ url: String(url), agent: options.agent })
    const body = options.agent
      ? { success:true, ip:'104.206.10.171', country:'美国', country_code:'US', city:'洛杉磯' }
      : { success:true, ip:'177.3.92.6', country:'日本', country_code:'JP', city:'東京都' }
    const res = Readable.from([JSON.stringify(body)])
    Object.assign(res, { statusCode:200, headers:{'content-type':'application/json'}, complete:true })
    cb(res)
    return new EventEmitter()
  })
  const data = await inspect(e, 'a', false, undefined, 'zh-CN')
  assert.equal(data.exit, '104.206.10.171')
  assert.equal(data.error, null)
  assert.deepEqual(data.entryGeo, { country:'日本', countryCode:'JP', city:'东京' })
  assert.deepEqual(data.exitGeo, { country:'美国', countryCode:'US', city:'洛杉矶' })
  assert.equal(data.candidate, false)
  assert.equal(calls.length, 2)
  assert.equal(calls.filter(call => call.agent && call.agent.proxy).length, 1)
  assert.equal(calls.filter(call => call.agent === false).length, 1)
})

test('a GeoIP failure keeps the measured IP and probe success intact', async t => {
  const e = engine()
  e.state.nodes[0] = { ...node('a'), server:'177.3.92.6', config:{ type:'socks', server:'177.3.92.6', server_port:1 } }
  e._withProbeCore = async (_path, fn) => fn([23450])
  t.mock.method(https, 'get', (url, options, cb) => {
    const body = options.agent
      ? { success:true, ip:'104.206.10.171' }
      : { success:false, message:'fixture failure' }
    const res = Readable.from([JSON.stringify(body)])
    Object.assign(res, { statusCode:200, headers:{'content-type':'application/json'}, complete:true })
    cb(res)
    return new EventEmitter()
  })
  const data = await inspect(e, 'a', false, undefined, 'zh-CN')
  assert.equal(data.exit, '104.206.10.171')
  assert.equal(data.error, null)
  assert.equal(data.entryGeo, null)
  assert.equal(data.exitGeo, null)
})

test('current fixed path respects failover chain, refuses direct and multi-exit', async () => {
  const e=engine()
  e.state.egress={follow:true,enabled:true,strategy:'failover',primary:'a',frontEnabled:true,fronts:['b','c']}
  e._egressAliases=new Map([['pb-hop-tag','a']])
  e._coreRequest=async()=>({status:200,data:{proxies:{proxy:{now:'proxy-main'},'proxy-main':{now:'pb-hop-tag'}}}})
  const path=await pathFor(e,'a',true)
  assert.deepEqual(path.map(x=>x.id),['b','c','a'])
  const cfg=fixedConfig(path,[23450],23451,'fixture')
  assert.deepEqual(cfg.outbounds.map(x=>[x.tag,x.detour]),[['out-0','hop-1'],['hop-1','hop-0'],['hop-0',undefined]])
  assert.equal(cfg.inbounds.length,1)
  assert.equal(cfg.inbounds[0].listen,'127.0.0.1')
  assert.equal(cfg.route.rules[0].outbound,'out-0')
  assert(!cfg.outbounds.some(o=>o.type==='direct'))
  assert.equal((await pathFor(e,'a',false)).length,1)
  await assert.rejects(pathFor(e,'c',true))
  e.state.egress.strategy='round-robin'
  await assert.rejects(pathFor(e,'a',true))
  e.settings.mode='direct'
  await assert.rejects(pathFor(e,'a',true))
})

test('Mieru entry is the saved front, direct control items and invalid fronts are rejected',async()=>{
  const e=engine()
  e.state.nodes=[node('a','mieru'),node('b','vless')].map(n=>({...n,subscriptionId:'sub'}))
  e.state.subscriptions=[{id:'sub',mieruFrontId:'b'}]
  assert.deepEqual((await pathFor(e,'a',false)).map(x=>x.id),['b','a'])
  e.state.nodes[1].enabled=false
  await assert.rejects(pathFor(e,'a',false))
  e.state.subscriptions=[]
  e.state.nodes=[node('a','direct')]
  await assert.rejects(pathFor(e,'a',false))
})

test('ignore result if live selector changes while checking an IP', async()=>{
  const e=engine()
  e._withProbeCore=async()=>{
    e._coreRequest=async()=>({status:200,data:{proxies:{proxy:{now:'b'}}}})
    return '8.8.8.8'
  }
  await assert.rejects(inspect(e,'a',true))
})

test('strict HTTPS response, explicit SOCKS agent, no redirects or fallback',async t=>{
  let status=200, body='{"ip":"8.8.8.8","success":true}'
  const calls=[]
  t.mock.method(https,'get',(url,options,cb)=>{
    calls.push(url)
    assert.equal(options.agent.proxy.host,'127.0.0.1')
    assert.equal(options.agent.proxy.port,12345)
    const res=Readable.from([body])
    Object.assign(res,{statusCode:status,headers:{'content-type':'application/json'},complete:true})
    cb(res)
    return new EventEmitter()
  })
  const check=()=>exitAddress(12345,AbortSignal.timeout(1000))
  assert.equal(await check(),'8.8.8.8')
  status=302;await assert.rejects(check())
  status=200;body='{"ip":"127.0.0.1","success":true}';await assert.rejects(check())
  body='x'.repeat(5000);await assert.rejects(check())
  assert.equal(calls.length,4)
  assert.equal(new Set(calls).size,1)
})

test('real temporary core: rejected loopback SOCKS destination never falls back to direct', {skip:!process.env.PBOX_TEST_CORE},async t=>{
  const e=engine(), server=net.createServer(socket=>{socket.once('data',()=>socket.destroy())})
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  t.after(()=>server.close())
  e.state.nodes[0].config.server_port=server.address().port
  e.coreBin=()=>process.env.PBOX_TEST_CORE
  e._withProbeCore=StandaloneEngine.prototype._withProbeCore
  const initial=structuredClone(e.state)
  let connections=0
  server.on('connection',()=>connections++)
  const data=await inspect(e,'a',false)
  assert(connections>0)
  assert.equal(data.exit,null)
  assert.equal(data.error,'failed')
  assert.equal(e._probePorts.size,0)
  assert.deepEqual(e.state,initial)
})
