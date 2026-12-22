import {VisibleRows, moveOption} from './VisibleRows'
import {useEffect,useRef,useState} from 'react'
import {Icon} from '../art'
import {RegionFlag} from './RegionFlag'
import {formatCompactSpeed,formatDuration,formatBytes} from '../lib/format'
import type {PanelNode,PanelState} from '../lib/quick'
import '../styles/quick.css'

const modes=['rule','global','direct']
const links=[
 ['tools','radar','网络工具'],['traffic','activity','流量统计'],['logs','file-text','连接日志'],
 ['rules','route','分流规则'],['advanced','sliders','高级选项'],['settings','settings','偏好设置']
]
function Rate({data,k}:{data:PanelState;k:'up'|'down'}){
 const values=data.live?data.samples.map(p=>p[k]):[]
 const high=Math.max(...values,1)
 const rate=formatCompactSpeed(values.at(-1)||0)
 const pts=values.map((v,i)=>[(i+24-values.length)*180/23,29-v*26/high])
 const path=pts.map(([x,y],i)=>{
  if(!i)return 'M'+x+','+y
  const [px,py]=pts[i-1],mid=(x+px)/2
  return 'C'+mid+','+py+' '+mid+','+y+' '+x+','+y
 }).join(' ')
 return <section className={'qp-rate '+k}>
  <div><Icon name={k==='down'?'arrow-down-left':'arrow-up-right'} size={16}/>{k==='down'?'下载':'上传'}</div>
  <strong>{values.length?rate.value:'—'} <small>{values.length?rate.unit:''}</small></strong>
  <small>{data.totals?'累计 '+formatBytes(data.totals[k],1):data.running?'等待采样':'暂无流量'}</small>
  {pts.length>1&&<svg viewBox="0 0 180 34" preserveAspectRatio="none" aria-hidden="true">
   <defs><linearGradient id={k} x1="0" y1="0" x2="0" y2="1"><stop stopColor="currentColor" stopOpacity=".36"/><stop offset="1" stopColor="currentColor" stopOpacity=".03"/></linearGradient></defs>
   <path d={path+'V36H'+pts[0][0]+'Z'} fill={'url(#'+k+')'}/>
   <path d={path} fill="none" stroke="currentColor" strokeLinejoin="round" strokeWidth="1.4"/>
  </svg>}
 </section>
}
export function QuickPanel({bridge}:{bridge:NonNullable<Window['quickPanel']>}){
 const [data,setData]=useState<PanelState|null>(null)
 const [tab,setTab]=useState(0)
 const [query,search]=useState('')
 const [favorites,filter]=useState(false)
 const [choice,choose]=useState('')
 const [message,notice]=useState('')
 const [waiting,wait]=useState(false)
 const [timeout,offline]=useState(false)
 const lock=useRef(false)
 const previous=useRef<number|undefined>()
 useEffect(()=>bridge.onState(next=>{
  setData(next)
  if(!next){choose('');setTab(0);search('');filter(false);notice('');offline(false);previous.current=undefined;return}
  if(previous.current!==undefined&&next.toast&&next.toast.id!==previous.current)notice(next.toast.title)
  previous.current=next.toast?.id??0
 }),[bridge])
 useEffect(()=>{if(!message)return;const t=setTimeout(()=>notice(''),2400);return ()=>clearTimeout(t)},[message])
 useEffect(()=>{if(!data){const t=setTimeout(()=>offline(true),3000);return ()=>clearTimeout(t)}},[!!data])
 const busy=!!(data?.busy||data?.testing||waiting)
 const action=async(name:string,value?:string)=>{
  const operation=!['open','route','terminal','address'].includes(name)
  if(operation&&(busy||lock.current))return
  if(operation){lock.current=true;wait(true)}
  try{
   if(!await bridge.action(name,value))notice('操作未完成，请打开主窗口检查')
   else if(name==='terminal'||name==='address')notice(name==='terminal'?'终端代理命令已复制':'本机代理地址已复制')
  }catch{notice('操作失败，请重试')}
  finally{if(operation){lock.current=false;wait(false)}}
 }
 const button=(title:string,icon:string,run:()=>void,style='',disabled=false)=>
  <button className={'qp-icon '+style} title={title} aria-label={title} onClick={run} disabled={disabled}><Icon name={icon} size={17} strokeWidth={1.75}/></button>
 const on=data?.running
 const progress=data?.transition==='connecting'?'正在连接':data?.transition==='disconnecting'?'正在断开连接':data?.transition==='restarting'?'正在重载':''
 const nodes=data?.nodes||[]
 const selected=nodes.find(n=>n.name===data?.selected)
 const rows=nodes.filter(n=>(!favorites||n.favorite)&&(n.label+' '+n.name).toLowerCase().includes(query.trim().toLowerCase()))
 const latency=(n:PanelNode)=><button data-delay={n.pending||n.delay==null?"none":n.delay<=0||n.delay>=250?"slow":n.delay>=120?"mid":"fast"} className="qp-delay" disabled={busy||n.pending} title={(on?'测试延迟':'测试 TCP 延迟')+' · '+n.name} onClick={()=>action('test',n.id)}>
   <Icon name="signal" size={14}/>{n.pending?'测速中':n.delay===undefined?'测速':n.delay<=0?'超时':n.delay+' ms'}</button>
 const info=(n:PanelNode)=><><RegionFlag code={n.code}/><span className="qp-text"><b>{n.label}</b><small>{n.name}</small></span></>
 const power=()=>!on&&!nodes.length?action('route','nodes'):action('power',on?'disconnect':'connect')
 return <div className={'qp'+(data?.still?' still':'')}>
  <header><img src="./logo.svg" alt=""/><div className="qp-brand"><strong>P-BOX</strong><small className={on?'running':''}>
   <i/>{data?(progress||(on?'已连接':'未连接')):timeout?'暂时无法同步':'正在同步'}{on&&!progress&&<time>{formatDuration(data.uptime)}</time>}</small></div>
   {button('打开主窗口','external-link',()=>action('open'))}
   {button(progress||(on?'断开连接':nodes.length?'连接代理':'添加节点'),'power',power,on?'running':'',busy||!data)}
  </header>
  {!data?<div className="qp-empty">{timeout?'请打开主窗口检查启动状态':'正在读取本机代理状态…'}<button onClick={()=>action('open')}>打开主窗口</button></div>:<>
   <div className="qp-tabs" style={{'--pos':tab} as React.CSSProperties}>
    {['概览','节点','工具'].map((label,i)=><button key={label} aria-pressed={i===tab} onClick={()=>{choose('');setTab(i)}}><Icon name={['layout-dashboard','globe','sliders-horizontal'][i]} size={16}/>{label}</button>)}
   </div>
   {tab===0&&<div className="qp-page qp-overview">
    
    <div className="qp-box qp-node">
      <button className="qp-lead" onClick={()=>setTab(1)} title="切换节点">{selected?info(selected):<><Icon name="globe"/>{data.egress?.follow?data.selected:nodes.length?'选择代理节点':'还没有启用的节点'}</>}</button>
      {selected&&latency(selected)}
      {button('切换节点','chevron-right',()=>setTab(1),'plain')}
    </div>
    <div className="qp-pair qp-traffic"><Rate data={data} k="down"/><Rate data={data} k="up"/></div>
    <div className="qp-box qp-control">
     <div className="qp-control-row"><Icon name="route" size={17}/>代理模式<div className="qp-tabs qp-modes" data-known={modes.includes(data.mode)} style={{'--pos':modes.indexOf(data.mode)} as React.CSSProperties}>
     {modes.map((mode,i)=><button key={mode} disabled={busy} aria-pressed={data.mode===mode} onClick={()=>action('mode',mode)}>{['规则','全局','直连'][i]}</button>)}
    </div>
    </div><div className="qp-switches">
     {[['system','系统代理','monitor'],['tun','TUN 模式','shield-check']].map(([name,title,icon],i)=>
      <button key={name} role="switch" disabled={busy||!!i&&!data.supported&&!data.tun} aria-checked={i?data.tun:data.system} onClick={()=>action(name)}>
       <Icon name={icon} size={17}/>{title}<small>{i&&!data.supported?'权限不可用':!on?'下次连接生效':''}</small><i/></button>)}
    </div>
    </div>
    <div className="qp-pair qp-bottom">
      <button className="qp-quiet" onClick={()=>action('route','tools')}><Icon name="radar" size={17}/>网络诊断</button>
      <button className="qp-cta" disabled={busy} onClick={()=>nodes.length?action('testAll'):action('route','nodes')}><Icon name={nodes.length?'gauge':'circle-plus'} size={17}/>{!nodes.length?'添加节点':data.testing?'测速中…':on?'测试全部延迟':'TCP 延迟测试'}</button>
    </div>
   </div>}
   {tab===1&&<div className="qp-page">
     {data.egress&&<div className="qp-route">
      {choice?<><span><span title="手选将绕过主备与默认前置"><b>手选将绕过主备与默认前置</b>{nodes.find(n=>n.id===choice)?.name}</span></span><button onClick={()=>choose('')}>取消</button><button disabled={busy} onClick={()=>{void action('select',choice);choose('')}}>确认手选</button></>:<>
       <span title={['主 '+data.egress.primary,'备 '+(data.egress.backups.join('、')||'无'),'前置 '+(data.egress.fronts.join(' → ')||'无')].join(' · ')}>
        <b>{data.egress.follow?'跟随':'手选'} · {data.selected}</b>
        主 {data.egress.primary}　备 {data.egress.backups.join('、')||'无'}　前置 {data.egress.fronts.join(' → ')||'无'}
       </span>
       <button disabled={busy||(data.egress.follow&&!selected)} onClick={()=>data.egress?.follow?choose(selected?.id||''):action('follow')}>{data.egress.follow?'固定手选':'恢复跟随'}</button>
      </>}
     </div>}
     <div className="qp-search"><label><Icon name="search" size={16}/><input aria-label="搜索节点" placeholder="搜索名称或地区" value={query} onChange={e=>search(e.target.value)}/></label>
      {button('只看收藏','star',()=>filter(!favorites),favorites?'fav':'')}
      {button('刷新节点','refresh-cw',()=>action('refresh'),'',busy)}
     </div>
     <div className="qp-rows" role="listbox" aria-label="快捷节点列表" onKeyDown={moveOption}>{rows.length?<VisibleRows items={rows} height={52} batch={8}>{(n,i)=><div role="option" aria-selected={selected===n} aria-posinset={i+1} aria-setsize={rows.length} className={'qp-node'+(selected===n?' active':'')} key={n.id}>
      <button className="qp-lead" aria-pressed={n===selected} disabled={busy} onClick={()=>data.egress?.follow?choose(n.id):action('select',n.id)}>{info(n)}</button>
      {latency(n)}{button((n.favorite?'取消收藏':'收藏')+n.name,'star',()=>action('favorite',n.id),n.favorite?'fav plain':'plain',busy)}
     </div>}</VisibleRows>:<div className="qp-empty">{!nodes.length?'暂无可用节点，请在主窗口添加':favorites?'没有匹配的收藏':'找不到相关节点'}</div>}</div>
     <div className="qp-pair qp-bottom"><button className="qp-box" onClick={()=>action('route','nodes')}><Icon name="settings" size={17}/>管理节点</button>
     <button className="qp-cta" disabled={!nodes.length||busy} onClick={()=>action('testAll')}><Icon name="gauge" size={17}/>{data.testing?'测速中…':on?'全部测速':'TCP 延迟测试'}</button></div>
   </div>}
   {tab===2&&<div className="qp-page">
     <div className="qp-group"><div className="qp-caption">本机代理<span>{on?'正在运行':'未启动'}</span></div>
     <div className="qp-box qp-copy">{['address','terminal'].map((name,i)=>
      <button key={name} disabled={!data.port} onClick={()=>action(name)}>
       <Icon name={i?'terminal':'link'} size={18}/><span className="qp-text"><b>{i?'复制终端代理命令':'复制本机代理地址'}</b><small>{!data.port?'端口未就绪':i?(data.windows?'PowerShell':'zsh / bash'):'http://127.0.0.1:'+data.port}</small></span><Icon name="copy" size={16}/>
      </button>)}</div>
     </div><div className="qp-group"><div className="qp-caption">快捷入口</div><div className="qp-links">{links.map(([route,icon,name])=><button className="qp-box" key={route} onClick={()=>action('route',route)}><span><Icon name={icon} size={20} strokeWidth={1.7}/></span>{name}</button>)}</div>
     </div>
   </div>}
  </>}
  {message&&<div role="status" className="qp-notice">{message}</div>}
 </div>
}
