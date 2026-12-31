import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { setPrefs } from '../lib/prefs'
import type { RouteId } from '../lib/types'
import { usePbox } from '../lib/usePbox'
import { Icon } from '../art'
import { useI18n } from '../i18n'
import { LanguageToggle } from './LanguageToggle'
import { WindowControls } from './WindowControls'
import '../styles/i18n-shell.css'

export interface NavItem {
  id: RouteId
  icon: string
  label: string
}

export const PRIMARY_NAV: NavItem[] = [
  { id: 'overview', icon: 'house', label: '概览' },
  { id: 'nodes', icon: 'globe', label: '节点' },
  { id: 'rules', icon: 'route', label: '分流规则' },
  { id: 'traffic', icon: 'activity', label: '流量统计' },
  { id: 'logs', icon: 'file-text', label: '连接日志' },
  { id: 'tools', icon: 'radar', label: '网络工具' },
]

export const SECONDARY_NAV: NavItem[] = [
  { id: 'advanced', icon: 'sliders', label: '高级' },
  { id: 'settings', icon: 'settings', label: '设置' },
]

interface NavProps {
  active: RouteId
  onGo: (route: RouteId) => void
  onHelp: () => void
}

type Hint = {label:string; anchor:HTMLButtonElement}

function RailHint({label,anchor}:Hint) {
  const ref=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{
    const el=ref.current
    if(!el)return
    const rect=anchor.getBoundingClientRect()
    const {width,height}=el.getBoundingClientRect()
    const safe=8
    const x=rect.right+14+width<=innerWidth-safe?rect.right+14:rect.left-width-12
    el.style.left=Math.max(safe,Math.min(x,innerWidth-width-safe))+'px'
    el.style.top=Math.max(safe,Math.min(rect.top+(rect.height-height)/2,innerHeight-height-safe))+'px'
  },[anchor,label])
  return createPortal(<div className="rail-hint" ref={ref} role="tooltip">{label}</div>,document.body)
}

export function Sidebar({active,onGo,onHelp}:NavProps) {
  const {prefs} = usePbox()
  const { t } = useI18n('shell')
  const open=prefs.sidebar[prefs.skin]
  // Slide the leading controls, never scale text or transform native drag regions.
  const slide=useRef<Animation|null>(null)
  useLayoutEffect(()=>()=>{
    slide.current?.cancel()
    slide.current=null
  },[active,prefs.skin,prefs.reduceMotion])
  function toggle(){
    const motion=!prefs.reduceMotion&&!matchMedia('(prefers-reduced-motion: reduce)').matches
    const lead=motion?document.querySelector<HTMLElement>('#app main :is(.summit .over,.space .over,.dive-status,.pb-page-title-wrap)'):null
    if(lead?.classList.contains('dive-status')) window.dispatchEvent(new Event('pbox:rail-motion'))
    const from=lead?.getBoundingClientRect().left
    slide.current?.cancel()
    setPrefs({sidebar:{...prefs.sidebar,[prefs.skin]:!open}})
    if(lead&&from!=null){
      queueMicrotask(()=>{
        if(!lead.isConnected)return
        const shift=from-lead.getBoundingClientRect().left
        if(Math.abs(shift)<1)return
        slide.current=lead.animate([{translate:shift+'px 0'},{translate:'0px 0'}],
          {duration:180,easing:'cubic-bezier(.24,.72,.24,1)'})
      })
    }
  }
  const [tip,setTip]=useState<Hint|null>(null)
  const hide=useCallback(()=>setTip(null),[])
  useLayoutEffect(hide,[open,active,prefs.skin,hide])
  useEffect(()=>{
    if(!tip)return
    const esc=(e:KeyboardEvent)=>{ if(e.key==='Escape')hide() }
    document.addEventListener('keydown',esc,true)
    document.addEventListener('scroll',hide,true)
    window.addEventListener('resize',hide)
    window.addEventListener('blur',hide)
    return ()=>{
      document.removeEventListener('keydown',esc,true)
      document.removeEventListener('scroll',hide,true)
      window.removeEventListener('resize',hide)
      window.removeEventListener('blur',hide)
    }
  },[tip,hide])
  function hint(label:string) {
    const show=(e:React.SyntheticEvent<HTMLButtonElement>)=>{
      if(!open && (e.type!=='focus'||e.currentTarget.matches(':focus-visible')))setTip({anchor:e.currentTarget,label})
    }
    return {'aria-label':label,onMouseEnter:show,onMouseLeave:hide,onFocus:show,onBlur:hide,onPointerDown:hide}
  }
  function item({id,icon,label}: Omit<NavItem,'id'>&{id:RouteId|'help'}) {
    const text = t(label)
    return <button type="button" key={id} className={active===id?'selected no-drag':'no-drag'}
      aria-current={active===id?'page':undefined} {...hint(text)}
      onClick={()=>{hide();if(id==='help')onHelp();else onGo(id)}}>
      <Icon name={icon} size={20} /><span>{text}</span>
    </button>
  }
  const toggleLabel=open?t('收起侧栏'):t('展开侧栏')
  return <aside className="pb-sidebar" aria-label={t('侧边导航')}>
    {prefs.os==='mac' && <WindowControls os="mac" />}
    <button className="brand pb-brand-btn no-drag" type="button" {...hint(t('返回概览'))} onClick={()=>{hide();onGo('overview')}}>
      <img src="./logo.svg" alt="" draggable={false} /><span>P-BOX</span>
    </button>
    <div id="rail-content">
      <nav aria-label={t('主导航')}>
        {PRIMARY_NAV.map(item)}
      </nav>
      <nav aria-label={t('帮助与设置')}>
        {item(SECONDARY_NAV[0])}
        {item({id:'help',icon:'circle-help',label:t('帮助')})}
        {item(SECONDARY_NAV[1])}
        <LanguageToggle variant="rail" />
      </nav>
    </div>
    <button className="rail-toggle no-drag" type="button" aria-expanded={open} aria-controls="rail-content"
      {...hint(toggleLabel)} onClick={toggle}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="2" y="3" width="20" height="18" rx="4"/><path d="M9 3v18"/>
        <path d={open?'M17 9l-3 3 3 3':'M14 9l3 3-3 3'}/>
      </svg><span>{toggleLabel}</span>
    </button>
    {!open && tip && <RailHint {...tip}/>}
  </aside>
}

