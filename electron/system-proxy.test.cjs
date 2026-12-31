'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {adapter,Lease}=require('./system-proxy.cjs')
const {StandaloneEngine}=require('./engine.cjs')
const tmp=t=>{const p=fs.mkdtempSync(path.join(os.tmpdir(),'pb-check-'));t.after(()=>fs.rmSync(p,{recursive:true,force:true}));return p}
test('macOS toggles never launch a private network authorization helper, even with a native reader',async t=>{
 const dir=tmp(t),calls=[]
 const off={on:false,host:'127.0.0.1',port:7890,auth:false}
 let value=off
 t.mock.method(require('./proxy-reader.cjs'),'reader',()=>async keys=>keys.map(()=>value))
 const mac=adapter('darwin',async(bin,args)=>{
  calls.push([bin,...args])
  value={...value,on:args[2]==='on'}
  return {ok:true,stdout:''}
 },dir)
 // Check before invoking anything: even a failing test must not prompt.
 assert.equal(mac.writeBatch,undefined)
 const key={kind:'webproxy',service:'fixture',serviceId:'fixture-id'}
 mac.entries=async()=>[key]
 mac.snapshot=async()=>[value]
 const lease=new Lease(dir,mac)
 for(let i=0;i<2;i++){
  await lease.enable(7890)
  assert.equal(value.on,true)
  await lease.restore()
  assert.deepEqual(value,off)
 }
 assert.deepEqual(calls,['on','off','on','off'].map(state=>['/usr/sbin/networksetup','-setwebproxystate','fixture',state]))
})
test('macOS re-applies a pending 0.0.8 restore without reauthorizing or overwriting a later edit',async t=>{
 const dir=tmp(t),calls=[]
 const before={on:false,host:'',port:0,auth:false},applied={on:true,host:'127.0.0.1',port:7890,auth:false}
 const key={kind:'securewebproxy',service:'fixture',serviceId:'original'}
 let value=before,ok=false
 t.mock.method(require('./proxy-reader.cjs'),'reader',()=>async keys=>keys.map(()=>value))
 const mac=adapter('darwin',async(bin,args)=>{calls.push([bin,...args]);return {ok,stdout:''}},dir)
 assert.equal(mac.writeBatch,undefined)
 const lease=new Lease(dir,mac)
 const pending=[{key,before,applied,pendingApply:true}]
 await lease.save(pending)
 await assert.rejects(lease.restore(),/快照已保留/)
 assert.deepEqual(await lease.load(),pending)
 ok=true
 await lease.restore()
 assert.deepEqual(await lease.load(),[])
 assert.deepEqual(calls,Array(2).fill(['/usr/sbin/networksetup','-setsecurewebproxystate','fixture','off']))
 await lease.save(pending)
 value={...applied,port:9988}
 assert.equal(await lease.restore(),1)
 assert.equal(calls.length,2)
})
function mock(){
 const before={webproxy:'old-a',securewebproxy:'old-b',proxybypassdomains:'localhost'}
 const state={...before}
 let fail=''
 const driver={
  async entries(){return Object.keys(state).map(kind=>({kind}))},
  async read({kind}){return state[kind]},
  desired(k,v,port){return String(port)},
  async write({kind},v){if(fail===kind)throw Error('permission');state[kind]=v}
 }
 return {driver,state,before,deny:key=>{fail=key}}
}
test('proxy journal restores all original keys after relaunch, never overwrites subsequent user edits',async t=>{
 const d=tmp(t),m=mock(),lease=new Lease(d,m.driver)
 await lease.enable(7890)
 // Windows exposes synthetic POSIX mode bits. Inspect the actual DACL instead.
 if(process.platform==='win32'){
  const cmd=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
  const script=`$acl=[System.IO.File]::GetAccessControl($env:PB_TEST_JOURNAL)
  if(!$acl){exit 1}
  foreach($a in $acl.Access){
   if($a.AccessControlType -eq 'Allow' -and ($a.FileSystemRights -band 1) -and ($a.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value -in @('S-1-1-0','S-1-5-32-545','S-1-5-11'))){exit 2}
  }`
  require('node:child_process').execFileSync(cmd,['-NoProfile','-NonInteractive','-Command',script],{env:{...process.env,PB_TEST_JOURNAL:lease.file}})
 }else assert.equal(fs.statSync(lease.file).mode&0o777,0o600)
 await lease.enable(7891)
 m.state.webproxy='user-change'
 assert.equal(await new Lease(d,m.driver).restore(),1)
 assert.deepEqual(m.state,{...m.before,webproxy:'user-change'})
 assert.equal(fs.existsSync(lease.file),false)
})
test('partial failures rollback and recovery survives failed restore',async t=>{
 const d=tmp(t),m=mock(),lease=new Lease(d,m.driver)
 m.deny('securewebproxy')
 await assert.rejects(lease.enable(7890))
 assert.deepEqual(m.state,m.before)
 m.deny('');await lease.enable(7890)
 m.deny('securewebproxy')
 await assert.rejects(lease.enable(7891))
 assert.deepEqual(Object.values(m.state),['7890','7890','7890'])
 await assert.rejects(lease.restore())
 assert.equal((await lease.load()).length,1)
 m.deny('');await new Lease(d,m.driver).restore()
 assert.deepEqual(m.state,m.before)
})

