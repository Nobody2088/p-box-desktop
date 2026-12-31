'use strict'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const U=require('./updates.cjs')
async function fingerprint(e,lease){
 if(!e._lease)return null
 let rows
 if(lease)rows=await e._lease.load()
 else {
  const os=e._lease.os,keys=await os.entries()
  const values=await os.snapshot?.(keys) // Include the same service IDs as the journal.
  rows=await Promise.all(keys.map(async(key,i)=>({key,before:values?values[i]:await os.read(key)})))
 }
 return hashRows(rows,lease)
}
function hashRows(rows,lease,disabled){
 if(!rows.length)return null
 return crypto.createHash('sha256').update(JSON.stringify(rows.map(row=>{
  const {key,applied}=row,before=disabled?.get(row)??row.before
  // networksetup can disable but cannot erase an empty server field.
  const normalized=lease&&!key.serviceId&&before?.on===false&&!before.host&&applied?.on?{...applied,on:false}:before
  if(key.serviceId && typeof before?.on==='boolean')return [key,before.on,before.host,before.port,before.auth]
  return [key,normalized]
 }))).digest('hex')
}
const defaults={startup:false,hours:0,download:false,automatic:false}
function policy(value){
 if(!value||![0,1,6,12,24].includes(value.hours)||!['startup','download','automatic'].every(k=>typeof value[k]==='boolean'))throw Error('Invalid update policy')
 return {...defaults,startup:value.startup,hours:value.hours,download:value.download,automatic:value.automatic}
}
async function switchCore(e,u,apply){
 const old=u.state('core'),file=u.paths.core,version=u.current.core,was=e.running,proxy=e.state.systemProxy.enabled
 let stopped=false
 e._transition='restarting'
 try{
  await apply()
  u.selectCore()
  if(e._enabledNodes().length)await e._writeRuntimeConfig(true,true)
  if(was){
   await e._stopCoreLow()
   stopped=true
   await e._startCoreLow()
   if(!e.running)throw Error('Core not ready')
  }
  const {trial,attempted,...active}=u.state('core')
  u.write('core',active)
 }catch(error){
  u.paths.core=file;u.current.core=version
  let failure=false
  try{u.write('core',old)}catch{failure=true}
  try{
   if(stopped&&(e.running||e.child))await e._stopCoreLow()
   if(was&&!e.running)await e._startCoreLow()
  }catch{
   failure=true
   if(proxy&&!e.running)await e._releaseProxy().catch(()=>{})
  }
  if(failure)throw Error('Rollback incomplete. Check the proxy and update status.')
  throw error
 }finally{e._transition=undefined}
}
function service({app,state,dialog,previous,api=U,requestExit=()=>app.quit()}){
 const root=app.getPath('userData'),dir=path.join(root,'updates-v1')
 const u=api.create(root,{app:app.getVersion(),core:previous.base?.core||'1.14.10+r1'})
 u.adopt(previous)
 const config=path.join(dir,'policy.json'),resume=path.join(dir,'resume.json')
 let readyPath=null,prefs={...defaults},timer,retry,epoch=0,busy=false,done=false
 const results={app:{},core:{}}
 function write(file,o){
  fs.mkdirSync(dir,{mode:0o700,recursive:true})
  const tmp=file+'.'+crypto.randomUUID()
  fs.writeFileSync(tmp,JSON.stringify(o),{flag:'wx',mode:0o600})
  fs.renameSync(tmp,file)
 }
 try{if(fs.existsSync(config))prefs=policy(JSON.parse(U.readLimited(config,2048)))}catch{u.notices.push('Invalid update policy')}
 const l=(cn,en)=>state.language==='en'?en:cn
 const active=()=>!done&&!state.isQuitting
 function available(){
  const e=state.engine
  if(!active()||!e||!state.engineReady||e._speedTesting||e.speedTests?._active||e._starting||e._stopping||e._transition||e.state.systemProxy.pending||(!e.running&&(e.child||e.state.systemProxy.enabled)))throw Error(l('请等待代理操作或测速完成','Wait for proxy operations or tests to finish'))
  return e
 }
 async function idle(){
  const win=state.mainWindow
  if(!win||win.isDestroyed()||win.isVisible()||state.engine?.running||state.quickPanel?.isVisible?.())return false
  return win.webContents.executeJavaScript("!document.querySelector('[role=dialog], dialog[open], form, input:not([type=checkbox]):not([type=radio]), textarea, [contenteditable=true]')").catch(()=>false)
 }
 function cache(kind){return path.join(dir,kind,'pending.zip')}
 function cached(kind,item){
  try{const data=U.readLimited(cache(kind),item.m.size);U.unpack(kind,item.m,data);return data}catch{return null}
 }
 function snapshot(kind){
  return {version:U.display(u.current[kind]),message:u.notices.join(' · '),...results[kind],prefs,busy}
 }
 async function apply(kind,action,item,data,auto,gen){
  const e=available()
  const baseline=[e.running,e.startTimeMs,!!e.state.systemProxy.enabled]
  const safe=async()=>{if(available()!==e||e.running!==baseline[0]||e.startTimeMs!==baseline[1]||!!e.state.systemProxy.enabled!==baseline[2]||gen!==epoch||auto&&(!prefs.automatic||!await idle()))throw Error(l('等待空闲后安装','Deferred until idle'))}
  await safe()
  await e._exclusive(async()=>{
   await safe()
   const change=()=>action==='rollback'?u.rollback(kind):u.install(kind,item.envelope,data,action==='repair')
   if(kind==='core'){
    await switchCore(e,u,change)
    results.core={message:l('核心已切换','Core switched')}
   }else{
    const old=u.state('app'),nonce=crypto.randomUUID()
    const saved={at:Date.now(),running:!!e.running,proxy:!!e.state.systemProxy.enabled,nonce}
    try{
     if(saved.proxy)saved.baseline=await fingerprint(e,true)
     if(action!=='full')await change()
     write(resume,saved)
     if(action==='full')await require('./whole-update.cjs').launch(app,item,nonce,safe)
     else app.relaunch({args:[...(app.isPackaged?[]:[app.getAppPath()]),'--pb-resume='+nonce]})
     // Shutdown chooses native or CLI writes after the handoff is saved.
     // Replace the digest only for verified CLI residues of this exact lease.
     if(saved.baseline)e._lease.onCliRestore=(rows,disabled)=>{
      delete e._lease.onCliRestore
      if(hashRows(rows,true)!==saved.baseline)return
      try{write(resume,{...saved,baseline:hashRows(rows,true,disabled)})}
      catch{/* Keep the stricter original digest if the handoff cannot be updated. */}
     }
     done=true
     requestExit()
    }catch(err){
     if(saved.baseline)delete e._lease.onCliRestore
     fs.rmSync(resume,{force:true})
     u.write('app',old)
     throw err
    }
   }
   fs.rmSync(cache(kind),{force:true})
  })
 }
 async function run(kind,action,auto=false){
  if(busy||!active())throw Error(l('正在更新，请稍后重试','Update already in progress'))
  busy=true
  const gen=epoch
  try{
   const version=u.current[kind]
   let item,data,confirmed
   if(action==='local'){
    const pick=await dialog.showOpenDialog(state.mainWindow,{properties:['openFile'],filters:[{name:'Manifest',extensions:['json']}]})
    if(pick.canceled)return
    const file=pick.filePaths[0],envelope=JSON.parse(U.readLimited(file,8192)),m=U.verify(kind,envelope)
    if(!U.newer(U.id(m),version))throw Error(l('不能重复安装或降级','Only newer versions are allowed'))
    item={m,envelope,local:path.join(path.dirname(file),m.file)}
   }else if(action==='full'){
    require('./whole-update.cjs').location(app)
    if(kind!=='app')throw Error('Invalid channel')
    item=await require('./whole-update.cjs').check(version)
   }else if(action!=='rollback'){
    item=await api.check(kind,version)
    if(gen!==epoch||!active())return
    const latest=item.m&&U.id(item.m)
    if(action==='repair'){
     if(kind!=='core'||latest!==version)throw Error(l('当前版本无对应修复包','Matching repair package unavailable'))
    }else{
     const has=latest&&U.newer(latest,version)
     results[kind]={message:item.message,latest:has?U.display(latest):undefined}
     if(!has||action==='check'&&!auto||auto&&!prefs.download&&!prefs.automatic)return
    }
   }
   if(!auto){
    const e=available()
    confirmed=[e.running,e.state.systemProxy.enabled,e.startTimeMs]
    const title=kind==='core'?l('更新代理核心','Update proxy core'):action==='full'?l('替换完整应用','Replace desktop installation'):l('更新应用层','Update application layer')
    const info=kind==='core'?l('只重启正在运行的核心。','Only a running core will restart.'):l('应用将重启。请保存编辑。','The app will restart. Save your edits.')
    const reply=await dialog.showMessageBox(state.mainWindow,{type:'question',message:title+' · '+(item?U.display(U.id(item.m)):l('回滚','Rollback')),detail:info+(e.running?l(' 连接将短暂中断并尝试恢复。',' The connection will briefly drop. Reconnection will be attempted.'):''),
      buttons:[l('取消','Cancel'),l('继续','Continue')],defaultId:0,cancelId:0})
    if(reply.response!==1)return
   }
   if(item&&action!=='full'){
    data=item.local?U.readLimited(item.local,item.m.size):cached(kind,item)||await api.download(item.link,item.m.size)
    if(gen!==epoch||!active())return
    U.unpack(kind,item.m,data)
    if(auto){
     const target=cache(kind)
     fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o700})
     const tmp=target+'.'+crypto.randomUUID()
     fs.writeFileSync(tmp,data,{mode:0o600,flag:'wx'});fs.renameSync(tmp,target)
     results[kind].message=l('已下载，等待确认','Downloaded · awaiting confirmation')
     if(!prefs.automatic)return
     results[kind].message=l('已下载，等待空闲','Downloaded · waiting for idle')
     if(!await idle()||state.engine?.speedTests?._active||state.engine?._speedTesting){defer();return}
    }
   }
   if(action==='full')await require('./whole-update.cjs').prepare(app,item)
   if(confirmed){
    const e=available()
    if(confirmed[0]!==e.running||confirmed[1]!==e.state.systemProxy.enabled||confirmed[2]!==e.startTimeMs)throw Error(l('连接已变化，请重新确认更新','Connection changed. Confirm the update again.'))
   }
   await apply(kind,action,item,data,auto,gen)
  }catch(err){
   const translated={
    'Use the installer for managed, elevated or non-standard installations':'此安装位置或权限不支持自动替换，请使用完整安装程序',
    'Invalid full update package':'整包签名、平台或版本不匹配',
    'Package validation or staging failed. Check permissions and available space.':'整包验证或暂存失败，请检查权限和可用空间',
    'Full installer unavailable for this platform':'此平台暂未发布签名整包',
    'Rollback incomplete. Check the proxy and update status.':'未能完整回滚，请检查系统代理和更新状态',
    'fetch failed':'连接 GitHub 失败，请检查网络或代理'
   }
   if(translated[err.message])throw Error(l(translated[err.message],err.message))
   throw err
  }finally{busy=false}
 }
 function defer(){
  if(retry||!active())return
  retry=setTimeout(async()=>{retry=null;if(!prefs.automatic||!active())return
   if(!busy&&await idle()&&!state.engine?._speedTesting&&!state.engine?.speedTests?._active)void poll()
   else defer()
  },60000);retry.unref()
 }
 async function poll(){
  const gen=epoch
  for(const k of ['core','app']){
   if(!active()||epoch!==gen)return
   if(busy){if(prefs.automatic)defer();return}
   try{await run(k,'check',true)}catch(err){results[k]={message:err.message};if(prefs.automatic&&results[k].latest)defer()}
  }
 }
 function schedule(start){
  clearTimeout(retry);retry=null;clearInterval(timer)
  if(prefs.hours)timer=setInterval(()=>void poll(),prefs.hours*3600000).unref()
  if(start&&prefs.startup)void poll()
 }
 async function ipc(kind,action,payload){
  if(!['app','core'].includes(kind))throw Error('Invalid channel')
  if(action==='prefs'){
   const next=policy(payload)
   write(config,next);prefs=next;epoch++;schedule(false)
  }else if(action!=='status'){
   if(!['check','local','download','rollback','repair','full'].includes(action))throw Error('Invalid action')
   await run(kind,action)
  }
  return snapshot(kind)
 }
 async function restore(){
  if(!fs.existsSync(resume))return false
  let info
  try{info=JSON.parse(U.readLimited(resume,1024))}catch{return false}
  if(!process.argv.includes('--pb-resume='+info.nonce)||!Number.isFinite(info.at)||Math.abs(Date.now()-info.at)>180000)return false
  if(/^[a-f0-9-]{36}$/.test(info.nonce)){
   const fullDir=path.join(dir,'full-'+info.nonce)
   if(fs.existsSync(fullDir))readyPath=path.join(fullDir,'ready')
  }
  if(info.running===true){
   const e=state.engine
   try{await e.startCore();if(info.proxy===true){
    if(info.baseline&&info.baseline===await fingerprint(e,false))await e.enableSystemProxy('127.0.0.1',e.settings.mixedPort)
    else u.notices.push(l('系统代理已由外部更改，保留当前设置','External proxy settings preserved'))
   }}
   catch(err){if(u.trials.length||readyPath)throw err;u.notices.push(l('连接恢复失败，请检查代理','Could not restore connection. Check proxy settings.'))}
  }
  return true
 }
 return Object.assign(u,{ipc,restore,poll,schedule,pendingFull:()=>!!readyPath,dispose(){done=true;epoch++;clearInterval(timer);clearTimeout(retry)},finish(){u.commit();if(readyPath)fs.writeFileSync(readyPath,"1",{flag:"wx"});fs.rmSync(resume,{force:true});schedule(true)}})
}
module.exports={service,switchCore,policy,fingerprint}
