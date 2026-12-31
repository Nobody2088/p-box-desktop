'use strict'
const fs=require('node:fs/promises')
const path=require('node:path')
const {isDeepStrictEqual:equal}=require('node:util')
const {randomUUID}=require('node:crypto')

const exclusions=['localhost','127.0.0.1','*.local','10.0.0.0/8','172.16.0.0/12','192.168.0.0/16']
const registry='HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'
const winKeys=['ProxyServer','ProxyOverride','ProxyEnable']
const kinds=['webproxy','securewebproxy','proxybypassdomains']
const checked=(ok,msg)=>{if(!ok)throw new Error(msg)}

function adapter(platform,run,dir){
 if(platform==='win32'&&dir){
  const {nativeAdapter,client}=require('./wininet.cjs')
  return nativeAdapter(client(dir),adapter(platform,run))
 }
 const exec=async(bin,args)=>{
  const r=await run(bin,args,4000)
  checked(r.ok,'系统代理读写失败，请确认网络服务与权限')
  return r.stdout.trim()
 }
 if(platform==='darwin'){
  const command=args=>exec('/usr/sbin/networksetup',args)
  const snapshot=require('./proxy-reader.cjs').reader(dir)
  return {
   // Only networksetup writes on macOS. The native reader never requests
   // authorization. A 0.0.8 journal can still contain a committed restore
   // that needs applying; reassert just the verified field, not a new lease.
   async refreshBatch(changes){
    for(const {key,expected} of changes){
     checked(equal(await this.read(key),expected),'系统代理被其他应用修改')
     await this.write(key,expected,expected)
     checked(equal(await this.read(key),expected),'系统代理恢复尚未生效，请重试')
    }
   },
   // Snapshot queries are independent. Keep writes serialized: networksetup
   // commits shared SystemConfiguration dictionaries.
   async snapshot(keys){
    if(snapshot)try{
     const values=await snapshot(keys,true)
     // Confirm configured proxy endpoints via networksetup, which also
     // checks whether System Keychain authentication is required.
     const existing=keys.map((k,i)=>i).filter(i=>values[i].host||values[i].on)
     for(let i=0;i<existing.length;i+=4)
      await Promise.all(existing.slice(i,i+4).map(async j=>{values[j]=await this.read(keys[j],true)}))
     return values
     }catch{/* CLI fallback retains original credential and format checks. */}
    const values=[]
    for(let i=0;i<keys.length;i+=4)
     values.push(...await Promise.all(keys.slice(i,i+4).map(key=>this.read(key,true))))
    return values
   },
   async entries(){
    const services=(await command(['-listallnetworkservices'])).split(/\r?\n/).slice(1).map(x=>x.trim()).filter(x=>x&&!x.startsWith('*'))
    checked(services.length,'没有可用的网络服务')
    return services.flatMap(service=>kinds.map(kind=>({service,kind})))
   },
   async read({service,kind,serviceId},cli=false){
    checked(kinds.includes(kind)&&typeof service==='string','代理快照无效')
    if(serviceId&&!snapshot)throw Error('无法核实原网络服务，已保留快照')
    if(snapshot&&!cli){
     if(serviceId)return (await snapshot([{service,kind,serviceId}]))[0]
     try{return (await snapshot([{service,kind}]))[0]}catch{/* use networksetup */}
    }
    const out=await command(['-get'+kind,service])
    if(kind===kinds[2])return !out||/^There (aren.t|are no) any bypass domains|^There are no bypass domains/i.test(out)?[]:out.split(/\r?\n/).sort()
    const enabled=out.match(/^Enabled:\s*(Yes|No)/im)?.[1]
    const host=out.match(/^Server:[ \t]*(.*)$/im)?.[1]
    const port=out.match(/^Port:[ \t]*(\d+)/im)?.[1]
    checked(enabled&&host!==undefined&&port!==undefined,'无法读取当前网络代理，已保留原设置')
    return {on:enabled.toLowerCase()==='yes',host,port:Number(port),auth:/Authenticated Proxy Enabled:\s*(1|Yes)/i.test(out)}
   },
   desired({kind},before,port){
    checked(!before.auth,'网络服务使用认证代理，无法安全替换，请使用本机代理端口')
    if(kind===kinds[2])return [...new Set([...before,...exclusions])].sort()
    return {on:true,host:'127.0.0.1',port,auth:false}
   },
   async write({service,kind},value,previous){
    checked(kinds.includes(kind)&&typeof service==='string','代理快照无效')
    if(kind===kinds[2])return command(['-set'+kind,service,...(value.length?value:['Empty'])])
    if(previous && previous.host===value.host && previous.port===value.port && previous.auth===value.auth)
     return command(['-set'+kind+'state',service,value.on?'on':'off'])
    // An empty, disabled endpoint is an OS default. Disable first when
    // restoring it, never enable an empty server as an intermediate step.
    if(!value.on&&!value.host)return command(['-set'+kind+'state',service,'off'])
    await command(['-set'+kind,service,value.host,String(value.port)])
    if(!value.on)await command(['-set'+kind+'state',service,'off'])
   },
   restored(actual,old){return equal(actual,old)||(!Array.isArray(old)&&!old.on&&!old.host&&!actual.on&&!actual.auth)}
  }
 }
 if(platform==='win32'){
  const root=path.win32.join(process.env.SystemRoot||'C:\\Windows','System32')
  const reg=args=>exec(path.win32.join(root,'reg.exe'),args)
  return {
   async entries(){return winKeys.map(kind=>({kind}))},
   async read({kind}){
    checked(winKeys.includes(kind),'代理快照无效')
    // Read all values to distinguish absent values from inaccessible keys.
    const out=await reg(['query',registry])
    const row=out.split(/\r?\n/).find(l=>new RegExp('^\\s*'+kind+'\\s','i').test(l))
    if(!row)return null
    const match=row.match(/^\s*\S+\s+(REG_SZ|REG_DWORD)\s*(.*)$/)
    checked(match&&!row.includes('\ufffd'),'无法无损读取原系统代理配置')
    return {type:match[1],value:match[1]==='REG_DWORD'?String(Number(match[2])):match[2]}
   },
   desired({kind},before,port){
    if(kind==='ProxyEnable')return {type:'REG_DWORD',value:'1'}
    return {type:'REG_SZ',value:kind==='ProxyServer'?'127.0.0.1:'+port:
     [...new Set([...(before?.value||'').split(';').filter(Boolean),'<local>','localhost','127.*','10.*','172.16.*','192.168.*','*.local'])].join(';')}
   },
   async write({kind},v){
    checked(winKeys.includes(kind),'代理快照无效')
    return reg(v?['add',registry,'/v',kind,'/t',v.type,'/d',v.value,'/f']:['delete',registry,'/v',kind,'/f'])
   },
   async notify(){await run(path.win32.join(root,'rundll32.exe'),['user32.dll,UpdatePerUserSystemParameters'],3000)}
  }
 }
 throw Error('系统代理仅支持 macOS 和 Windows')
}

