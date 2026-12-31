'use strict'
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),os=require('node:os'),fs=require('node:fs')
const backup=require('./backup.cjs'),{Health}=require('./health.cjs'),{StandaloneEngine}=require('./engine.cjs'),updates=require('./updates.cjs')
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'pb-extensions-'))
 const e=new StandaloneEngine({userDataDir:root,resourcesDir:root})
 fs.mkdirSync(e.dataDir,{recursive:true})
 e._normalizeState({version:1,settings:{mixedPort:17893},nodes:[],subscriptions:[],customRules:[],routeGroups:[]})
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
 return {root,e}
}
test('authenticated export, reject tampering and unknown files, stage/rollback after interrupted restore',async t=>{
 const {root,e}=fixture(t)
 e.state.coreSecret='do-not-export'
 fs.writeFileSync(path.join(e.dataDir,'services.json'),JSON.stringify({smart:true,cloud:true,cfIds:['a','b'],network:'restart'}))
 fs.writeFileSync(path.join(e.dataDir,'untouched'),'original')
 const legacy=await backup.capture(e,{skin:'a'})
 assert.equal('language' in legacy.prefs,false)
 assert.equal('language' in (await backup.capture(e,{language:'other'})).prefs,false)
 const data=await backup.capture(e,{skin:'c',language:'en',autoConnect:true})
 await backup.validate(e,data)
 assert.equal(data.files['services.json'].network,'off')
 assert.equal(data.files['services.json'].smart,false)
 assert.equal(data.files['services.json'].cloud,undefined)
 assert.equal(data.files['services.json'].cfIds,undefined)
 const raw=await backup.seal(data,'test-passphrase')
 assert(!raw.includes('state.json'))
 const recovered=await backup.open(raw,'test-passphrase')
 assert.equal(recovered.files['state.json'].coreSecret,undefined)
 assert.equal(recovered.prefs.autoConnect,false)
 await assert.rejects(backup.open(raw,'wrong-passphrase'))
 raw[70]^=1
 await assert.rejects(backup.open(raw,'test-passphrase'))
 await assert.rejects(backup.stage(root,{...data,files:{...data.files,'../bad':{}}}))
 await backup.stage(root,recovered)
 const tx=await backup.activate(root)
 assert.equal(tx.ui.skin,'c');assert.equal(tx.ui.language,'en')
 await backup.activate(root)
 assert.equal(fs.readFileSync(path.join(e.dataDir,'untouched'),'utf8'),'original')
 await backup.stage(root,data)
 await (await backup.activate(root)).commit()
 assert(fs.existsSync(path.join(e.dataDir,'state.json')))
 assert(fs.existsSync(path.join(root,'restore-previous','untouched')))
})
function scenario(t){
 const {e}=fixture(t)
 const actions=[]
 e.running=true
 e.state.nodes=['a','b','c','d'].map((name,i)=>({id:name,name,enabled:true,subscriptionId:i<2?'one':'two'}))
 e.state.egress={enabled:true,follow:true,primary:'a',backups:['b'],strategy:'failover'}
 e.refreshSubscription=async sid=>actions.push(sid)
 e._mutateState=async f=>f()
 e._coreRequest=async(_method,uri)=>({status:200,data:{delay:uri.includes('/c/')?11:34}})
 e.getProxies=async()=>({proxies:{proxy:{now:'a'}}})
 const h=new Health(e,()=> 'network1')
 t.after(()=>{clearInterval(h.timer);clearTimeout(h.timeout)})
 const report=async(id,p={})=>{h.onEvent({event:'all_nodes_failed',group_tag:'proxy-main',nodes:['a','b'],event_id:id,...p});await h.tasks}
 return {e,h,actions,report}
}
test('SmartRefresh is opt-in, subscription-limited, deduplicated, gated and ignores recovery',async t=>{
 const {h,e,actions,report}=scenario(t)
 await report('0');assert.deepEqual(actions,[])
 h.cfg.smart=true
 await report('1',{reason:'recovery'});assert.deepEqual(actions,[])
 await report('2');await report('2');await report('3');assert.deepEqual(actions,['one'])
 await report('4',{event:'node_switch',from_node:'c'});assert.deepEqual(actions,['one','two'])
 e.running=false;await report('5');assert.equal(actions.length,2)
})
test('health policy ignores removed Cloudflare fields, defaults missing fields and never reorders failover',async t=>{
 const {h,e,actions,report}=scenario(t)
 h.cfg=h.clean({smart:false,cloud:true,cfIds:['a','b','c','d'],network:'off',cooldown:300})
 assert.deepEqual(h.cfg,{smart:false,network:'off',cooldown:300})
 await report('a');assert.deepEqual(actions,[])
 assert.equal(e.state.egress.primary,'a');assert.deepEqual(e.state.egress.backups,['b'])
 assert.equal(typeof h.prefer,'undefined')
 h.cfg=h.clean({smart:true,cloud:true,cfIds:['a','b','c','d'],network:'off',cooldown:300})
 await report('b');assert.deepEqual(actions,['one'])
 assert.equal(e.state.egress.primary,'a');assert.deepEqual(e.state.egress.backups,['b'])
 assert.deepEqual(h.clean({smart:false}),{smart:false,network:'off',cooldown:300})
 assert.throws(()=>h.clean({smart:false,network:'off',cooldown:59}),/冷却/)
})
test('network change settles twice, records omit endpoints and never reconnect a stopped core',async t=>{
 const {h,e}=scenario(t)
 let n=0
 e.restartCore=async()=>n++
 await h.save({...h.cfg,network:'restart'})
 h.detect('B');h.detect('network1');assert.equal(n,0)
 h.detect('C');h.detect('C');await h.tasks;assert.equal(n,1)
 h.last.clear();e.running=false;h.detect('D');h.detect('D');await h.tasks
 assert.equal(n,1)
 h.log('ERROR: lookup sample.invalid: timeout')
 h.log('ERROR: lookup sample.invalid: timeout')
 assert.equal(h.view().events[0].count,2)
 assert(!JSON.stringify(h.view()).includes('sample.invalid'))
 await h.stop()
})
test('native labels match, legacy dialogs localize and quick panel accepts only supported languages',()=>{
 const {LABELS,updateDialogs}=require('./native-i18n.cjs')
 const {valid}=require('./quick.cjs')
 assert.deepEqual(Object.keys(LABELS.en).sort(),Object.keys(LABELS.zh).sort())
 for(const k in LABELS.zh){
  assert(!/[一-龥]/.test(LABELS.en[k]),k)
  const params=s=>(s.match(/\{\w+\}/g)||[]).sort()
  assert.deepEqual(params(LABELS.en[k]),params(LABELS.zh[k]),k)
 }
 for(const v of ['en','zh'])assert(valid('language',v))
 for(const v of [undefined,'other','zh-CN',true])assert(!valid('language',v))
 const dialog={showMessageBox:(_,o)=>o,showOpenDialog:(_,o)=>o}
 const en=updateDialogs(dialog,'en','core')
 assert.equal(en.showOpenDialog(null,{filters:[{name:LABELS.zh.manifestFilter}]}).filters[0].name,LABELS.en.manifestFilter)
 for(const message of ['核心升级至 1.14.10 · r2？','应用层回滚至上一版本？']){
  const result=en.showMessageBox(null,{message,detail:LABELS.zh.updateDetail,cancelId:0,defaultId:0})
  assert.equal(result.detail,LABELS.en.updateDetail)
  assert.equal(result.defaultId,0)
  assert.equal(result.cancelId,0)
  assert.equal(result.buttons[0],LABELS.en.cancel)
  assert(!/[一-龥]/.test(result.message))
 }
 assert.equal(updateDialogs(dialog,'zh','core'),dialog)
})
test('signed update channel requires HTTPS and monotonic upstream + numeric revision',()=>{
 assert(updates.newer('1.14.10+r10','1.14.10+r2'))
 assert(!updates.newer('1.14.10+r1','1.14.10+r2'))
 assert(!updates.newer('1.14.9+r900','1.14.10+r1'))
 assert(!updates.allowed('https://github.com.invalid/'))
 assert(!updates.allowed('http://github.com/'))
 assert(!updates.allowed('https://github.com@invalid.example/'))
 assert.throws(()=>updates.newer('../anything','0.0.1'))
})

