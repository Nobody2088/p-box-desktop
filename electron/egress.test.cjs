'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),net=require('node:net'),http=require('node:http')
const {StandaloneEngine}=require('./engine.cjs')
const policy=require('./config/egress.cjs')
const {buildSingboxConfig}=require('./config/generate.cjs')
const base=path.resolve(__dirname,'..'),loop='127.0.0.1'
const fixture=(name,port)=>({name,id:name,type:'socks',server:loop,serverPort:port,enabled:true,
 config:{type:'socks',version:'5',server:loop,server_port:port}})
const options={enabled:true,primary:'A',backups:['B'],frontEnabled:true,fronts:['F1','F2'],
 follow:true,timeout:1,failures:1,recovery:2,active:true,url:'http://127.0.0.1:45100/health',interval:1}
const example=()=>({egress:options,nodes:['A','B','F1','F2','Z'].map((n,i)=>fixture(n,44000+i)),settings:{mode:'global'}})
test('validates policy, preserves direct originals and independent per-group chains',()=>{
 const state=example()
 const invalid=[{failures:0},{timeout:0},{recovery:0},{url:'file:///no'},{fronts:['B']},{fronts:['F1','F1']},{backups:[]},{fronts:['missing']}]
 for(const patch of invalid)assert.throws(()=>policy.validate({...state,egress:{...options,...patch}}))
 state.nodes[0].config.detour='F2'
 assert.throws(()=>policy.validate(state))
 delete state.nodes[0].config.detour
 state.egress={...options,enabled:false,groups:[{id:'abc',fronts:['@main','F2']}]}
 const groups=[{id:'abc',category:'proxy',outbounds:['Z'],rules:[],srs:[],enabled:true}]
 assert.throws(()=>policy.validate(state,groups))
 state.egress.groups[0].fronts=['@main']
 const config=buildSingboxConfig({state,mode:'rule',groups})
 const get=name=>config.outbounds.find(n=>n.tag===name)
 assert.equal(get('A').detour,undefined)
 assert.equal(get('proxy-main').type,'selector')
 assert.equal(get(get('proxy-main').outbounds[0]).detour.startsWith('pb-hop-'),true)
 assert.equal(config.outbounds.some(n=>n.detour==='proxy-main'),true)
 assert.throws(()=>buildSingboxConfig({state,mode:'rule',groups:[{...groups[0],outbounds:[]}]}))
})
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function waitFor(fn,ms=14000){
 const limit=Date.now()+ms
 while(Date.now()<limit){if(await fn())return;await sleep(200)}
 throw Error('condition timeout')
}
test('isolated bundled sing-box selector, ordered chain, recovery, rollback and load balance',{timeout:260000},async t=>{
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'pbox-route-'))
 let engine
 const servers=[],open=new Set(),ports={},down=new Set(),events=[]
 t.after(async()=>{
  if(engine)await engine.shutdown()
  for(const s of open)s.destroy()
  for(const s of servers)s.close()
  fs.rmSync(profile,{recursive:true,force:true})
 })
 const keep=s=>{open.add(s);s.on('close',()=>open.delete(s));s.on('error',()=>s.destroy());return s}
 async function listen(handler){
  const s=net.createServer(handler)
  await new Promise((r,j)=>s.once('error',j).listen(0,loop,r));servers.push(s);return s.address().port
 }
 for(const name of ['F1','F2','A','B']){
  ports[name]=await listen(sock=>{
   keep(sock)
   if(down.has(name)){events.push(name+'!');sock.destroy();return}
   let b=Buffer.alloc(0),hello=true
   function read(chunk){
    b=Buffer.concat([b,chunk])
    if(hello){
     if(b.length<2||b.length<b[1]+2)return
     b=b.subarray(b[1]+2);hello=false;sock.write(Buffer.from([5,0]))
    }
    if(b.length<5)return
    const end=b[3]===1?8:b[3]===3?5+b[4]:20
    if(b.length<end+2)return
    const port=b.readUInt16BE(end),host=b[3]===1?[...b.subarray(4,8)].join('.'):b.subarray(5,end).toString()
    sock.off('data',read)
    const ok=Buffer.from([5,0,0,1,127,0,0,1,1,0])
    if(name.startsWith('F')){
      // Fixture connectors can reach only the other fixture ports.
      if(host!==loop||!Object.values(ports).includes(port)){sock.destroy();return}
      events.push(name+'>'+Object.keys(ports).find(k=>ports[k]===port))
      const next=keep(net.connect(port,loop,()=>{
       sock.write(ok);next.pipe(sock);sock.pipe(next)
      }))
      next.on('close',()=>sock.destroy());sock.on('close',()=>next.destroy())
    }else{
      events.push(name+':'+port)
      sock.write(ok)
      sock.once('data',()=>sock.end('HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 1\r\n\r\n'+name))
    }
   }
   sock.on('data',read)
  })
 }
 const mixedPort=await listen(s=>s.destroy())
 await new Promise(r=>servers.pop().close(r))
 const dir=path.join(profile,'desktop-data')
 fs.mkdirSync(dir,{recursive:true})
 const initial={version:1,nodes:Object.entries(ports).map(([k,v])=>fixture(k,v)),settings:{mixedPort,mode:'global',tun:false,selectedNode:'A'},dns:{enabled:false},systemProxy:{enabled:false}}
 fs.writeFileSync(path.join(dir,'state.json'),JSON.stringify(initial))
 const setup=async()=>{
  engine=new StandaloneEngine({appRoot:base,resourcesDir:path.join(base,'resources'),userDataDir:profile,version:'fixture',isDev:true})
  await engine._loadState()
  engine._applySystemProxy=()=>{throw Error('forbidden in fixture')}
  await engine.startCore()
 }
 function request(){
  return new Promise((resolve,reject)=>{
   const req=http.get({host:loop,port:mixedPort,path:'http://203.0.113.9:45101/check',headers:{Host:'203.0.113.9:45101'},agent:false,timeout:3000},r=>{
    let result='';r.on('data',b=>result+=b);r.on('end',()=>resolve(result))
   })
   req.on('error',reject);req.on('timeout',()=>req.destroy(new Error('timeout')))
  })
 }
 await setup()
 const view=async()=>{const p=(await engine.getProxies()).proxies;return [p.proxy.now,p['proxy-main']?.now]}
 await engine.saveEgress(options)
 const cache=()=>JSON.parse(fs.readFileSync(engine.configPath,'utf8')).experimental.cache_file
 const originalID=cache().cache_id
 assert.ok(originalID&&cache().enabled)
 console.log('start',await view())
 events.length=0;assert.equal(await request(),'A')
 console.log('chain',events)
 assert.deepEqual(events.slice(-3),['F1>F2','F2>A','A:45101'])
 down.add('A')
 await waitFor(async()=> (await view())[1]==='B')
 assert.equal(await request(),'B');console.log('fallback',await view(),events.slice(-6))
 down.clear()
 const started=Date.now();await waitFor(async()=> (await view())[1]==='A',204000);console.log('real cooldown ms',Date.now()-started)
 assert.equal(await request(),'A');console.log('returned',await view())
 down.add('F1');events.length=0
 assert.notEqual(await request().catch(()=>''),'A')
 assert(events.every(v=>v==='F1!')&&events.length>0)
 console.log('front down',events)
 down.clear()
 await engine.selectNode('B')
 assert.equal(await request(),'B');assert.equal(engine.state.egress.follow,false)
 await engine.shutdown();await setup()
 assert.equal((await view())[0],'B');assert.equal(await request(),'B')
 await engine._selectNodeLow('',true)
 await engine.shutdown();await setup()
 assert.equal((await view())[0],'proxy-main');assert.equal(await request(),'A')
 assert.notEqual(cache().cache_id,originalID)
 const sameID=cache().cache_id
 await engine.shutdown();await setup()
 assert.equal(cache().cache_id,sameID)
 assert.equal((await view())[0],'proxy-main');assert.equal(await request(),'A')
 console.log('selector namespaces isolated, stable after repeat restart')
 const pid=engine.child.pid
 await assert.rejects(engine.saveEgress({...options,fronts:['A']}))
 await assert.rejects(engine.deleteNode('F1'))
 await assert.rejects(engine.updateNode('B',{enabled:false}))
 assert.equal(engine.child.pid,pid)
 const validate=engine._validateConfig.bind(engine)
 engine._validateConfig=async()=>{throw Error('simulation')}
 await assert.rejects(engine.saveEgress({...options,recovery:4}))
 engine._validateConfig=validate
 assert.equal(engine.child.pid,pid);assert.equal(await request(),'A')
 const start=engine._startCoreLow.bind(engine)
 let armed=true
 engine._startCoreLow=async()=>{if(armed){armed=false;throw Error('startup rejected')}return start()}
 await assert.rejects(engine.saveEgress({...options,recovery:4}),/startup rejected/)
 assert.equal(engine.state.egress.recovery,2);assert.equal(await request(),'A')
 console.log('rollback to previous online core passed')
 await engine.saveEgress({...options,enabled:false,active:false,fronts:['F1']})
 events.length=0;assert.equal(await request(),'A');assert.deepEqual(events,['F1>A','A:45101'])
 console.log('standalone front',events)
 await engine.saveEgress({...options,strategy:'round-robin',active:false})
 const sequence=[]
 for(let i=0;i<6;i++)sequence.push(await request())
 console.log('LB',sequence,await view())
 assert.equal(new Set(sequence).size,2)
 const member=engine.state.nodes.find(n=>n.id==='B')
 member.subscriptionId='test';member.source='subscription'
 engine.state.subscriptions.push({id:'test',name:'test',url:'http://127.0.0.1/example'})
 const refresh=async list=>{engine._fetchSubscription=async()=>({list,skipped:0});await engine.refreshSubscription('test')}
 await assert.rejects(refresh([]))
 await assert.rejects(refresh([fixture('B',ports.A)]))
 await refresh([fixture('B',ports.B)])
 assert.equal(engine.state.nodes.find(n=>n.name==='B').id,'B')
 console.log('subscription missing and same-name endpoint change rejected, ID stable on refresh')
 await engine.updateNode('B',{name:'B2'})
 assert.equal(engine.state.egress.backups[0],'B')
})
