'use strict'
const path=require('node:path')
const routes=new Set(['nodes','tools','logs','rules','traffic','advanced','settings','overview'])
const actions=new Set(['follow','system','tun','refresh','testAll','cancelTests','open','hide','address','terminal'])
function valid(action,value){
 if(action==='language')return value==='zh'||value==='en'
 if(actions.has(action))return value==null
 if(action==='power')return value==='connect'||value==='disconnect'
 if(action==='mode')return ['rule','global','direct'].includes(value)
 if(action==='route')return routes.has(value)
 return ['select','test','favorite'].includes(action)&&typeof value==='string'&&value.length>0&&value.length<512
}
const PANEL_WIDTH=340, PANEL_HEIGHT=470
function placement(anchor,work){
 const gap=7,w=Math.min(PANEL_WIDTH,work.width-2*gap),h=Math.min(PANEL_HEIGHT,work.height-2*gap)
 const clamp=(n,l,r)=>Math.round(Math.min(r,Math.max(l,n)))
 const x=anchor.x+anchor.width/2-w/2
 const below=anchor.y+anchor.height+gap
 const y=anchor.y>=work.y+work.height/2?anchor.y-h-gap:below
 return {width:w,height:h,x:clamp(x,work.x+gap,work.x+work.width-w-gap),y:clamp(y,work.y+gap,work.y+work.height-h-gap)}
}
function proxyText(port,terminal,windows){
 if(!Number.isInteger(port)||port<1||port>65535)return ''
 const address='http://127.0.0.1:'+port
 if(!terminal)return address
 return windows?"$env:HTTP_PROXY='"+address+"'; $env:HTTPS_PROXY=$env:HTTP_PROXY; $env:ALL_PROXY='socks5://127.0.0.1:"+port+"'":
  "export http_proxy='"+address+"' https_proxy='"+address+"' all_proxy='socks5://127.0.0.1:"+port+"'"
}
// Material is scoped to this window. Never override nativeTheme.themeSource.
function applyMaterial(panel,theme,platform=process.platform,release=require('node:os').release()){
 const solid=theme.prefersReducedTransparency||theme.shouldUseHighContrastColors||theme.inForcedColorsMode
 let material=solid?'solid':'alpha'
 try{
  if(platform==='darwin'){
   panel.setVibrancy(solid?null:'hud')
   if(!solid)material='hud'
  }else if(platform==='win32'&&Number(release.split('.')[2])>=22621){
   panel.setBackgroundMaterial(solid?'none':'acrylic')
   if(!solid)material='acrylic'
  }
 }catch{/* The transparent window still supports per-pixel alpha. */}
 return material
}
function createQuick({state,showMainWindow,baseWebPreferences,logWarn}){
 const {BrowserWindow,ipcMain,screen,clipboard,nativeTheme}=require('electron')
 let win=null,loading=false,wanted=false,testsActive=false,seq=0,request=null,blurred=0
 const trusted=(event,w)=>!!w&&!w.isDestroyed()&&event.sender===w.webContents&&event.senderFrame===event.sender.mainFrame&&
  !!event.senderFrame&&!!state.rendererUrl&&event.senderFrame.url.split('#')[0]===state.rendererUrl.split('#')[0]
 function send(w,key,data){
  if(!w||w.isDestroyed()||w.webContents.isDestroyed()||w.webContents.getURL().split('#')[0]!==state.rendererUrl?.split('#')[0])return false
  w.webContents.send(key,data);return true
 }
 function setLanguage(lang){send(win,'quick:language',lang==='en'?'en':'zh')}
 function inform(visible){send(state.mainWindow,'quick:visible',visible)}
 function hide(){
  wanted=false;testsActive=false;inform(false)
  if(win&&!win.isDestroyed()){send(win,'quick:state',null);win.hide()}
 }
 function place(){
  if(!win)return
  // Re-read the system icon location on every open and display change.
  const icon=state.trayHandle?.tray.getBounds()
  const rect=icon?.width && icon.height ? icon : {...screen.getCursorScreenPoint(),width:1,height:1}
  const display=screen.getDisplayNearestPoint({x:Math.round(rect.x+rect.width/2),y:Math.round(rect.y+rect.height/2)})
  win.setBounds(placement(rect,display.workArea),false)
 }
 function setup(){
  const panel=new BrowserWindow({roundedCorners:true,visualEffectState:'active',width:PANEL_WIDTH,height:PANEL_HEIGHT,show:false,frame:false,resizable:false,transparent:true,
    minimizable:false,maximizable:false,fullscreenable:false,alwaysOnTop:true,skipTaskbar:true,hasShadow:true,
    backgroundColor:'#00000000',title:state.language==='en'?'P-BOX Quick Panel':'P-BOX 快捷面板',webPreferences:baseWebPreferences({
      partition:'pbox-quick',additionalArguments:['--pbox-panel-lang='+(state.language==='en'?'en':'zh')],preload:path.join(__dirname,'quick-preload.cjs'),devTools:false})})
  win=panel;loading=true
  panel.setMenu(null)
  let material=applyMaterial(panel,nativeTheme)
  const updateMaterial=()=>{
   if(panel.isDestroyed())return
   material=applyMaterial(panel,nativeTheme)
   send(panel,'quick:material',material)
  }
  nativeTheme.on('updated',updateMaterial)
  panel.once('closed',()=>nativeTheme.removeListener('updated',updateMaterial))
  panel.webContents.on('dom-ready',()=>send(panel,'quick:material',material))
  const wc=panel.webContents
  wc.session.setPermissionRequestHandler((_w,_p,cb)=>cb(false))
  wc.session.setPermissionCheckHandler(()=>false)
  for(const event of ['will-navigate','will-redirect','will-attach-webview'])wc.on(event,e=>e.preventDefault())
  wc.setWindowOpenHandler(()=>({action:'deny'}))
  wc.on('before-input-event',(e,key)=>{
   if(key.key!=='Escape')return
   e.preventDefault()
   if(key.type!=='keyDown'||key.isAutoRepeat)return
   if(testsActive)send(state.mainWindow,'quick:command',{action:'cancelTests'})
   else hide()
  })
  panel.on('blur',()=>{if(wanted){blurred=Date.now();hide()}})
  panel.on('close',e=>{if(!state.isQuitting){e.preventDefault();hide()}})
  panel.on('closed',()=>{if(win===panel){win=null;loading=false;wanted=false;inform(false)}})
  wc.on('render-process-gone',()=>{if(!panel.isDestroyed())panel.destroy()})
  wc.on('did-finish-load',()=>{loading=false;setLanguage(state.language);if(wanted&&panel===win)show()})
  panel.loadURL(state.rendererUrl).catch(()=>{if(!panel.isDestroyed())panel.destroy();showMainWindow()})
 }
 function show(){
  if(!win||loading||!wanted)return
  place();win.show();win.focus();inform(true)
 }
 function toggle(){
  if(wanted){hide();return}
  if(Date.now()-blurred<180)return
  if(!state.mainWindow||state.mainWindow.isDestroyed()||!state.rendererUrl||state.fallbackShown){showMainWindow();return}
  wanted=true
  try{if(!win)setup();else show()}catch{wanted=false;logWarn('快捷面板打开失败');showMainWindow()}
 }
 const validPhase=value=>['connecting','disconnecting','restarting'].includes(value)?value:undefined
 ipcMain.on('quick:phase',(e,transition,blocked)=>{
   if(!trusted(e,state.mainWindow)||!state.engine)return
   state.trayHandle?.update({running:!!state.engine.running,transition:validPhase(transition),blocked:blocked===true})
 })
 ipcMain.on('quick:sync',e=>{if(wanted&&trusted(e,state.mainWindow))inform(true)})
 ipcMain.on('quick:ready',e=>{if(wanted&&trusted(e,win))inform(true)})
 ipcMain.on('quick:update',(e,s)=>{
  if(!wanted||!trusted(e,state.mainWindow)||!s||!Array.isArray(s.nodes)||!Array.isArray(s.samples))return
  const {running,mode,uptime,system,tun,supported,busy,testing,stoppingTests,selected,samples,nodes,toast,live,still}=s
  testsActive=!!testing
  const engine=state.engine
  const port=engine?.settings?.mixedPort
  const totals=running&&engine?.running&&engine.lastTotals
  send(win,'quick:state',{transition:validPhase(s.transition),running,mode,uptime,system,tun,supported,busy,testing,stoppingTests,selected,toast,live,still,
   egress:s.egress?{follow:s.egress.follow,primary:s.egress.primary,strategy:s.egress.strategy,
    backups:s.egress.backups,fronts:s.egress.fronts}:undefined,
   samples:samples.slice(-24).map(({up,down})=>({up,down})),
   nodes:nodes.map(({id,name,displayName,detail,code,favorite,delay,pending})=>({id,name,displayName,detail,code,favorite,delay,pending})),
   port:proxyText(port)?port:0,windows:process.platform==='win32',totals:totals?{up:totals.up,down:totals.down}:null})
 })
 const finish=(result)=>{if(request){clearTimeout(request.timer);request.resolve(result);request=null}}
 ipcMain.on('quick:done',(e,id,result)=>{if(trusted(e,state.mainWindow)&&request?.id===id)finish(result===true)})
 ipcMain.handle('quick:action',(e,action,value)=>{
  if(!trusted(e,win)||!wanted||!valid(action,value))return false
  if(action==='language'||action==='cancelTests')return send(state.mainWindow,'quick:command',{action,value})
  if(action==='hide'){hide();return true}
  if(action==='open'){hide();showMainWindow();return true}
  if(action==='address'||action==='terminal'){
   const text=proxyText(state.engine?.settings?.mixedPort,action==='terminal',process.platform==='win32')
   if(!text)return false
   clipboard.writeText(text);return true
  }
  if(action==='route'){hide();showMainWindow();return send(state.mainWindow,'quick:command',{action,value})}
  if(request)return false
  return new Promise(resolve=>{
   const id=++seq
   request={resolve,id,timer:setTimeout(()=>finish(false),110000)}
   if(!send(state.mainWindow,'quick:command',{action,value,id}))finish(false)
  })
 })
 const reposition=()=>{if(wanted)place()}
 screen.on('display-metrics-changed',reposition);screen.on('display-removed',reposition)
 return {toggle,hide,setLanguage,isVisible:()=>!!wanted||!!request,destroy(){finish(false);if(win&&!win.isDestroyed())win.destroy()}}
}
module.exports={createQuick,applyMaterial,valid,placement,proxyText}
