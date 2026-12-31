'use strict'
const fs=require('node:fs'), path=require('node:path'), {spawn}=require('node:child_process')
const {helper}=require('./native-binary.cjs')

// A finite-lived, read-only subprocess to avoid launching networksetup for
// every individual proxy field. Each request gets a new SCPreferences view.
function reader(dir){
 if(process.platform!=='darwin'||!dir||!fs.existsSync(path.join(__dirname,'proxy-read.bin')))return
 let current
 function open(){
  const file=helper(dir,'proxy-read')
  const child=spawn(file,[],{cwd:'/',env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin'},stdio:['pipe','pipe','ignore']})
  let idle,text=''
  const pending=[]
  const stop=()=>{
   clearTimeout(idle)
   if(current?.child===child)current=null
   child.kill()
   for(const p of pending.splice(0)){clearTimeout(p.timeout);p.reject(Error('Proxy snapshot unavailable'))}
  }
  child.on('error',stop)
  child.once('close',()=>{stop();try{fs.unlinkSync(file)}catch{}})
  child.stdin.on('error',stop)
  child.stdout.on('data',chunk=>{
   text+=chunk
   if(text.length>1048576)return stop()
   let index
   while((index=text.indexOf('\n'))!==-1){
    if(!pending.length)return stop()
    let parsed
    try{parsed=JSON.parse(text.slice(0,index))}catch{return stop()}
    text=text.slice(index+1)
    const p=pending.shift()
    clearTimeout(p.timeout)
    p.resolve(parsed)
   }
   clearTimeout(idle)
   if(!pending.length)idle=setTimeout(stop,500)
  })
  child.stdout.setEncoding('utf8')
  return {child,request:()=>new Promise((resolve,reject)=>{
   clearTimeout(idle)
   pending.push({resolve,reject,timeout:setTimeout(stop,1200)})
   child.stdin.write('?')
  })}
 }
 return async (keys,captureIds=false)=>{
  current??=open()
  const snapshot=await current.request()
  const values=keys.map(({service,kind,serviceId})=>{
   if(!Object.hasOwn(snapshot,service)||!Object.hasOwn(snapshot[service],kind))throw Error('Service no longer available')
   if(serviceId && snapshot[service].serviceId!==serviceId)throw Error('Network service changed')
   const value=snapshot[service][kind]
   if(kind==='proxybypassdomains'&&Array.isArray(value)&&value.every(v=>typeof v==='string'))return value.slice().sort()
   if(['webproxy','securewebproxy'].includes(kind)&&typeof value?.host==='string'&&typeof value?.auth==='boolean'&&Number.isInteger(value?.port)&&typeof value?.on==='boolean')return value
   throw Error('Unsupported proxy configuration')
  })
  if(captureIds)for(const key of keys){
   const id=snapshot[key.service].serviceId
   if(typeof id==='string' && id)key.serviceId=id
  }
  return values
 }
}
module.exports={reader}
