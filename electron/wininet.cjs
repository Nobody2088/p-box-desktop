'use strict'
const {execFile}=require('node:child_process')
const {helper}=require('./native-binary.cjs')
const fs=require('node:fs'),path=require('node:path')
function client(dir){
 return async request=>{
  const file=helper(dir,'wininet')
  try{
   return await new Promise((resolve,reject)=>{
    const child=execFile(file,[],{cwd:path.dirname(file),windowsHide:true,timeout:9000,maxBuffer:1048576},(err,out)=>{
     if(err)return reject(Error('WinINet operation failed'))
     try{resolve(out?JSON.parse(out):undefined)}catch{reject(Error('Invalid WinINet response'))}
    })
    child.stdin.on('error',()=>{})
    child.stdin.end(JSON.stringify(request))
   })
  }finally{fs.rmSync(file,{force:true,maxRetries:2})}
 }
}
function nativeAdapter(call,legacy){
 const native=k=>k.kind==='WinInetLAN'
 return {
  async entries(){return [{kind:'WinInetLAN'}]},
  read(k){return native(k)?call({Op:'read'}):legacy.read(k)},
  desired(k,old,port){
   if(!native(k)||!Number.isInteger(port)||port<1||port>65535||old.Flags>15)throw Error('Invalid WinINet setting')
   const bypass=new Set([...old.Bypass.split(';').filter(Boolean),'<local>','localhost','127.*','[::1]','10.*',...Array.from({length:16},(_,i)=>'172.'+(16+i)+'.*'),'192.168.*','*.local'])
   return {...old,Flags:3,Server:'127.0.0.1:'+port,Bypass:[...bypass].join(';')}
  },
  write(k,value,expected){return native(k)?call({Op:'set',Expected:expected,Value:value}):legacy.write(k,value)},
  notify(){return call({Op:'notify'})}
 }
}
module.exports={client,nativeAdapter}
