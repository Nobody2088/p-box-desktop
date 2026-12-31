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

test('strict HTTPS responses, only fixed providers via SOCKS, never follow redirects or fall back to direct',async t=>{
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
  assert.equal(calls.length,13)
  assert.deepEqual([...new Set(calls.map(u=>new URL(u).hostname))],['ipwho.is','api64.ipify.org','ipinfo.io','ipapi.co'])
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

test('home and node dialog can measure a public exit when the GeoIP endpoint is rate-limited', async t=>{
  const e=engine(), calls=[]
  e._withProbeCore=async (_,measure)=>measure([23450])
  t.mock.method(https,'get',(url,options,cb)=>{
    const host=new URL(url).hostname
    calls.push([host,options.agent?.proxy?.port])
    const blocked=host==='ipwho.is'
    const res=Readable.from([blocked?'Too many requests':'{"ip":"8.8.8.8"}'])
    Object.assign(res,{statusCode:blocked?429:200,headers:{'content-type':blocked?'text/plain':'application/json'},complete:true})
    cb(res)
    return new EventEmitter()
  })
  for(const current of [true,false]){
    calls.length=0
    const data=await inspect(e,'a',current)
    assert.equal(data.exit,'8.8.8.8')
    assert.equal(data.error,null)
    // The modal reuses the primary service's 429 cooldown for this node.
    assert.deepEqual(calls,current ? [['ipwho.is',23450],['api64.ipify.org',23450]] : [['api64.ipify.org',23450]])
  }
})

test('fragmented UTF-8 locations do not corrupt the exit city',async t=>{
  const e=engine()
  e._withProbeCore=async (_,measure)=>measure([23450])
  t.mock.method(https,'get',(_,options,cb)=>{
    const data=Buffer.from(JSON.stringify({success:true,ip:'8.8.8.8',country_code:'JP',city:'東京'}))
    const cut=data.indexOf('東')+1
    const res=Readable.from([data.subarray(0,cut),data.subarray(cut)])
    Object.assign(res,{statusCode:200,headers:{'content-type':'application/json; charset=UTF-8'},complete:true})
    cb(res)
    return new EventEmitter()
  })
  assert.equal((await inspect(e,'a',false)).exitGeo.city,'东京')
})

test('a cancelled address query does not initiate further requests',async t=>{
  const ctrl=new AbortController(), calls=[]
  ctrl.abort()
  t.mock.method(https,'get',url=>{calls.push(String(url));throw Error('cancelled')})
  await assert.rejects(exitAddress(12345,ctrl.signal))
  assert.deepEqual(calls,[])
})

test('a slow primary leaves time for the secondary; cancelling the probe stops the chain',async t=>{
  const attempts=[]
  const ctrl=new AbortController()
  const timeout=AbortSignal.timeout.bind(AbortSignal)
  t.mock.method(AbortSignal,'timeout',ms=>timeout(ms===16000?15:ms))
  const keepAlive=setTimeout(()=>{},1000)
  t.after(()=>clearTimeout(keepAlive))
  t.mock.method(https,'get',(url,{signal},cb)=>{
    const req=new EventEmitter()
    attempts.push(new URL(url).hostname)
    if(attempts.length===2){
      const res=Readable.from(['{"ip":"2606:4700:4700::1111"}'])
      Object.assign(res,{statusCode:200,headers:{'content-type':'application/json'},complete:true})
      cb(res)
    }else{
      signal.addEventListener('abort',()=>req.emit('error',signal.reason),{once:true})
      if(attempts.length===3)queueMicrotask(()=>ctrl.abort())
    }
    return req
  })
  assert.equal(await exitAddress(12345,timeout(800)),'2606:4700:4700::1111')
  await assert.rejects(exitAddress(12345,ctrl.signal),{name:'AbortError'})
  assert.deepEqual(attempts,['ipwho.is','api64.ipify.org','ipwho.is'])
})

test('address diagnostics separate provider, core, configuration and outbound failures without leaking details',async t=>{
  const e=engine()
  t.mock.method(https,'get',()=>{throw Error('private.invalid')})
  for(const [code,reason] of [['PROBE_CONFIG','config'],['PROBE_CORE','core'],['socket','path_dns'],['timeout','timeout'],['measure','provider']]){
    e._withProbeCore=async(_,measure,signal,failures)=>{
      if(code==='measure')return measure([23450])
      if(code==='socket')failures[0]='dns'
      throw Object.assign(Error('private.invalid'),{code,name:code==='timeout'?'TimeoutError':'Error'})
    }
    const result=await inspect(e,'a',false)
    assert.equal(result.exit,null)
    assert.equal(result.reason,reason)
    assert.equal(result.error,reason==='timeout'?'timeout':'failed')
    assert(!JSON.stringify(result).includes('private.invalid'))
  }
})

test('fallbacks stop on first public address, rate limiting requires HTTP evidence',async t=>{
  const e=engine(),calls=[]
  let mode='fallback'
  e._withProbeCore=async(_,fn)=>fn([23450])
  t.mock.method(https,'get',(url,{agent},cb)=>{
    const host=new URL(url).hostname
    calls.push([host,agent.proxy.port])
    const ip=host==='ipapi.co'?'8.8.4.4':'127.0.0.1'
    const res=Readable.from([JSON.stringify({ip,success:true})])
    const statusCode=mode==='limited'?429:mode==='unavailable'?503:200
    Object.assign(res,{statusCode,headers:{'content-type':'application/json','retry-after':'30'},complete:true})
    cb(res);return new EventEmitter()
  })
  assert.equal((await inspect(e,'a',false)).exit,'8.8.4.4')
  assert.deepEqual(calls,['ipwho.is','api64.ipify.org','ipinfo.io','ipapi.co'].map(h=>[h,23450]))
  mode='unavailable'
  assert.equal((await inspect(e,'a',true)).reason,'provider')
  mode='limited'
  assert.equal((await inspect(e,'a',true)).reason,'rate')
  const count=calls.length
  assert.equal((await inspect(e,'a',false)).reason,'rate')
  assert.equal(calls.length,count)
})

test('same-node home and modal share in-flight work, manual refresh remeasures but reuses entry geography',async t=>{
  const e=engine(),calls=[],s1=new EventEmitter(),s2=new EventEmitter()
  let runs=0,signal,finish
  e.state.nodes[0].config.server='8.8.4.4'
  const gate=new Promise(resolve=>{finish=resolve})
  e._withProbeCore=async(_,fn,s)=>{runs++;signal=s;await gate;return fn([23450])}
  t.mock.method(https,'get',(url,options,cb)=>{
    calls.push(options.agent?'exit':'entry')
    const res=Readable.from([JSON.stringify({ip:options.agent?'8.8.8.8':'8.8.4.4',country_code:'US',success:true})])
    Object.assign(res,{statusCode:200,headers:{'content-type':'application/json'},complete:true})
    cb(res);return new EventEmitter()
  })
  const home=inspect(e,'a',true,s1), modal=inspect(e,'a',false,s2)
  await new Promise(r=>setImmediate(r))
  s1.emit('close');finish()
  await assert.rejects(home)
  assert.equal((await modal).exit,'8.8.8.8')
  assert.equal(signal.aborted,false)
  assert.equal(runs,1)
  assert.equal((await inspect(e,'a',false)).exit,'8.8.8.8')
  assert.equal(runs,2)
  assert.deepEqual(calls,['entry','exit','exit'])
  assert.equal(s2.listenerCount('close'),0)
})

test('local TLS via real fixed-path core works even without a usable JS stack and survives primary failure',async t=>{
  const fs=require('node:fs'), path=require('node:path'), http=require('node:http')
  const bin=process.env.PBOX_TEST_CORE || path.join(__dirname,'../resources/cores',process.platform+'-'+process.arch,process.platform==='win32'?'sing-box.exe':'sing-box')
  if(!fs.existsSync(bin))return t.skip('No bundled core for this platform')
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'pb-exit-test-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const key=path.join(dir,'key.pem'),cert=path.join(dir,'cert.pem')
  try{require('node:child_process').execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-days','1','-subj','/CN=fixture.invalid','-addext','subjectAltName=DNS:fixture.invalid'],{stdio:'ignore'})}
  catch{return t.skip('openssl not available')}
  const ca=fs.readFileSync(cert),requests=[],tunnels=[]
  let limit=false
  const origin=https.createServer({key:fs.readFileSync(key),cert:ca},(req,res)=>{
    requests.push(req.url)
    if(limit && req.url==='/ipwho.is')return res.writeHead(429).end()
    res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({success:true,ip:'8.8.4.4'}))
  })
  const proxy=http.createServer()
  proxy.on('connect',(req,socket,head)=>{
    tunnels.push(req.url)
    const upstream=net.connect(origin.address().port,'127.0.0.1',()=>{
      socket.write('HTTP/1.1 200 OK\r\n\r\n')
      if(head.length)upstream.write(head)
      socket.pipe(upstream).pipe(socket)
    })
    socket.on('error',()=>upstream.destroy()).on('close',()=>upstream.destroy())
    upstream.on('error',()=>socket.destroy()).on('close',()=>socket.destroy())
  })
  for(const server of [origin,proxy]){
    await new Promise(r=>server.listen(0,'127.0.0.1',r))
    t.after(()=>{server.closeAllConnections();server.close()})
  }
  const get=https.get
  t.mock.method(https,'get',(url,opts,cb)=>{
    assert.equal(opts.agent?.proxy?.host,'127.0.0.1')
    const before=Error.stackTraceLimit
    try{
      Error.stackTraceLimit=0
      return get('https://fixture.invalid/'+new URL(url).hostname,{...opts,ca},cb)
    }finally{Error.stackTraceLimit=before}
  })
  const e=engine()
  e.state.nodes[0]=node('a','http')
  e.state.nodes[0].config.server_port=proxy.address().port
  e.coreBin=()=>bin
  e._withProbeCore=StandaloneEngine.prototype._withProbeCore
  assert.equal((await inspect(e,'a',true)).exit,'8.8.4.4')
  limit=true
  assert.equal((await inspect(e,'a',false)).exit,'8.8.4.4')
  assert.deepEqual(requests,['/ipwho.is','/ipwho.is','/api64.ipify.org'])
  assert.deepEqual(tunnels,Array(3).fill('fixture.invalid:443'))
  assert.equal(e._probePorts.size,0)
})

test('a core-reported node TLS failure aborts the query immediately and skips other providers',async t=>{
  const e=engine(),calls=[]
  let notify
  e._withProbeCore=async(_, measure, signal, failures, makeConfig, onFailure)=>{
    notify=onFailure
    return measure([23450])
  }
  t.mock.method(https,'get',(url,{signal},cb)=>{
    calls.push(new URL(url).hostname)
    const req=new EventEmitter()
    const stop=()=>req.emit('error',signal.reason||Object.assign(Error('aborted'),{name:'AbortError'}))
    if(signal.aborted)setImmediate(stop);else signal.addEventListener('abort',stop,{once:true})
    setImmediate(()=>notify?.(0,'timeout','ERROR [x] outbound/vless[out-0]: xhttp stage=tls: context deadline exceeded'))
    return req
  })
  const started=performance.now()
  const result=await inspect(e,'a',false)
  assert.equal(result.exit,null)
  assert.equal(result.error,'failed')
  assert.equal(result.reason,'path_tls')
  assert.deepEqual(calls,['ipwho.is'])
  assert.ok(performance.now()-started<1500)
})

test('a node-level DNS or REALITY failure is not mislabeled as a query provider outage',async t=>{
  for(const [line,classification,reason] of [
    ['ERROR outbound/vless[out-0]: lookup: no such host','dns','path_dns'],
    ['ERROR outbound/vless[out-0]: REALITY: verification failed','reality','path_reality'],
    ['ERROR outbound/vless[out-0]: xhttp stage=dial: i/o timeout','timeout','path_timeout'],
  ]){
    const e=engine()
    e._withProbeCore=async(_, measure, signal, failures, makeConfig, onFailure)=>{
      const pending=measure([23450])
      setImmediate(()=>onFailure?.(0,classification,line))
      return pending
    }
    t.mock.method(https,'get',(url,{signal},cb)=>{
      const req=new EventEmitter()
      const stop=()=>req.emit('error',signal.reason||Object.assign(Error('aborted'),{name:'AbortError'}))
      if(signal.aborted)setImmediate(stop);else signal.addEventListener('abort',stop,{once:true})
      return req
    })
    assert.equal((await inspect(e,'a',false)).reason,reason,line)
  }
})
