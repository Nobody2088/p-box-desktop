'use strict'
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {spawn,execFileSync}=require('node:child_process')
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('Only on a disposable hosted Windows runner')
const [op,first,second]=process.argv.slice(2)
const d=first||fs.mkdtempSync(path.join(os.tmpdir(),'中文 P-BOX 测试 '))
if(first)for(const place of [first,second].filter(Boolean))assert(path.resolve(place).startsWith(path.resolve(os.tmpdir())+path.sep))
const exe=path.join(d,'P-BOX.exe')
const app=path.join(d,'resources','app'),profile=fs.mkdtempSync(path.join(os.tmpdir(),'用户 数据 '))
if(op!=='verify'){
fs.cpSync(path.dirname(require('electron')),d,{recursive:true})
fs.rmSync(path.join(d,'resources','default_app.asar'),{force:true})
fs.mkdirSync(app,{recursive:true})
for(const file of ['package.json','dist','electron'])fs.cpSync(file,path.join(app,file),{recursive:true})
fs.renameSync(path.join(d,'electron.exe'),exe)
if(op==='prepare'){
 fs.cpSync(d,second,{recursive:true})
 fs.writeFileSync(path.join(d,'old'),'1')
 fs.writeFileSync(path.join(second,'new'),'1')
 process.exit(0)
}
}
const elevated=/S-1-16-(12288|16384)\b/.test(execFileSync('whoami',['/groups','/fo','csv','/nh'],{encoding:'utf8'}))
console.log('Token high integrity:',elevated)
const helper=path.join(profile,'replace.exe')
fs.copyFileSync('electron/replace-win32-x64.bin',helper)
const test=require('node:child_process').spawnSync(helper,[])
assert.equal(test.status,elevated?7:2)
console.log('Helper privilege and parameter boundary passed')
const start=()=>spawn(exe,['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],{cwd:d,env:{...process.env,PBOX_USER_DATA_DIR:profile,PBOX_STATIC_PORT:'43281'},stdio:'ignore'})
async function boot(){
 const child=start()
 try{
  const log=path.join(profile,'logs/main.log')
  for(let i=0;i<150;i++){
   assert.equal(child.exitCode,null)
   if(fs.existsSync(log)&&fs.readFileSync(log,'utf8').includes('desktop ready'))break
   await new Promise(r=>setTimeout(r,200))
  }
  assert.match(fs.readFileSync(log,'utf8'),/desktop ready/)
  assert.match(fs.readFileSync(log,'utf8'),/packaged=true/)
  const r=await fetch('http://127.0.0.1:43281/')
  assert.match(await r.text(),/id="root"/)
  const second=start()
  await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('lock timeout')),10000);second.on('exit',()=>{clearTimeout(t);resolve()})})
  assert.equal(child.exitCode,null)
  console.log('Desktop startup, renderer and single instance passed')
 }finally{if(child.exitCode===null)child.kill()}
}
boot().catch(e=>{console.error(e.name,e.stack.split('\n').filter(s=>s.includes('win-boot.cjs')));process.exitCode=1})
