import fs from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
const target=process.argv.includes('--target')?process.argv[process.argv.indexOf('--target')+1]:process.platform+'-'+process.arch
if(!['win32-x64','darwin-arm64'].includes(target))throw Error('Unsupported target')
const suffix=target==='win32-x64'?'.exe':''
const core=path.join(root,'resources','cores',target)
await fs.mkdir(core,{recursive:true})
await fs.copyFile(process.env.PBOX_CORE_FILE||path.join(root,'..','p-box-core','out',target,'p-box-core'+suffix),path.join(core,'sing-box'+suffix))
const seed=path.join(root,'resources','seed')
await fs.mkdir(seed,{recursive:true})
await fs.writeFile(path.join(seed,'state.json'),JSON.stringify({version:1,nodes:[],subscriptions:[],customRules:[],routeGroups:[],settings:{tun:false,autoStart:false,allowLan:false},systemProxy:{enabled:false}}),{mode:0o600})
const rules=path.join(root,'resources','rulesets','singbox')
await fs.mkdir(rules,{recursive:true})
for(const name of JSON.parse(await fs.readFile(new URL('rule-names.json',import.meta.url)))){
 if(!/^(geoip|geosite)-[a-z0-9@!-]+\.srs$/.test(name))throw Error('Invalid rule name')
 const file=path.join(rules,name)
 if(process.env.PBOX_RULESET_DIR){await fs.copyFile(path.join(process.env.PBOX_RULESET_DIR,name),file);continue}
 const repo=name.startsWith('geoip-')?'sing-geoip':'sing-geosite'
 const res=await fetch('https://raw.githubusercontent.com/SagerNet/'+repo+'/rule-set/'+encodeURIComponent(name))
 if(!res.ok)throw Error(name+' unavailable. Supply a compatible PBOX_RULESET_DIR.')
 const raw=Buffer.from(await res.arrayBuffer())
 if(raw.toString('ascii',0,3)!=='SRS')throw Error('Invalid rule file')
 await fs.writeFile(file,raw)
}
