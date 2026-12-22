'use strict'
const {contextBridge,ipcRenderer}=require('electron')
ipcRenderer.on('quick:material',(_event,value)=>{
 if(document.documentElement&&['solid','alpha','hud','acrylic'].includes(value))
  document.documentElement.dataset.panelMaterial=value
})
// The main renderer can reply to did-finish-load before React mounts.
// Subscribe during preload, keep at most that first frame, clear it on hide.
let consumer, pending
ipcRenderer.on('quick:state', (_event, value) => {
 if (consumer) consumer(value)
 else pending = value ?? undefined
})
contextBridge.exposeInMainWorld('quickPanel',{
 onState(fn){
  consumer = fn
  if (pending) { const first = pending; pending = undefined; fn(first) }
  ipcRenderer.send('quick:ready')
  return () => { if (consumer === fn) consumer = undefined }
 },
 action:(name,value)=>ipcRenderer.invoke('quick:action',name,value)
})
