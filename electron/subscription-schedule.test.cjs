'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { StandaloneEngine } = require('./engine.cjs')
const { parseSubscriptionBody, runtimeOutbound } = require('./config/nodes.cjs')
const { schedule } = require('./subscription-schedule.cjs')
const base = 'vless://12345678-1234-1234-1234-123456789abc@test.invalid:443?security=reality&sni=front.invalid&fp=chrome&pbk=abc&sid='
const parse = link => ({ list: parseSubscriptionBody(link, { retainShareUrl:true }).nodes, skipped:0 })
const hour = 3600000
function fixture(t) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(),'pbox-schedule-'))
  const e = new StandaloneEngine({ userDataDir })
  t.after(async()=>{e.subscriptionScheduler.stop(); await e.health.stop(); fs.rmSync(userDataDir,{recursive:true,force:true})})
  const events = []
  e._writeRuntimeConfig = async()=>{}
  e._stopCoreLow = async()=>{events.push('stop'); e.running = false}
  e._startCoreLow = async()=>{events.push('start'); e.running = true; e._deferredSubscriptions.clear()}
  e._fetchSubscription = async url=>parse(base+'1234#'+url.slice(-1))
  const add = async name=>(await e.addSubscription({name,url:'https://test.invalid/'+name})).subscription.id
  return {e,add,events}
}

test('legacy first cycle persisted on load, custom and disabled survive reboot', async t=>{
  const {e} = fixture(t)
  const now = Date.UTC(2026,8,1)
  t.mock.method(Date,'now',()=>now)
  e.state.subscriptions=[{id:'x',url:'https://test.invalid/x',updatedAt:'2001-01-01'}]
  await e._saveState(true)
  await e._loadState()
  const disk = ()=>JSON.parse(fs.readFileSync(e.stateFile)).subscriptions[0]
  assert.equal(Date.parse(disk().nextUpdateAt),now+6*hour)
  assert.equal(disk().autoUpdateHours,6)
  await e.updateSubscription('x',{autoUpdateHours:48})
  await e._loadState()
  assert.equal(Date.parse(e.state.subscriptions[0].nextUpdateAt),now+48*hour)
  await e.updateSubscription('x',{autoUpdateHours:0})
  await e._loadState()
  assert.equal(e.state.subscriptions[0].nextUpdateAt,null)
  for(const autoUpdateHours of [-1,1.5,'5',null,87601]) await assert.rejects(e.updateSubscription('x',{autoUpdateHours}))
})

test('wake catch-up single oldest job, manual joins, cancellation during fetch, no background starts',async t=>{
  const {e,add,events} = fixture(t)
  const a=await add('a'), b=await add('b')
  let now=Date.now()+36*hour
  t.mock.method(Date,'now',()=>now)
  let calls=0
  const fetch=e._fetchSubscription
  e._fetchSubscription=async url=>{calls++;return fetch(url)}
  await Promise.all([e.subscriptionScheduler.check(),e.refreshSubscription(a),e.subscriptionScheduler.check()])
  assert.equal(calls,1)
  assert.equal(Date.parse(e.state.subscriptions[0].nextUpdateAt),now+6*hour)
  let release
  e._fetchSubscription=async url=>{await new Promise(resolve=>{release=resolve});return fetch(url)}
  const update=e.subscriptionScheduler.check()
  await new Promise(resolve=>setImmediate(resolve))
  await e.updateSubscription(b,{autoUpdateHours:0})
  release()
  await assert.rejects(update)
  assert.equal(e.state.subscriptions[1].nextUpdateAt,null)
  assert.deepEqual(events,[])
})

test('retry preserves data and backs off, manual success resets schedule', async t=>{
  const {e,add}=fixture(t)
  const a=await add('a'),fetch=e._fetchSubscription
  const before=structuredClone(e.state.nodes)
  let now=Date.now()+7*hour
  t.mock.method(Date,'now',()=>now)
  e._fetchSubscription=async()=>{throw Error('private URL')}
  for(const minutes of [5,10]){
    await assert.rejects(e.subscriptionScheduler.check())
    const s=e.state.subscriptions[0]
    assert.equal(Date.parse(s.nextUpdateAt),now+minutes*60000)
    assert.doesNotMatch(s.lastError,/private/)
    assert.deepEqual(e.state.nodes,before)
    now+=minutes*60000
  }
  e._fetchSubscription=fetch
  await e.refreshSubscription(a)
  assert.deepEqual(e.state.subscriptions[0],{...e.state.subscriptions[0],...schedule(6,now),lastError:null})
})

test('active refresh always restarts, preserves ID, TUN and proxy state, unrelated reloads only on selection',async t=>{
  const {e,add,events}=fixture(t)
  const a=await add('a'),b=await add('b')
  const selected=e._selectedNode().id
  e.running=true
  e.settings.tun=true
  const oldProxy=structuredClone(e.state.systemProxy)
  await e.refreshSubscription(a)
  assert.deepEqual(events,['stop','start'])
  assert.equal(e.settings.tun,true)
  assert.deepEqual(e.state.systemProxy,oldProxy)
  e._fetchSubscription=async url=>parse(base+'5678#'+url.slice(-1))
  await e.refreshSubscription(a)
  assert.equal(e._selectedNode().id,selected)
  assert.equal(e._selectedNode().config.tls.reality.short_id,'5678')
  events.length=0
  await e.refreshSubscription(b)
  assert.deepEqual(events,[])
  assert.ok(e._deferredSubscriptions.has(b))
  await e.selectNode('b')
  assert.deepEqual(events,['stop','start'])
  assert.equal(e._selectedNode().name,'b')
})

