'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseShareLink,
  parseSubscriptionBody,
  normalizeNode,
  nodeDedupeKey,
} = require('../nodes.cjs');

// All credentials below are synthetic test fixtures, never real nodes.
const UUID_A = '11111111-1111-1111-1111-111111111111';
const UUID_B = '22222222-2222-2222-2222-222222222222';
const UUID_C = '33333333-3333-3333-3333-333333333333';
const PBK = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ';

const VLESS_WS =
  `vless://${UUID_A}@example.com:443?encryption=none&security=tls&sni=ws.example.com&fp=chrome&type=ws&host=ws.example.com&path=%2Fws%3Fed%3D2048&alpn=http%2F1.1&allowInsecure=1#VLESS%20WS`;
const VLESS_REALITY =
  `vless://${UUID_A}@203.0.113.10:443?security=reality&sni=www.microsoft.com&fp=chrome&pbk=${PBK}&sid=152417&flow=xtls-rprx-vision&type=tcp#VLESS%20Reality`;
const VLESS_GRPC = `vless://${UUID_A}@example.com:443?security=tls&sni=grpc.example.com&type=grpc&serviceName=svc&mode=gun#VLESS-GRPC`;
const TROJAN_WS =
  'trojan://p%40ss%3Aword@tr.example.com:443?security=tls&sni=tr.example.com&type=ws&host=tr.example.com&path=%2Ftr&allowInsecure=1&fp=chrome&alpn=h2%2Chttp%2F1.1#Trojan-WS';
const TROJAN_TCP = 'trojan://secret@tr2.example.com:443?sni=tr2.example.com#Trojan-TCP';
const HY2 =
  'hysteria2://hy2pass@hy.example.com:443?sni=hy.example.com&insecure=1&obfs=salamander&obfs-password=obfspass&alpn=h3&up=100&down=200#HY2';
const TUIC = `tuic://${UUID_C}:tuicpass@tuic.example.com:443?sni=tuic.example.com&alpn=h3&congestion_control=bbr&udp_relay_mode=native&allow_insecure=1#TUIC`;

const b64 = (value) => Buffer.from(value).toString('base64');
const vmessJson = (over = {}) =>
  'vmess://' +
  b64(
    JSON.stringify({
      v: '2',
      ps: 'VMess-WS',
      add: 'vm.example.com',
      port: '443',
      id: UUID_B,
      aid: '0',
      scy: 'auto',
      net: 'ws',
      type: 'none',
      host: 'vm.example.com',
      path: '/vm',
      tls: 'tls',
      sni: 'vm.example.com',
      alpn: 'h2,http/1.1',
      fp: 'chrome',
      ...over,
    }),
  );

test('parseShareLink: VLESS ws+tls extracts every common parameter', () => {
  const node = parseShareLink(VLESS_WS);
  assert.equal(node.name, 'VLESS WS');
  assert.equal(node.type, 'vless');
  assert.equal(node.server, 'example.com');
  assert.equal(node.serverPort, 443);
  const c = node.config;
  assert.equal(c.type, 'vless');
  assert.equal(c.server, 'example.com');
  assert.equal(c.server_port, 443);
  assert.equal(c.uuid, UUID_A);
  assert.equal(c.encryption, undefined);
  assert.equal(c.tls.enabled, true);
  assert.equal(c.tls.server_name, 'ws.example.com');
  assert.equal(c.tls.insecure, true);
  assert.deepEqual(c.tls.alpn, ['http/1.1']);
  assert.deepEqual(c.tls.utls, { enabled: true, fingerprint: 'chrome' });
  assert.equal(c.transport.type, 'ws');
  assert.equal(c.transport.path, '/ws');
  assert.equal(c.transport.max_early_data, 2048);
  assert.equal(c.transport.early_data_header_name, 'Sec-WebSocket-Protocol');
  assert.deepEqual(c.transport.headers, { Host: 'ws.example.com' });
  assert.ok(!('tag' in c));
});

test('parseShareLink: VLESS REALITY nests reality under tls and requires pbk', () => {
  const node = parseShareLink(VLESS_REALITY);
  assert.equal(node.name, 'VLESS Reality');
  assert.equal(node.type, 'vless');
  assert.equal(node.server, '203.0.113.10');
  const c = node.config;
  assert.equal(c.flow, 'xtls-rprx-vision');
  assert.equal(c.tls.enabled, true);
  assert.equal(c.tls.server_name, 'www.microsoft.com');
  assert.deepEqual(c.tls.utls, { enabled: true, fingerprint: 'chrome' });
  assert.deepEqual(c.tls.reality, { enabled: true, public_key: PBK, short_id: '152417' });
  assert.ok(!('reality' in c), 'legacy top-level reality must not remain');
  assert.equal(c.transport, undefined);
  assert.throws(
    () => parseShareLink(`vless://${UUID_A}@example.com:443?security=reality&sni=example.com#bad`),
    /missing pbk/,
  );
});

test('parseShareLink: VLESS gRPC and name fallback', () => {
  const node = parseShareLink(VLESS_GRPC);
  assert.equal(node.name, 'VLESS-GRPC');
  assert.deepEqual(node.config.transport, { type: 'grpc', service_name: 'svc' });
  assert.equal(node.config.tls.server_name, 'grpc.example.com');
  assert.equal(node.config.tls.utls, undefined);
  const unnamed = parseShareLink(`vless://${UUID_A}@no-frag.example.com:8443?security=none`);
  assert.equal(unnamed.name, 'no-frag.example.com:8443');
  assert.equal(unnamed.serverPort, 8443);
  assert.equal(unnamed.config.tls, undefined);
});

