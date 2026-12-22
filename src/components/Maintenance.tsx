import { useState } from 'react'
import { Modal } from './Modal'
import { Section } from './Page'
import { usePbox } from '../lib/usePbox'

type Action='export'|'import'|'rollback'
const names:Record<Action,string>={export:'加密备份',import:'从文件恢复',rollback:'撤销上次恢复'}
export function Maintenance(){
 const {prefs,notify,busy,isConnected}=usePbox()
 const [action,choose]=useState<Action|null>(null)
 const [secret,setSecret]=useState('')
 const [confirm,repeat]=useState('')
 const [saving,wait]=useState(false)
 function close(){if(!saving){choose(null);setSecret('');repeat('')}}
 async function apply(){
  if(!action||saving||!window.pbox?.backup)return
  wait(true)
  try{const result=await window.pbox.backup(action,{prefs,password:secret});notify('info',result);close()}
  catch(e){notify('error','数据操作失败',e instanceof Error?e.message:'请检查文件')}
  finally{wait(false)}
 }
 return <Section title="数据备份与恢复" icon="shield-check" description="加密保存节点、订阅、规则、DNS、流量历史、工具数据与外观。缓存、生成文件、系统授权和密钥不会导出。">
  <div className="pb-settings-actions">{(Object.keys(names) as Action[]).map(a=><button key={a} className="pb-btn pb-btn-ghost" disabled={!!busy||!window.pbox?.backup||(a!=='export'&&isConnected)} onClick={()=>choose(a)}>{names[a]}</button>)}</div>
  <div className="pb-setting-note">恢复前请断开连接。只打开可信备份，确认后自动重启并保留当前数据，可撤销一次。</div>
  {action&&<Modal title={names[action]} onClose={close}>
    {action==='rollback'?<p>用上次恢复前的数据替换当前数据，继续后可查看数量并确认。</p>:<>
     <p>请输入 10 至 256 位备份密码，密码丢失无法找回。</p>
     <input className="pb-input" type="password" autoComplete="new-password" maxLength={256} placeholder="备份密码" value={secret} onChange={e=>setSecret(e.target.value)}/>
     {action==='export'&&<input className="pb-input" type="password" autoComplete="new-password" placeholder="再次输入密码" value={confirm} onChange={e=>repeat(e.target.value)}/>}
    </>}
    <div className="help-actions"><button disabled={saving} className="pb-btn pb-btn-ghost" onClick={close}>取消</button>
     <button disabled={saving||action!=='rollback'&&secret.length<10||action==='export'&&confirm!==secret} className="pb-btn pb-btn-primary" onClick={apply}>{saving?'处理中…':action==='export'?'选择保存位置':'预览恢复'}</button>
    </div>
   </Modal>}
 </Section>
}
