'use strict'
const fs=process.versions.electron?require('original-fs'):require('node:fs')
const crypto=require('node:crypto')
const path=require('node:path')
const {execFileSync}=require('node:child_process')
const { tr } = require('./native-i18n.cjs')
const target=process.platform+'-'+process.arch
const channels={
 app:{repo:'Nobody2088/p-box-desktop',file:'app.asar',prefix:'P-BOX-',key:"-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAyGSUhqM0hh9bb2X1p+Yby33SmWcPJX+P1u8L8URBc5M=\n-----END PUBLIC KEY-----\n",domain:'P-BOX-desktop-update-v1'},
 core:{repo:'Nobody2088/p-box-core',file:process.platform==='win32'?'p-box-core.exe':'p-box-core',prefix:'P-BOX-Core-',key:"-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAQdIu1OjuYqdLdgIS3DfcO8v9bdGPcusOVV/+XbY9m/c=\n-----END PUBLIC KEY-----\n",domain:'P-BOX-core-update-v1'}
}
const valid=v=>typeof v==='string'&&/^(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})$/.test(v)
const must=(ok,msg='更新包未通过安全检查')=>{if(!ok)throw Error(msg)}
const id=m=>m.version+(m.revision?'+r'+m.revision:'')
const split=v=>String(v).split('+r')
const tagValid=v=>typeof v==='string'&&split(v).length<=2&&valid(split(v)[0])&&(split(v).length===1||/^[1-9]\d{0,6}$/.test(split(v)[1]))
const display=v=>v.replace('+r',' · r')
function newer(a,b){
 must(tagValid(a)&&tagValid(b))
 const [aa,ar=0]=split(a),[bb,br=0]=split(b);a=aa;b=bb
 const x=a.split('.').map(Number),y=b.split('.').map(Number)
 for(let i=0;i<3;i++)if(x[i]!==y[i])return x[i]>y[i]
 return Number(ar)>Number(br)
}
const hash=b=>crypto.createHash('sha256').update(b).digest('hex')
function verify(kind,envelope,system=target){
 const c=channels[kind]
 must(c && typeof envelope?.payload==='string' && envelope.payload.length<=4096 && envelope.signature?.length===88)
 const raw=Buffer.from(envelope.payload,'base64'),sig=Buffer.from(envelope.signature,'base64')
 must(raw.toString('base64')===envelope.payload&&sig.toString('base64')===envelope.signature&&sig.length===64&&
   crypto.verify(null,Buffer.concat([Buffer.from(c.domain+'\0'),raw]),c.key,sig),'签名不匹配，已拒绝更新')
 const m=JSON.parse(raw)
 must((kind==='core'?Number.isSafeInteger(m.revision)&&m.revision>0&&m.revision<=9999999:m.revision===undefined)&&m.schema===1 && valid(m.version)&& m.target===system&&m.file===c.prefix+m.version+'-'+system+'.zip'&&
   Number.isSafeInteger(m.size)&&m.size>0&&m.size<=536870912&&/^[a-f0-9]{64}$/.test(m.sha256),'版本、平台或文件名不匹配')
 return m
}
// Exactly one stored entry. No archive paths, scripts, links or extraction tools.
function unpack(kind,m,zip,system=target){
 must(zip.length===m.size&&hash(zip)===m.sha256,'安装包完整性校验失败')
 must(zip.length>100&&zip.readUInt32LE(0)===0x04034b50&&zip.readUInt16LE(6)===0&&zip.readUInt16LE(8)===0)
 const size=zip.readUInt32LE(18),n=zip.readUInt16LE(26),start=30+n+zip.readUInt16LE(28),end=start+size
 const file=kind==='app'?'app.asar':system.startsWith('win32-')?'p-box-core.exe':'p-box-core'
 must(zip.toString('utf8',30,30+n)===file && size===zip.readUInt32LE(22)&&size>0&&end+46<=zip.length&&
   zip.readUInt32LE(end)===0x02014b50&&zip.readUInt32LE(zip.length-22)===0x06054b50&&zip.readUInt16LE(zip.length-12)===1)
 return zip.subarray(start,end)
}
function allowed(link){
 const url=new URL(link)
 return url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&['api.github.com','github.com','release-assets.githubusercontent.com','objects.githubusercontent.com','github-releases.githubusercontent.com'].includes(url.hostname)
}
async function download(link,max,empty=false){
 const controller=new AbortController()
 const timer=setTimeout(()=>controller.abort(),max>1000000?150000:18000)
 try{
  for(let i=0;i<6;i++){
   must(allowed(link),'拒绝来源不明的重定向')
   const res=await fetch(link,{redirect:'manual',signal:controller.signal,headers:{'User-Agent':'P-BOX-Update','Accept':'application/octet-stream,application/json'}})
   if([301,302,303,307,308].includes(res.status)){
    await res.body?.cancel();must(res.headers.has('location'));link=new URL(res.headers.get('location'),link).href;continue
   }
   if(empty&&res.status===404){await res.body?.cancel();return null}
   must(res.ok,'GitHub 暂不可用，HTTP '+res.status)
   must(Number(res.headers.get('content-length'))<=max)
   const chunks=[];let size=0
   for await(const chunk of res.body){size+=chunk.length;must(size<=max);chunks.push(chunk)}
   return Buffer.concat(chunks)
  }
  throw Error('重定向次数过多')
 }catch(e){if(e.name==='AbortError')throw Error('更新连接超时');throw e}
 finally{clearTimeout(timer)}
}
async function check(kind,version,system=target){
 const c=channels[kind]
 const release=await download('https://api.github.com/repos/'+c.repo+'/releases/latest',1024*1024,true)
 if(!release)return {message:'仓库暂未发布稳定版本'}
 const info=JSON.parse(release)
 const tag=info.tag_name
 must(!info.draft&&!info.prerelease&&tag?.startsWith('v')&&valid(tag.slice(1)),'发布标签无效')
 const link='https://github.com/'+c.repo+'/releases/download/'+tag+'/'
 const manifest='manifest-'+system+'.json'
 if(!info.assets?.some(a=>a.name===manifest))return {message:'此版本暂无当前平台的签名包'}
 const envelope=JSON.parse(await download(link+manifest,8192)),m=verify(kind,envelope,system)
 must(tag==='v'+m.version&&info.assets.some(a=>a.name===m.file&&a.size===m.size))
 return {m,envelope,link:link+m.file,message:newer(id(m),version)?'可升级至 '+display(id(m)):'已是最新版本'}
}
function readLimited(file,max){
 const stat=fs.lstatSync(file)
 must(stat.isFile()&&stat.size>0&&stat.size<=max)
 return fs.readFileSync(file)
}
function create(root,base){
 const updateDir=path.join(root,'updates-v1')
 const current={...base}, paths={}, trials=[], notices=[]
 let busy=false
 function dir(kind){must(kind==='app'||kind==='core');return path.join(updateDir,kind)}
 function state(kind){
  const file=path.join(dir(kind),'index.json')
  if(!fs.existsSync(file))return {}
  return JSON.parse(readLimited(file,2048))
 }
 function write(kind,s){
  fs.mkdirSync(dir(kind),{recursive:true,mode:0o700})
  const f=path.join(dir(kind),'index.json'),tmp=f+'.'+crypto.randomUUID()
  fs.writeFileSync(tmp,JSON.stringify(s),{flag:'wx',mode:0o600});fs.renameSync(tmp,f)
 }
 function load(kind,v){
  must(tagValid(v))
  const folder=path.join(dir(kind),v)
  const envelope=JSON.parse(readLimited(path.join(folder,'manifest.json'),8192))
  const m=verify(kind,envelope)
  must(id(m)===v)
  const raw=unpack(kind,m,readLimited(path.join(folder,'payload.zip'),m.size))
  const file=path.join(folder,channels[kind].file)
  must(hash(readLimited(file,raw.length))===hash(raw))
  return file
 }
 function fail(kind,s){
  write(kind,{active:s.previous||base[kind],previous:null})
  notices.push(kind==='core'?'核心已回滚':'应用已回滚')
 }
 function boot(kind){
  try{
   let s=state(kind)
   if(s.attempted){fail(kind,s);s=state(kind)}
   if(!s.active||!newer(s.active,base[kind])){
    if(s.trial)write(kind,{active:base[kind],previous:null})
    return
   }
   try{
    const file=load(kind,s.active)
    if(s.trial){write(kind,{...s,attempted:true});trials.push(kind)}
    current[kind]=s.active;paths[kind]=file
   }catch{
    fail(kind,s)
    if(s.previous&&newer(s.previous,base[kind])){paths[kind]=load(kind,s.previous);current[kind]=s.previous}
   }
  }catch{notices.push('无法验证本地更新，使用内置版本')}
 }
 function commit(){
  for(const kind of trials.splice(0)){const s=state(kind);write(kind,{active:s.active,previous:s.previous})}
 }
 async function install(kind,envelope,zip){
  const m=verify(kind,envelope),v=id(m)
  must(newer(v,current[kind]),'不能重复安装或降级')
  const raw=unpack(kind,m,zip)
  const root=dir(kind)
  fs.mkdirSync(root,{recursive:true,mode:0o700})
  const tmp=fs.mkdtempSync(path.join(root,'staging-')),dest=path.join(root,v)
  try{
   const file=path.join(tmp,channels[kind].file)
   fs.writeFileSync(path.join(tmp,'manifest.json'),JSON.stringify(envelope),{flag:'wx',mode:0o600})
   fs.writeFileSync(path.join(tmp,'payload.zip'),zip,{flag:'wx',mode:0o600})
   fs.writeFileSync(file,raw,{flag:'wx',mode:kind==='core'?0o700:0o600})
   if(kind==='core'){
    const output=execFileSync(file,['version'],{timeout:8000,windowsHide:true,encoding:'utf8'})
    must(output.replaceAll('\r','').startsWith('P-BOX Core version '+m.version+'\nP-BOX revision: '+m.revision+'\n'),'核心无法启动')
    execFileSync(file,['check','-c','stdin'],{input:'{}',timeout:8000,windowsHide:true,stdio:['pipe','ignore','pipe']})
   }else{
    const disk=require('node:fs')
    must(disk.existsSync(path.join(file,'electron/main.cjs'))&&disk.existsSync(path.join(file,'dist/index.html')))
    const meta=JSON.parse(disk.readFileSync(path.join(file,'package.json'),'utf8'))
    must(meta.name==='pbox-desktop'&&meta.version===v)
   }
   if(fs.existsSync(dest))fs.renameSync(dest,path.join(root,'inactive-'+crypto.randomUUID()))
   fs.renameSync(tmp,dest)
   write(kind,{active:v,previous:current[kind],trial:true})
  }finally{fs.rmSync(tmp,{recursive:true,force:true})}
 }
 function rollback(kind){
  const s=state(kind)
  must(tagValid(s.previous)&&s.active===current[kind]&&!s.trial&&s.previous!==s.active,'暂无可回滚版本')
  must(!newer(base[kind],s.previous),'无法回滚到安装包之前的版本')
  if(newer(s.previous,base[kind]))load(kind,s.previous)
  write(kind,{active:s.previous,previous:s.active,trial:true})
 }
 async function ipc(kind,action,{state:appState,dialog,app}){
  const L=(key,vars)=>tr(appState.language,key,vars)
  must(kind==='app'||kind==='core')
  const version=current[kind]
  if(action==='status')return {version:display(version),message:notices.join('，')}
  must(!busy,'正在更新，请稍后重试')
  busy=true
  try{
   const available=()=>{const e=appState.engine;must(e&&appState.engineReady&&!e.running&&!e._starting&&!e.child&&!e.state.systemProxy.enabled&&!e._speedTesting,'请先断开代理并停止测速')}
   let item,zip
   if(action==='check'||action==='download'){
    item=await check(kind,version)
    if(action==='check'||!item.m||!newer(id(item.m),version))return {version:display(version),message:item.message,latest:item.m&&newer(id(item.m),version)?display(id(item.m)):undefined}
   }else if(action==='local'){
    const pick=await dialog.showOpenDialog(appState.mainWindow,{properties:['openFile'],filters:[{name:L('manifestFilter'),extensions:['json']}]})
    if(pick.canceled)return {version:display(version),message:'已取消'}
    const manifest=pick.filePaths[0],envelope=JSON.parse(readLimited(manifest,8192)),m=verify(kind,envelope)
    must(newer(id(m),version),'不能重复安装或降级')
    item={m,envelope,local:path.join(path.dirname(manifest),m.file)}
   }else must(action==='rollback','未知操作')
   available()
   const answer=await dialog.showMessageBox(appState.mainWindow,{type:'question',buttons:[L('cancel'),L('continueRestart')],cancelId:0,defaultId:0,message:L(kind==='core'?'coreLayer':'appLayer')+' · '+(action==='rollback'?L('rollbackTitle'):L('upgradeTitle',{version:display(id(item.m))})),detail:L('updateDetail')})
   if(answer.response!==1)return {version:display(version),message:'已取消'}
   if(item)zip=item.local?readLimited(item.local,item.m.size):await download(item.link,item.m.size)
   await appState.engine._exclusive(async()=>{available();if(item)await install(kind,item.envelope,zip);else rollback(kind)})
   app.relaunch();app.quit()
   return {version:display(version),message:'重启后生效'}
  }finally{busy=false}
 }
 return {boot,commit,current,paths,install,rollback,ipc,trials,notices}
}
module.exports={create,verify,unpack,newer,allowed,check,download}