test('parseShareLink: VMess base64 JSON (ws, tcp, grpc, h2) and URL-style', () => {
  const ws = parseShareLink(vmessJson());
  assert.equal(ws.name, 'VMess-WS');
  assert.equal(ws.type, 'vmess');
  assert.equal(ws.server, 'vm.example.com');
  assert.equal(ws.serverPort, 443);
  assert.equal(ws.config.uuid, UUID_B);
  assert.equal(ws.config.security, 'auto');
  assert.equal(ws.config.alter_id, 0);
  assert.equal(ws.config.tls.enabled, true);
  assert.equal(ws.config.tls.server_name, 'vm.example.com');
  assert.deepEqual(ws.config.tls.alpn, ['h2', 'http/1.1']);
  assert.equal(ws.config.transport.type, 'ws');
  assert.equal(ws.config.transport.path, '/vm');
  assert.equal(ws.config.transport.headers.Host, 'vm.example.com');

  const tcp = parseShareLink(vmessJson({ ps: 'VMess-TCP', net: 'tcp', tls: '', add: '198.51.100.5', port: '8080' }));
  assert.equal(tcp.name, 'VMess-TCP');
  assert.equal(tcp.serverPort, 8080);
  assert.equal(tcp.config.tls, undefined);
  assert.equal(tcp.config.transport, undefined);

  const grpc = parseShareLink(vmessJson({ ps: 'VMess-GRPC', net: 'grpc', path: 'vmgrpc', sni: 'g.example.com' }));
  assert.deepEqual(grpc.config.transport, { type: 'grpc', service_name: 'vmgrpc' });
  assert.equal(grpc.config.tls.server_name, 'g.example.com');

  const h2 = parseShareLink(vmessJson({ ps: 'VMess-H2', net: 'h2', host: 'h2.example.com', path: '/vmh2', sni: 'h2.example.com' }));
  assert.deepEqual(h2.config.transport, { type: 'http', path: '/vmh2', host: ['h2.example.com'] });

  // non-standard URL-style vmess link
  const url = parseShareLink(
    `vmess://${UUID_B}@url.example.com:443?security=tls&sni=url.example.com&type=ws&host=url.example.com&path=%2Fu&encryption=auto#VM-URL`,
  );
  assert.equal(url.name, 'VM-URL');
  assert.equal(url.config.uuid, UUID_B);
  assert.equal(url.config.transport.type, 'ws');
  assert.equal(url.config.tls.server_name, 'url.example.com');
});

test('parseShareLink: Trojan ws/tcp', () => {
  const ws = parseShareLink(TROJAN_WS);
  assert.equal(ws.name, 'Trojan-WS');
  assert.equal(ws.type, 'trojan');
  assert.equal(ws.config.password, 'p@ss:word');
  assert.equal(ws.config.tls.enabled, true);
  assert.equal(ws.config.tls.insecure, true);
  assert.deepEqual(ws.config.tls.utls, { enabled: true, fingerprint: 'chrome' });
  assert.equal(ws.config.transport.type, 'ws');
  assert.equal(ws.config.transport.headers.Host, 'tr.example.com');
  const tcp = parseShareLink(TROJAN_TCP);
  assert.equal(tcp.name, 'Trojan-TCP');
  assert.equal(tcp.config.transport, undefined);
  assert.equal(tcp.config.tls.server_name, 'tr2.example.com');
  assert.equal(tcp.config.tls.enabled, true);
});

test('parseShareLink: Shadowsocks SIP002, plugin and legacy forms', () => {
  const sip = parseShareLink(`ss://${b64('aes-256-gcm:secret')}@ss.example.com:8388#SS-SIP002`);
  assert.equal(sip.name, 'SS-SIP002');
  assert.equal(sip.type, 'ss');
  assert.equal(sip.server, 'ss.example.com');
  assert.equal(sip.serverPort, 8388);
  assert.deepEqual(sip.config, {
    type: 'shadowsocks',
    server: 'ss.example.com',
    server_port: 8388,
    method: 'aes-256-gcm',
    password: 'secret',
  });

  const plugin = parseShareLink(
    `ss://${Buffer.from('aes-128-gcm:secret').toString('base64url')}@ss2.example.com:8388/?plugin=obfs-local%3Bobfs%3Dhttp%3Bobfs-host%3Dexample.com#SS-Plugin`,
  );
  assert.equal(plugin.config.method, 'aes-128-gcm');
  assert.equal(plugin.config.plugin, 'obfs-local');
  assert.equal(plugin.config.plugin_opts, 'obfs=http;obfs-host=example.com');

  const legacy = parseShareLink(`ss://${b64('aes-256-gcm:secret@ss3.example.com:8389')}#SS-Legacy`);
  assert.equal(legacy.name, 'SS-Legacy');
  assert.equal(legacy.server, 'ss3.example.com');
  assert.equal(legacy.serverPort, 8389);
  assert.equal(legacy.config.method, 'aes-256-gcm');
  assert.equal(legacy.config.password, 'secret');

  const plain = parseShareLink('ss://aes-256-gcm:pass%3Aword@ss4.example.com:8388#SS-Plain');
  assert.equal(plain.config.password, 'pass:word');
});

test('parseShareLink: Hysteria2 (and hy2 alias) with obfs, alpn, bandwidth', () => {
  for (const link of [HY2, HY2.replace('hysteria2://', 'hy2://')]) {
    const node = parseShareLink(link);
    assert.equal(node.name, 'HY2');
    assert.equal(node.type, 'hysteria2');
    assert.equal(node.server, 'hy.example.com');
    assert.equal(node.serverPort, 443);
    const c = node.config;
    assert.equal(c.type, 'hysteria2');
    assert.equal(c.password, 'hy2pass');
    assert.equal(c.tls.enabled, true);
    assert.equal(c.tls.server_name, 'hy.example.com');
    assert.equal(c.tls.insecure, true);
    assert.deepEqual(c.tls.alpn, ['h3']);
    assert.deepEqual(c.obfs, { type: 'salamander', password: 'obfspass' });
    assert.equal(c.up_mbps, 100);
    assert.equal(c.down_mbps, 200);
  }
});

