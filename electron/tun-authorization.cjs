'use strict'
// Only a pinned, single-purpose adapter program crosses the OS authorization boundary.
// No shell paths, commands, routes or file names are supplied by an IPC caller.
const fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path')
const {spawn,execFileSync}=require('node:child_process')
const digest=require('./tun-integrity.json')
const platform=process.platform+'-'+process.arch
const hasAgent=()=>Boolean(digest[platform]&&fs.existsSync(path.join(__dirname,'tun-'+platform+'.bin'))&&
  (process.platform==='darwin'?process.getuid?.()>0:fs.existsSync(path.join(__dirname,'tun-launcher.bin'))))
function check(key,pid){
 if(!/^[0-9a-f]{64}$/.test(key)||!Number.isSafeInteger(pid)||pid<=1||pid>0xffffffff)throw Error('TUN 会话无效')
}
const env={PATH:'/usr/bin:/bin:/usr/sbin:/sbin',LANG:'en_US.UTF-8'}
function macScript(key,pid,dir){
 check(key,pid)
 if(!/^\/private\/tmp\/PBoxTun-[A-Za-z0-9]{6}$/.test(dir)||!/^[0-9a-f]{64}$/.test(digest[platform]))throw Error('TUN 临时路径无效')
 // Copy bounded bytes into a root-only directory. Only the verified copy is executed.
 const body=[
  'set -eu','umask 077','cd /',
  'd=$(/usr/bin/mktemp -d /private/var/tmp/PBoxTun.XXXXXXXX)',
  'trap \'/bin/rm -f "$d/agent"; /bin/rmdir "$d"\' EXIT',
  '/bin/dd if='+dir+'/agent of="$d/agent" bs=1048576 count=24 2>/dev/null',
  'test "$(/usr/bin/shasum -a 256 "$d/agent" | /usr/bin/cut -d " " -f 1)" = '+digest[platform],
  '/bin/chmod 500 "$d/agent"',
  '/usr/bin/codesign --verify --strict "$d/agent"',
  '"$d/agent" '+key+' '+pid
 ].join('; ')
 return 'with timeout of 604800 seconds\n do shell script ("/usr/bin/env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin /bin/sh -c " & quoted form of '+JSON.stringify(body)+') with administrator privileges with prompt "P-BOX requests permission to create a temporary TUN network interface."\nend timeout\n'
}
function authorize(key,pid,home,signal){
 check(key,pid)
 if(!hasAgent())throw Error('缺少可信的 TUN 网络助手，请重新安装客户端')
 const bytes=fs.readFileSync(path.join(__dirname,'tun-'+platform+'.bin'))
 if(crypto.createHash('sha256').update(bytes).digest('hex')!==digest[platform])throw Error('TUN 网络助手完整性校验失败')
 let proc,cleanup
 try{
  if(process.platform==='darwin'){
   const dir=fs.mkdtempSync('/private/tmp/PBoxTun-')
   cleanup=()=>{try{fs.unlinkSync(dir+'/agent')}catch{}try{fs.rmdirSync(dir)}catch{}}
   fs.writeFileSync(dir+'/agent',bytes,{flag:'wx',mode:0o500})
   execFileSync('/usr/bin/codesign',['--verify','--strict',dir+'/agent'],{stdio:'ignore',env})
   proc=spawn('/usr/bin/osascript',['-'],{cwd:'/',env,stdio:['pipe','ignore','pipe']})
   const cancel=()=>{try{proc.kill()}catch{}}
   signal.addEventListener('abort',cancel,{once:true})
   proc.once('close',()=>signal.removeEventListener('abort',cancel))
   proc.stdin.on('error',()=>{}).end(macScript(key,pid,dir))
  }else{
   const file=require('./native-binary.cjs').helper(home,'tun-launcher')
   cleanup=()=>{try{fs.unlinkSync(file)}catch{}}
   const clean={}
   for(const k of ['SystemRoot','LOCALAPPDATA','USERPROFILE','TEMP','TMP','WINDIR'])if(process.env[k])clean[k]=process.env[k]
   clean.PATH=path.join(clean.SystemRoot,'System32')
   proc=spawn(file,[key,String(pid)],{env:clean,cwd:clean.PATH,windowsHide:true,stdio:['pipe','ignore','pipe']})
   proc.stdin.on('error',()=>{}).end(bytes)
  }
  let denied=false
  proc.stderr.on('data',b=>{if(/-128|-60006|cancel(l)?ed/i.test(String(b)))denied=true})
  return new Promise(resolve=>{
   proc.once('error',()=>{cleanup();resolve(3)})
   proc.once('close',code=>{cleanup();resolve(denied?4:code??3)})
  })
 }catch(e){cleanup?.();throw Error('无法启动可信的 TUN 网络助手')}
}
function session(child,key,home,launch=authorize){
 let asked=false,expected=false,done=null
 const controller=new AbortController()
 if(process.platform==='darwin'&&typeof child.once==='function'){
  // SIGTERM during the native approval dialog can preempt Go's deferred close.
  const socket='/private/tmp/pbox-'+crypto.createHash('sha256').update('PBOX-tun-1:'+key).digest('hex').slice(0,40)+'.sock'
  child.once('exit',()=>{
   try{const st=fs.lstatSync(socket);if(st.isSocket()&&st.uid===process.getuid())fs.unlinkSync(socket)}catch{}
  })
 }
 const abort=err=>{
  if(expected||state.error)return
  state.error=err
  try{child.kill('SIGTERM')}catch{}
 }
 const state={active:false,error:null,
  signal(line){
   if(state.error)return true
   if(!/^PBOX_TUN_(WAIT|ACTIVE|CLOSED)_V1$/.test(line))return false
   if(expected)return true
   if(line==='PBOX_TUN_WAIT_V1'&&!asked){
    asked=true
    try{
     done=launch(key,child.pid,home,controller.signal).then(code=>{
      if(!expected)abort(code===4?'已取消 TUN 管理员授权':'TUN 网络助手启动失败或已退出')
     }).catch(()=>abort('TUN 网络助手启动失败或已退出'))
    }catch(e){abort(e.message)}
   }else if(line==='PBOX_TUN_ACTIVE_V1'&&asked&&!state.error)state.active=true
   else if(line==='PBOX_TUN_CLOSED_V1')abort('TUN 虚拟网卡连接已关闭')
   return true
  },
  cancel(){
   if(state.active||expected)return
   controller.abort()
   abort('已取消 TUN 管理员授权')
  },
  stop(){expected=true;if(!state.active)controller.abort()},
  async wait(){
   if(!done||(!state.active&&process.platform==='win32'))return
   let timer
   try{await Promise.race([done,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('未能确认 TUN 网络助手已关闭')),6000)})])}
   finally{clearTimeout(timer)}
  }
 }
 return state
}
module.exports={hasAgent,session,macScript}
