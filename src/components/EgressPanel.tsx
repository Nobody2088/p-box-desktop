import {useCallback,useState} from 'react'
import {Icon} from '../art'
import {useI18n} from '../i18n'
import {api} from '../lib/api'
import type {EgressPolicy,RouteGroupView} from '../lib/types'
import {usePbox} from '../lib/usePbox'
import {SwitchControl} from './controls'
import {Modal} from './Modal'
import '../styles/egress.css'

const strategies:Record<string,string>={
 failover:'主备故障切换','round-robin':'轮询',random:'随机',hash:'哈希',concurrent:'并发竞速',
 'least-load':'最小负载',bandwidth:'带宽优先',p2c:'两次随机选择','latency-aware':'延迟感知',
 adaptive:'自适应','sticky-session':'会话保持'
}
export function EgressPanel({disabled}:{disabled:boolean}){
 const {t,localize}=useI18n('overview')
 const {status,currentNodeName,currentNode,nodes,notify,refresh,selectNode,followEgress}=usePbox()
 const [policy,set]=useState<EgressPolicy>()
 const [groups,list]=useState<RouteGroupView[]>([])
 const [tab,go]=useState(0)
 const [busy,wait]=useState(false)
 const [error,report]=useState('')
 const close=useCallback(()=>{if(!busy)set(undefined)},[busy])
 const summary=status?.egress
 const open=async()=>{
  wait(true);report('');go(0)
  try{
   const [p,g]=await Promise.all([api.egress(),api.routeGroups()])
   list(g.groups);set({...p,primary:p.primary||currentNode?.id||nodes.find(n=>n.enabled)?.id||''})
  }catch(e){notify('error',t('无法读取策略'),localize(e instanceof Error?e.message:String(e)))}
  finally{wait(false)}
 }
 const save=async(p:EgressPolicy)=>{
  wait(true);report('')
  try{
   await api.saveEgress(p)
   await refresh();set(undefined);notify('success',t('出口策略已保存'))
  }catch(e){report(localize(e instanceof Error?e.message:String(e)))}
  finally{wait(false)}
 }
 const mutate=(v:Partial<EgressPolicy>)=>{report('');set(p=>p&&{...p,...v})}
 const displayTag=(tag:string)=>nodes.find(n=>n.name===tag)?.displayName??tag
 const entries=nodes.filter(n=>n.enabled!==false).map(n=>({id:n.id,name:n.displayName??n.name}))
 const chain=(title:string,ids:string[],update:(v:string[])=>void,group=false)=>{
   const options=group&&policy&&(policy.enabled||policy.frontEnabled)?[{id:'@main',name:t('策略出口')},...entries]:entries
   const move=(i:number,d:number)=>{const a=ids.slice();a.splice(i+d,0,...a.splice(i,1));update(a)}
   return <section className="eg-chain"><b>{title}</b>
    {ids.map((id,i)=><div key={id} className="eg-row">
     <span>{i+1}.　{options.find(n=>n.id===id)?.name||t('节点已失效，请移除')}</span>
     <button aria-label={t('上移')} disabled={!i} onClick={()=>move(i,-1)}>↑</button>
     <button aria-label={t('下移')} disabled={i===ids.length-1} onClick={()=>move(i,1)}>↓</button>
     <button onClick={()=>update(ids.filter(x=>x!==id))}>{t('移除')}</button>
    </div>)}
    <select aria-label={title} value="" onChange={e=>update([...ids,e.target.value])}>
     <option value="" disabled>{t('＋ 添加节点')}</option>
     {options.map(n=><option key={n.id} value={n.id} disabled={ids.includes(n.id)||(!group&&n.id===policy?.primary)||(n.id==='@main'&&!!ids.length)}>{n.name}</option>)}
    </select>
   </section>
  }
  const p=policy
  const toggle=(text:string,k:'enabled'|'follow'|'frontEnabled'|'interrupt'|'active')=>
   <div className="eg-row">{t(text)}<SwitchControl label={t(text)} checked={!!p?.[k]} onChange={()=>mutate({[k]:!p?.[k],...((k==='enabled'||k==='frontEnabled')&&!p?.enabled&&!p?.frontEnabled?{follow:true}:{})})}/></div>
  const field=(text:string,k:'failures'|'recovery'|'timeout'|'interval'|'window'|'concurrent',max:number)=>
   <label className="eg-row">{t(text)}<input type="number" min={1} max={max} value={p?.[k]||''} onChange={e=>mutate({[k]:Number(e.target.value)})}/></label>
  const failover=p?.strategy==='failover'
  const bound=groups.filter(g=>g.category==='proxy'&&g.outbounds?.length&&g.outbounds.every(n=>!['proxy','proxy-main'].includes(n)))
  const directPrefix=status?.mode==='direct'?t('直连模式')+' · ':''
  const followText=summary?.follow
   ?(summary.fronts.length?t('跟随 · {node}　前置 {fronts}',{node:displayTag(currentNodeName),fronts:summary.fronts.map(displayTag).join(' → ')}):t('跟随 · {node}',{node:displayTag(currentNodeName)}))
   :t('手选 · 绕过主备与默认前置')
  return <>
   <div className="eg-banner">
    <Icon name="link-2" size={20}/>
    <div><strong>{t('主备与前置代理')}</strong><small>{summary?
     directPrefix+followText:
     t('自动切换、负载均衡与多跳链路')}</small></div>
    {summary&&<button className="pb-btn pb-btn-ghost" disabled={disabled||busy||(summary.follow&&!currentNode)} onClick={()=>summary.follow?selectNode(currentNodeName):followEgress()}>{summary.follow?t('固定手选'):t('恢复跟随')}</button>}
    <button className="pb-btn pb-btn-soft" disabled={disabled||busy} onClick={open}>{t('配置策略')}</button>
   </div>
   {p&&<Modal title={t('主备与前置代理')} onClose={close} size="lg" className="eg-modal"
    footer={<><button className="pb-btn pb-btn-ghost" onClick={close} disabled={busy}>{t('取消')}</button>
     <button className="pb-btn pb-btn-primary" disabled={busy||disabled} onClick={()=>save(p)}>{busy?t('应用中…'):status?.running?t('保存并重启核心'):t('保存策略')}</button></>}>
    <div className="eg-content">
     <div className="eg-tabs">{['主备出口','切换策略','前置代理'].map((x,i)=><button key={x} aria-pressed={tab===i} onClick={()=>go(i)}>{t(x)}</button>)}</div>
     {error&&<div role="alert">{error}</div>}
     <fieldset disabled={busy}>
     {tab===0?<>{toggle('启用备用节点','enabled')}
      <label className="eg-row">{t('主节点')}<select value={p.primary} onChange={e=>mutate({primary:e.target.value})}>
       <option value="">{t('请选择')}</option>{entries.map(n=><option key={n.id} value={n.id}>{n.name}</option>)}
      </select></label>
      {p.enabled&&chain(t('备用节点'),p.backups,backups=>mutate({backups}))}
      {(p.enabled||p.frontEnabled)&&toggle('默认出口跟随策略','follow')}
      <p>{t('跟随时由策略选择出口。手选节点会绕过主备和默认前置。独立绑定的分流规则仍按各自配置生效，直连模式不走代理。')}</p>
     </>:tab===1?<>
      {!p.enabled&&<p>{t('启用备用节点后以下策略才会生效。')}</p>}
      <label className="eg-row">{t('分配方式')}<select value={p.strategy} onChange={e=>mutate({strategy:e.target.value})}>
       {Object.entries(strategies).map(([k,v])=><option key={k} value={k}>{t(v)}</option>)}
      </select></label>
      <div className="eg-pair">
       {field('失败阈值（次）','failures',30)}{field('恢复周期（秒）','recovery',86400)}
       {failover&&field('连接超时（秒）','timeout',120)}
       {p.strategy==='concurrent'&&field('并发数','concurrent',32)}
       {p.strategy==='bandwidth'&&field('带宽窗口（秒）','window',3600)}
       {toggle('切换时中断已有连接','interrupt')}
      </div>
      {failover&&<p>{t('回切最少等待 {sec} 秒。冷却期结束后，需间隔 2 秒连续探测成功两次才回切。',{sec:Math.max(180,p.recovery*3)})}</p>}
      <section className="eg-chain">{toggle('主动健康检测','active')}
      {p.active?<><input aria-label={t('检测地址')} type="url" placeholder="https://…" value={p.url} onChange={e=>mutate({url:e.target.value})}/>
        {field('检测间隔（秒）','interval',86400)}</>:<p>{t('关闭后按连接结果判断，发生故障时核心仍可能通过节点发起连通性探测。')}</p>}</section>
     </>:<>
      {toggle('默认出口使用前置代理','frontEnabled')}
      <p>{t('可单独启用前置，无需备用节点。流量按列表从上至下经过每一跳，再到主节点或备用节点。')}</p>
      {p.frontEnabled&&chain(t('默认前置'),p.fronts,fronts=>mutate({fronts}))}
      <b>{t('分流组独立前置')}</b>
      <p>{t('仅限规则模式下绑定具体节点的代理组。可将策略出口设为第一跳，随后再经过独立前置。')}</p>
      {p.groups.map(g=><div key={g.id}>{chain(t(groups.find(x=>x.id===g.id)?.name||'无效分组'),g.fronts,fronts=>mutate({groups:p.groups.map(x=>x.id===g.id?{...x,fronts}:x)}),true)}
       <button className="pb-btn pb-btn-ghost" onClick={()=>mutate({groups:p.groups.filter(x=>x.id!==g.id)})}>{t('移除此分组前置')}</button></div>)}
      <select aria-label={t('添加分组')} disabled={!bound.length} value="" onChange={e=>mutate({groups:[...p.groups,{id:e.target.value,fronts:[]}]})}>
       <option value="" disabled>{bound.length?t('＋ 添加分组'):t('请先在分流页绑定具体节点')}</option>
       {bound.map(g=><option key={g.id} disabled={p.groups.some(x=>x.id===g.id)} value={g.id}>{t(g.name)}</option>)}
      </select>
     </>}
     </fieldset>
    </div>
   </Modal>}
  </>
 }
