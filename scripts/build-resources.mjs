import fs from 'node:fs/promises'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import updates from '../electron/updates.cjs'
import {fileURLToPath} from 'node:url'
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
const target=process.argv.includes('--target')?process.argv[process.argv.indexOf('--target')+1]:process.platform+'-'+process.arch
if(!['win32-x64','darwin-arm64'].includes(target))throw Error('Unsupported target')
const suffix=target==='win32-x64'?'.exe':''
const core=path.join(root,'resources','cores',target)
await fs.mkdir(core,{recursive:true})
const pinned='1.14.12'
const revision=6
const release='https://github.com/Nobody2088/p-box-core/releases/download/v'+pinned+'-pbox.'+revision+'/'
const localRoot=path.resolve(process.env.PBOX_CORE_ROOT||path.join(root,'..','p-box-core'))
const host=process.platform+'-'+process.arch
const integrity=JSON.parse(await fs.readFile(path.join(root,'electron','tun-integrity.json')))
for(const [t,hash] of Object.entries(integrity)){
 const localHelper=await fs.stat(path.join(localRoot,'out',t,'tun-agent.bin')).then(()=>true).catch(()=>false)
 const bytes=process.env.PBOX_CORE_ROOT||localHelper
  ? await fs.readFile(path.join(localRoot,'out',t,'tun-agent.bin'))
  : await updates.download(release+'P-BOX-Tun-'+t+'.bin',24*1024*1024)
 if(createHash('sha256').update(bytes).digest('hex')!==hash)throw Error('Invalid TUN helper')
 await fs.writeFile(path.join(root,'electron','tun-'+t+'.bin'),bytes)
}
async function prepareCore(t){
 const dest=path.join(root,'resources','cores',t,'sing-box'+(t.startsWith('win32-')?'.exe':''))
 await fs.mkdir(path.dirname(dest),{recursive:true})
 let localCore=null
 if(process.env.PBOX_CORE_FILE&&t===target){
  localCore=path.resolve(process.env.PBOX_CORE_FILE)
 }else if(await fs.stat(path.join(localRoot,'out',t,'p-box-core'+(t.startsWith('win32-')?'.exe':''))).then(s=>s.isFile()).catch(()=>false)){
  localCore=path.join(localRoot,'out',t,'p-box-core'+(t.startsWith('win32-')?'.exe':''))
 }
 if(localCore){
  if(t===host){
   const out=execFileSync(localCore,['version'],{encoding:'utf8',timeout:8000})
   if(!out.replaceAll('\r','').startsWith('P-BOX Core version '+pinned+'\nP-BOX revision: '+revision+'\n'))
    throw Error('Unexpected local core build for '+t+': expected '+pinned+' revision '+revision)
  }
  if(localCore!==dest)await fs.copyFile(localCore,dest)
 }else{
  const url=release
  const envelope=JSON.parse(await updates.download(url+'manifest-'+t+'.json',8192))
  const m=updates.verify('core',envelope,t)
  if(m.version!==pinned||m.revision!==revision)throw Error('Unexpected core revision')
   const payload=updates.unpack('core',m,await updates.download(url+m.file,m.size),t)
   await fs.writeFile(dest,payload,{mode:0o755})
 }
 await fs.chmod(dest,0o755)
 return dest
}
const native=await prepareCore(target)
const compiler=process.env.PBOX_RULESET_DIR?null:(host===target?native:process.env.PBOX_RULE_COMPILER||await prepareCore(host))
const rulesIndex=JSON.parse(await fs.readFile(new URL('rule-lock.json',import.meta.url)))
const seed=path.join(root,'resources','seed')
await fs.mkdir(seed,{recursive:true})
await fs.writeFile(path.join(seed,'state.json'),JSON.stringify({version:1,nodes:[],subscriptions:[],customRules:[],routeGroups:[],settings:{tun:false,autoStart:false,allowLan:false},systemProxy:{enabled:false}}),{mode:0o600})
const rules=path.join(root,'resources','rulesets','singbox')
await fs.mkdir(rules,{recursive:true})
for(const name of JSON.parse(await fs.readFile(new URL('rule-names.json',import.meta.url)))){
 if(!/^(geoip|geosite)-[a-z0-9@!-]+\.srs$/.test(name))throw Error('Invalid rule name')
 const file=path.join(rules,name)
 if(process.env.PBOX_RULESET_DIR){await fs.copyFile(path.join(process.env.PBOX_RULESET_DIR,name),file);continue}
 if(name==='geoip-private.srs'||name==='geosite-bt.srs'){
  execFileSync(compiler,['rule-set','compile','-o',file,path.join(root,'scripts',name.replace('.srs','.json'))])
  continue
 }
 const repo=name.startsWith('geoip-')?'sing-geoip':'sing-geosite'
 const res=await fetch('https://raw.githubusercontent.com/SagerNet/'+repo+'/'+rulesIndex[repo]+'/'+encodeURIComponent(name))
 if(!res.ok)throw Error(name+' unavailable. Supply a compatible PBOX_RULESET_DIR.')
 const raw=Buffer.from(await res.arrayBuffer())
 if(createHash('sha256').update(raw).digest('hex')!==rulesIndex[name]||raw.toString('ascii',0,3)!=='SRS')throw Error('Invalid rule file')
 await fs.writeFile(file,raw)
}
