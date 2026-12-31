'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { existsSync, mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { parseShareLink, parseSubscriptionBody, normalizeNode, runtimeOutbound } = require('../nodes.cjs');
const { buildSingboxConfig } = require('../generate.cjs');
const { DEFAULT_SETTINGS } = require('../presets.cjs');
const { config: probeConfig } = require('../../node-probe.cjs');

// v2rayN 8.0.6 SingboxOutboundService.FillOutbound / FillEndpoint. Local fixtures only.
const uuid = '11111111-1111-4111-8111-111111111111';
const password = 'fixture-only';
const base = { server: '127.0.0.1', server_port: 45123 };
const tls = { enabled: true, server_name: 'sni.example.org' };
const multiplex = { enabled: true, protocol: 'smux', max_connections: 4, padding: true };
const fixtures = [
  { type: 'vmess', uuid, security: 'auto', alter_id: 0, multiplex, tls,
    transport: { type: 'ws', path: '/ws?ed=512&token=1', headers: { Host: 'host.example.org' } } },
  { type: 'shadowsocks', method: 'aes-128-gcm', password, udp_over_tcp: true },
  { type: 'socks', version: '5', username: 'demo', password },
  { type: 'http', username: 'demo', password, tls },
  { type: 'vless', uuid, flow: 'xtls-rprx-vision-udp443', tls, packet_encoding: 'none' },
  { type: 'trojan', password, tls, transport: { type: 'grpc', service_name: 'demo' } },
  { type: 'hysteria2', password, tls, server_port: undefined, server_ports: ['45123-45125', '45128'] },
  { type: 'tuic', uuid, password, tls, congestion_control: 'bbr' },
  { type: 'anytls', password, tls },
  { type: 'mieru', username: 'demo', password, transport: 'TCP' },
  { type: 'mieru', username: 'demo', password, transport: 'UDP' },
];
const bin = process.env.PBOX_TEST_CORE || resolve(__dirname, '../../../../p-box-core/out',
  process.platform + '-' + process.arch, process.platform === 'win32' ? 'p-box-core.exe' : 'p-box-core');

function generate(t) {
  const outbounds = fixtures.map((f,i) => ({ ...base, ...f, tag: 'fixture-' + i }));
  const result = parseSubscriptionBody(JSON.stringify({ outbounds }));
  assert.deepEqual(result.errors, []);
  assert.equal(result.nodes.length, fixtures.length);
  const nodes = result.nodes.map(normalizeNode);
  const dataDir = mkdtempSync(join(tmpdir(), 'pbox-sbox-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const live = buildSingboxConfig({ nodes, groups: [], customRules: [], settings: { ...DEFAULT_SETTINGS },
    secret: 'fixture-only', controllerPort: 19090, rulesetDir: dataDir, dataDir, mode: 'global', tun: false });
  const probe = probeConfig(nodes, nodes.map((_,i) => 25000 + i), 29090, 'fixture-only');
  return { live, probe, nodes };
}

test('nine ordinary outbound families and Mieru retain identical production and test settings', t => {
  const { live, probe, nodes } = generate(t);
  const list = probe.outbounds;
  for (const [i,node] of nodes.entries()) {
    const actual = live.outbounds.find(o => o.tag === node.name);
    assert.deepEqual(actual, { ...list[i], tag: node.name });
    assert.deepEqual(actual, { ...runtimeOutbound(node), tag: node.name });
  }
  assert.deepEqual(list[0].multiplex, multiplex);
  assert.equal(list[0].tls.server_name, tls.server_name);
  assert.equal(list[0].transport.path, '/ws?token=1');
  assert.equal(list[1].udp_over_tcp, true);
  assert.equal(list[2].version, '5');
  assert.deepEqual(list[3].tls, tls);
  assert.equal(list[4].flow, 'xtls-rprx-vision');
  assert.equal(list[4].packet_encoding, '');
  assert.equal(list[5].transport.service_name, 'demo');
  assert.deepEqual(list[6].server_ports, ['45123:45125', '45128:45128']);
  assert.equal(nodes[6].serverPort, 45123);
  assert.equal(list[6].server_port, undefined);
  assert.equal(list[6].hop_interval, '30s');
  assert.equal(list[7].congestion_control, 'bbr');
  assert.equal(list[8].password, password);
  assert.deepEqual(list.slice(9).map(x => x.transport), ['TCP','UDP']);
});

