'use strict'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {spawn}=require('node:child_process')
const {helper}=require('./native-binary.cjs')
const U=require('./updates.cjs')
const system=process.platform+'-'+process.arch
const repository='Nobody2088/p-box-desktop'
const pem='-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAyGSUhqM0hh9bb2X1p+Yby33SmWcPJX+P1u8L8URBc5M=\n-----END PUBLIC KEY-----\n'
const assert=(ok,msg='Invalid full update package')=>{if(!ok)throw Error(msg)}
function verify(env,current){
 const bytes=Buffer.from(env.payload,'base64')
 assert(bytes.length<=4096&&crypto.verify(null,Buffer.concat([Buffer.from('P-BOX-full-v1\0'),bytes]),pem,Buffer.from(env.signature,'base64')))
 const m=JSON.parse(bytes)
 assert(m.id==='com.pbox.desktop'&&m.schema===1&&m.target===system&&
  typeof m.version==='string'&&!m.version.includes('+')&&!U.newer(current,m.version)&&
  m.file==='P-BOX-Full-'+m.version+'-'+system+'.zip'&&Number.isSafeInteger(m.size)&&m.size>0&&m.size<=536870912&&
  /^[0-9a-f]{64}$/.test(m.sha256)&&/^[0-9a-f]{64}$/.test(m.asar))
 return m
}
async function check(current){
 const info=JSON.parse(await U.download('https://api.github.com/repos/'+repository+'/releases/latest',1048576))
 const tag=info.tag_name,name='full-'+system+'.json'
 assert(!info.draft&&!info.prerelease&&/^v\d+\.\d+\.\d+$/.test(tag)&&info.assets?.some(a=>a.name===name),'Full installer unavailable for this platform')
 const root='https://github.com/'+repository+'/releases/download/'+tag+'/'
 const envelope=JSON.parse(await U.download(root+name,8192)),m=verify(envelope,current)
 assert(tag==='v'+m.version&&info.assets.some(a=>a.name===m.file&&a.size===m.size))
 return {m,envelope,link:root+m.file}
}
function location(app){
 const expected=process.platform==='darwin'?'/Applications/P-BOX.app/Contents/MacOS/P-BOX':path.join(process.env.LOCALAPPDATA||'','Programs','P-BOX','P-BOX.exe')
 const msg='Use the installer for managed, elevated or non-standard installations'
 assert(app.isPackaged&&process.execPath===expected&&fs.realpathSync.native(expected)===expected&&
  process.getuid?.()!==0&&app.getPath('userData')===path.join(app.getPath('appData'),'PBox'),msg)
 try{fs.accessSync(process.platform==='darwin'?'/Applications':path.dirname(path.dirname(expected)),fs.constants.W_OK)}catch{throw Error(msg)}
}
async function prepare(app,item){
 location(app)
 const zip=await U.download(item.link,item.m.size)
 assert(zip.length===item.m.size&&crypto.createHash('sha256').update(zip).digest('hex')===item.m.sha256)
 item.zip=zip
}
async function launch(app,item,nonce,safe){
 location(app)
 const root=app.getPath('userData')
 const folder=path.join(root,'updates-v1','full-'+nonce)
 fs.mkdirSync(folder,{mode:0o700})
 const file=helper(root,'replace-'+system)
 try{
  fs.writeFileSync(path.join(folder,'manifest.json'),JSON.stringify(item.envelope),{mode:0o600,flag:'wx'})
  fs.writeFileSync(path.join(folder,'package.zip'),item.zip,{mode:0o600,flag:'wx'})
  await new Promise((resolve,reject)=>{
   const child=spawn(file,[nonce],{cwd:folder,detached:true,windowsHide:true,stdio:['pipe','pipe','ignore']})
   const fail=()=>{clearTimeout(timer);child.stdin.destroy();reject(Error('Package validation or staging failed. Check permissions and available space.'))}
   const timer=setTimeout(fail,150000)
   child.once('error',fail);child.once('exit',fail);child.stdin.on('error',fail)
   child.stdout.once('data',async chunk=>{
    try{await safe()}catch{return fail()}
    if(chunk.toString().trim()!=='READY')return fail()
    child.stdin.write('COMMIT\n',err=>{
     if(err)return fail()
     clearTimeout(timer);child.removeListener('exit',fail)
     child.unref();child.stdout.unref();child.stdin.unref()
     resolve()
    })
   })
  })
 }catch(e){fs.rmSync(folder,{recursive:true,force:true});throw e}
}
module.exports={location,check,prepare,launch,verify}