test('follow mode covers primary and backup; lost active node and invalid candidate rejected before stop',async t=>{
  const {e,add,events}=fixture(t)
  const a=await add('a'),b=await add('b')
  const [x,y]=e.state.nodes
  e.running=true
  e.state.egress={enabled:true,follow:true,primary:x.id,backups:[y.id]}
  await e.refreshSubscription(b)
  await e.refreshSubscription(a)
  assert.deepEqual(events,['stop','start','stop','start'])
  e.state.egress=undefined
  events.length=0
  const orig=e._fetchSubscription
  e._fetchSubscription=async()=>parse(base.replace('test.invalid','other.invalid')+'1234#a')
  await assert.rejects(e.refreshSubscription(a),/正在使用/)
  assert.equal(e._selectedNode().id,x.id)
  e._fetchSubscription=orig
  e._writeRuntimeConfig=async()=>{throw Error('bad config')}
  await assert.rejects(e.refreshSubscription(a))
  assert.deepEqual(events,[])
  assert.equal(e.running,true)
})

test('failed restart restores prior credentials and failed deferred switch restores selection',async t=>{
  const {e,add,events}=fixture(t)
  const a=await add('a'),b=await add('b')
  e.running=true
  e._fetchSubscription=async url=>parse(base+'5678#'+url.slice(-1))
  const start=e._startCoreLow
  function failOnce(){e._startCoreLow=async()=>{e._startCoreLow=start;throw Error('cannot start')}}
  failOnce()
  await assert.rejects(e.refreshSubscription(a))
  assert.equal(e._selectedNode().config.tls.reality.short_id,'1234')
  assert.equal(e.running,true)
  assert.deepEqual(events,['stop','start'])
  await e.refreshSubscription(b)
  failOnce()
  await assert.rejects(e.selectNode('b'))
  assert.equal(e._selectedNode().name,'a')
  assert.equal(e.running,true)
})

test('untouched REALITY follows rotation after unrelated edits; local short ID stays local',async t=>{
  const {e,add}=fixture(t)
  const a=await add('a')
  const id=e._selectedNode().id
  let draft=e.nodeDetails(id)
  draft.config.tls.utls.fingerprint='firefox'
  await e.updateNode(id,draft)
  e._fetchSubscription=async()=>parse(base+'5678#a')
  await e.refreshSubscription(a)
  assert.equal(e._selectedNode().config.tls.reality.short_id,'5678')
  assert.equal(e._selectedNode().config.tls.utls.fingerprint,'firefox')
  draft=e.nodeDetails(id)
  draft.config.tls.reality.short_id='1234'
  await e.updateNode(id,draft)
  e._fetchSubscription=async()=>parse(base+'abca#a')
  await e.refreshSubscription(a)
  assert.equal(e._selectedNode().config.tls.reality.short_id,'1234')
})

test('web-compatible outbound defaults apply to existing XHTTP links without modifying raw config',()=>{
  const [n]=parse(base+'1234&type=xhttp&host=&extra='+encodeURIComponent(JSON.stringify({xPaddingBytes:'100-200',scMaxEachPostBytes:'999'}))+'#a').list
  const original=structuredClone(n)
  const out=runtimeOutbound(n)
  assert.equal(out.transport.host,'front.invalid')
  assert.deepEqual(out.transport.extra,{xPaddingBytes:{from:100,to:200},scMaxEachPostBytes:{from:999,to:999}})
  assert.equal(out.packet_encoding,'xudp')
  assert.deepEqual(n,original)
  assert.equal(runtimeOutbound({...n,localOverride:{}}),n.config)
})

test('sing-box URL import, rotation, stable selection and strict node-only policy',async t=>{
  const {e}=fixture(t)
  const url='https://subscription.invalid/fixture?format=singbox'
  let sid='abcd'
  e._fetchSubscription=async candidate=>{
    assert.equal(candidate,url)
    const outbounds=[
      {type:'selector'},{type:'direct'},{type:'urltest'},
      ...Array.from({length:4},(_,i)=>({type:'vless',tag:'V'+i,server:'192.0.2.'+(10+i),server_port:8443,uuid:'12345678-1234-1234-1234-123456789abc',flow:'xtls-rprx-vision',tls:{enabled:true,server_name:'example.org',utls:{enabled:true,fingerprint:'chrome'},reality:{enabled:true,public_key:'fixture',short_id:sid}}})),
      ...Array.from({length:3},(_,i)=>({type:'trojan',tag:'T'+i,server:'192.0.2.'+(10+i),server_port:'9443',password:'fixture',tls:{enabled:true,insecure:false,server_name:'example.org'},script:'forbidden',bind_interface:'forbidden',detour:'forbidden'})),
      {type:'trojan',tag:'local',server:'192.0.2.42',server_port:443,password:'fixture',tls:{certificate_path:'forbidden'}}
    ]
    return parse(JSON.stringify({inbounds:[{type:'tun'}],route:{final:'forbidden'},dns:{servers:[]},outbounds}))
  }
  const result=await e.addSubscription({url})
  assert.equal(result.added,7)
  await e.selectNode('V2')
  const selected=e._selectedNode().id
  sid='ef01'
  await e.refreshSubscription(result.subscription.id)
  assert.equal(e._selectedNode().id,selected)
  assert.equal(e._selectedNode().config.tls.reality.short_id,sid)
  assert.equal(e._selectedNode().config.tls.utls.fingerprint,'chrome')
  assert.equal(e.settings.tun,false)
  assert.equal(JSON.stringify(e.state).includes('forbidden'),false)
  await e.selectNode('T2')
  assert.equal(e._selectedNode().config.tls.insecure,false)
})
