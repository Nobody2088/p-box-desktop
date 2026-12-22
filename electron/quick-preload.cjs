'use strict'
const {contextBridge,ipcRenderer}=require('electron')
ipcRenderer.on('quick:material',(_event,value)=>{
 if(document.documentElement&&['solid','alpha','hud','acrylic'].includes(value))
  document.documentElement.dataset.panelMaterial=value
})
// The main renderer can reply to did-finish-load before React mounts.
// Subscribe during preload, keep at most that first frame, clear it on hide.
// An isolated partition cannot receive the main profile's storage events.
let language=process.argv.includes('--pbox-panel-lang=en')?'en':'zh'
let languageListener
ipcRenderer.on('quick:language',(_event,value)=>{
 if(value!=='en'&&value!=='zh')return
 language=value
 languageListener?.(value)
})
let consumer, pending
ipcRenderer.on('quick:state', (_event, value) => {
 if (consumer) consumer(value)
 else pending = value ?? undefined
})
contextBridge.exposeInMainWorld('quickPanel',{
 language:()=>language,
 onLanguage(fn){
  languageListener=fn
  fn(language)
  return ()=>{if(languageListener===fn)languageListener=undefined}
 },
 onState(fn){
  consumer = fn
  if (pending) { const first = pending; pending = undefined; fn(first) }
  ipcRenderer.send('quick:ready')
  return () => { if (consumer === fn) consumer = undefined }
 },
 action:(name,value)=>ipcRenderer.invoke('quick:action',name,value)
})
