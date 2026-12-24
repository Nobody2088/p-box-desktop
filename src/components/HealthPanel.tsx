import {useEffect,useRef,useState} from 'react'
import {useI18n} from '../i18n'
import {usePbox} from '../lib/usePbox'
import {request} from '../lib/api'
import {SwitchControl} from './controls'
import {VisibleRows} from './VisibleRows'

type Config={smart:boolean;cloud:boolean;cfIds:string[];cooldown:number;network:'off'|'observe'|'test'|'restart'}
type Health={config:Config;events:{at:number;label:string;count:number}[];scores:{id:string;mean:number;pct:number;score:number;count:number;last:{at:number;ms:number;type:string}}[]}
export default function HealthPanel(){
 const [data,load]=useState<Health>()
 const [draft,set]=useState<Config>()
 const [word,search]=useState('')
 const [pending,busy]=useState(false)
 const [error,fail]=useState('')
 const {nodes,notify}=usePbox()
 const {t,lang}=useI18n('shell')
 const locale=lang==='en'?'en-US':'zh-CN'
 const sep=lang==='en'?' · ':'　'
 const seq=useRef(0)
 async function send(method='GET'){
  const id=++seq.current
  busy(true);fail('')
  try{
   const value=await request<Health>('/api/desktop/health',{method,body:method==='POST'?draft:undefined})
   if(id!==seq.current)return
   load(value)
   if(!draft||method==='POST')set(value.config)
   if(method==='POST')notify('success','恢复策略已保存')
  }catch(e){if(id===seq.current)fail(e instanceof Error?e.message:'读取失败')}
  finally{if(id===seq.current)busy(false)}
 }
 useEffect(()=>{void send();return ()=>{seq.current++}},[])
 const names=new Map(nodes.map(n=>[n.id,n.displayName??n.name]))
 const candidates=nodes.filter(n=>n.enabled!==false&&(n.displayName??n.name).toLowerCase().includes(word.trim().toLowerCase()))
 return <div style={{fontSize:13,lineHeight:1.75,paddingTop:12}}>
  <div className="pb-settings-actions"><strong style={{marginRight:'auto'}}>{t('本机记录')}</strong>
   <button className="pb-btn pb-btn-ghost" disabled={pending} onClick={()=>send()}>{t('刷新记录')}</button>
   <button className="pb-btn pb-btn-ghost" disabled={pending||!data} onClick={()=>{if(confirm(t('清除节点质量与故障记录？')))void send('DELETE')}}>{t('清除记录')}</button>
  </div>
  {error&&<p role="alert">{t(error)}</p>}
  {data&&draft&&<>
   <p>{t('节点评分按最近 20 次成功率 × 250 ÷（250 + 平均耗时毫秒）计算。TCP 仅说明端口可达，HTTP 才验证代理请求。')}</p>
   <div style={{maxHeight:180,overflow:'auto'}}>
   <VisibleRows items={data.scores} height={48}>{s=><div key={s.id} style={{paddingBlock:6,overflowWrap:'anywhere'}}>
    <strong>{t('{name} · {score} 分',{name:names.get(s.id)||t('已移除'),score:s.score})}</strong>{sep}{t('成功 {pct}%',{pct:s.pct})}{sep}{t('均值 {mean}',{mean:s.mean?s.mean+' ms':'—'})}{sep}{t('共 {count} 次',{count:s.count})}
    <div>{t('最近 {time} · {type} {result}',{time:new Date(s.last.at).toLocaleString(locale),type:s.last.type,result:s.last.ms?s.last.ms+' ms':t('失败')})}</div>
   </div>}</VisibleRows>{!data.scores.length&&<p>{t('还没有样本，请在节点页测速。')}</p>}</div>
   <h4>{t('中断与异常')}</h4>
   <div style={{maxHeight:162,overflow:'auto'}}>
    {!data.events.length&&<p>{t('尚无记录。仅记录时间、错误分类和次数，不保存请求域名。')}</p>}
    {data.events.map((x,i)=><div key={i}>{new Date(x.at).toLocaleString(locale)}{sep}{t(x.label)}{sep}×{x.count}</div>)}
   </div>
   <hr style={{opacity:0.15}}/>
   <div className="pb-settings-actions"><strong style={{marginRight:'auto'}}>{t('故障订阅刷新')}</strong><SwitchControl disabled={pending} label={t('故障订阅刷新')} checked={draft.smart} onChange={()=>set({...draft,smart:!draft.smart})}/></div>
   <p>{t('故障切换或主备全部不可用时，仅更新受影响节点所属订阅。订阅变化可能重载核心；恢复回切不触发。')}</p>
   <div className="pb-settings-actions"><strong style={{marginRight:'auto'}}>{t('Cloudflare 节点优选')}</strong><SwitchControl disabled={pending} label={t('Cloudflare 节点优选')} checked={draft.cloud} onChange={()=>set({...draft,cloud:!draft.cloud})}/></div>
   {draft.cloud&&<>
    <p>{t('请选择 2 至 20 个已知 Cloudflare 节点。自动跟随主备时，故障节点在池内才通过其余候选访问设置中的测速地址，优先用最快可达节点替换首选，原首选降为备用。不绕过前置，不改手选，不访问 Cloudflare 账户。')}</p>
    <input type="search" className="pb-input" aria-label={t('搜索 Cloudflare 节点')} placeholder={t('按节点名筛选')} value={word} onChange={e=>search(e.target.value)}/>
    <div style={{maxHeight:170,overflow:'auto'}}>
     <VisibleRows items={candidates} height={34}>{n=><label style={{display:'block',paddingBlock:4}} key={n.id}>
       <input type="checkbox" checked={draft.cfIds.includes(n.id)} disabled={pending} onChange={e=>set({...draft,cfIds:e.target.checked?[...draft.cfIds,n.id]:draft.cfIds.filter(id=>id!==n.id)})}/> {n.displayName??n.name}
     </label>}</VisibleRows>
    </div>
    <button className="pb-btn pb-btn-ghost" disabled={pending} onClick={()=>set({...draft,cfIds:[]})}>{t('清除已选 {n} 项',{n:draft.cfIds.length})}</button>
   </>}
   <div className="pb-settings-actions"><label>{t('故障冷却（秒）')} <input className="pb-input" type="number" min={60} max={86400} disabled={pending} value={draft.cooldown} onChange={e=>set({...draft,cooldown:Number(e.target.value)})}/></label>
    <label>{t('物理网络变化后')} <select className="pb-input" disabled={pending} value={draft.network} onChange={e=>set({...draft,network:e.target.value as Config['network']})}>
     <option value="off">{t('不处理')}</option><option value="observe">{t('仅记录')}</option><option value="test">{t('复测当前代理')}</option><option value="restart">{t('重启运行中的核心')}</option>
    </select></label>
   </div>
   <p>{t('按本机物理接口和地址变化识别，连续两次确认后生效。重启会中断已有连接；断开状态不会自动连接。')}</p>
   <button className="pb-btn pb-btn-primary" disabled={pending||draft.cooldown<60||draft.cooldown>86400||draft.cloud&&(draft.cfIds.length<2||draft.cfIds.length>20)} onClick={()=>send('POST')}>{t('保存恢复策略')}</button>
  </>}
 </div>
}