test('parseShareLink: TUIC with uuid/password/tls/transport options', () => {
  const node = parseShareLink(TUIC);
  assert.equal(node.name, 'TUIC');
  assert.equal(node.type, 'tuic');
  assert.equal(node.server, 'tuic.example.com');
  assert.equal(node.serverPort, 443);
  const c = node.config;
  assert.equal(c.type, 'tuic');
  assert.equal(c.uuid, UUID_C);
  assert.equal(c.password, 'tuicpass');
  assert.equal(c.tls.enabled, true);
  assert.equal(c.tls.server_name, 'tuic.example.com');
  assert.equal(c.tls.insecure, true);
  assert.deepEqual(c.tls.alpn, ['h3']);
  assert.equal(c.congestion_control, 'bbr');
  assert.equal(c.udp_relay_mode, 'native');
});

test('parseShareLink: IPv6 hosts and transport variants', () => {
  const v6 = parseShareLink(`vless://${UUID_A}@[2001:db8::1]:443?security=tls&sni=example.com#V6`);
  assert.equal(v6.server, '2001:db8::1');
  assert.equal(v6.serverPort, 443);
  const tr6 = parseShareLink('trojan://pw@[2001:db8::2]:443?sni=example.com#T6');
  assert.equal(tr6.server, '2001:db8::2');
  const ss6 = parseShareLink(`ss://${b64('aes-256-gcm:pw')}@[2001:db8::3]:8388#S6`);
  assert.equal(ss6.server, '2001:db8::3');

  const h2 = parseShareLink(
    `vless://${UUID_A}@example.com:443?security=tls&sni=h2.example.com&type=http&host=h2.example.com&path=%2Fh2#H2`,
  );
  assert.deepEqual(h2.config.transport, { type: 'http', path: '/h2', host: ['h2.example.com'] });
  const hu = parseShareLink(
    `vless://${UUID_A}@example.com:443?security=tls&sni=hu.example.com&type=httpupgrade&host=hu.example.com&path=%2Fhu#HU`,
  );
  assert.deepEqual(hu.config.transport, { type: 'httpupgrade', path: '/hu', host: 'hu.example.com' });
  const xh = parseShareLink(
    `vless://${UUID_A}@example.com:443?security=tls&sni=xh.example.com&type=xhttp&host=xh.example.com&path=%2Fxh#XH`,
  );
  assert.deepEqual(xh.config.transport, { type: 'xhttp', path: '/xh', host: 'xh.example.com' });
});

test('parseShareLink: rejects unsupported schemes and malformed links with useful errors', () => {
  for (const link of ['https://example.com/sub', 'http://user:pass@example.com:8080/path', 'ftp://example.com']) {
    assert.throws(
      () => parseShareLink(link),
      (err) => err.code === 'UNSUPPORTED_SCHEME' && /Unsupported share link scheme/.test(err.message),
    );
  }
  assert.throws(() => parseShareLink('not a link'), /Not a share link/);
  assert.throws(() => parseShareLink(''), /empty/);
  assert.throws(() => parseShareLink('vless://example.com:443?security=tls#x'), /missing the UUID/);
  assert.throws(() => parseShareLink('vmess://not-base64'), /Invalid VMess link/);
  assert.throws(() => parseShareLink('trojan://@example.com:443#x'), /missing the password/);
  assert.throws(() => parseShareLink('ss://bad@example.com:8388#x'), /credentials/);
  assert.throws(() => parseShareLink('hysteria2://@example.com:443#x'), /missing the password/);
  assert.throws(() => parseShareLink('tuic://onlyuuid@example.com:443#x'), /missing the password/);
});

// ---------------------------------------------------------------------------
// Subscriptions
// ---------------------------------------------------------------------------

test('parseSubscriptionBody: plain newline list with comments, dedupe and skipped entries', () => {
  const dup = VLESS_WS.replace('#VLESS%20WS', '#VLESS%20WS%20dup');
  const res = parseSubscriptionBody(['# comment', VLESS_WS, '', TROJAN_WS, dup, 'https://sub.example.com/api', 'garbage'].join('\n'));
  assert.equal(res.nodes.length, 2);
  assert.deepEqual(
    res.nodes.map((n) => n.name),
    ['VLESS WS', 'Trojan-WS'],
  );
  assert.equal(res.duplicates, 1);
  assert.equal(res.skipped, 3, 'duplicate + non-node URL + garbage line');
  assert.ok(res.errors.some((e) => /Unsupported link scheme/.test(e)));
  // nodes expose only the subscription shape
  assert.deepEqual(Object.keys(res.nodes[0]).sort(), ['config', 'name', 'server', 'serverPort', 'type']);
});

test('parseSubscriptionBody: base64 (standard + url-safe, padded + unpadded)', () => {
  const body = [VLESS_WS, TROJAN_WS, HY2].join('\n');
  const std = parseSubscriptionBody(Buffer.from(body).toString('base64'));
  assert.deepEqual(std.nodes.map((n) => n.name), ['VLESS WS', 'Trojan-WS', 'HY2']);
  assert.equal(std.skipped, 0);
  const urlsafe = parseSubscriptionBody(Buffer.from(body).toString('base64url').replace(/=+$/, ''));
  assert.deepEqual(urlsafe.nodes.map((n) => n.name), ['VLESS WS', 'Trojan-WS', 'HY2']);
  const wrapped = parseSubscriptionBody(`${Buffer.from(body).toString('base64')}\n`);
  assert.equal(wrapped.nodes.length, 3);
});

