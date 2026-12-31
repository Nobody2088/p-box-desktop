'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { runInNewContext } = require('node:vm')
const { transformSync } = require('esbuild')
const { renderToStaticMarkup } = require('react-dom/server')
const code = transformSync(readFileSync(join(__dirname, '../src/components/NodeAddress.tsx'), 'utf8'),
  { loader:'tsx', format:'cjs', jsx:'automatic' }).code

// Render both consumers using the same API fixture; never touch a desktop profile.
async function render(current, response, lang='zh') {
  const node = { id:'test', name:'fixture', server:'fixture.invalid', enabled:true }
  const state = { currentNode:node, status:{mode:'rule'}, isConnected:true, nodes:[node] }
  let callback, index=0
  const slots=[]
  const imports = {
    react:{ useEffect(fn){ callback=fn }, useState(value){
      const i=index++
      if (!(i in slots)) slots[i]=value
      return [slots[i],v=>{slots[i]=v}]
    } },
    'react/jsx-runtime':require('react/jsx-runtime'), '../art':{Icon:()=>null}, './Modal':{Modal:p=>p.children},
    '../lib/usePbox':{usePbox:()=>state}, '../i18n':{useI18n:()=>({lang})},
    '../lib/api':{api:{nodeAddress:async(id,home)=>{
      assert.equal(id,node.id);assert.equal(home,current)
      if(response.status)throw response
      return response
    }}},
  }
  const module={exports:{}}
  runInNewContext(code,{module,require:name=>imports[name],AbortController,clearTimeout,window:{setTimeout:fn=>fn()}})
  const view=()=>current?module.exports.HomeAddress():module.exports.NodeAddressModal({id:node.id})
  view()
  const cleanup=callback()
  await new Promise(resolve=>setImmediate(resolve))
  index=0
  const html=renderToStaticMarkup(view())
  cleanup()
  return html
}

for(const current of [true,false])test(`${current?'home':'node modal'} presents measured exits and distinct safe failures`,async()=>{
  const result={entryIps:['127.0.0.1'],exit:'8.8.4.4',hops:0}
  assert.match(await render(current,result),/8\.8\.4\.4/)
  assert.match(await render(current,{...result,exit:null,error:'failed',reason:'provider'}),/查询服务不可用/)
  assert.match(await render(current,{...result,exit:null,error:'failed',reason:'config'}),/配置无效/)
  assert.match(await render(current,{status:429}),/检测繁忙/)
  assert.match(await render(current,{...result,exit:null,error:'failed',reason:'rate'}),/查询服务限流/)
  assert.match(await render(current,{...result,exit:null,error:'failed',reason:'path_tls'}),/节点 TLS 握手超时/)
  assert.match(await render(current,{status:408}),/检测超时/)
  assert.match(await render(current,{status:409},'en'),/Node changed/)
})
