'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { StandaloneEngine } = require('./engine.cjs')
const { parseShareLink } = require('./config/nodes.cjs')
const vless='vless://00000000-0000-4000-a000-000000000123@front.invalid:443?security=tls#front'
const mieru='mierus://user:password@end.invalid?port=12345&protocol=TCP#end'
const source=()=>({list:[vless,mieru].map(link=>parseShareLink(link)),skipped:0})
async function fixture(t) {
  const userDataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pbox-toggle-'))
  const e=new StandaloneEngine({userDataDir})
  t.after(async()=>{e.subscriptionScheduler.stop();await e.health.stop();fs.rmSync(userDataDir,{recursive:true,force:true})})
  e.settings.mode="global"
  e._validateConfig=async()=>{}
  e._fetchSubscription=async()=>source()
  const {subscription:{id}}=await e.addSubscription({url:'https://test.invalid/x?key=fixture',name:'test',autoUpdateHours:12})
  const toggle=enabled=>e.updateSubscription(id,{enabled})
  const sub=()=>e.state.subscriptions[0]
  const disk=()=>JSON.parse(fs.readFileSync(e.stateFile))
  return {e,id,toggle,sub,disk}
}

test('disable purges the exact group, health samples, local changes and runtime; re-enable restores only an exact front',async t=>{
  const {e,id,toggle,sub,disk}=await fixture(t)
  const [front,end]=e.state.nodes
  await e.updateSubscription(id,{mieruFrontId:front.id})
  end.localOverride={marker:true}
  end.measurement={delay:90,at:Date.now()}
  e.health.sample(end.id,90,'HTTP')
  const before={...sub()}
  const file=e.configPath
  const result=await toggle(false)
  assert(!fs.existsSync(file))
  assert.equal(e.configPath,'')
  assert.equal(result.subscription.nodeCount,0)
  assert(!('frontFingerprint' in result.subscription))
  assert.equal(e.health.data.samples.length,0)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(e.dataDir,'observations.json'))).samples,[])
  assert.equal(disk().nodes.length,0)
  assert.equal(disk().settings.selectedNode,'')
  await e._loadState()
  for (const key of ['name','url','id','autoUpdateHours','createdAt']) assert.equal(sub()[key],before[key])
  assert.equal(sub().nextUpdateAt,null)
  assert.equal(sub().enabled,false)
  assert(!sub().mieruFrontId)
  await e.updateSubscription(id,{autoUpdateHours:24})
  assert.equal(sub().nextUpdateAt,null)
  await assert.rejects(e.updateSubscription(id,{mieruFrontId:''}),/已关闭/)
  await assert.rejects(e.refreshSubscription(id),/已关闭/)
  await e.subscriptionScheduler.check(Infinity)
  assert.equal(sub().enabled,false)
  await toggle(true)
  await e._loadState()
  assert.equal(sub().enabled,true)
  assert.equal(sub().autoUpdateHours,24)
  assert(Date.parse(sub().nextUpdateAt)>Date.now())
  assert.equal(sub().mieruFrontId,e.state.nodes[0].id)
  assert.notEqual(sub().mieruFrontId,front.id)
  assert(!e.state.nodes.some(n=>n.localOverride||n.measurement))
  assert.equal(JSON.parse(fs.readFileSync(file)).outbounds.find(n=>n.type==='mieru').detour,'front')
  await toggle(false)
  e._fetchSubscription=async()=>({list:[parseShareLink(vless.replace('front.invalid','changed.invalid')),parseShareLink(mieru)]})
  assert.equal((await toggle(true)).frontNeedsSetup,true)
  assert(!sub().mieruFrontId)
  await e._loadState()
  assert.equal(sub().frontNeedsSetup,true)
  await e.updateSubscription(id,{mieruFrontId:''})
  assert(!sub().frontNeedsSetup)
})

test('in-flight results cannot revive an off group or replace a subsequent activation',async t=>{
  const {e,id,toggle,sub}=await fixture(t)
  let release,signal
  const original=e._fetchSubscription
  e._fetchSubscription=async(url,name,s,abort)=>{signal=abort;await new Promise(r=>{release=r});return {list:[parseShareLink(mieru)]}}
  const stale=e.refreshSubscription(id)
  await new Promise(r=>setImmediate(r))
  await toggle(false)
  assert(signal.aborted)
  e._fetchSubscription=original
  const activation=toggle(true)
  release()
  await assert.rejects(stale)
  await activation
  assert.equal(e.state.nodes.length,2)
  assert.equal(sub().lastError,null)
  assert.equal(sub().enabled,true)
})

