'use strict'
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {switchCore,policy,service}=require('./update-service.cjs')
const {nativeAdapter}=require('./wininet.cjs')
const {Lease}=require('./system-proxy.cjs')
const U=require('./updates.cjs')
function root(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'P BOX 中文 '));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir}
function fixture(){
 const u={current:{core:'1'},paths:{core:'original'},state:()=>({active:'1'}),write(){},selectCore(){this.paths.core='new'}}
 const events=[]
 const e={running:true,state:{systemProxy:{enabled:true}},_enabledNodes:()=>['node'],_writeRuntimeConfig(){events.push('check')},_stopCoreLow(){events.push('stop');this.running=false},_startCoreLow(){events.push(u.paths.core);this.running=true}}
 return {u,e,events}
}
test('core update preserves proxy, no restart when stopped',async()=>{
 for(const running of [true,false]){
  const {e,u,events}=fixture();e.running=running;e.state.systemProxy.enabled=running
  await switchCore(e,u,async()=>{})
  a.deepEqual(events,running?['check','stop','new']:['check']);a.equal(e.state.systemProxy.enabled,running)
 }
})
test('core rollback before stop and after failed start',async()=>{
 for(const early of [true,false]){
  const {e,u,events}=fixture()
  const start=e._startCoreLow.bind(e)
  if(early)e._writeRuntimeConfig=()=>{throw Error('failed config')}
  else e._startCoreLow=()=>{if(u.paths.core==='new')throw Error('failed child');start()}
  await a.rejects(switchCore(e,u,async()=>{}),/failed/)
  a.deepEqual(events,early?[]:['check','stop','original']);a.ok(e.running&&e.state.systemProxy.enabled)
 }
})
test('WinINet snapshots PAC / WPAD / Unicode bypass; compare on restore',async t=>{
 const prior={Flags:13,Pac:'https://proxy.invalid/策略.pac',Server:'内网:123',Bypass:'*.内网;*.local'}
 let now={...prior}
 const adapter=nativeAdapter(async({Op,Value,Expected})=>{
  if(Op==='read')return {...now}
  if(Op==='set'){a.deepEqual(now,Expected);now={...Value}}
 })
 const dir=root(t),lease=new Lease(dir,adapter)
 await lease.enable(7890);a.equal(now.Flags,3);a.equal(now.Pac,prior.Pac);a.match(now.Bypass,/内网/)
 await new Lease(dir,adapter).restore();a.deepEqual(now,prior)
 await lease.enable(7891);now.Server='other:123';a.equal(await lease.restore(),1);a.equal(now.Server,'other:123')
})
test('scheduler opt-in, reload, two channels and disabled check',async t=>{
 const dir=root(t),requests=[],base={core:'1.14.10+r1',app:'0.0.2'}
 const init=()=>service({previous:U.create(dir,base),app:{getPath:()=>dir,getVersion:()=>base.app},state:{},api:{...U,check:async k=>{requests.push(k);return {message:'latest'}}}})
 const s=init();s.finish()
 a.deepEqual(requests,[])
 const p={startup:true,hours:6,download:false,automatic:false}
 a.throws(()=>policy({...p,hours:-1}))
 await s.ipc('app','prefs',p);s.dispose()
 const n=init();t.after(n.dispose);n.finish()
 await new Promise(r=>setImmediate(r))
 a.deepEqual(requests,['core','app'])
 a.deepEqual((await n.ipc('core','status')).prefs,p)
 await a.rejects(n.ipc('app','evil'))
})
test('running and stopped resume once, without stale profile autoConnect',async t=>{
 const dir=root(t),base={core:'1.14.10+r1',app:'0.0.2'}
 const nonce=require('node:crypto').randomUUID()
 const events=[]
 const state={engine:{_lease:{os:{entries:async()=>['key'],read:async()=>1}},settings:{mixedPort:8888},startCore(){events.push('start')},enableSystemProxy(host,port){events.push([host,port])}}}
 const n=service({previous:U.create(dir,base),app:{getPath:()=>dir,getVersion:()=>base.app},state})
 t.after(n.dispose)
 fs.mkdirSync(path.join(dir,'updates-v1'))
 fs.writeFileSync(path.join(dir,'updates-v1/resume.json'),JSON.stringify({running:true,proxy:true,baseline:await require("./update-service.cjs").fingerprint(state.engine,false),nonce,at:Date.now()}))
 a.equal(await n.restore(),false)
 process.argv.push('--pb-resume='+nonce)
 try{a.equal(await n.restore(),true);n.finish();a.equal(await n.restore(),false)}
 finally{process.argv.pop()}
 a.deepEqual(events,['start',['127.0.0.1',8888]])
})
test('networksetup disabled endpoints and unchanged service names match after release',async()=>{
 const {fingerprint}=require('./update-service.cjs')
 const key={service:'Wi-Fi',kind:'webproxy'},applied={on:true,host:'127.0.0.1',port:7890,auth:false}
 const current={...applied,on:false}
 const e={_lease:{load:()=>[{key,applied,before:{on:false,host:'',port:0,auth:false}}],os:{entries:()=>[key],read:()=>current}}}
 a.equal(await fingerprint(e,true),await fingerprint(e,false))
 current.host='proxy.invalid'
 a.notEqual(await fingerprint(e,true),await fingerprint(e,false))
})
test('native proxy resume matches restored empty endpoints and rejects replacement services',async()=>{
 const {fingerprint}=require('./update-service.cjs')
 const key={service:'Wi-Fi',kind:'webproxy',serviceId:'original'}
 const before={on:false,host:'',port:0,auth:false},applied={on:true,host:'127.0.0.1',port:7890,auth:false}
 let id=key.serviceId
 const os={entries:()=>[{service:key.service,kind:key.kind}],read:()=>before,
  snapshot:async keys=>{keys[0].serviceId=id;return [before]}}
 const engine={_lease:{load:()=>[{key,before,applied}],os}}
 const baseline=await fingerprint(engine,true)
 a.equal(baseline,await fingerprint(engine,false))
 id='replacement'
 a.notEqual(baseline,await fingerprint(engine,false))
})
test('resume accepts only the verified CLI residue for the original native service',async t=>{
 const dir=root(t),base={app:'0.0.7',core:'1.14.10+r1'}
 const key={service:'test',kind:'webproxy',serviceId:'original'}
 const before={on:false,host:'',port:0,auth:false},applied={on:true,host:'127.0.0.1',port:7890,auth:false}
 let current=applied,id=key.serviceId,resumeArg,claims=0
 const driver={
  entries:()=>[{service:key.service,kind:key.kind}],
  snapshot:async keys=>{keys[0].serviceId=id;return [current]},
  readBatch:async()=>[current],writeBatch:async()=>false,read:async()=>current,
  write:async()=>{current={...current,on:false}},restored:v=>!v.on&&!v.auth,
 }
 const lease=new Lease(dir,driver)
 await lease.save([{key,before,applied}])
 const engine={running:true,state:{systemProxy:{enabled:true}},settings:{mixedPort:7890},_lease:lease,
  _exclusive:fn=>fn(),startCore(){},enableSystemProxy(){claims++}}
 const app={getPath:()=>dir,getVersion:()=>base.app,relaunch:({args})=>{resumeArg=args.at(-1)},isPackaged:true,quit(){}}
 const previous=U.create(dir,base)
 previous.current.app='0.0.8'
 previous.write('app',{active:'0.0.8',previous:base.app})
 const update=service({previous,app,state:{engine,engineReady:true},dialog:{showMessageBox:async()=>({response:1})}})
 await update.ipc('app','rollback')
 update.dispose()
 await lease.restore()
 const next=service({previous:U.create(dir,base),app,state:{engine}})
 t.after(next.dispose)
 process.argv.push(resumeArg)
 try{
  const disabled={...applied,on:false}
  a.deepEqual(current,disabled)
  id='replacement';await next.restore()
  id=undefined;await next.restore()
  id=key.serviceId
  for(const patch of [{port:7891},{host:'other.invalid'},{auth:true},{on:true}]){
   current={...disabled,...patch};await next.restore()
  }
  a.equal(claims,0)
  current=disabled;await next.restore()
  a.equal(claims,1)
 }finally{process.argv.pop()}
})
test('non-standard full install paths fail before download',()=>{
 a.throws(()=>require('./whole-update.cjs').location({isPackaged:false}),/installer/)
})
test('reject invalid policies',async()=>{
 a.throws(()=>policy({startup:true,hours:1,automatic:'auto',download:true}))
 a.throws(()=>policy(null))
})
