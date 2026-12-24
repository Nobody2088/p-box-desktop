'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseSubscriptionBody: parse, normalizeNode } = require('../nodes.cjs');
const { execFileSync } = require('node:child_process');
const { existsSync } = require('node:fs');
const { resolve } = require('node:path');
const uuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const base = {server:'proxy.example.org',port:443};
const password = 'test-pass';
const encode = value => Buffer.from(value).toString('base64url');
const proxies = rows => JSON.stringify({proxies:rows.map(x => ({...base,...x}))});

test('Clash YAML + Base64: credentials, transport, display name, no inherited profile controls', () => {
  const yaml = `mixed-port: 9222
external-controller: forbidden
proxies:
  - name: 🇦🇪 Dubai
    type: vless
    server: proxy.example.org
    port: 443
    uuid: ${uuid}
    tls: true
    servername: cdn.example.org
    client-fingerprint: chrome
    reality-opts: {public-key: fixture, short-id: 00000012}
    network: grpc
    grpc-opts: {grpc-service-name: talk}
    script: forbidden
  - {type: trojan, name: ws, server: '2001:db8::1', port: 443, password: 00123, network: ws, ws-opts: {path: /test?ed=256, headers: {Host: cdn.example.org}}, skip-cert-verify: false}
proxy-providers:
  remote: {type: http, url: 'https://forbidden.invalid/'}
rules: [MATCH,forbidden]`;
  for (const body of [yaml,encode(yaml),encode(encode(yaml)),encode(yaml).match(/.{1,60}/g).join('\n')]) {
    const result = parse(body);
    assert.deepEqual(result.errors, []);
    assert.equal(result.nodes.length, 2);
    assert.equal(result.nodes[0].name, '🇦🇪 Dubai');
    assert.equal(result.nodes[0].config.tls.reality.short_id, '00000012');
    assert.deepEqual(result.nodes[0].config.transport, {type:'grpc',service_name:'talk'});
    assert.equal(result.nodes[1].config.password, '00123');
    assert.equal(result.nodes[1].config.transport.max_early_data, 256);
    assert.equal(result.nodes[1].config.tls.insecure, false);
    assert.doesNotMatch(JSON.stringify(result), /forbidden/);
  }
});

test('Untrusted profile failures never expose raw data or fall back to scanning embedded links', () => {
  for (const body of [
    'proxies: [\n  trojan://secret@proxy.example.org:443\n',
    'proxies: &a [*a]',
    'proxies: !!js/function secret',
    'proxy-providers: {secret: {url: https://example.org}}',
    '<html>\ntrojan://secret@proxy.example.org:443\n</html>',
    encode('<!doctype html>\ntrojan://secret@proxy.example.org:443'),
    '{"outbounds":[\ntrojan://secret@proxy.example.org:443',
  ]) {
    const result = parse(body);
    assert.equal(result.nodes.length, 0);
    assert.ok(result.errors.length);
    assert.doesNotMatch(JSON.stringify(result.errors), /secret/);
  }
});

test('Unsafe or unsupported Clash nodes skipped individually, duplicate count preserved', () => {
  const good = {type:'trojan', password};
  const bad = [{type:'wireguard'}, {type:'naive'}, {type:'unknown'}, {type:'ssh',username:'u',password},
    {...good, 'skip-cert-verify':'maybe'}, {...good, 'skip-cert-verify':true}, {...good, fingerprint:'secret'}, {...good, network:'kcp'},
    {...good, plugin:'secret'}, {...good, 'ca-str':'secret'}, {...good,'ech-opts':{enable:true}},
    {...good, network:'xhttp','xhttp-opts':{extra:{downloadSettings:{script:'secret'}}}}];
  const result = parse(proxies([good,...bad,good]));
  assert.equal(result.nodes.length, 1);
  assert.equal(result.duplicates, 1);
  assert.equal(result.skipped, bad.length+1);
  assert.equal(result.errors.length, bad.length);
  assert.match(result.errors.join(' '), /WireGuard.*Naive.*Clash protocol.*SSH host_key/);
  assert.doesNotMatch(JSON.stringify(result), /secret/);
});

test('sing-box JSON and serialized config filters recurse before normalization', () => {
  const node = {type:'trojan',server:base.server,server_port:443,password};
  const result = parse(JSON.stringify({outbounds:[
    {type:'selector'}, {...node,script:'secret',detour:'secret',bind_interface:'secret'},
    {...node,config:JSON.stringify({outbound:{...node,tls:{client_key_path:'secret'}}})},
    {...node,protect_path:'secret'}, {...node,tls:{ech:{config_path:'secret'}}},
    {...node, type:'ssh',private_key_path:'secret'}, {...node, type:'juicity',pinned_certchain_sha256:'secret'},
    {...node, type:'unknown'}, {...node, type:'naive'}, {type:'snell',server:base.server,server_port:443,version:3,psk:'secret'},
  ],endpoints:[{type:'wireguard'}]}));
  assert.equal(result.nodes.length, 1);
  assert.equal(result.skipped, 10);
  assert.doesNotMatch(JSON.stringify(result),/secret/);
  assert.match(result.errors.join(' '), /file-backed credentials.*pinSHA256.*JSON protocol.*Naive.*Snell.*WireGuard/);
});