test('activation failures preserve disabled status and never leak a URL or leave a runtime file',async t=>{
  const {e,toggle,id,disk}=await fixture(t)
  const file=e.configPath
  await toggle(false)
  for (const enabled of [1,null,'false']) await assert.rejects(e.updateSubscription(id,{enabled}))
  for(const fetch of [async()=>{throw Error('private')},async()=>({list:[]}),async()=>source()]){
    e._fetchSubscription=fetch
    e._validateConfig=async()=>{throw Error('invalid')}
    await assert.rejects(toggle(true),{message:'订阅开启失败，已保持关闭'})
    assert.equal(disk().subscriptions[0].enabled,false)
    assert.equal(disk().nodes.length,0)
    assert(!fs.existsSync(file))
  }
})

test('protect live selection, probes and route dependencies; preserve unrelated selection and restore on restart failure',async t=>{
  const {e,toggle,id,disk}=await fixture(t)
  const member=e.state.nodes[0]
  const other=e._makeNode(parseShareLink(vless.replace('front.invalid','other.invalid').replace('#front','#other')))
  e.state.nodes.push(other)
  e.running=true
  await assert.rejects(toggle(false),/断开/)
  e.settings.selectedNode=other.name
  e._probeBatch={}
  await assert.rejects(toggle(false),/测速/)
  e._probeBatch=null
  e.state.egress={enabled:true,primary:other.id,backups:[member.id]}
  await assert.rejects(toggle(false),/主备/)
  e.state.egress=undefined
  e.state.routeGroups=[{id:'custom',outbounds:[member.name]}]
  await assert.rejects(toggle(false),/分流/)
  e.state.routeGroups=[]
  e.state.customRules=[{target:member.id}]
  await assert.rejects(toggle(false),/分流/)
  e.state.customRules=[]
  e._stopCoreLow=async()=>{e.running=false}
  let starts=0
  e._startCoreLow=async()=>{if(++starts===1)throw Error('start failed');e.running=true}
  await assert.rejects(toggle(false),/start failed/)
  assert.equal(e.state.nodes.length,3)
  assert.equal(starts,2)
  assert(e.running)
  e._deferredSubscriptions.add(id)
  await toggle(false)
  assert(e.running)
  assert(!e._deferredSubscriptions.has(id))
  assert.equal(disk().nodes.length,1)
  assert.equal(disk().settings.selectedNode,other.name)
  assert.equal(starts,3)
})

test('failed state write restores original nodes, front and configuration',async t=>{
  const {e,id,sub,toggle,disk}=await fixture(t)
  const front=e.state.nodes[0]
  await e.updateSubscription(id,{mieruFrontId:front.id})
  const file=e.configPath
  e._saveState=async()=>{throw Error('disk')}
  await assert.rejects(toggle(false),/disk/)
  assert.equal(sub().enabled,true)
  assert.equal(disk().nodes.length,2)
  assert.equal(sub().mieruFrontId,front.id)
  assert(fs.existsSync(file))
})

test('loopback provider, authenticated API, real bundled core check and rejected HTTP response',
  {skip:!process.env.PBOX_TEST_CORE},async t=>{
  const {e}=await fixture(t)
  delete e._fetchSubscription
  delete e._validateConfig
  e.coreBin=()=>process.env.PBOX_TEST_CORE
  let calls=0,status=200
  const server=require('node:http').createServer((req,res)=>{
    calls++;res.writeHead(status);res.end(vless+'\n'+mieru)
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  await e.startApiServer()
  t.after(()=>{server.close();e.apiServer.close()})
  const request=async(method,suffix='',body,expected=200)=>{
    const r=await fetch(e.apiBase+'/api/desktop/subscriptions'+suffix,{
      method,body:JSON.stringify(body),headers:{Authorization:'Bearer '+e.token,'Content-Type':'application/json'}
    })
    const json=await r.json()
    assert.equal(r.status,expected,json.message)
    return json.data
  }
  const {subscription}=await request('POST','',{name:'local',url:'http://127.0.0.1:'+server.address().port+'/mock'})
  const key='/'+subscription.id
  assert.equal(subscription.nodeCount,2)
  const before=calls
  assert.equal((await request('PUT',key,{enabled:false})).subscription.nodeCount,0)
  await request('POST',key+'/refresh',{},409)
  assert.equal(calls,before)
  status=403
  await request('PUT',key,{enabled:true},502)
  assert.equal(calls,before+1)
  assert.equal((await request('GET')).subscriptions[1].enabled,false)
  status=200
  await Promise.all([request('PUT',key,{enabled:true}),request('PUT',key,{enabled:true})])
  assert.equal(calls,before+2)
  await e._loadState()
  assert.equal((await request('GET')).subscriptions[1].nodeCount,2)
  assert.equal(e.state.nodes.length,4)
})