test('parseSubscriptionBody: per-line base64 links', () => {
  const res = parseSubscriptionBody([b64(VLESS_WS), b64(TROJAN_WS)].join('\n'));
  assert.deepEqual(res.nodes.map((n) => n.name), ['VLESS WS', 'Trojan-WS']);
  assert.equal(res.skipped, 0);
});

test('parseSubscriptionBody: JSON array of sing-box outbounds and {outbounds}', () => {
  const outbounds = [
    {
      type: 'vless',
      tag: 'JSON-VLESS',
      server: 'json.example.com',
      server_port: 443,
      uuid: UUID_A,
      tls: { enabled: true, server_name: 'json.example.com' },
    },
    {
      type: 'trojan',
      tag: 'JSON-Trojan',
      server: 't2.example.com',
      server_port: 443,
      password: 'pw',
      tls: { enabled: true },
    },
    { type: 'selector', tag: 'proxy', outbounds: ['JSON-VLESS'] },
  ];
  const arr = parseSubscriptionBody(JSON.stringify(outbounds));
  assert.deepEqual(arr.nodes.map((n) => n.name), ['JSON-VLESS', 'JSON-Trojan']);
  assert.deepEqual(arr.nodes.map((n) => n.type), ['vless', 'trojan']);
  assert.equal(arr.skipped, 1, 'selector outbound is ignored');
  const wrapped = parseSubscriptionBody(JSON.stringify({ outbounds }));
  assert.deepEqual(wrapped.nodes.map((n) => n.name), ['JSON-VLESS', 'JSON-Trojan']);
  const links = parseSubscriptionBody(JSON.stringify([VLESS_WS, TROJAN_WS]));
  assert.deepEqual(links.nodes.map((n) => n.name), ['VLESS WS', 'Trojan-WS']);
  const b64json = parseSubscriptionBody(b64(JSON.stringify(outbounds)));
  assert.deepEqual(b64json.nodes.map((n) => n.name), ['JSON-VLESS', 'JSON-Trojan']);
});

test('parseSubscriptionBody: dedupe key is effective settings (case-insensitive host)', () => {
  const a = `vless://${UUID_A}@example.com:443?security=tls&sni=example.com&type=ws&path=%2F#A`;
  const b = `vless://${UUID_A}@EXAMPLE.com:443?security=tls&sni=other.example.com&type=tcp#B`;
  const c = `vless://22222222-2222-2222-2222-222222222222@example.com:443?security=tls#C`;
  const res = parseSubscriptionBody([a, b, c].join('\n'));
  assert.deepEqual(res.nodes.map((n) => n.name), ['A', 'B', 'C']);
  assert.equal(res.duplicates, 0);
  assert.equal(res.skipped, 0);
  const key1 = nodeDedupeKey(res.nodes[0]);
  assert.match(key1, /^vless\|example\.com\|443\|[a-f0-9]{64}$/);
});

test('parseSubscriptionBody: Clash YAML returns a clear error instead of throwing', () => {
  const yaml = ['proxies:', '  - name: a', '    type: vless', '    server: x', '    port: 443', 'proxy-groups:', '  - name: proxy'].join('\n');
  const res = parseSubscriptionBody(yaml);
  assert.equal(res.nodes.length, 0);
  assert.ok(res.skipped >= 1);
  assert.ok(res.errors.some((e) => /Clash YAML subscriptions are not supported/.test(e)));
});

test('parseSubscriptionBody: empty and unsupported bodies', () => {
  assert.deepEqual(parseSubscriptionBody('').nodes, []);
  assert.ok(parseSubscriptionBody('   \n').errors.length > 0);
  const junk = parseSubscriptionBody('hello\nworld');
  assert.equal(junk.nodes.length, 0);
  assert.equal(junk.skipped, 2);
});

test('parseSubscriptionBody: namePrefix option and dedupe option', () => {
  const prefixed = parseSubscriptionBody([VLESS_WS, TROJAN_WS].join('\n'), { namePrefix: 'Sub - ' });
  assert.deepEqual(prefixed.nodes.map((n) => n.name), ['Sub - VLESS WS', 'Sub - Trojan-WS']);
  const noDedupe = parseSubscriptionBody([VLESS_WS, VLESS_WS.replace('#VLESS%20WS', '#DUP')].join('\n'), { dedupe: false });
  assert.equal(noDedupe.nodes.length, 2);
});

// ---------------------------------------------------------------------------
// normalizeNode
// ---------------------------------------------------------------------------

const SEED_LIKE_CONFIG = {
  type: 'vless',
  tag: 'internal-tag',
  server: '192.0.2.10',
  server_port: 443,
  uuid: UUID_A,
  tls: {
    enabled: true,
    server_name: 'ws.example.com',
    insecure: true,
    utls: { enabled: true, fingerprint: 'chrome' },
  },
  transport: {
    type: 'ws',
    path: '/?ed=2048',
    headers: { Host: 'ws.example.com' },
  },
};

const LEGACY_REALITY_CONFIG = {
  uuid: UUID_A,
  flow: 'xtls-rprx-vision',
  encryption: 'none',
  network: 'tcp',
  tls: {
    enabled: true,
    server_name: 'www.microsoft.com',
    utls: { enabled: true, fingerprint: 'chrome' },
  },
  reality: { enabled: true, public_key: PBK, short_id: '152417' },
  server_name: 'www.microsoft.com',
};

