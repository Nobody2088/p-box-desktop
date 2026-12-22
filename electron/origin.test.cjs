const test=require('node:test')
const assert=require('node:assert/strict')
const os=require('node:os')
const fs=require('node:fs')
const path=require('node:path')
const {networkKey,createOrigin,parsePlace}=require('./origin.cjs')

const place={city:'深圳',lon:114,lat:22}
function fixture(t) {
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pbox-origin-test-'))
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
 const f={time:1e9,active:false,network:'a',calls:0,response:()=>place,file:path.join(dir,'consent')}
 f.open=()=>createOrigin({file:f.file,blocked:()=>f.active,network:()=>f.network,now:()=>f.time,lookup:signal=>{f.calls++;return f.response(signal)}})
 f.request=f.open()
 return f
}
test('defaults offline; one time, TUN hold, TTL and change of network',async t=>{
 const f=fixture(t)
 await f.request('check');await f.request('not-an-action')
 assert.equal(f.calls,0)
 assert.equal((await f.request('once')).place.city,place.city)
 assert.equal(fs.existsSync(f.file),false)
 f.active=true;f.time+=3600000
 assert.equal((await f.request('check')).place.city,place.city)
 await f.request('once');assert.equal(f.calls,1)
 f.active=false;assert.equal((await f.request('check')).place,null)
 await f.request('once');f.network='b'
 assert.equal((await f.request('check')).place,null)
 assert.equal(f.calls,2)
})
test('auto consent persists independently of coordinates, respects revocation & proxy state',async t=>{
 const f=fixture(t)
 await f.request('enable')
 assert.equal(fs.readFileSync(f.file,'utf8'),'allow-v1')
 const request=f.open()
 f.active=true;assert.equal((await request('check')).place,null)
 f.active=false;await request('check');await request('check');assert.equal(f.calls,2)
 f.network='b';await request('check');assert.equal(f.calls,3)
 await request('clear');await f.open()('check');assert.equal(f.calls,3)
})
test('slow response invalidated by revocation, network or proxy, with one request in flight',async t=>{
 for(const action of ['clear','network','proxy']){
  const f=fixture(t);let done
  f.response=()=>new Promise(res=>{done=res})
  const ongoing=f.request('once')
  await f.request('once');assert.equal(f.calls,1)
  if(action==='clear')await f.request('clear')
  if(action==='network')f.network='new'
  if(action==='proxy')f.active=true
  done(place);assert.equal((await ongoing).place,null)
 }
})
test('private fields discarded, failure does not leak errors; backoff and manual retry',async t=>{
 assert.deepEqual(parsePlace({success:true,city:place.city,longitude:114,latitude:22,ip:'not-stored'}),place)
 for(const city of ['','x<svg>','1.2.3.4'])assert.equal(parsePlace({success:true,city,longitude:10,latitude:0}),null)
 const f=fixture(t)
 f.response=()=>{throw new Error('private')}
 assert.ok(!(await f.request('enable')).error.includes('private'))
 await f.request('check');assert.equal(f.calls,1)
 f.response=()=>place;assert.ok((await f.request('once')).place)
})
test('PBox tunnel does not evict a wired or wireless network',()=>{
 const net={en0:[{address:'192.0.2.1',mac:'02:00:00:00:00:01'}]}
 const id=networkKey(net)
 assert.ok(id);assert.equal(networkKey({...net,utun5:net.en0,PBox:net.en0}),id)
 assert.notEqual(networkKey({en0:[{address:'192.0.2.2',mac:'02:00:00:00:00:01'}]}),id)
})
