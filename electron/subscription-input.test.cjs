'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const {validated,negotiate,agents} = require('./subscription-input.cjs');
const {parseShareLink,normalizeNode,parseSubscriptionBody} = require('./config/nodes.cjs');
const {StandaloneEngine} = require('./engine.cjs');
const bin = path.resolve(__dirname,'../resources/cores',process.platform+'-'+process.arch,process.platform==='win32'?'sing-box.exe':'sing-box');
const b64 = s=>Buffer.from(s).toString('base64url');
const uuid = '12345678-1234-1234-1234-123456789abc';
const hostKey = 'ssh-ed25519 '+Buffer.concat([Buffer.from('0000000b7373682d6564323535313900000020','hex'),Buffer.alloc(32,7)]).toString('base64');
const links = [
  'ssr://'+b64('test.invalid:443:origin:aes-256-cfb:plain:'+b64('demo')+'/?remarks='+b64('SSR')),
  'hysteria://test.invalid:443?auth=demo&upmbps=10&downmbps=20&peer=test.invalid',
  'ssh://user:pass@test.invalid:22?host_key='+encodeURIComponent(hostKey),
  'shadowtls://demo@test.invalid:443?version=3&sni=test.invalid',
  'http://user:pass@test.invalid:80',
  'https://user:pass@test.invalid:443',
  'http2://'+b64('user:pass@test.invalid:8443'),
  'juicity://'+uuid+':demo@test.invalid:443?sni=test.invalid',
  'mierus://user:pass@test.invalid:443?transport=TCP&profile=Demo',
  'qv://Demo?host=test.invalid&port=443&uuid='+uuid+'&transport=tcp_tls&pq=1',
  'starpass://'+uuid+'@test.invalid:443?security=tls&type=tcp',
];
test('extended URI formats survive normalization and bundled core check', {skip:!fs.existsSync(bin)}, async()=>{
  for(const link of links) {
    const node = parseShareLink(link);
    const c = normalizeNode(node);
    assert.deepEqual(c.config,node.config);
    const parsed = await validated(link,bin);
    assert.equal(parsed.nodes.length,1,node.type+' '+parsed.errors);
  }
  assert.equal((await validated(links.join('\n'),bin)).nodes.length,links.length);
});
test('isolates malformed, unsupported and unsafe entries, preserves good rows',{skip:!fs.existsSync(bin)},async()=>{
  const bad = [
    'https://user:password@demo.invalid:443?format=singbox',
    'https://user:password@demo.invalid:443/path',
    'https://demo.invalid:443',
    'ssh://user:pass@demo.invalid',
    'ssh://user:pass@demo.invalid?host_key=invalid',
    'juicity://'+uuid+':demo@test.invalid:443?pinned_certchain_sha256=invalid',
    'qv://v2/private',
    'naive+https://user:pass@demo.invalid:443',
    'wireguard://demo.invalid',
    'mieru://a:b@test.invalid?private_key_path=path',
  ];
  const parsed = await validated([...bad, ...links].join('\n'),bin);
  assert.equal(parsed.nodes.length,links.length,parsed.errors.join(','));
  assert.equal(parsed.skipped,bad.length);
  assert.ok(parsed.errors.includes('Core rejected ssh'));
});