const LEGACY_WS_CONFIG = {
  uuid: UUID_A,
  encryption: 'none',
  network: 'ws',
  packet_encoding: 'xudp',
  tls: {
    enabled: true,
    server_name: 'ws.example.com',
    insecure: true,
    alpn: ['http/1.1'],
    utls: { enabled: true, fingerprint: 'chrome' },
  },
  transport: {
    type: 'ws',
    path: '/',
    headers: { Host: 'ws.example.com' },
    max_early_data: 2048,
    early_data_header_name: 'Sec-WebSocket-Protocol',
  },
  server_name: 'ws.example.com',
};

test('normalizeNode: seeded sing-box outbound keeps external name, strips tag, fills basics', () => {
  const row = {
    id: 'node-1',
    name: 'External Name',
    type: 'vless',
    server: '192.0.2.10',
    server_port: 443,
    enabled: 1,
    config: JSON.stringify(SEED_LIKE_CONFIG),
    share_url: 'vless://example',
    created_at: '2026-01-20 11:30:53',
    subscriptionId: 'sub-xyz',
  };
  const before = JSON.stringify(row);
  const node = normalizeNode(row);
  assert.equal(JSON.stringify(row), before, 'input must not be mutated');
  assert.equal(node.id, 'node-1');
  assert.equal(node.name, 'External Name');
  assert.equal(node.type, 'vless');
  assert.equal(node.server, '192.0.2.10');
  assert.equal(node.serverPort, 443);
  assert.equal(node.source, 'manual');
  assert.equal(node.createdAt, '2026-01-20 11:30:53');
  assert.equal(node.enabled, true);
  assert.equal(node.subscriptionId, 'sub-xyz', 'app metadata preserved');
  assert.equal(node.shareUrl, 'vless://example');
  assert.ok(!('tag' in node.config));
  assert.equal(node.config.type, 'vless');
  assert.equal(node.config.server, '192.0.2.10');
  assert.equal(node.config.server_port, 443);
  assert.equal(node.config.uuid, UUID_A);
  // WebSocket early-data hint is moved out of the path (matches PBox backend/v2rayN)
  assert.equal(node.config.transport.path, '/');
  assert.equal(node.config.transport.max_early_data, 2048);
  assert.equal(node.config.transport.early_data_header_name, 'Sec-WebSocket-Protocol');
  assert.equal(node.config.transport.headers.Host, 'ws.example.com');
  assert.ok(typeof node.updatedAt === 'string' && node.updatedAt.length > 0);
});

test('normalizeNode: legacy Xray-style REALITY config is converted to a sing-box outbound', () => {
  const row = {
    id: 'node-reality',
    name: 'Reality Node',
    type: 'vless',
    server: '203.0.113.10',
    serverPort: 443,
    enabled: true,
    config: LEGACY_REALITY_CONFIG,
  };
  const node = normalizeNode(row);
  assert.equal(node.config.type, 'vless');
  assert.equal(node.config.server, '203.0.113.10');
  assert.equal(node.config.server_port, 443);
  assert.equal(node.config.uuid, UUID_A);
  assert.equal(node.config.flow, 'xtls-rprx-vision');
  assert.equal(node.config.encryption, undefined, '"none" encryption is dropped');
  assert.equal(node.config.network, undefined);
  assert.equal(node.config.reality, undefined);
  assert.equal(node.config.transport, undefined);
  assert.equal(node.config.server_name, undefined);
  assert.deepEqual(node.config.tls, {
    enabled: true,
    server_name: 'www.microsoft.com',
    utls: { enabled: true, fingerprint: 'chrome' },
    reality: { enabled: true, public_key: PBK, short_id: '152417' },
  });
});

test('normalizeNode: legacy WS config is converted and preserves packet encoding / transport', () => {
  const node = normalizeNode({
    id: 'node-ws',
    name: 'Legacy WS',
    type: 'vless',
    server: '192.0.2.20',
    serverPort: 8443,
    enabled: true,
    source: 'subscription',
    config: LEGACY_WS_CONFIG,
  });
  assert.equal(node.source, 'subscription');
  assert.equal(node.serverPort, 8443);
  assert.equal(node.config.type, 'vless');
  assert.equal(node.config.server_port, 8443);
  assert.equal(node.config.packet_encoding, 'xudp');
  assert.equal(node.config.transport.type, 'ws');
  assert.equal(node.config.transport.max_early_data, 2048);
  assert.equal(node.config.transport.early_data_header_name, 'Sec-WebSocket-Protocol');
  assert.equal(node.config.tls.server_name, 'ws.example.com');
  assert.deepEqual(node.config.tls.alpn, ['http/1.1']);
});

test('normalizeNode: id preservation/generation, enabled false, missing fields throw', () => {
  const keep = normalizeNode({
    id: 'keep-me',
    name: 'Keep',
    type: 'vless',
    server: '198.51.100.1',
    serverPort: 443,
    enabled: false,
    config: { type: 'vless', server: '198.51.100.1', server_port: 443, uuid: UUID_A },
  });
  assert.equal(keep.id, 'keep-me');
  assert.equal(keep.enabled, false);
  const generated = normalizeNode({
    name: 'Gen',
    type: 'vless',
    server: '198.51.100.2',
    serverPort: 443,
    config: { type: 'vless', uuid: UUID_A },
  });
  assert.equal(typeof generated.id, 'string');
  assert.ok(generated.id.length > 0);
  assert.equal(generated.config.server, '198.51.100.2');
  assert.equal(generated.config.server_port, 443);

  assert.throws(() => normalizeNode({ name: 'NoCfg', server: '1.2.3.4', serverPort: 443 }), /no config/);
  // A node record with type+server but no config/credentials is treated as a raw outbound
  // and fails on the missing credential with a useful message.
  assert.throws(
    () => normalizeNode({ name: 'NoCreds', type: 'vless', server: '1.2.3.4', serverPort: 443 }),
    /missing required field "uuid"/,
  );
  assert.throws(
    () => normalizeNode({ name: 'BadJson', type: 'vless', server: '1.2.3.4', serverPort: 443, config: '{bad' }),
    /invalid config JSON/,
  );
  assert.throws(
    () => normalizeNode({ name: 'NoServer', type: 'vless', serverPort: 443, config: { type: 'vless', uuid: UUID_A } }),
    /missing server/,
  );
  assert.throws(
    () => normalizeNode({ name: 'BadPort', type: 'vless', server: '1.2.3.4', serverPort: 70000, config: { type: 'vless', uuid: UUID_A } }),
    /invalid server port/,
  );
  assert.throws(
    () => normalizeNode({ name: 'NoUuid', type: 'vless', server: '1.2.3.4', serverPort: 443, config: { type: 'vless' } }),
    /missing required field "uuid"/,
  );
  assert.throws(() => normalizeNode(null), /expects a node object/);
});

