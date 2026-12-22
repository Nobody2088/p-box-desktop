'use strict'
const crypto=require('node:crypto')
const fs=require('node:fs/promises')
const path=require('node:path')
const {networkKey}=require('./origin.cjs')
const defaults={smart:false,cloud:false,cfIds:[],network:'off',cooldown:300}
const safeNode=(e,id)=>e.state.nodes.find(n=>n.id===id&&n.enabled!==false)
const eventReasons=['连接超时','连接被重置','连接被拒绝','DNS 查询失败','TLS 握手或证书错误','网络不可达','核心异常退出']
function reason(line){
 const v=String(line)
 if(!/(error|fatal|warn|failed|failure|timeout|reset by peer|refused)/i.test(v))return ''
 if(/dns|resolve|lookup/i.test(v))return eventReasons[3]
 if(/x509|tls|certificate/i.test(v))return eventReasons[4]
 if(/timeout|deadline exceeded/i.test(v))return eventReasons[0]
 if(/reset by peer|forcibly closed/i.test(v))return eventReasons[1]
 if(/connection refused/i.test(v))return eventReasons[2]
 if(/unreachable|no route to host|network is down/i.test(v))return eventReasons[5]
 return ''
}
function quality(rows){
 const ok=rows.filter(x=>x.ms>0)
 const mean=ok.length?Math.round(ok.reduce((sum,x)=>sum+x.ms,0)/ok.length):0
 const pct=Math.round(100*ok.length/rows.length)
 return {count:rows.length,mean,pct,score:Math.round(pct*250/(250+mean)),last:rows.at(-1)}
}
class Health{
 constructor(engine,network=networkKey){
  this.e=engine;this.network=network
  this.data={events:[],samples:[]};this.cfg={...defaults};this.seen=new Map();this.last=new Map()
  this.key=crypto.randomBytes(24).toString('hex');this.revision=0;this.queue=Promise.resolve()
 }
 async init(){
  for(const [file,key] of [['services','cfg'],['observations','data']]){
   try{
    const obj=JSON.parse(await fs.readFile(path.join(this.e.dataDir,file+'.json'),'utf8'))
    if(key==='cfg')this.cfg=this.clean(obj)
    else if(Array.isArray(obj.events)&&Array.isArray(obj.samples)){
     this.data={events:obj.events.filter(x=>Number.isSafeInteger(x?.at)&&typeof x.label==='string').slice(-160),samples:obj.samples.filter(x=>typeof x?.id==='string'&&Number.isFinite(x.ms)&&x.ms>=0).slice(-5000)}
    }
   }catch{}
  }
  this.watch()
 }
 clean(p){
  if(!p||typeof p.smart!=='boolean'||typeof p.cloud!=='boolean'||!['off','observe','test','restart'].includes(p.network)||
   !Number.isInteger(p.cooldown)||p.cooldown<60||p.cooldown>86400||!Array.isArray(p.cfIds)||p.cfIds.length>20||
   p.cfIds.some(id=>typeof id!=='string'))throw Error('请检查故障策略和 60 至 86400 秒的冷却时间')
  const cfIds=Array.from(new Set(p.cfIds))
  if(p.cloud&&(cfIds.length<2||cfIds.some(id=>!safeNode(this.e,id))))throw Error('请明确选择 2 至 20 个已启用的 Cloudflare 节点')
  return {smart:p.smart,cloud:p.cloud,cfIds,network:p.network,cooldown:p.cooldown}
 }
 async save(p){
  const next=this.clean(p)
  await this.write('services',next)
  this.cfg=next;this.watch()
  return this.view()
 }
 async write(file,value){
  const dest=path.join(this.e.dataDir,file+'.json')
  const tmp=dest+'.'+crypto.randomUUID()
  try{await fs.writeFile(tmp,JSON.stringify(value),{mode:0o600,flag:'wx'});await fs.rename(tmp,dest)}
  finally{await fs.rm(tmp,{force:true}).catch(()=>{})}
 }
 flush(){
  clearTimeout(this.timeout);this.timeout=null
  this.queue=this.queue.then(()=>this.write('observations',this.data)).catch(()=>this.e._engineLog('运行记录写入失败'))
  return this.queue
 }
 dirty(){if(!this.timeout){this.timeout=setTimeout(()=>this.flush(),500);this.timeout.unref?.()}}
 stop(){clearInterval(this.timer);this.timer=null;return this.flush()}
 event(label){
  const at=Date.now(),prev=this.data.events.at(-1)
  if(prev&&prev.label===label&&at-prev.at<30000){prev.count+=1;prev.at=at}
  else this.data.events.push({at,label,count:1})
  this.data.events=this.data.events.slice(-160);this.dirty()
 }
 log(line){const r=reason(line);if(r)this.event(r)}
 sample(id,ms,type){this.data.samples.push({id,ms,type,at:Date.now()});if(this.data.samples.length>5000)this.data.samples.shift();this.dirty()}
 view(){
  const byId=new Map()
  for(const sample of this.data.samples){if(!byId.has(sample.id))byId.set(sample.id,[]);byId.get(sample.id).push(sample)}
  const scores=this.e.state.nodes.filter(n=>byId.has(n.id)).map(n=>({id:n.id,...quality(byId.get(n.id).slice(-20))})).sort((a,b)=>b.score-a.score)
  return {config:this.cfg,events:[...this.data.events].reverse(),scores}
 }
 watch(){
  clearInterval(this.timer);this.timer=null
  if(this.cfg.network==='off')return
  try{this.keyAt=this.network()}catch{this.keyAt=''}
  this.nextKey=''
  this.timer=setInterval(()=>{try{this.detect(this.network())}catch{}},5000)
  this.timer.unref?.()
 }
 detect(key){
  if(this.cfg.network==='off'||!key)return
  if(key===this.keyAt){this.nextKey='';return}
  if(this.nextKey!==key){this.nextKey=key;return}
  this.keyAt=key;this.nextKey=''
  this.event('本机物理网络已变化')
  const mode=this.cfg.network
  if(mode==='observe'||!this.e.running||!this.cool('network',60))return
  this.defer(async()=>{
   if(this.cfg.network!==mode||!this.e.running||this.e._shuttingDown)return
   if(mode==='restart'){await this.e.restartCore();this.event('切网后核心已重启')}
   if(mode==='test'){
    const e=this.e,p=await e.getProxies()
    const now=(p.proxies||p)?.proxy?.now
    const name=now==='proxy-main'?(p.proxies||p)?.['proxy-main']?.now:now
    if(!e.state.nodes.some(n=>n.name===name))return this.event('切网复测未找到确定出口')
    const ms=await this.probe(name,'proxy')
    this.event(ms?'切网后代理复测通过':'切网后代理复测失败')
   }
  })
 }
 cool(k,seconds=this.cfg.cooldown){
  const now=Date.now()
  if(this.last.has(k)&&now-this.last.get(k)<seconds*1000)return false
  this.last.set(k,now)
  if(this.last.size>1000)this.last.delete(this.last.keys().next().value)
  return true
 }
 async probe(name,route=name){
  const e=this.e
  const node=e.state.nodes.find(n=>n.name===name&&n.enabled!==false)
  if(!node||!e.running)return 0
  let ms=0
  try{
   const res=await e._coreRequest('GET','/proxies/'+encodeURIComponent(route)+'/delay?url='+encodeURIComponent(e.settings.testUrl)+'&timeout=5000',{timeout:7000})
   if(res.status===200&&Number(res.data?.delay)>0)ms=Math.round(res.data.delay)
  }catch{}
  this.sample(node.id,ms,'HTTP')
  return ms
 }
 defer(f){
  this.tasks=(this.tasks||Promise.resolve()).then(f).catch(()=>this.event('恢复操作未完成，原策略保留或请检查核心状态'))
 }
 async prefer(nodes,payload){
  const e=this.e
  if(!this.cfg.cloud||!nodes.some(n=>this.cfg.cfIds.includes(n.id)))return false
  const p=e.state.egress
  if(!p?.enabled||!p.follow||p.frontEnabled||p.strategy!=='failover'||payload.group_tag!=='proxy-main'){
   this.event('CF 优选未执行，保留手选、前置或独立分组');return false
  }
  if(!this.cool('cloud'))return true
  const candidates=this.cfg.cfIds.map(id=>safeNode(e,id)).filter(n=>n&&!nodes.some(b=>b.id===n.id))
  const values=[]
  for(const n of candidates){
   if(!this.cfg.cloud||!e.running||e._shuttingDown||p!==e.state.egress||!p.follow)return true
   const ms=await this.probe(n.name)
   if(ms)values.push({id:n.id,ms})
  }
  const best=values.sort((a,b)=>a.ms-b.ms)[0]
  if(!best){this.event('CF 候选均未通过代理探测');return false}
  if(best.id===p.primary){this.event('CF 已使用通过探测的首选节点');return true}
  await e._mutateState(()=>{
   if(!this.cfg.cloud||!this.cfg.cfIds.includes(best.id)||!e.running||e._shuttingDown||p!==e.state.egress||!p.follow||p.frontEnabled)throw Error('策略已变更')
   p.backups=Array.from(new Set([p.primary,...p.backups])).filter(id=>id!==best.id)
   p.primary=best.id;e.state.egressRevision++
  })
  this.revision++;this.event('CF 优选完成，已按实测延迟重排主备')
  return true
 }
 onEvent(payload){
  if(!this.e.running||this.e._shuttingDown)return
  const {event,event_id:id,reason}=payload||{}
  if(!['all_nodes_failed','node_switch'].includes(event)||typeof id!=='string'||!id||id.length>160||!this.cool('event:'+id,3600))return
  if(reason==='recovery'){this.event('主节点恢复并回切');return}
  const list=event==='node_switch'?[payload.from_node]:payload.nodes
  if(!Array.isArray(list))return
  const names=new Set(list.map(name=>this.e._egressAliases?.get(name)||name))
  const nodes=this.e.state.nodes.filter(n=>names.has(n.name))
  if(!nodes.length)return
  this.event(event==='node_switch'?'节点故障切换':'主备组确认全部不可用')
  if(!this.cfg.smart&&!this.cfg.cloud)return
  this.defer(async()=>{
   if(!this.e.running||this.e._shuttingDown)return
   if(await this.prefer(nodes,payload))return
   for(const sid of new Set(nodes.map(n=>n.subscriptionId).filter(Boolean))){
    if(!this.cfg.smart||!this.e.running||this.e._shuttingDown)return
    if(!this.cool('sub:'+sid))continue
    try{
     await this.e.refreshSubscription(sid,()=>this.cfg.smart&&this.e.running&&!this.e._shuttingDown)
     this.revision++;this.event('已刷新故障节点所属订阅')
    }catch{this.event('故障订阅刷新失败或策略依赖已变化')}
   }
  })
 }
}
module.exports={Health,quality,reason}
