'use strict'
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {client,nativeAdapter}=require('../electron/wininet.cjs')
const {Lease}=require('../electron/system-proxy.cjs')
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('Only on a disposable hosted Windows runner')
const root=fs.mkdtempSync(path.join(os.tmpdir(),'中文 P-BOX 测试 '))
const call=client(root),driver=nativeAdapter(call),lease=new Lease(root,driver)
async function main(){
 const before=await call({Op:'read'})
 try{
  await lease.enable(38999)
  const current=await call({Op:'read'})
  assert.equal(current.Server,'127.0.0.1:38999')
  assert.equal(current.Flags,3)
  await assert.rejects(call({Op:'set',Value:before,Expected:before}))
  await new Lease(root,driver).restore()
  assert.deepEqual(await call({Op:'read'}),before)
  console.log('WinINet compare, set, notify and journal replay passed')
 }finally{
  await lease.restore()
  assert.deepEqual(await call({Op:'read'}),before)
  fs.rmSync(root,{recursive:true,force:true})
 }
}
main().catch(e=>{console.error('Native check failed',e.name,e.stack.split('\n').filter(s=>s.includes('win-test.cjs')).map(s=>s.split(':').slice(-2)));process.exitCode=1})