test('normalizeNode: raw outbound object can be used directly as a node', () => {
  const node = normalizeNode({
    type: 'vless',
    tag: 'Raw-Outbound',
    server: '203.0.113.50',
    server_port: 443,
    uuid: UUID_A,
    tls: { enabled: true, server_name: 'raw.example.com' },
  });
  assert.equal(node.name, 'Raw-Outbound');
  assert.equal(node.type, 'vless');
  assert.equal(node.server, '203.0.113.50');
  assert.equal(node.serverPort, 443);
  assert.equal(node.config.tag, undefined);
  assert.equal(node.config.tls.server_name, 'raw.example.com');
});

test('normalizeNode: flat legacy security fields are lifted into tls/reality', () => {
  const node = normalizeNode({
    name: 'Flat',
    type: 'vless',
    server: '203.0.113.60',
    serverPort: 443,
    config: {
      uuid: UUID_A,
      tls_enabled: true,
      tls_server_name: 'flat.example.com',
      tls_insecure: true,
      fingerprint: 'chrome',
      reality_enabled: true,
      reality_public_key: PBK,
      reality_short_id: 'abcd',
      network: 'tcp',
    },
  });
  assert.equal(node.config.tls.enabled, true);
  assert.equal(node.config.tls.server_name, 'flat.example.com');
  assert.equal(node.config.tls.insecure, true);
  assert.deepEqual(node.config.tls.utls, { enabled: true, fingerprint: 'chrome' });
  assert.deepEqual(node.config.tls.reality, { enabled: true, public_key: PBK, short_id: 'abcd' });
});

// ── Manual-add form payloads (flat web-compatible fields) ───────────────────

test('normalizeNode: manual VLESS + Reality flat fields become a clean sing-box outbound', () => {
  const node = normalizeNode({
    name: 'Manual Reality',
    type: 'vless',
    server: 'sui.example.com',
    serverPort: 443,
    config: {
      uuid: UUID_A,
      flow: 'xtls-rprx-vision',
      network: 'tcp',
      tls_enabled: true,
      tls_server_name: 'www.microsoft.com',
      tls_insecure: false,
      alpn: 'h2,http/1.1',
      fingerprint: 'chrome',
      reality_enabled: true,
      reality_public_key: PBK,
      reality_short_id: 'abcd',
      reality_mldsa65_verify: Buffer.alloc(1952, 9).toString('base64url'),
    },
  });
  assert.equal(node.type, 'vless');
  assert.equal(node.config.uuid, UUID_A);
  assert.equal(node.config.flow, 'xtls-rprx-vision');
  assert.deepEqual(node.config.tls, {
    enabled: true,
    server_name: 'www.microsoft.com',
    insecure: false,
    alpn: ['h2', 'http/1.1'],
    utls: { enabled: true, fingerprint: 'chrome' },
    reality: { enabled: true, public_key: PBK, short_id: 'abcd', mldsa65_verify: Buffer.alloc(1952, 9).toString('base64url') },
  });
  // Flat form keys must be consumed, not leaked into the sing-box outbound.
  for (const key of ['tls_enabled', 'tls_server_name', 'reality_enabled', 'reality_public_key', 'alpn', 'fingerprint', 'network']) {
    assert.equal(key in node.config, false, `unexpected flat key ${key}`);
  }
});

test('normalizeNode: manual flat transport fields map for ws / grpc / http / httpupgrade / xhttp', () => {
  const base = { name: 'Manual Transport', type: 'vless', server: 'edge.example.com', serverPort: 443 };
  const make = (network, extra) =>
    normalizeNode({
      ...base,
      config: { uuid: UUID_A, network, tls_enabled: true, tls_server_name: 'edge.example.com', fingerprint: 'chrome', ...extra },
    }).config;

  const ws = make('ws', { ws_path: '/ws?ed=2048', ws_host: 'cdn.example.com' });
  assert.deepEqual(ws.transport, {
    type: 'ws',
    path: '/ws',
    headers: { Host: 'cdn.example.com' },
    max_early_data: 2048,
    early_data_header_name: 'Sec-WebSocket-Protocol',
  });
  assert.equal('ws_path' in ws || 'ws_host' in ws, false);

  assert.deepEqual(make('grpc', { grpc_service_name: 'my-svc' }).transport, { type: 'grpc', service_name: 'my-svc' });

  const http = make('http', { http_path: '/h2', http_host: 'h.example.com,www.example.com' });
  assert.deepEqual(http.transport, { type: 'http', path: '/h2', host: ['h.example.com', 'www.example.com'] });
  assert.equal('http_path' in http || 'http_host' in http, false);

  const up = make('httpupgrade', { httpupgrade_path: '/up', httpupgrade_host: 'u.example.com' });
  assert.deepEqual(up.transport, { type: 'httpupgrade', path: '/up', host: 'u.example.com' });
  assert.equal('httpupgrade_path' in up || 'httpupgrade_host' in up, false);

  const xhttp = make('xhttp', { xhttp_path: '/xh', xhttp_host: 'x.example.com' });
  assert.deepEqual(xhttp.transport, { type: 'xhttp', path: '/xh', host: 'x.example.com' });
  assert.equal('xhttp_path' in xhttp || 'xhttp_host' in xhttp, false);
});