export function XinghangHeader({active,onGo}: NavProps) {
  const {prefs,systemProxyOn,tunOn}=usePbox()
  const { t } = useI18n('shell')
  const label=[...PRIMARY_NAV,...SECONDARY_NAV].find(item=>item.id===active)?.label
  return <header className="pb-titlebar pb-star-header">
    <strong>{active==='overview'&&!prefs.sidebar.b?'P-BOX':t(label || '概览')}</strong>
    <div className="grow" />
    <button className="pb-star-proxy no-drag" type="button" onClick={()=>onGo('settings')} title={t('连接与代理设置')}>
      <Icon name="shield-check" size={16}/>{tunOn?t('TUN 模式'):systemProxyOn?t('系统代理'):t('手动代理')}<Icon name="chevron-down" size={14}/>
    </button>
    {prefs.os==='win' && <WindowControls os="win"/>}
  </header>
}

/** 深潜 · 主区顶栏 */
export function ShengboHeader({
  active,
  onGo,
  onHelp,
}: {
  active: RouteId
  onGo: (route: RouteId) => void
  onHelp?: () => void
}) {
  const { prefs, systemProxyOn, tunOn } = usePbox()
  const { t } = useI18n('shell')
  const mode = tunOn ? t('TUN 模式') : systemProxyOn ? t('系统代理') : t('手动代理')
  return (
    <header className="pb-shengbo-header pb-titlebar">
      <button type="button" className="pb-shengbo-word no-drag" onClick={() => onGo('overview')} title={t('返回概览')}>
        {prefs.sidebar.c?t('概览'):'P-BOX'}
      </button>
      {active !== 'overview' && (
        <span className="pb-crumb">
          <Icon name="chevron-right" size={13} />
          {t(PRIMARY_NAV.find((n) => n.id === active)?.label || (active === 'advanced' ? '高级' : '设置'))}
        </span>
      )}
      <div className="grow" />
      <button
        type="button"
        className="pb-shengbo-pill no-drag"
        onClick={() => onGo('settings')}
        title={t('连接与代理设置')}
      >
        <Icon name="shield-check" size={16} />
        <span style={{ display: 'inline' }}>{mode}</span>
        <Icon name="chevron-down" size={14} />
      </button>
      {prefs.os === 'win' && <WindowControls os="win" />}
    </header>
  )
}

export function QingchuanTitlebar() {
  const { prefs } = usePbox()
  return (
    <div className="pb-qing-titlebar pb-titlebar">
      <div className="grow" />
      {prefs.os === 'win' && <WindowControls os="win" />}
    </div>
  )
}