test('modified core checks both generated configs offline', { skip: !existsSync(bin) }, t => {
  const { live, probe } = generate(t);
  for (const config of [live, probe]) {
    execFileSync(bin, ['check','-c','stdin'], { input: JSON.stringify(config), timeout: 8000,
      env: { PATH: '/usr/bin:/bin' }, stdio: 'pipe' });
  }
});

test('Naive needs Cronet and WireGuard/MASQUE endpoints must not become ordinary node outbounds', () => {
  for (const type of ['naive','wireguard','masque-client']) {
    const key = type === 'naive' ? 'outbounds' : 'endpoints';
    const result = parseSubscriptionBody(JSON.stringify({ [key]: [{ type, ...base, password }] }));
    assert.equal(result.nodes.length, 0);
    assert.ok(result.errors.length);
  }
});

test('WebSocket early data keeps query separators, header name and escaped query bytes', () => {
  for (const [path, expected] of [['/ws?ed=2048','/ws'], ['/ws?ed=2048&k=v','/ws?k=v'],
    ['/ws?k=v&ed=2048','/ws?k=v'], ['/ws?a=%2F&ed=2048&b=2','/ws?a=%2F&b=2'],
    ['/ws?ed=2048&eh=X%2DData','/ws?eh=X%2DData']]) {
    const c = parseShareLink('vless://' + uuid + '@example.org:443?type=ws&host=host.example.org&security=tls&path=' + encodeURIComponent(path)).config;
    assert.equal(c.transport.path, expected);
    assert.equal(c.transport.max_early_data, 2048);
    assert.equal(c.transport.early_data_header_name, path.includes('eh=') ? 'X-Data' : 'Sec-WebSocket-Protocol');
    assert.equal(c.tls.server_name, 'host.example.org');
  }
  assert.throws(() => parseShareLink('trojan://demo@example.org:443?type=ws&ed=512&eh=X%0AHeader'));
});

test('TLS identity, explicit framing, and Hysteria2 interval settings survive conversion', () => {
  const c = parseShareLink('vless://' + uuid + '@example.org:443?security=tls&packetEncoding=none&flow=xtls-rprx-vision-udp443').config;
  assert.equal(c.flow, 'xtls-rprx-vision');
  assert.equal(c.packet_encoding, '');
  const tr = parseShareLink('trojan://demo@example.org:443?type=httpupgrade&host=host.example.org:443').config;
  assert.equal(tr.tls.server_name, 'host.example.org');
  for (const fields of [{ reality: { enabled: true } }, { certificate: ['fixture'] }]) {
    const config = { ...c, tls: { ...tls, ...fields, insecure: true } };
    assert.equal(runtimeOutbound({ config }).tls.insecure, false);
    assert.equal(config.tls.insecure, true);
  }
  const h = normalizeNode({ ...base, ...fixtures[6], hop_interval: '7-20' });
  assert.equal(runtimeOutbound(h).hop_interval, '7s');
  assert.equal(runtimeOutbound(h).hop_interval_max, '20s');
  assert.throws(() => normalizeNode({ ...base, ...fixtures[6], hop_interval: '7-5' }));
});

test('escaped VLESS scheme and SNI import as the same Vision REALITY outbound', () => {
  const standard = 'vless://' + uuid + '@example.org:42121?encryption=none&flow=xtls-rprx-vision&fp=chrome&pbk=' +
    Buffer.alloc(32, 7).toString('base64url') + '&security=reality&sid=01020304&sni=www.example.org&spx=%2F&type=tcp#A%20B';
  const base = parseShareLink(standard);
  for (const link of [standard, standard.replace(':', '\\:'), standard.replace('www.', 'www\\.'), standard.replace(':', '\\:').replace('www.', 'www\\.')]) {
    assert.deepEqual(parseShareLink(link), base);
    for (const body of [link, JSON.stringify([link]), Buffer.from(link).toString('base64')]) {
      const {nodes} = parseSubscriptionBody(body, {retainShareUrl: true});
      assert.equal(nodes.length, 1);
      assert.equal(nodes[0].shareUrl, standard);
      assert.deepEqual(nodes[0].config, base.config);
    }
  }
  for (const bad of ['www\\a.example.org', 'a%5C.example.org', 'www\\\\.example.org']) {
    assert.throws(() => parseShareLink(standard.replace('www.example.org', bad)));
  }
  assert.equal(parseShareLink(standard.replace('#A%20B','#A\\.B')).name,'A\\.B');
});