test('refresh retains identity across reordered links and refuses recycled rule targets',async t=>{
 const {e}=fixture(t)
 const {parseShareLink}=require('./config/nodes.cjs')
 const link='trojan://example@example.org:443?security=tls'
 const a=parseShareLink(link+'#A'),b=parseShareLink(link+'&type=ws#A')
 e.state.subscriptions.push({id:'s',url:'https://example.org/sub',name:'test'})
 e._mutateState=async fn=>fn()
 const refresh=async list=>{e._fetchSubscription=async()=>({list,skipped:0});await e.refreshSubscription('s')}
 await refresh([a,b])
 const [x,y]=e.state.nodes
 e.state.customRules.push({target:x.name})
 x.enabled=false
 await refresh([b,a])
 assert.deepEqual(e.state.nodes.map(n=>n.id),[y.id,x.id])
 assert.equal(e.state.nodes[1].enabled,false)
 await assert.rejects(refresh([b,parseShareLink(link.replace('example.org','other.example.org')+'#A')]))
 assert.equal(e.state.nodes[1].id,x.id)
 await refresh([a,b])
 assert.deepEqual(e.state.nodes.map(n=>n.id),[x.id,y.id])
})

test('unsupported imports are isolated and never reveal URLs or replace working data',async t=>{
 const {e}=fixture(t)
 e._mutateState=async fn=>fn()
 e.resourcesDir=path.resolve(__dirname,'../resources')
 e.coresDir=path.join(e.resourcesDir,'cores',process.platform+'-'+process.arch)
 const bad='trojan://private-credential@example.org?pcs=private-pin'
 const good='trojan://sample@example.org:443?sni=example.org'
 const mixed=await e.importNodeLinks([bad,good].join('\n'))
 assert.equal(mixed.added,1)
 assert.equal(mixed.skipped,1)
 assert.ok(mixed.errors[0].includes('证书'))
 await assert.rejects(e.importNodeLinks(bad),err=>!err.message.includes('private')&&err.message.includes('证书'))
 assert.equal(e.state.nodes.length,1)
})

test('r3 ignores a stale signed slot or r2 repair during boot and hot selection',t=>{
 const {root}=fixture(t)
 const u=updates.create(root,{app:'0.0.7',core:'1.14.10+r3'})
 for(const repair of [undefined,'12345678-1234-1234-1234-123456789abc']){
  u.write('core',{active:'1.14.10+r2',previous:'1.14.10+r1',repair})
  u.boot('core')
  u.selectCore()
  assert.equal(u.current.core,'1.14.10+r3')
  assert(!u.paths.core)
  assert.throws(()=>u.rollback('core'))
 }
})
