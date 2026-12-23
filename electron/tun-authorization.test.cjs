const test=require('node:test'),assert=require('node:assert/strict')
const {session,macScript}=require('./tun-authorization.cjs')
const {releaseTag,newer}=require('./updates.cjs')
const key='b'.repeat(64)
const wait='PBOX_TUN_WAIT_V1',active='PBOX_TUN_ACTIVE_V1'
const tick=()=>new Promise(r=>setImmediate(r))
test('one-shot permission, genuine ACTIVE, orderly stop',async()=>{
 let count=0,resolve
 const s=session({pid:7654,kill(){assert.fail()}},key,'.',()=>{count++;return new Promise(r=>resolve=r)})
 s.signal(active);assert(!s.active)
 s.signal(wait);s.signal(wait)
 assert(!s.active);assert.equal(count,1)
 s.signal(active);assert(s.active)
 s.stop();s.signal('PBOX_TUN_CLOSED_V1');resolve(0)
 await s.wait();assert.equal(s.error,null)
})
test('refusal, helper loss and application quit fail closed',async()=>{
 for(const action of ['refuse','lost','quit']){
  let closed=0,resolve
  const s=session({pid:1234,kill(){closed++}},key,'.',(_k,_p,_h,signal)=>new Promise(r=>{resolve=r;signal.addEventListener('abort',()=>r(4))}))
  s.signal(wait)
  if(action==='refuse')resolve(4)
  if(action==='lost'){s.signal(active);resolve(1)}
  if(action==='quit')s.cancel()
  await tick()
  assert.equal(closed,1);assert(s.error)
  if(action!=='lost')assert(!s.active)
 }
})
test('trusted template refuses caller-controlled filenames or shell text',()=>{
 for(const invalid of [[key+';',3,'/private/tmp/PBoxTun-123456'],[key,'1;id','/private/tmp/PBoxTun-123456'],[key,3,'/tmp/any'],[key,3,'/private/tmp/PBoxTun-a;echo']])assert.throws(()=>macScript(...invalid))
})
test('bind core revision to release tag while retaining ordinary legacy tags',()=>{
 assert.equal(releaseTag('core',{version:'1.14.10',revision:1}),'v1.14.10')
 assert.equal(releaseTag('core',{version:'1.14.10',revision:2}),'v1.14.10-pbox.2')
 assert.equal(releaseTag('app',{version:'0.0.4'}),'v0.0.4')
 assert(newer('1.14.10+r2','1.14.10+r1'));assert(!newer('1.14.10+r1','1.14.10+r2'))
})
