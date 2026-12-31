'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {StandaloneEngine}=require('./engine.cjs')
const {parseShareLink}=require('./config/nodes.cjs')
const {buildSingboxConfig}=require('./config/generate.cjs')
const {resolve,testNode}=require('./config/mieru-front.cjs')
const probe=require('./node-probe.cjs')

function setup(t){
 const userDataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pbox-mieru-test-'))
 const e=new StandaloneEngine({userDataDir})
 t.after(async()=>{e.subscriptionScheduler.stop();await e.health.stop();fs.rmSync(userDataDir,{recursive:true,force:true})})
 const front='vless://00000000-0000-4000-a000-000000000123@front.invalid:443?security=tls&type=tcp'
 const m='mierus://a:b@end.invalid?port=12345&protocol=TCP'
 const make=(id,uri,subscriptionId='s')=>({...parseShareLink(uri+'#'+id),name:id,id,subscriptionId,enabled:true})
 e._normalizeState({nodes:[make('v',front),make('m1',m),make('m2',m.replace('12345','12346')),make('foreign',front,'t'),make('other',m,'t')],subscriptions:[{id:'s',url:'https://test.invalid'},{id:'t',url:'https://other.invalid'}],settings:{selectedNode:'m1',mode:'global'}})
 e._writeRuntimeConfig=async()=>{}
 return e
}
test('Mieru fronts are opt-in, subscription scoped, cycle safe and persistent',async t=>{
 const e=setup(t)
 const live=()=>buildSingboxConfig({state:e.state,mode:'global'}).outbounds
 assert(!live().some(n=>n.detour))
 for(const id of ['foreign','m1','missing'])await assert.rejects(e.updateSubscription('s',{mieruFrontId:id}))
 const before=e.state.subscriptions[0].nextUpdateAt
 await e.updateSubscription('s',{mieruFrontId:'v'})
 await e._loadState()
 assert.equal(e.state.subscriptions[0].nextUpdateAt,before)
 assert.deepEqual(live().filter(n=>n.detour==='v').map(n=>n.tag),['m1','m2'])
 assert.equal(e.state.settings.selectedNode,'m1')
 await assert.rejects(e._mutateState(()=>{e.state.nodes[0].enabled=false}),/前置节点失效/)
 await assert.rejects(e.saveEgress({frontEnabled:true,primary:'m1',fronts:['v']}),/已有前置链/)
 assert.equal(e.state.nodes[0].enabled,true)
 const s=e.state.subscriptions[0]
 await assert.rejects(e._applySubscription(s,{list:[e.state.nodes[1]],errors:[]}),/移除|失效/)
 assert.equal(e.state.nodes.length,5)
 await e.updateSubscription('s',{mieruFrontId:''})
 assert(!live().some(n=>n.detour))
})

test('latency and download share the isolated detour, stale measurements do not overwrite the new path',async t=>{
 const e=setup(t)
 await e.updateSubscription('s',{mieruFrontId:'v'})
 const m=e.state.nodes[1],copy=testNode(resolve(e.state),m)
 let checks=0
 e._withProbeCore=async(nodes,callback)=>{
  const cfg=probe.config(nodes,nodes.map((_,i)=>45000+i),45200,'fixture')
  assert.equal(cfg.outbounds.length,nodes.length+1)
  assert.equal(cfg.outbounds.at(-1).type,'vless')
  for(const [i,r]of cfg.route.rules.entries()){
   assert.equal(r.outbound,'out-'+i)
   assert.equal(cfg.outbounds[i].type,'mieru')
   assert.equal(cfg.outbounds[i].detour,cfg.outbounds.at(-1).tag)
  }
  checks++
  return callback(nodes.map(()=>0))
 }
 t.mock.method(probe,'realPing',async()=>73)
 t.mock.method(probe,'download',async()=>({mbps:8,bytes:10000,durationMs:10}))
 await e.testNodeDelays(['m1','m2'])
 await e.testNodeDelays(['m1'])
 await e.testNodeDownloadSpeed('m1')
 assert.equal(checks,3)
 assert.equal(e.state.nodes[1].measurement.delay,73)
 await e.updateSubscription('s',{mieruFrontId:''})
 await e._recordMeasurements([{node:copy,delay:999}])
 assert.equal(e.state.nodes[1].measurement.delay,73)
})
