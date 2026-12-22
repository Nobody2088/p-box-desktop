import { useCallback, useEffect, useRef, useState } from 'react'
import { Icon } from '../art'
import { useI18n } from '../i18n'
import { localizeCityName } from '../lib/regions'
import { Modal } from './Modal'

type Action = 'check' | 'once' | 'enable' | 'clear'
type Snapshot = NonNullable<Awaited<ReturnType<NonNullable<NonNullable<Window['pbox']>['origin']>>>>
const empty: Snapshot = { place:null, blocked:false, pending:false, auto:false, error:'' }

export function useOrigin(connected: boolean) {
  const { lang } = useI18n('overview')
  const [state,setState]=useState(empty)
  const version=useRef(0)
  const working=useRef(false)
  const update=useCallback(async (action:Action)=>{
    if(working.current && action!=='clear') return
    const token=++version.current
    working.current=true
    if(action!=='check')setState(prev=>({...prev,pending:true,error:''}))
    const apply=(next:Snapshot)=>{
      if(token===version.current){ setState(next); working.current=false }
    }
    try{
      const result=await window.pbox?.origin?.(action, lang)
      apply(result??{...empty,error:'请在桌面客户端使用定位'})
    } catch {apply({...empty,error:'定位服务不可用，请重试'})}
  },[lang])
  useEffect(()=>{
    function read(){ if(!document.hidden)void update('check') }
    read()
    const timer=setInterval(read,12000)
    document.addEventListener('visibilitychange',read)
    return ()=>{clearInterval(timer);document.removeEventListener('visibilitychange',read)}
  },[connected,update])
  return {state,update}
}

export function OriginControl({state,update,connected,destination}:ReturnType<typeof useOrigin>&{connected:boolean; destination?:string}) {
  const { t, lang } = useI18n('overview')
  const [open,setOpen]=useState(false)
  const close=useCallback(()=>setOpen(false),[])
  const {place,blocked,pending,error,auto}=state
  const unavailable=blocked||connected
  const city=place?localizeCityName(place.city, lang):''
  const at=place?new Date(place.at).toLocaleTimeString(lang==='en'?'en-US':'zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}):''
  const shortCity=place?(lang==='en'?city:Array.from(city).slice(0,10).join('')+(Array.from(city).length>10?'…':'')):''
  const name=place?shortCity+' · '+at:pending?t('正在定位…'):error?t('本机未定位')+' · '+t('重试'):t('本机未定位')
  return <>
    <button className="pb-locate" type="button" onClick={()=>setOpen(true)} title={place?t('上次出口估算 · {city} · {time}', { city, time: at }):t('设置本机出口定位')}>
      <Icon name="globe" size={15}/><span>{name}</span><Icon name="chevron-right" size={13}/>
    </button>
    {open&&<Modal title={t('本机出口定位')} size="sm" onClose={close}
      subtitle={t('星航根据公网出口估算所在城市，不读取设备精确位置。')}
      footer={<>
        <button type="button" className="pb-btn pb-btn-ghost" onClick={()=>void update('clear')}>{t('撤销并清除')}</button>
        <button type="button" className="pb-btn pb-btn-primary" disabled={pending||unavailable} onClick={()=>void update('once')}>{pending?t('正在定位…'):place?t('重新定位'):error?t('重试定位'):t('仅定位一次')}</button>
      </>}>
      <div className="pb-origin-details">
        <strong>{place?t('上次定位 · {city} · {time}', { city, time: at }):t('本机未定位')}</strong>
        <p>{destination?t('节点位置按名称估算为 {city}，不代表服务器实测位置。', { city: destination }):t('无法从节点名称判断目的地时，不绘制航线。')}</p>
        <p>{t('定位会通过 HTTPS 直连 ipwho.is，对方可见当前公网 IP。应用不保存 IP，城市和坐标仅暂存在内存中。其他 VPN 可能影响结果。')}</p>
        <label>{t('记住授权，星航未连接时自动定位')}<input type="checkbox" role="switch" checked={auto} disabled={pending&&!auto} onChange={()=>void update(auto?'clear':'enable')}/></label>
        <p>{t('授权后，打开星航、检测到换网或结果超过 30 分钟时自动查询。关闭会清除定位与授权。')}</p>
        {unavailable&&<p className="pb-origin-alert">{t('请先断开代理并关闭系统代理，再查询本机出口。')}</p>}
        {error&&<p role="alert" className="pb-origin-alert">{t(error)}</p>}
      </div>
    </Modal>}
  </>
}