// Store only the values we change, outside settings returned by the HTTP API.
// Write-ahead journal survives partial changes, forced termination and restarts.
class Lease {
 constructor(dir,os){this.file=path.join(dir,'proxy-restore.json');this.os=os}
 async load(){
  try{
   const data=JSON.parse(await fs.readFile(this.file,'utf8'))
   checked(Array.isArray(data),'代理快照损坏，未修改系统设置')
   return data
  }catch(e){if(e.code==='ENOENT')return [];throw e}
 }
 async save(rows){
  if(!rows.length){await fs.rm(this.file,{force:true});return}
  await fs.mkdir(path.dirname(this.file),{recursive:true})
  const tmp=this.file+'.'+randomUUID()
  try{await fs.writeFile(tmp,JSON.stringify(rows),{mode:0o600,flag:'wx'});await fs.rename(tmp,this.file)}
  finally{await fs.rm(tmp,{force:true}).catch(()=>{})}
 }
 // A batch must check expected values immediately before writing and notify
 // the OS itself. Only explicit unavailability BEFORE writing permits fallback.
 async commitBatch(changes){
  if(!this.os.writeBatch || !changes.length)return false
  const committed=await this.os.writeBatch(changes)
  if(committed===false)return false
  checked(committed===true,'系统代理提交状态未知')
  const actual=await this.os.readBatch(changes.map(c=>c.key))
  checked(changes.every((c,i)=>equal(actual[i],c.value)),'系统代理设置未生效')
  return true
 }
 async restoreBatch(rows,rollback){
  if(!rows.length || !this.os.writeBatch)return null
  // Missing services must not prevent unrelated services being restored.
  const current=await this.os.readBatch(rows.map(r=>r.key)).catch(()=>null)
  if(!current)return null // unsupported legacy journal
  const changes=[],refresh=[]
  let conflicts=0
  for(const [i,r] of rows.entries()){
   const now=current[i]
   if(equal(now,r.before)){
    if(r.pendingApply)refresh.push({key:r.key,expected:now,value:now})
    continue
   }
   if(!equal(now,r.applied) && !(r.previous!==undefined && equal(now,r.previous))){conflicts++;continue}
   changes.push({key:r.key,expected:now,value:r.before})
  }
  if(changes.length){
   // The OS may persist a restore and then fail to apply/notify it. Mark
   // the affected keys before committing, including across process death.
   const affected=new Set(changes.map(c=>c.key))
   // A failed enable may itself need a retry after rollback. Journal the
   // original baseline, not the previous local port we are rolling back to.
   await this.save((rollback||rows).map(r=>affected.has(r.key)?{...r,pendingApply:true}:r))
   if(!await this.commitBatch(changes))return null
  }else if(refresh.length)await this.os.refreshBatch(refresh)
  if(!rollback)await this.save([])
  return conflicts
 }
 async restore(rollback=undefined){
  // When reverting a failed port change, keep the original journal intact
  // until enable() atomically restores the previous lease.
  const rows=rollback?rollback.map(r=>({...r,before:r.previous})):await this.load()
  const result=await this.restoreBatch(rows,rollback)
  if(result!==null)return result
  const pending=[],disabled=new Map()
  let conflicts=0
  // On Windows ProxyEnable and ProxyServer form one setting. Never disable a
  // server the user chose while our lease was active.
  const server=rows.find(r=>r.key.kind==='ProxyServer')
  const edited=server&&await this.os.read(server.key).then(v=>!equal(v,server.applied)&&!equal(v,server.before)&&!equal(v,server.previous))
  for(const r of [...rows].reverse()){
   try{
    if(edited&&r.key.kind==='ProxyEnable'){conflicts++;continue}
    const now=await this.os.read(r.key)
    if(equal(now,r.before)){
     if(r.pendingApply)await this.os.refreshBatch([{key:r.key,expected:now,value:now}])
     continue
    }
    if(!equal(now,r.applied)&&!(r.previous!==undefined&&equal(now,r.previous))){conflicts++;continue}
    await this.os.write(r.key,r.before,now)
    const current=await this.os.read(r.key)
    checked(this.os.restored?this.os.restored(current,r.before):equal(current,r.before),'恢复校验失败')
    // networksetup cannot erase a server. Only attest the exact endpoint
    // we disabled, after a successful service-ID checked readback.
    if(r.key.serviceId && r.before?.on===false && !r.before.host && r.applied?.on && equal(current,{...r.applied,on:false}))
     disabled.set(r,current)
   }catch{pending.unshift(r)}
  }
  if(rows.length)await this.os.notify?.()
  if(!rollback)await this.save(pending)
  checked(!pending.length,'系统代理未完全恢复，快照已保留，请重试关闭系统代理')
  if(!rollback && !conflicts && disabled.size)this.onCliRestore?.(rows,disabled)
  return conflicts
 }
 async enable(port){
  const initial=await this.load(),rows=[]
  const keys=await this.os.entries()
  const values=await this.os.snapshot?.(keys)
  for(const [index,key] of keys.entries()){
   const old=initial.find(x=>equal(x.key,key))
   const value=values?values[index]:await this.os.read(key)
   checked(!old||equal(value,old.applied),'系统代理已由外部修改，未覆盖，请先关闭再重试')
   const applied=this.os.desired(key,value,port)
   rows.push({key,before:old?old.before:value,previous:value,applied})
  }
  checked(initial.every(x=>rows.some(r=>equal(r.key,x.key))),'网络服务已变化，请先恢复原代理')
  await this.save(rows)
  try{
   const changes=rows.filter(r=>!equal(r.previous,r.applied)).map(r=>({key:r.key,expected:r.previous,value:r.applied}))
   if(!await this.commitBatch(changes)){
    for(const {key,expected,value} of changes){
     checked(equal(await this.os.read(key),expected),'系统代理被其他应用修改')
     await this.os.write(key,value,expected)
     checked(equal(await this.os.read(key),value),'系统代理设置未生效')
    }
    await this.os.notify?.()
   }
   await this.save(rows.map(({previous,...r})=>r))
  }catch(e){
   try{await this.restore(rows);await this.save(initial)}
    catch{throw Error('系统代理设置和恢复失败，快照已保留')}
   throw e
  }
 }
}
module.exports={adapter,Lease}
