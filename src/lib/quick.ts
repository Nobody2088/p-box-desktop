import {useEffect,useRef,useState} from 'react'
import {setLanguage} from '../i18n'
import {usePbox} from './usePbox'
import type {RegionCode} from './regions'
import type {NodeItem, RouteId} from './types'

export type PanelNode={id:string;name:string;displayName?:string;detail?:string;code:RegionCode;pending:boolean;favorite:boolean;delay?:number;delayFailure?:NodeItem['delayFailure']}
type Sample={up:number;down:number}
export interface Snapshot {
  transition?:import('./types').ProxyStatus['transition']
  egress?:import('./types').EgressSummary
  running:boolean;mode:string;uptime:number;system:boolean;tun:boolean;supported:boolean
  busy:boolean;testing:boolean;stoppingTests:boolean;selected:string;live:boolean;still:boolean
  samples:Sample[];nodes:PanelNode[];toast?:{id:number;title:string;kind:string}
}
export type PanelState=Snapshot & {windows:boolean;port:number;totals:Sample|null}
type Command={action:string;value?:string;id:number}
declare global {
  interface Window {
    quickPanel?:{
      language:()=> 'zh'|'en'
      onLanguage:(fn:(lang:'zh'|'en')=>void)=>()=>void
      action:(name:string,value?:string)=>Promise<boolean>
      onState:(fn:(state:PanelState|null)=>void)=>()=>void
    }
  }
}
export interface QuickBridge {
  phase?:(transition:Snapshot['transition'],blocked:boolean)=>void
  visible:(fn:(v:boolean)=>void)=>()=>void
  command:(fn:(cmd:Command)=>void)=>()=>void
  update:(s:Snapshot)=>void
  done:(id:number,ok:boolean)=>void
}
export function useQuickBridge(go:(route:RouteId)=>void){
 const box=usePbox()
 const blocked=!!box.busy || !!box.testKind || !box.status
 useEffect(()=>{
  window.pbox?.quick?.phase?.(box.transition,blocked)
 },[box.transition,box.isConnected,blocked])
 const current=useRef(box)
 current.current=box
 const [visible,setVisible]=useState(false)
 useEffect(()=>{
  const bridge=window.pbox?.quick
  if(!bridge)return
  const end=bridge.command(async ({action,value,id})=>{
   if(action==='language'&&(value==='en'||value==='zh')){setLanguage(value);return}
   if(action==='route'){go(value as RouteId);return}
   const b=current.current
   if(action==='cancelTests'){b.cancelTests();return}
   let ok=false
   try{
    if(b.busy||b.transition||!b.status||b.testKind)return
    const node=b.nodes.find(n=>n.id===value&&n.enabled!==false)
    switch(action){
     case 'power':
      if(value!=='connect'&&value!=='disconnect')return
      if((value==='connect')===b.isConnected)return
      await b.togglePower(value==='connect');break
     case 'restart':await b.restartEngine();break
     case 'system':await b.toggleSystemProxy();break
     case 'tun':if(!b.tunSupported&&!b.tunOn)return;await b.toggleTun();break
     case 'mode':if(!value)return;await b.setMode(value);break
     case 'refresh':await b.refresh();break
     case 'testAll':await b.testAll();break
     case 'follow':if(!b.status?.egress)return;await b.followEgress();break
     case 'select':if(!node)return;await b.selectNode(node.name,true);break
     case 'test':if(!node||b.testing.has(node.name))return;await b.testNode(node.name);break
     case 'favorite':if(!node)return;b.toggleFavorite(node.name);break
     default:return
    }
    ok=true
   }finally{bridge.done(id,ok)}
  })
  const unsubscribe=bridge.visible(setVisible)
  return ()=>{unsubscribe();end()}
 },[go])
 useEffect(()=>{
  if(!visible)return
  const b=box
  const favorites=new Set(b.prefs.favorites)
  window.pbox?.quick?.update({
   transition:b.transition,egress:b.status?.egress,running:b.isConnected,mode:b.status?.mode||'',uptime:b.uptime,system:b.systemProxyOn,tun:b.tunOn,
   supported:b.tunSupported,busy:!!b.busy||!!b.transition||!b.status,testing:!!b.testKind,stoppingTests:b.stoppingTests,
   selected:b.currentNodeName,live:b.isConnected&&b.traffic.connected,still:b.prefs.reduceMotion,
   samples:b.traffic.samples.slice(-24),
   toast:b.toast?{id:b.toast.id,title:b.toast.title,kind:b.toast.kind}:undefined,
   nodes:b.nodes.filter(n=>n.enabled!==false).map(n=>({
    id:n.id,name:n.name,displayName:n.displayName,detail:b.nodeLabels[n.id]?.detail,code:b.nodeLabels[n.id]?.code||'UNKNOWN',
    favorite:favorites.has(n.name),pending:b.testing.has(n.name),delay:b.delays[n.name]??(n.delay>0?n.delay:undefined),
    ...(n.delayFailure?{delayFailure:n.delayFailure}:{}),
   }))
  })
 },[box,visible])
}