const url = 'https://test.invalid/sub/%2f?format=v2ray&sign=a%2Bb%3D&x=1&x=2';
const vless = 'vless://'+uuid+'@test.invalid:443?security=tls&sni=test.invalid#Alpha';
const trojan = 'trojan://demo@test.invalid:443?sni=test.invalid#Beta';
function fixture(t) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(),'pbox-input-'));
  const e = new StandaloneEngine({userDataDir});
  e.singboxRulesDir = e.bundledRulesDir;
  fs.mkdirSync(e.configDir,{recursive:true});
  t.after(async()=>{
    e.subscriptionScheduler.stop();
    await e.health.stop();
    fs.rmSync(userDataDir,{recursive:true,force:true});
  });
  return e;
}
function provider(t, callback) {
  const calls = [];
  t.mock.method(globalThis,'fetch',async (target,opts)=>{
    assert.equal(target,url);
    assert.equal(opts.credentials,'omit');
    assert.deepEqual(Object.keys(opts.headers).sort(),['Accept','User-Agent']);
    const agent = opts.headers['User-Agent'];
    calls.push(agent);
    const reply = callback(agent);
    return reply instanceof Response ? reply : new Response(reply);
  });
  return calls;
}
test('same signed URL, complementary formats, refresh preserves selected node, identity and measurements',{skip:!fs.existsSync(bin)},async t=>{
  const e = fixture(t);
  const yaml = 'proxies:\n - {type: trojan, name: Beta, server: test.invalid, port: 443, password: demo, sni: test.invalid}';
  let phase = 0;
  const calls = provider(t,agent=>{
    if (phase===0) return agent===agents[0]?b64(vless):yaml;
    if (phase===1) return agent===agents[0]?vless:trojan;
    if (phase===2) return JSON.stringify({outbounds:[
      {type:'selector',tag:'IGNORE'},
      ...[vless,trojan].map(s=>({...parseShareLink(s).config,tag:'new-name'})),
    ]});
    if (phase===3) return vless+'\nssh://demo:pass@bad.invalid';
    return '<html>denied</html>';
  });
  const result = await e.addSubscription({url,name:'sample'});
  assert.equal(result.added,2);
  assert.deepEqual(calls,agents.slice(0,2));
  const id = result.subscription.id;
  const ids = e.state.nodes.map(n=>n.id);
  assert.deepEqual(e.state.nodes.map(n=>n.type),['vless','trojan']);
  await e.selectNode('Beta');
  const measurement = {delay:67,at:Date.now(),speed:{mbps:41,testedAt:new Date().toISOString(),bytes:1000,durationMs:50}};
  e.state.nodes[1].measurement = measurement;
  await e._saveState(true);
  await e._loadState();
  assert.deepEqual(e.state.subscriptions[0].supplementalAgents,[agents[1]]);
  phase++;
  calls.length = 0;
  await e.refreshSubscription(id);
  assert.deepEqual(calls,agents.slice(0,2));
  phase++;
  calls.length = 0;
  await e.refreshSubscription(id);
  assert.deepEqual(calls,[agents[0]]);
  assert.equal(e.state.subscriptions[0].url,url);
  assert.deepEqual(e.state.nodes.map(n=>n.id),ids);
  assert.equal(e._selectedNode().name,'Beta');
  assert.deepEqual(e._selectedNode().measurement,measurement);
  phase++;
  const partial = await e.refreshSubscription(id);
  assert.ok(partial.errors.some(s=>s.includes('保留')));
  assert.equal(e._selectedNode().id,ids[1]);
  phase++;
  await assert.rejects(e.refreshSubscription(id),/网页/);
  assert.equal(e._selectedNode().id,ids[1]);
  assert.equal(e.state.nodes.length,2);
});
test('one response per protocol, no union of rotated credentials, remember preferred UA',{skip:!fs.existsSync(bin)},async t=>{
  const calls = provider(t,agent=>agent===agents[0]?trojan:[trojan.replace('demo','rotated'),vless].join('\n'));
  const best = await negotiate(url,bin);
  assert.equal(best.agent,agents[1]);
  assert.equal(best.parsed.nodes.length,2);
  assert.equal(best.parsed.nodes[0].config.password,'rotated');
  calls.length=0;
  await negotiate(url,bin,best.parsed.nodes,best.agent);
  assert.deepEqual(calls,[agents[1]]);
});
test('no retries for HTTP errors or control-only profiles and no local file access via SS plugin',async t=>{
  let status;
  const calls = provider(t,()=>new Response('{"outbounds":[{"type":"direct"}]}',{status}));
  for(status of [401,403,429,200]) {
    calls.length = 0;
    await assert.rejects(negotiate(url,bin));
    assert.equal(calls.length,1);
  }
  assert.equal(parseSubscriptionBody('ss://'+b64('aes-128-gcm:example')+'@test.invalid:443?plugin=v2ray-plugin%3Bcert%3Dprivate').nodes.length,0);
});

