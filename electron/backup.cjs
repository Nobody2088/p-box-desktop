'use strict'
const fs=require('node:fs/promises')
const path=require('node:path')
const crypto=require('node:crypto')
const scrypt=require('node:util').promisify(crypto.scrypt)
const { tr } = require('./native-i18n.cjs')
const header=Buffer.from('PBOX-BACKUP-01\n')
const allowed=['state.json','traffic.json','rulesets.json','tool-sites.json','speedtest-history.json','services.json','observations.json']
const limit=64*1024*1024
const ensure=(v,message='备份格式或版本不支持')=>{if(!v)throw Error(message)}
const exists=async file=>fs.lstat(file).then(()=>true,e=>{if(e.code==='ENOENT')return false; throw e})
async function read(file) {
 const s=await fs.lstat(file)
 ensure(s.isFile()&&s.size>0&&s.size<=limit,'仅支持不超过 64 MB 的普通文件')
 return fs.readFile(file)
}
function prefs(v) {
 const x=v||{}
 return {...(x.language==='zh'||x.language==='en'?{language:x.language}:{}),skin:['a','b','c'].includes(x.skin)?x.skin:'a',sidebar:{a:x.sidebar?.a!==false,b:!!x.sidebar?.b,c:!!x.sidebar?.c},
  reduceMotion:!!x.reduceMotion, favorites:Array.isArray(x.favorites)?x.favorites.filter(n=>typeof n==='string'):[],
  onboarded:true,autoConnect:false,systemProxy:false,tun:false,
  delayTestUrl:typeof x.delayTestUrl==='string'&&/^https?:\/\//.test(x.delayTestUrl)?x.delayTestUrl:undefined,
  lastNode:typeof x.lastNode==='string'?x.lastNode:undefined}
}
function sanitize(data) {
 ensure(data?.schema===1&&data.files?.['state.json']?.version===1)
 const files={}
 for(const [name,value]of Object.entries(data.files)){
  ensure(allowed.includes(name)&&value&&typeof value==='object')
  files[name]=value
 }
 const s=files['state.json']
 for(const key of ['nodes','subscriptions','customRules','routeGroups'])ensure(Array.isArray(s[key]))
 s.systemProxy={enabled:false,host:'127.0.0.1',port:s.settings.mixedPort}
 Object.assign(s.settings,{tun:false,systemProxy:false,autoStart:false,allowLan:false})
 delete s.token;delete s.coreSecret
 if(files['services.json']){files['services.json'].smart=false;files['services.json'].network='off';delete files['services.json'].cloud;delete files['services.json'].cfIds}
 return {schema:1,created:data.created,files,prefs:prefs(data.prefs)}
}
async function capture(engine,ui){
 const files={'state.json':structuredClone(engine.state)}
 for(const name of allowed.slice(1)){
  const file=path.join(engine.dataDir,name)
  if(await exists(file))files[name]=JSON.parse(await read(file))
 }
 return sanitize({schema:1,created:new Date().toISOString(),files,prefs:ui})
}
async function key(password,salt) {
 ensure(typeof password==='string'&&password.length>=10&&password.length<=256,'密码长度应为 10 至 256 位')
 return scrypt(password,salt,32,{N:32768,r:8,p:1,maxmem:64*1024*1024})
}
async function seal(data,password){
 const salt=crypto.randomBytes(16), iv=crypto.randomBytes(12)
 const k=await key(password,salt)
 try{
  const c=crypto.createCipheriv('aes-256-gcm',k,iv)
  c.setAAD(header)
  const raw=Buffer.from(JSON.stringify(data))
  ensure(raw.length+100<=limit,'数据量超过 64 MB')
  return Buffer.concat([header,salt,iv,c.update(raw),c.final(),c.getAuthTag()])
 }finally{k.fill(0)}
}
async function open(raw,password){
 ensure(raw.length>header.length+44&&raw.length<=limit&&raw.subarray(0,header.length).equals(header))
 const start=header.length
 const k=await key(password,raw.subarray(start,start+16))
 try{
  const c=crypto.createDecipheriv('aes-256-gcm',k,raw.subarray(start+16,start+28))
  c.setAAD(header);c.setAuthTag(raw.subarray(-16))
  const text=Buffer.concat([c.update(raw.subarray(start+28,-16)),c.final()])
  return sanitize(JSON.parse(text,(k,v)=>{ensure(!['__proto__','prototype','constructor'].includes(k));return v}))
 }catch{throw Error('密码不匹配、备份损坏或格式不支持')}finally{k.fill(0)}
}
async function validate(engine,data){
 const s=data.files['state.json']
 const trial=Object.create(engine)
 trial._normalizeState(s)
 const normalized=trial.state
 for(const k of ['nodes','subscriptions','customRules','routeGroups'])ensure(normalized[k].length===s[k].length,'存在无效数据，未覆盖当前配置')
 for(const rule of normalized.customRules)engine._validateRuleItem(rule)
 require('./config/egress.cjs').validate(normalized)
 await engine._validateExpressions(normalized)
 if (trial._enabledNodes().length) await trial._writeRuntimeConfig(true,true)
 data.files['state.json']=normalized
}
async function stage(root,data){
 const staging=path.join(root,'restore-'+crypto.randomUUID())
 await fs.mkdir(staging,{mode:0o700})
 try{
  for(const [f,v]of Object.entries(sanitize(data).files))
   await fs.writeFile(path.join(staging,f),JSON.stringify(v),{mode:0o600,flag:'wx'})
  await fs.writeFile(path.join(staging,'restore-ui.json'),JSON.stringify(prefs(data.prefs)),{mode:0o600,flag:'wx'})
  await fs.rename(staging,path.join(root,'restore-pending'))
 }catch(e){await fs.rm(staging,{recursive:true,force:true});throw e}
}
// Run before constructing the engine. Interrupted renames either keep the old
// tree or put it back before state initialization can seed a blank profile.
async function activate(root){
 const live=path.join(root,'desktop-data'), next=path.join(root,'restore-pending'),old=path.join(root,'restore-previous')
 const journal=path.join(root,'restore-in-progress')
 if(await exists(journal)){
  if(await exists(old)){
   if(await exists(live))await fs.rename(live,path.join(root,'restore-incomplete-'+crypto.randomUUID()))
   await fs.rename(old,live)
  }
  if(await exists(next))await fs.rename(next,path.join(root,'restore-aborted-'+crypto.randomUUID()))
  await fs.unlink(journal)
  return null
 }
 if(!await exists(next))return null
 ensure((await fs.lstat(next)).isDirectory())
 const ui=prefs(JSON.parse(await read(path.join(next,'restore-ui.json'))))
 ensure(!await exists(path.join(live,'proxy-restore.json')),'请先完成系统代理恢复')
 if(await exists(old))await fs.rename(old,path.join(root,'restore-archive-'+crypto.randomUUID()))
 await fs.writeFile(journal,'1',{flag:'wx',mode:0o600})
 try{
  await fs.rename(live,old)
  await fs.rename(next,live)
  return {ui,commit:()=>fs.unlink(journal),rollback:()=>activate(root)}
 }catch(e){await activate(root);throw e}
}
function controller({app,state,dialog,requestExit=()=>app.quit()}){
 let busy=false
 const root=app.getPath('userData')
 return async(action,payload={})=>{
  const engine=state.engine,win=state.mainWindow
  const L=(key,vars)=>tr(state.language,key,vars)
  if(!engine||!state.engineReady||busy)throw Error('引擎或数据任务正忙')
  busy=true
  const idle=()=>ensure(!engine.running&&!engine.child&&!engine._starting&&!engine._stopping&&!engine.state.systemProxy.enabled&&!engine._speedTesting,'请先断开连接并停止测速')
  try{
   const filters=[{name:L('backupFilter'),extensions:['pbox']}]
   if(action==='export'){
    const {canceled,filePath}=await dialog.showSaveDialog(win,{filters,defaultPath:'P-BOX-'+new Date().toISOString().slice(0,10)+'.pbox'})
    if(canceled||!filePath)return '已取消'
    const data=await engine._exclusive(()=>capture(engine,payload.prefs))
    const raw=await seal(data,payload.password)
    try{await fs.writeFile(filePath,raw,{mode:0o600,flag:'wx'})}
    catch{throw Error('导出失败，请使用新文件名并确认目录可写')}
    return '已导出加密备份'
   }
   idle()
   const prev=path.join(root,'restore-previous')
   let data
   if(action==='rollback'){
    ensure(await exists(prev),'尚无可回滚的恢复记录')
    data=await capture({state:JSON.parse(await read(path.join(prev,'state.json'))),dataDir:prev},
     JSON.parse(await read(path.join(prev,'restore-ui.json'))))
   }else if(action==='import'){
    const {canceled,filePaths}=await dialog.showOpenDialog(win,{filters,properties:['openFile']})
    if(canceled||!filePaths.length)return '已取消'
    data=await open(await read(filePaths[0]),payload.password)
   }else throw Error('未知数据操作')
   await validate(engine,data)
   const s=data.files['state.json']
   const result=await dialog.showMessageBox(win,{type:'warning',buttons:[L('cancel'),L('restoreRestart')],cancelId:0,defaultId:0,
    message:L('confirmReplaceTitle'),detail:L('confirmReplaceDetail',{nodes:s.nodes.length,subs:s.subscriptions.length,rules:s.customRules.length})})
   if(result.response!==1)return '已取消'
   await engine._exclusive(async()=>{
    idle()
    ensure(!await exists(path.join(engine.dataDir,'proxy-restore.json')),'请先恢复系统代理')
    await fs.writeFile(path.join(engine.dataDir,'restore-ui.json'),JSON.stringify(prefs(payload.prefs)),{mode:0o600})
    await stage(root,data)
   })
   app.relaunch();requestExit()
   return '重启后生效'
  }finally{busy=false}
 }
}
module.exports={controller,capture,seal,open,stage,activate,validate}
