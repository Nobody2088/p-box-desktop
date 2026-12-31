'use strict'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
// Materialize only bytes from our packaged ASAR. Never run a previously cached helper.
function helper(dir,name){
 if(!['proxy-read','proxy-batch','tun-launcher','wininet','replace-win32-x64','replace-darwin-arm64'].includes(name))throw Error('Unknown helper')
 const bytes=fs.readFileSync(path.join(__dirname,name+'.bin'))
 const home=path.join(dir,'native-v1')
 fs.mkdirSync(home,{recursive:true,mode:0o700})
 if(fs.lstatSync(home).isSymbolicLink())throw Error('Unsafe helper location')
 const file=path.join(home,crypto.randomUUID()+(process.platform==='win32'?'.exe':''))
 fs.writeFileSync(file,bytes,{flag:'wx',mode:0o700})
 if(!fs.readFileSync(file).equals(bytes))throw Error('Helper integrity error')
 return file
}
module.exports={helper}