test('normalizeNode: manual credentials for VMess / Trojan / Shadowsocks / Hysteria2 / TUIC', () => {
  const vmess = normalizeNode({
    name: 'Manual VMess',
    type: 'vmess',
    server: 'vm.example.com',
    serverPort: 443,
    config: { uuid: UUID_B, alter_id: 0, security: 'auto', network: 'ws', ws_path: '/vm', ws_host: 'vm.example.com', tls_enabled: true },
  });
  assert.equal(vmess.type, 'vmess');
  assert.equal(vmess.config.security, 'auto');
  assert.equal(vmess.config.alter_id, 0);
  assert.deepEqual(vmess.config.transport, { type: 'ws', path: '/vm', headers: { Host: 'vm.example.com' } });

  const trojan = normalizeNode({
    name: 'Manual Trojan',
    type: 'trojan',
    server: 'tr.example.com',
    serverPort: 443,
    config: { password: 'tpass', network: 'grpc', grpc_service_name: 'tr-svc', tls_enabled: true, tls_server_name: 'tr.example.com' },
  });
  assert.equal(trojan.config.type, 'trojan');
  assert.deepEqual(trojan.config.transport, { type: 'grpc', service_name: 'tr-svc' });

  const ss = normalizeNode({
    name: 'Manual SS',
    type: 'ss',
    server: 'ss.example.com',
    serverPort: 8388,
    config: { method: '2022-blake3-aes-128-gcm', password: 'sspass' },
  });
  assert.equal(ss.config.type, 'shadowsocks');
  assert.equal(ss.config.method, '2022-blake3-aes-128-gcm');

  const hy2 = normalizeNode({
    name: 'Manual HY2',
    type: 'hysteria2',
    server: 'hy.example.com',
    serverPort: 443,
    config: { password: 'hypass', obfs: 'salamander', obfs_password: 'obfspass', tls_enabled: true, tls_server_name: 'hy.example.com', tls_insecure: true, alpn: 'h3' },
  });
  assert.equal(hy2.config.type, 'hysteria2');
  assert.deepEqual(hy2.config.obfs, { type: 'salamander', password: 'obfspass' });
  assert.equal(hy2.config.tls.insecure, true);
  assert.deepEqual(hy2.config.tls.alpn, ['h3']);

  const tuic = normalizeNode({
    name: 'Manual TUIC',
    type: 'tuic',
    server: 'tuic.example.com',
    serverPort: 443,
    config: { uuid: UUID_C, password: 'tuicpass', congestion_control: 'bbr', udp_relay_mode: 'native', tls_enabled: true, tls_server_name: 'tuic.example.com', alpn: 'h3' },
  });
  assert.equal(tuic.config.type, 'tuic');
  assert.equal(tuic.config.congestion_control, 'bbr');
  assert.equal(tuic.config.udp_relay_mode, 'native');
  assert.deepEqual(tuic.config.tls.alpn, ['h3']);
});

test('normalizeNode: manual node missing required credential is rejected with a clear error', () => {
  assert.throws(
    () => normalizeNode({ name: 'Bad', type: 'vless', server: 'x.example.com', serverPort: 443, config: { network: 'tcp' } }),
    /missing required field "uuid"/,
  );
  assert.throws(
    () => normalizeNode({ name: 'Bad SS', type: 'ss', server: 'x.example.com', serverPort: 8388, config: { method: 'aes-256-gcm' } }),
    /missing required field "password"/,
  );
});

test('REALITY share links carry the verification key through subscription and speed-test normalization', () => {
  const key = Buffer.alloc(1952, 0xfb).toString('base64url');
  const encoded = key.replace(/_/g, '%5F').replace(/-/g, '%2D');
  const link = VLESS_REALITY.replace('#', '&pqv=' + encoded + '#');
  const input = [link, Buffer.from(link).toString('base64'), Buffer.from(link).toString('base64url')];
  for (const text of input) {
    const result = parseSubscriptionBody(text);
    assert.equal(result.nodes.length, 1);
    const [node] = result.nodes;
    assert.equal(node.config.tls.reality.mldsa65_verify, key);
    const restored = normalizeNode(JSON.parse(JSON.stringify(node)));
    assert.equal(restored.config.tls.reality.mldsa65_verify, key);
    assert.equal(restored.config.tls.reality.short_id, '152417');
    assert.equal(restored.config.tls.reality.public_key, PBK);
    assert.equal(restored.config.flow, 'xtls-rprx-vision');
  }
  assert.equal(parseShareLink(VLESS_REALITY).config.tls.reality.mldsa65_verify, undefined);
  assert.equal(parseShareLink(VLESS_WS.replace('#', '&pqv=' + key + '#')).config.tls.reality, undefined);
  for (const field of ['mldsa65_verify', 'mldsa65Verify']) {
    assert.equal(parseShareLink(link.replace('pqv=', field+'=')).config.tls.reality.mldsa65_verify, key);
  }
});

