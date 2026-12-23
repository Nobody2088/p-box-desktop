'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {adapter,Lease}=require('./system-proxy.cjs')
const {StandaloneEngine}=require('./engine.cjs')
const tmp=t=>{const p=fs.mkdtempSync(path.join(os.tmpdir(),'pb-check-'));t.after(()=>fs.rmSync(p,{recursive:true,force:true}));return p}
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
