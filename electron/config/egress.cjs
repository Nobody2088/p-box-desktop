'use strict'
const {createHash}=require('node:crypto')
const {getRouteGroups,LOAD_BALANCE_STRATEGIES}=require('./presets.cjs')

const DEFAULTS=Object.freeze({
 enabled:false,follow:false,primary:'',backups:[],frontEnabled:false,fronts:[],groups:[],
 strategy:'failover',failures:5,recovery:180,timeout:5,interrupt:false,
 active:false,url:'',interval:60,concurrent:3,window:30
})
const active=p=>!!(p&&(p.enabled||p.frontEnabled))
const following=p=>active(p)&&p.follow
const check=(v,msg)=>{if(!v)throw new Error(msg)}
function normalize(raw={}){
 check(raw&&typeof raw==='object'&&!Array.isArray(raw),'主备策略格式不正确')
 const v={...DEFAULTS,...raw}
 const p=Object.fromEntries(Object.keys(DEFAULTS).map(k=>[k,v[k]]))
 for(const k of ['enabled','follow','frontEnabled','interrupt','active'])check(typeof p[k]==='boolean','开关参数错误')
 for(const [key,min,max] of [['failures',1,30],['recovery',1,86400],['timeout',1,120],['interval',1,86400],['concurrent',1,32],['window',1,3600]]){
  check(Number.isInteger(p[key])&&p[key]>=min&&p[key]<=max,'请检查故障阈值、检测间隔和超时范围')
 }
 check(typeof p.url==='string'&&p.url.length<=2048,'健康检测地址无效')
 p.url=p.url.trim()
 if(p.url){
  let u
  try{u=new URL(p.url)}catch{}
  check(u&&['http:','https:'].includes(u.protocol)&&!u.username&&!u.password,'检测地址须为不含凭据的 HTTP 或 HTTPS 地址')
 }
 check(p.strategy==='failover'||LOAD_BALANCE_STRATEGIES.includes(p.strategy),'不支持此负载策略')
 if(p.enabled&&p.active)check(p.url,'请填写健康检测地址或关闭主动检测')
 const ids=(a,n)=>Array.isArray(a)&&a.length<=n&&a.every(i=>typeof i==='string'&&i.length>0&&i.length<=512)&&new Set(a).size===a.length
 check(typeof p.primary==='string'&&ids(p.backups,64)&&ids(p.fronts,8),'节点不能重复，备用上限 64 个，前置上限 8 跳')
 check(Array.isArray(p.groups)&&p.groups.length<=256&&p.groups.every(g=>g&&typeof g.id==='string'&&g.id&&ids(g.fronts,8)&&g.fronts.length)&&new Set(p.groups.map(g=>g.id)).size===p.groups.length,'分组前置有重复或无效节点')
 p.groups=p.groups.map(g=>({id:g.id,fronts:g.fronts.slice()}))
 if(!active(p))p.follow=false
 if(active(p))check(p.primary,'请选择主节点')
 if(p.enabled)check(p.backups.length>0&&!p.backups.includes(p.primary),'请选择至少一个不同于主节点的备用节点')
 if(p.frontEnabled)check(p.fronts.length,'请选择前置节点')
 return p
}
function validate(state,groups=getRouteGroups(state)){
 const p=normalize(state.egress)
 const nodes=state.nodes||[]
 const {resolve,frontFor}=require('./mieru-front.cjs')
 const fronts=resolve(state)
 for (const n of nodes) frontFor(fronts,n)
 const requireNode=id=>{
  const n=nodes.find(n=>n.id===id&&n.enabled!==false)
  check(n,'主备或前置引用的节点已停用或不存在，请先调整策略')
  return n
 }
 function path(ids,targets,group=false){
  if(ids.includes('@main'))check(!ids.slice(1).some(id=>[p.primary,...(p.enabled?p.backups:[]),...(p.frontEnabled?p.fronts:[])].includes(id)),'分组前置与主备链路重复')
  const names=ids.map((id,i)=>{
   if(group&&id==='@main'){
    check(!i&&active(p),'主备出口只能放在第一跳且需先启用')
    return 'proxy-main'
   }
   const n=requireNode(id)
   check(!frontFor(fronts,n),'Mieru 节点已有前置链，不能重复配置')
   check(!n.config?.detour,'前置节点已有 detour，不能叠加')
   return n.name
  })
  for(const n of targets){
   check(!names.includes(n.name),'出口与前置节点重复，可能构成回环')
   if(ids.includes('@main'))check(![p.primary,...(p.enabled?p.backups:[]),...(p.frontEnabled?p.fronts:[])].includes(n.id),'分组出口与主备链路重复')
   if(ids.length)check(!frontFor(fronts,n),'Mieru 节点已有前置链，不能重复配置')
   if(ids.length)check(!n.config?.detour,'出口已有 detour，不能覆盖现有链路')
  }
  return names
 }
 const targets=active(p)?[p.primary,...(p.enabled?p.backups:[])].map(requireNode):[]
 const prefix=path(p.frontEnabled?p.fronts:[],targets)
 const chains=new Map()
 for(const g of p.groups){
  const group=groups.find(x=>x.id===g.id)
  check(group&&group.category==='proxy'&&group.outbounds?.length,'分组前置必须绑定具体出口，请先调整前置策略')
  const exits=group.outbounds.map(x=>{
   const n=nodes.find(n=>n.name===x)||nodes.find(n=>n.id===x)
   check(n&&n.enabled!==false&&!['proxy','proxy-main'].includes(x),'前置分组需要有效的独立出口，不能绑定默认选择器')
   return n
  })
  chains.set(g.id,path(g.fronts,exits,true))
 }
 return {p,targets,prefix,chains}
}
function build(state,groups,outbounds,directOnly=false){
 const {p,targets,prefix,chains}=validate(state,groups)
 const aliases=new Map(),original=new Map(outbounds.map(o=>[o.tag,o]))
 if(active(p))check(!original.has('proxy-main'),'节点名 proxy-main 与主备出口冲突，请重命名')
 function chain(fronts,end){
  if(!fronts?.length)return end
  let via=fronts[0]
  check(original.has(via)||via==='proxy-main','前置节点不可用')
  for(const name of [...fronts.slice(1),end]){
   const source=original.get(name)
   check(source&&!source.detour,'前置或出口不可用，或已有 detour 配置')
   const tag='pb-hop-'+createHash('sha256').update(JSON.stringify([via,name])).digest('hex').slice(0,20)
   check(!original.has(tag),'节点名与链路标签冲突')
   if(!aliases.has(tag)){
    outbounds.push({...source,tag,detour:via})
    aliases.set(tag,name)
   }
   via=tag
  }
  return via
 }
 if(active(p)){
  const members=targets.map(n=>{
   check(original.has(n.name),'主备节点不可用或使用了保留名称')
   return chain(prefix,n.name)
  })
  const opt={tag:'proxy-main',outbounds:members,interrupt_exist_connections:p.interrupt}
  if(!p.enabled||directOnly)outbounds.push({...opt,type:'selector',default:members[0]})
  else{
   opt.max_failures=p.failures
   opt.recovery_interval=p.recovery+'s'
   if(p.active){opt.health_url=p.url;opt.health_interval=p.interval+'s'}
   if(p.strategy==='failover')outbounds.push({...opt,type:'failover',connect_timeout:p.timeout+'s'})
   else outbounds.push({...opt,type:'loadbalance',strategy:p.strategy,health_check:p.active,
    concurrent_count:Math.min(p.concurrent,members.length),bandwidth_window:p.window+'s'})
  }
 }
 return {p,aliases,forGroup:(id,exit)=>chain(chains.get(id),exit)}
}
module.exports={normalize,validate,build,active,following}