test('other supported REALITY URI formats preserve verification data', () => {
  const key = Buffer.alloc(1952, 7).toString('base64url');
  for (const link of [
    'trojan://test@proxy.example:443?security=reality&pbk=' + PBK + '&pqv=' + key,
    vmessJson({tls:'reality',pbk:PBK,pqv:key}),
    'vmess://' + UUID_A + '@proxy.example:443?security=reality&pbk=' + PBK + '&pqv=' + key,
  ]) assert.equal(parseShareLink(link).config.tls.reality.mldsa65_verify, key);
  const raw = parseShareLink(VLESS_REALITY);
  raw.config.tls.reality.mldsa65_verify = key;
  raw.config.tls.reality.pqv = 'do-not-overwrite';
  assert.equal(normalizeNode(raw).config.tls.reality.mldsa65_verify, key);
});

test('malformed or conflicting REALITY URI verification data fails closed', () => {
  const key = Buffer.alloc(1952, 1).toString('base64url');
  const malformed = ['not_a_valid_key', key+'=', key.slice(1), key+'&pqv=other'];
  for (const value of malformed) {
    const link = VLESS_REALITY.replace('#', '&pqv=' + value + '#');
    assert.throws(() => parseShareLink(link), /REALITY pqv/);
    const result = parseSubscriptionBody(link);
    assert.equal(result.nodes.length, 0);
    assert.equal(result.errors.some(error => error.includes(value)), false);
  }
});

test('encoded credentials, IPv6, SIP002, false booleans, TLS pins', () => {
  for(const scheme of ['trojan','anytls','hy2']){
    const c=parseShareLink(scheme+'://a%2Bb+c%25%3Ad@[2001:db8::1]:8443?sni=example.com&insecure=false').config
    assert.equal(c.server,'2001:db8::1')
    assert.equal(c.password,'a+b+c%:d')
    assert.ok(!c.tls.insecure)
  }
  const creds=Buffer.from('aes-128-gcm:a+b%:c').toString('base64url')
  const ss=parseShareLink('ss://'+creds+'@[2001:db8::2]:443').config
  assert.equal(ss.password,'a+b%:c')
  assert.equal(ss.server,'2001:db8::2')
  assert.throws(()=>parseShareLink('hy2://a@example.com?pinSHA256=xyz&insecure=1'))
  assert.throws(()=>parseShareLink('trojan://a@example.com?pcs=xyz'))
  assert.throws(()=>parseShareLink('trojan://a@example.com?vcn=xyz'))
})

test('multi-port, Gecko, TUIC and encoded SOCKS credentials',()=>{
  const hy=parseShareLink('hy2://pass@example.org:100-200,400?obfs=gecko&obfs-password=x&minPacketSize=30&maxPacketSize=200').config
  assert.deepEqual(hy.server_ports,['100:200','400:400'])
  assert.equal(hy.obfs.max_packet_size,200)
  assert.deepEqual(parseShareLink('hy2://pass@example.org?mport=100%3A200%2C400').config.server_ports,hy.server_ports)
  assert.throws(()=>parseShareLink('hy2://pass@example.org?mport=200-100'))
  const t=parseShareLink('tuic://'+UUID_A+':p%2B%25@example.org?heartbeat=10s&zero_rtt_handshake=1').config
  assert.equal(t.password,'p+%');assert.equal(t.zero_rtt_handshake,true);assert.equal(t.heartbeat,'10s')
  const socks='socks://'+Buffer.from('user:p:+').toString('base64url')+'@example.org:1080'
  const {config}=normalizeNode(parseShareLink(socks))
  assert.equal(config.password,'p:+');assert.equal(config.username,'user')
  for(const scheme of ['http','https']) {
    assert.throws(()=>parseShareLink(scheme+'://example.org:8443'))
    assert.equal(parseShareLink(scheme+'-proxy://example.org:8443').type,'http')
  }
})

test('only identical effective settings are deduplicated',()=>{
  const link='trojan://fake@example.org?sni=example.org'
  const a=parseShareLink(link)
  const aliases={...a,source:'subscription',id:'x',createdAt:'T',name:'renamed',enabled:false,config:{...a.config,tag:'ignored'}}
  assert.equal(nodeDedupeKey(a),nodeDedupeKey(aliases))
  const p=parseSubscriptionBody([link,link+'#alias',link+'&insecure=1',link+'&type=ws',link+'&alpn=h2',link+'&type=grpc&mode=multi',link+'&type=kcp'].join('\n'))
  assert.equal(p.nodes.length,4)
  assert.equal(p.duplicates,1)
  assert.equal(p.errors.length,2)
  assert(!p.errors.join('').includes('fake'))
})

test('XHTTP options survive import and reload, unsafe fields fail closed',()=>{
  const query='?security=tls&type=xhttp&mode=packet-up&extra='+encodeURIComponent(JSON.stringify({xPaddingBytes:'100-200',noGRPCHeader:true,xmux:{maxConcurrency:4}}))
  const link='vless://'+UUID_A+'@example.org'
  const cfg=normalizeNode(parseShareLink(link+query)).config
  assert.equal(cfg.transport.mode,'packet-up')
  assert.equal(cfg.transport.extra.xmux.maxConcurrency,4)
  assert.throws(()=>parseShareLink(link+'?type=xhttp&extra=%7Bbad'))
  for(const q of ['type=grpc&authority=custom','type=grpc&mode=multi','fm=mask','type=raw&headerType=http','type=kcp&seed=abc','ech=abc','type=xhttp&extra='+encodeURIComponent('{"downloadSettings":{}}')]){
    assert.throws(()=>parseShareLink(link+'?'+q))
  }
})

test('VMess implicit TCP header is empty, explicit unsupported masks are rejected',()=>{
 const link=(type)=>'vmess://'+Buffer.from(JSON.stringify({id:UUID_A,add:'example.org',port:443,net:'tcp',type})).toString('base64')
 assert.equal(parseShareLink(link()).config.transport,undefined)
 assert.throws(()=>parseShareLink(link('srtp')))
})
