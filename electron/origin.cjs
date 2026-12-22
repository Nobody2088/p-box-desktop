'use strict'
const https = require('node:https')
const fs = require('node:fs')
const os = require('node:os')
const crypto = require('node:crypto')
const TTL = 30 * 60 * 1000

// Do not invalidate a physical network snapshot when PBox brings up a TUN.
function networkKey(interfaces = os.networkInterfaces()) {
  const entries = []
  for (const [name, rows] of Object.entries(interfaces)) {
    if (/^(utun|tun|tap|wintun|pbox|sing-box|bridge|awdl|llw|veth|docker|tailscale|wg|lo\d)/i.test(name)) continue
    for (const row of rows || []) {
      if (row.internal || /^fe80:|^169\.254\./i.test(row.address)) continue
      if (/^0{2}(:00){5}$/.test(row.mac)) continue
      entries.push([name,row.address,row.mac].join('/'))
    }
  }
  return entries.length ? crypto.createHash('sha256').update(entries.sort().join(';')).digest('hex') : ''
}

function parsePlace(data) {
  if (!data || data.success !== true || typeof data.city !== 'string') return null
  const city = data.city.trim().normalize('NFC')
  const {longitude:lon,latitude:lat} = data
  if (!/^[\p{L}\p{M} .’'()-]{1,72}$/u.test(city) || !/\p{L}/u.test(city) ||
      !Number.isFinite(lon) || Math.abs(lon)>180 || !Number.isFinite(lat) || Math.abs(lat)>90) return null
  return {city,lon,lat}
}

// Fixed origin, no environment/system proxy, redirects, cookies or raw-response logging.
function locate(signal, language = 'zh-CN') {
  const lang = String(language || '').toLowerCase().startsWith('en') ? 'en' : 'zh-CN'
  return new Promise((resolve,reject)=>{
    const fail=()=>reject(new Error('lookup failed'))
    const req=https.get(`https://ipwho.is/?fields=success,city,latitude,longitude&lang=${lang}`,
      {agent:false,signal,headers:{Accept:'application/json'}},res=>{
        res.on('error',fail)
        if(res.statusCode!==200){res.destroy();return fail()}
        const chunks=[]
        let size=0
        res.on('data',buf=>{
          size+=buf.length
          if(size>32768){res.destroy();fail();return}
          chunks.push(buf)
        })
        res.on('end',()=>{
          try{resolve(parsePlace(JSON.parse(Buffer.concat(chunks).toString())))}
          catch{fail()}
        })
      })
    req.on('error',fail)
  })
}

function createOrigin({file,blocked,network=networkKey,lookup=locate,now=Date.now}) {
  let auto=false, place=null, fingerprint='', active=null, retryAt=0, error=''
  try { auto=fs.readFileSync(file,'utf8')==='allow-v1' } catch {}
  function reset() {
    active?.abort()
    active=null;place=null;retryAt=0;error=''
  }
  function snapshot() { return {auto,place,error,blocked:!!blocked(),pending:!!active} }
  function sync() {
    let key=''
    try {key=network()} catch {}
    if(key!==fingerprint){ reset();fingerprint=key }
    if(blocked()) {
      if(active){active.abort();active=null}
    } else if(place && now()-place.at>=TTL) place=null
    return key
  }
  return async (action, lang) => {
    const language = String(lang || '').toLowerCase().startsWith('en') ? 'en' : 'zh-CN'
    const en = language === 'en'
    if(action==='clear'||action==='enable'){
      auto=false
      if(action==='clear')reset()
      try {
        fs.writeFileSync(file,action==='enable'?'allow-v1':'off',{mode:0o600})
        auto=action==='enable'
      } catch {error=en ? 'Could not save authorization. Check the app directory permissions.' : '无法保存授权，请检查应用目录权限。';return snapshot()}
      if(!auto)return snapshot()
    }
    const net=sync()
    const manual=action==='once'
    if(active||blocked()||(!manual&&(!auto||!['enable','check'].includes(action)||place||now()<retryAt)))return snapshot()
    if(!net){error=en ? 'No usable network detected' : '未检测到可用网络';return snapshot()}
    const request=new AbortController()
    active=request
    const timer=setTimeout(()=>request.abort(),5000)
    error=''
    try {
      const found=await lookup(request.signal, language)
      if(active!==request||sync()!==net||blocked())return snapshot()
      if(!found||request.signal.aborted)throw new Error('missing')
      place={...found,at:now()}
    } catch {
      if(active===request){error=en ? 'Location lookup failed. Please try again later.' : '定位失败，请稍后重试';retryAt=now()+5*60000}
    } finally {
      clearTimeout(timer)
      if(active===request)active=null
    }
    return snapshot()
  }
}
module.exports={createOrigin,networkKey,parsePlace}
