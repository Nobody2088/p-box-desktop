import { lazy, Suspense, useEffect, useState } from 'react'
import { Modal } from './Modal'
import { Section } from './Page'
import { useI18n } from '../i18n'
import { usePbox } from '../lib/usePbox'

const HealthPanel=lazy(()=>import('./HealthPanel'))
type Action='export'|'import'|'rollback'
const names:Record<Action,string>={export:'加密备份',import:'从文件恢复',rollback:'撤销上次恢复'}
export function Maintenance(){
 const {prefs,notify,busy,isConnected}=usePbox()
 const {t,isEn}=useI18n('shell')
 const [action,choose]=useState<Action|null>(null)
 const [secret,setSecret]=useState('')
 const [confirm,repeat]=useState('')
 const [saving,wait]=useState(false)
 function close(){if(!saving){choose(null);setSecret('');repeat('')}}
 async function apply(){
  if(!action||saving||!window.pbox?.backup)return
  wait(true)
  try{const result=await window.pbox.backup(action,{prefs,password:secret});notify('info',t(result));choose(null);setSecret('');repeat('')}
  catch(e){notify('error',t('数据操作失败'),e instanceof Error?t(e.message):t('请检查文件'))}
  finally{wait(false)}
 }
 const [show,toggle]=useState(false)
 return <><Section title={t('连接健康与故障恢复')} icon="activity" className="pb-shell-maintenance" description={t('节点质量历史、故障订阅刷新、Cloudflare 优选、切网处理和中断原因。所有联动默认关闭。')}>
  <button className="pb-btn pb-btn-ghost" id="pb-health-open" aria-expanded={show} onClick={()=>toggle(!show)}>{show?t('收起'):t('查看记录与配置策略')}</button>
  {show&&<Suspense fallback={<p>{t('正在打开本机记录…')}</p>}><HealthPanel/></Suspense>}
 </Section><Section title={t('独立更新')} icon="download" className="pb-shell-maintenance" description={isEn?'Optional checks contact both P-BOX GitHub repositories. Updates use separate signing keys.':'开启检查后将访问两个 P-BOX GitHub 仓库，应用和核心分别验签。'}>
  <Updates kind="app"/><Updates kind="core"/>
 </Section><Section title={t('数据备份与恢复')} icon="shield-check" className="pb-shell-maintenance" description={t('加密保存节点、订阅、规则、DNS、流量历史、工具数据与外观。缓存、生成文件、系统授权和密钥不会导出。')}>
  <div className="pb-settings-actions">{(Object.keys(names) as Action[]).map(a=><button key={a} className="pb-btn pb-btn-ghost" disabled={!!busy||!window.pbox?.backup||(a!=='export'&&isConnected)} onClick={()=>choose(a)}>{t(names[a])}</button>)}</div>
  <div className="pb-setting-note">{t('恢复前请断开连接。只打开可信备份，确认后自动重启并保留当前数据，可撤销一次。')}</div>
  {action&&<Modal title={t(names[action])} onClose={close}>
    {action==='rollback'?<p>{t('用上次恢复前的数据替换当前数据，继续后可查看数量并确认。')}</p>:<>
     <p>{t('请输入 10 至 256 位备份密码，密码丢失无法找回。')}</p>
     <input className="pb-input" type="password" autoComplete="new-password" maxLength={256} placeholder={t('备份密码')} value={secret} onChange={e=>setSecret(e.target.value)}/>
     {action==='export'&&<input className="pb-input" type="password" autoComplete="new-password" placeholder={t('再次输入密码')} value={confirm} onChange={e=>repeat(e.target.value)}/>}
    </>}
    <div className="help-actions"><button disabled={saving} className="pb-btn pb-btn-ghost" onClick={close}>{t('取消')}</button>
     <button disabled={saving||action!=='rollback'&&secret.length<10||action==='export'&&confirm!==secret} className="pb-btn pb-btn-primary" onClick={apply}>{saving?t('处理中…'):action==='export'?t('选择保存位置'):t('预览恢复')}</button>
    </div>
   </Modal>}
 </Section></>
}