const fixtures = [
  {type:'ss',cipher:'aes-128-gcm',password},
  {type:'ssr',cipher:'aes-128-cfb',password,protocol:'origin',obfs:'plain'},
  {type:'vless',uuid,network:'xhttp','xhttp-opts':{path:'/x',mode:'auto',extra:{xPaddingBytes:'20-50'}}},
  {type:'vmess',uuid,alterId:0,cipher:'auto',network:'h2',tls:true,'h2-opts':{host:['example.org'],path:'/h'}},
  {type:'trojan',password}, {type:'socks5',username:'test',password}, {type:'http',tls:true,username:'test',password},
  {type:'hy2',password,obfs:'salamander','obfs-password':'test'},
  {type:'hysteria','auth-str':password,up:'12 Mbps',down:50}, {type:'tuic',uuid,password},
  {type:'anytls',password,'idle-session-timeout':60}, {type:'snell',version:4,psk:password},
  {type:'shadowtls',version:3,password}, {type:'juicity',uuid,password},
  {type:'mieru',username:'user',password,transport:'TCP'}, {type:'starpass',uuid,tls:true},
  {type:'quantumveil',uuid,tls:true,transport:'tcp_tls'},
  {type:'ssh',username:'user',password,'host-key':['ssh-ed25519 '+Buffer.concat([Buffer.from('AAAAC3NzaC1lZDI1NTE5AAAAIA==','base64'),Buffer.alloc(32)]).toString('base64')]},
];
test('Clash JSON maps supported protocols and survives normalization and sing-box re-import', () => {
  const result = parse(proxies(fixtures));
  assert.deepEqual(result.errors, []);
  assert.equal(result.nodes.length,fixtures.length);
  const configs = result.nodes.map(n=>normalizeNode(n).config);
  assert.equal(configs[1].protocol, 'origin');
  assert.equal(configs[2].transport.extra.xPaddingBytes, '20-50');
  assert.equal(configs[8].auth_str, password);
  assert.equal(configs[14].transport, 'TCP');
  assert.equal(configs[16].transport, 'tcp_tls');
  const imported = parse(encode(JSON.stringify({outbounds:configs})));
  assert.deepEqual(imported.errors, []);
  assert.deepEqual(imported.nodes.map(n=>n.config),configs);
});

const bin = process.env.PBOX_TEST_CORE || resolve(__dirname,'../../../../p-box-core/out',
  process.platform + '-' + process.arch, process.platform === 'win32' ? 'p-box-core.exe' : 'p-box-core');
test('available local core accepts fixtures without opening listeners', {skip: !existsSync(bin)}, () => {
  const outbounds = parse(proxies(fixtures)).nodes.map((n,i)=>({...normalizeNode(n).config,tag:'test-'+i}));
  execFileSync(bin,['check','-c','stdin'],{input:JSON.stringify({outbounds}),timeout:8000,env:{PATH:'/usr/bin:/bin'},stdio:'pipe'});
});

test('Only explicitly supported SIP003 modes survive parsing, without local certificate files', () => {
  const ss = {type:'ss',cipher:'aes-128-gcm',password};
  const result = parse(proxies([
    {...ss,plugin:'obfs','plugin-opts':{mode:'tls',host:'example.org'}},
    {...ss,plugin:'v2ray-plugin','plugin-opts':{mode:'websocket',tls:true,host:'example.org',path:'/x?ed=256'}},
    {...ss,plugin:'gost','plugin-opts':{mode:'wss',host:'example.org',path:'/ws'}},
    {...ss,plugin:'shadow-tls','plugin-opts':{version:3,host:'example.org',password:'fixture'}},
    {...ss,plugin:'v2ray-plugin','plugin-opts':{cert:'/secret'}},
    {...ss,plugin:'v2ray-plugin','plugin-opts':{host:'example.org;cert=/secret'}},
  ]));
  assert.equal(result.nodes.length,4);
  assert.equal(result.skipped,2);
  assert.equal(result.nodes[0].config.plugin_opts,'obfs=tls;obfs-host=example.org');
  assert.equal(result.nodes[1].config.plugin_opts,'mode=websocket;host=example.org;path=/x?ed=256;tls');
  for (const plugin_opts of ['tls;cert=/secret','tls;c\\ert=/secret','host=ok;script=secret']) {
    const bad = parse(JSON.stringify({...result.nodes[1].config,plugin_opts}));
    assert.equal(bad.nodes.length,0);
    assert.doesNotMatch(JSON.stringify(bad),/secret/);
  }
});

test('Ambiguous verification and unsupported transports never turn into plain connections', () => {
  const vless = {type:'vless',server:base.server,server_port:443,uuid};
  const result = parse(JSON.stringify([
    {...vless,tls:{enabled:true,reality:{enabled:true}}},
    {...vless,tls:'reality'},
    {...vless,tls:true,insecure:'typo'},
    {...vless,transport:'unknown'},
  ]));
  assert.equal(result.nodes.length,0);
  assert.equal(result.skipped,4);
  assert.equal(parse(proxies([{type:'vless',uuid,tls:true,'reality-opts':{'public-key':'fixture','unrecognized-pin':'unknown'}}])).nodes.length,0);
});