test('auto profile: VLESS explicit no framing, Mieru query binding and capability flag', {skip:!fs.existsSync(bin)},async t=>{
  const {shareNode} = require('./config/node-share.cjs');
  const {runtimeOutbound}=require('./config/nodes.cjs');
  const key = Buffer.alloc(32,7).toString('base64url');
  const visions = Array.from({length:3},(_,i)=>
    'vless://'+uuid+'@v'+i+'.invalid:8443?flow=xtls-rprx-vision&fp=chrome&packetEncoding=none&pbk='+key+
    '&security=reality&sni=test.invalid&type=tcp'+(i?'&sid=0000000000000001':'')+'#V'+i);
  const mierus = Array.from({length:5},(_,i)=>
    'mierus://alice:demo%2Bpass@m'+i+'.invalid?port='+(23001+i)+'&protocol=TCP&profile=M'+i);
  const clash = JSON.stringify({proxies:[
    ...visions.map((_,i)=>({type:'vless',uuid,server:'v'+i+'.invalid',port:8443,name:'V'+i,network:'tcp',
      tls:true,servername:'test.invalid','skip-cert-verify':false,'client-fingerprint':'chrome',flow:'xtls-rprx-vision',
      'reality-opts':{'public-key':key,'short-id':i?'0000000000000001':'','support-x25519mlkem768':true}})),
    ...mierus.map((_,i)=>({type:'mieru',server:'m'+i+'.invalid',port:23001+i,name:'M'+i,
      username:'alice',password:'demo+pass',transport:'TCP'})),
  ]});
  const text=b64([...visions,...mierus].join('\n'));
  const {nodes}=await validated(text,bin);
  const yaml=await validated(clash,bin);
  assert.equal(nodes.length,8);
  assert.equal(yaml.nodes.length,8);
  for (const [i,n] of nodes.entries()) {
    const c=runtimeOutbound(normalizeNode(n));
    if (i<3) {
      assert.equal(c.packet_encoding,'');
      assert.equal(yaml.nodes[i].config.tls.reality.public_key,key);
      assert.equal(yaml.nodes[i].config.tls.insecure,false);
      assert.equal(yaml.nodes[i].config.tls.reality['support-x25519mlkem768'],undefined);
    } else assert.deepEqual(c,yaml.nodes[i].config);
    const exported=shareNode({...normalizeNode(n),shareUrl:undefined});
    assert.ok(exported);
    assert.deepEqual(normalizeNode(parseShareLink(exported)).config,c);
  }
  const e=fixture(t);
  provider(t,()=>text);
  const {subscription}=await e.addSubscription({name:'demo',url});
  await e.selectNode('M0');
  const id=e._selectedNode().id;
  const selected=e._selectedNode();
  selected.config.server_port=selected.serverPort=443;
  await e._saveState(true);
  await e._loadState();
  assert.equal(e._selectedNode().serverPort,23001);
  await e.refreshSubscription(subscription.id);
  assert.equal(e._selectedNode().id,id);
  assert.equal(e.state.nodes.length,8);
  assert.equal(e.state.nodes[0].config.packet_encoding,'');
  assert.equal(e._selectedNode().config.server_port,23001);
  const edited={...selected,localOverride:{},config:{...selected.config,server_port:443},serverPort:443};
  e._normalizeState({nodes:[edited]});
  assert.equal(e.state.nodes[0].config.server_port,443);
});

test('Mieru does not silently choose another port for unsupported or conflicting bindings',()=>{
  for (const rest of ['?port=0','?port=65536','?port=12-14','?port=80&port=81',':443?port=8443','?protocol=UDP&transport=TCP'])
    assert.throws(()=>parseShareLink('mierus://a:p@test.invalid'+rest));
});