function Updates({kind}:{kind:'app'|'core'}){
 const [result,set]=useState<{version:string;message:string;latest?:string;prefs?:UpdatePolicy;busy?:boolean}>({version:'',message:''})
 const [pending,busy]=useState(false)
 const {busy:locked}=usePbox()
 const {t,isEn}=useI18n('shell')
 const bridge=window.pbox?.updates
 const name=kind==='app'?t('应用层'):t('核心发行版')
 useEffect(()=>{let alive=true;bridge?.(kind,'status').then(r=>{if(alive)set(r)}).catch(e=>{if(alive)set({version:'',message:e instanceof Error?e.message:'操作失败'})});return ()=>{alive=false}},[bridge,kind])
 useEffect(()=>{
  if(!bridge||pending||!result.prefs)return
  let active=true
  const timer=setInterval(()=>{if(!document.hidden)bridge(kind,'status').then(r=>{if(active)set(p=>({...r,message:r.message||p.message}))}).catch(()=>{})},5000)
  return ()=>{active=false;clearInterval(timer)}
 },[pending,bridge,kind,!!result.prefs])
 async function request(action:'check'|'local'|'download'|'rollback'|'repair'|'full'|'prefs',patch?:Partial<UpdatePolicy>){
  if(pending||!bridge)return
  busy(true)
  try{set(await bridge(kind,action,patch&&result.prefs?{...result.prefs,...patch}:undefined))}
  catch(error){set(r=>({...r,message:error instanceof Error?error.message:t('操作失败')}))}
  finally{busy(false)}
 }
 const stop=pending||!!locked||!!result.busy||!bridge
 const p=result.prefs
 const L=(cn:string,en:string)=>isEn?en:cn
 return <div style={{padding:'12px 0'}}>
  {kind==='app'&&p&&<div style={{display:'flex',gap:12,alignItems:'center',flexWrap:'wrap',marginBottom:14,fontSize:13}}>
   <label><input disabled={pending} type="checkbox" checked={p.startup} onChange={e=>request('prefs',{startup:e.target.checked})}/> {L('启动检查','Check on startup')}</label>
   <label>{L('定时检查','Interval')} <select disabled={pending} value={p.hours} onChange={e=>request('prefs',{hours:Number(e.target.value)})}>{[0,1,6,12,24].map(n=><option key={n} value={n}>{n?n+L(' 小时',' h'):L('关闭','Off')}</option>)}</select></label>
   <label><input disabled={pending||p.automatic} type="checkbox" checked={p.download||p.automatic} onChange={e=>request('prefs',{download:e.target.checked})}/> {L('后台下载','Download in background')}</label>
   <label><input disabled={pending} type="checkbox" checked={p.automatic} onChange={e=>request('prefs',{automatic:e.target.checked})}/> {L('空闲自动安装','Install when idle')}</label>
   <small style={{width:'100%'}}>{p.automatic?L('自动检查发现更新后会下载，断开代理且隐藏窗口时可能自动重启应用。','Automatic checks download updates. A hidden, disconnected app may restart automatically.'):L('默认先确认安装。更新应用将重启窗口，核心更新只重启运行中的核心。','Installation requires confirmation. App updates restart the app. Core updates restart only the running core.')}</small>
  </div>}
  <div className="pb-settings-actions" style={{flexWrap:'wrap'}}>
   <strong style={{marginRight:'auto'}}>{name} · {result.version==='0.0.0'?t('未安装'):result.version||'—'}</strong>
   <button className="pb-btn pb-btn-ghost" disabled={!bridge||pending} onClick={()=>request('check')}>{t('检查更新')}</button>
   <button className="pb-btn pb-btn-ghost" disabled={stop} onClick={()=>request('local')}>{t('本地清单')}</button>
   <button className="pb-btn pb-btn-ghost" disabled={stop} onClick={()=>request('rollback')}>{t('回滚')}</button>
   <button className="pb-btn pb-btn-ghost" disabled={stop} onClick={()=>request(kind==='app'?'full':'repair')}>{kind==='app'?L('整包升级或修复','Update or repair installation'):L('同版修复','Repair version')}</button>
   {result.latest&&<button className="pb-btn pb-btn-primary" disabled={stop} onClick={()=>request('download')}>{t('下载并安装')}</button>}
  </div>
  <small role="status">{pending?t('正在处理…'):result.message?t(result.message):'Nobody2088/p-box-'+(kind==='app'?'desktop':'core')}</small>
 </div>
}