function batchFixture(t) {
 const d=tmp(t),m=mock(),lease=new Lease(d,m.driver),batches=[]
 let individual=0
 const write=m.driver.write
 m.driver.write=async(...args)=>{individual++;return write(...args)}
 m.driver.snapshot=m.driver.readBatch=keys=>Promise.all(keys.map(k=>m.driver.read(k)))
 m.driver.writeBatch=async changes=>{
  assert.ok(fs.existsSync(lease.file))
  for(const {key,expected} of changes)assert.deepEqual(await m.driver.read(key),expected)
  batches.push(changes.map(c=>c.key.kind))
  for(const {key,value} of changes)await write(key,value)
  return true
 }
 return {...m,d,lease,batches,individual:()=>individual}
}
test('one checked batch per toggle, excluding unchanged values and user edits',async t=>{
 const m=batchFixture(t)
 m.state.proxybypassdomains='7890'
 await m.lease.enable(7890)
 m.state.webproxy='user-edit'
 assert.equal(await new Lease(m.d,m.driver).restore(),1)
 assert.deepEqual(m.batches,[['webproxy','securewebproxy'],['securewebproxy']])
 assert.equal(m.individual(),0)
 assert.deepEqual(m.state,{webproxy:'user-edit',securewebproxy:'old-b',proxybypassdomains:'7890'})
})
test('failed batch readback rolls back and a failed restore keeps its journal',async t=>{
 const m=batchFixture(t),apply=m.driver.writeBatch
 m.driver.writeBatch=async changes=>apply(changes.slice(0,1))
 await assert.rejects(m.lease.enable(7890),/未生效/)
 assert.deepEqual(m.state,m.before)
 m.driver.writeBatch=apply
 await m.lease.enable(7890)
 m.driver.writeBatch=async()=>{throw Error('commit failed')}
 await assert.rejects(m.lease.restore())
 assert.ok((await m.lease.load()).length)
 assert.equal(m.individual(),0)
 m.driver.writeBatch=apply
 await m.lease.restore()
 assert.deepEqual(m.state,m.before)
})
test('explicitly unavailable batch falls back to checked individual writes',async t=>{
 const m=batchFixture(t)
 m.driver.writeBatch=async()=>false
 await m.lease.enable(7890)
 await m.lease.restore()
 assert.equal(m.individual(),6)
 assert.deepEqual(m.state,m.before)
})
test('restore retries notification after a committed write, even after a relaunch',async t=>{
 const m=batchFixture(t),apply=m.driver.writeBatch
 await m.lease.enable(7890)
 m.driver.writeBatch=async changes=>{await apply(changes);throw Error('apply failed')}
 await assert.rejects(m.lease.restore(),/apply failed/)
 assert.deepEqual(m.state,m.before)
 const retry=new Lease(m.d,m.driver)
 m.driver.refreshBatch=async()=>{throw Error('still pending')}
 await assert.rejects(retry.restore(),/still pending/)
 assert.ok((await retry.load()).length)
 let refreshed=false
 m.driver.refreshBatch=async changes=>{refreshed=true;assert.equal(changes.length,3)}
 assert.equal(await retry.restore(),0)
 assert.ok(refreshed)
 assert.deepEqual(await retry.load(),[])
})
test('failed port-change rollback never journals the intermediate proxy as the original',async t=>{
 const m=batchFixture(t),apply=m.driver.writeBatch
 await m.lease.enable(7890)
 const saved=[]
 m.driver.writeBatch=async changes=>{
  saved.push((await m.lease.load()).map(r=>r.before))
  await apply(changes)
  throw Error('apply failed')
 }
 await assert.rejects(m.lease.enable(7891))
 assert.deepEqual(saved,[Object.values(m.before),Object.values(m.before)])
 m.driver.writeBatch=apply
 await new Lease(m.d,m.driver).restore()
 assert.deepEqual(m.state,m.before)
})
test('first enable rollback retries a committed but unapplied restore before clearing the journal',async t=>{
 const m=batchFixture(t),apply=m.driver.writeBatch,read=m.driver.readBatch
 let effective={...m.before},failRead=false
 m.driver.readBatch=async keys=>{
  if(failRead){failRead=false;throw Error('readback timeout')}
  return read(keys)
 }
 m.driver.writeBatch=async changes=>{
  await apply(changes)
  if(m.batches.length===2)throw Error('rollback apply failed')
  effective={...m.state};failRead=true
  return true
 }
 await assert.rejects(m.lease.enable(7890),/快照已保留/)
 assert.deepEqual(m.state,m.before)
 assert.notDeepEqual(effective,m.before)
 m.driver.refreshBatch=async()=>{throw Error('notification still pending')}
 await assert.rejects(m.lease.restore(),/notification still pending/)
 const retry=new Lease(m.d,m.driver)
 assert.equal((await retry.load()).filter(r=>r.pendingApply).length,3)
 m.driver.refreshBatch=async changes=>{assert.equal(changes.length,3);effective={...m.state}}
 assert.equal(await retry.restore(),0)
 assert.deepEqual(effective,m.before)
 assert.deepEqual(await retry.load(),[])
})
test('Mac CLI fallback only changes state when endpoints already match',async()=>{
 const calls=[],mac=adapter('darwin',async(_,args)=>{calls.push(args);return {ok:true,stdout:''}})
 const key={service:'test',kind:'webproxy'},off={on:false,host:'127.0.0.1',port:7890,auth:false},on={...off,on:true}
 await mac.write(key,on,off)
 await mac.write(key,off,on)
 assert.deepEqual(calls,[['-setwebproxystate','test','on'],['-setwebproxystate','test','off']])
})
test('WinINet combines compare, set and notification; both changes are read back',async t=>{
 const calls=[],old={Flags:1,Server:'',Bypass:'',Pac:''}
 let current=old
 const os=require('./wininet.cjs').nativeAdapter(async req=>{
  calls.push(req.Op)
  if(req.Op==='read')return current
  if(req.Op==='set'){assert.deepEqual(current,req.Expected);current=req.Value}
 })
 const lease=new Lease(tmp(t),os)
 await lease.enable(7890)
 await lease.restore()
 assert.deepEqual(calls,['read','set','read','read','set','read'])
 assert.deepEqual(current,old)
})
test('Mac snapshots HTTP, HTTPS and bypass, including inactive service filtering and auth preflight',async t=>{
 const d=tmp(t)
 let auth=false,entries={webproxy:{host:'old',on:true,port:3128},securewebproxy:{host:'old2',on:false,port:4000},proxybypassdomains:['*.company']}
 const old=structuredClone(entries)
 const mockRun=async(bin,[op,svc,...rest])=>{
  if(op==='-listallnetworkservices')return {ok:true,stdout:'header\nWi-Fi\n*Inactive\n'}
  assert.equal(svc,'Wi-Fi')
  const k=op.slice(4).replace(/state$/,'')
  const e=entries[k]
  if(op.startsWith('-get'))return {ok:true,stdout:Array.isArray(e)?e.join('\n'):'Enabled: '+(e.on?'Yes':'No')+'\nServer: '+e.host+'\nPort: '+e.port+'\nAuthenticated Proxy Enabled: '+Number(auth)}
  if(Array.isArray(e))entries[k]=rest
  else if(op.endsWith('state'))e.on=rest[0]==='on'
  else entries[k]={host:rest[0],on:true,port:Number(rest[1])}
  return {ok:true,stdout:''}
 }
 const lease=new Lease(d,adapter('darwin',mockRun))
 auth=true;await assert.rejects(lease.enable(7890));assert.deepEqual(entries,old)
 auth=false;await lease.enable(7890);assert(entries.proxybypassdomains.includes('*.company'))
 await lease.restore();assert.deepEqual(entries,old)
})
test('Windows preserves absent keys as absent and original values and registry types',async t=>{
 const state={ProxyServer:['REG_SZ','old:32'],ProxyEnable:['REG_DWORD','0x1']},old=structuredClone(state)
 const r=async(bin,[op,key,flag,name,...rest])=>{
  if(op==='query')return {ok:true,stdout:Object.entries(state).map(([k,v])=>'    '+k+'    '+v.join('    ')).join('\n')}
  if(op==='delete')delete state[name]
  if(op==='add')state[name]=[rest[1],rest[3]]
  return {ok:true,stdout:''}
 }
 const lease=new Lease(tmp(t),adapter('win32',r))
 await lease.enable(7890);assert.equal(state.ProxyServer[1],'127.0.0.1:7890')
 await lease.restore();assert.deepEqual(state,old)
})
test('ordinary user TUN, old child exit, change port failure and restore retry',async t=>{
 const d=tmp(t),m=mock()
 const engine=new StandaloneEngine({appRoot:d,resourcesDir:d,userDataDir:d})
 engine._normalizeState({nodes:[],settings:{mode:'rule'}})
 engine._lease=new Lease(d,m.driver)
 engine._saveState=async()=>{}
 engine._settingsResponse=async()=>({})
 engine._flushTraffic=async()=>{}
 engine._startCoreLow=async()=>{if(engine.settings.tun)throw Error('tun denied');engine.running=true}
 engine._stopCoreLow=async()=>{engine.running=false}
 engine.running=true;engine._tunAllowed=false
 await engine.enableSystemProxy('127.0.0.1',7890)
 await assert.rejects(engine.setTun(true),/权限/)
 assert(engine.running&&!engine.settings.tun&&engine.state.systemProxy.enabled)
 engine._tunAllowed=true;await assert.rejects(engine.setTun(true),/tun denied/)
 assert(engine.running&&!engine.settings.tun&&engine.state.systemProxy.enabled)
 m.deny('securewebproxy')
 await assert.rejects(engine.updateSettings({mixedPort:7911}))
 assert.equal(engine.settings.mixedPort,7890)
 assert.equal(engine.state.systemProxy.port,7890)
 engine.child={};engine._handleChildExit({},1,null);assert(engine.running)
 await assert.rejects(engine.disableSystemProxy());assert(engine.state.systemProxy.pending)
 m.deny('');await engine.disableSystemProxy();assert.deepEqual(m.state,m.before)
 await engine.enableSystemProxy('127.0.0.1',7890)
 engine._handleChildExit(engine.child,1,null);await engine._opChain
 assert(!engine.running&&!engine.state.systemProxy.enabled)
 assert.deepEqual(m.state,m.before)
})
