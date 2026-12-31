'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const {
  buildSingboxConfig,
  buildCoreConfig,
  generateSecret,
} = require('../generate.cjs');
const { DEFAULT_SETTINGS, ROUTE_PRESETS, getRouteGroups, getCustomRules } = require('../presets.cjs');
const { parseShareLink, normalizeNode } = require('../nodes.cjs');
const { DNS_PRIVATE_DOMAIN_SUFFIXES } = require('../dns.cjs');
const {
  RULESET_DIR,
  SINGBOX_BIN,
  HAS_CORES,
  makeTempDir,
  rmrf,
} = require('./_helpers.cjs');

// Synthetic fixtures only — never real credentials.
const UUID_A = '11111111-1111-1111-1111-111111111111';
const UUID_B = '22222222-2222-2222-2222-222222222222';
const UUID_C = '33333333-3333-3333-3333-333333333333';
const PBK = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ';

const ALL_SRS = [
  ...new Set([
    ...ROUTE_PRESETS.flatMap((p) => p.srs.map((s) => (s.endsWith('.srs') ? s : `${s}.srs`))),
    'geosite-geolocation-!cn.srs',
  ]),
];

function makeDummyRulesetDir(t) {
  const dir = makeTempDir('pbox-rs-');
  for (const file of ALL_SRS) fs.writeFileSync(path.join(dir, file), '');
  t.after(() => rmrf(dir));
  return dir;
}

const nodeA = normalizeNode({
  id: 'node-a',
  name: 'Node-A',
  type: 'vless',
  server: '192.0.2.10',
  serverPort: 443,
  enabled: true,
  config: JSON.stringify({
    type: 'vless',
    tag: 'internal-tag-a',
    server: '192.0.2.10',
    server_port: 443,
    uuid: UUID_A,
    tls: {
      enabled: true,
      server_name: 'a.example.com',
      insecure: true,
      alpn: ['http/1.1'],
      utls: { enabled: true, fingerprint: 'chrome' },
    },
    transport: { type: 'ws', path: '/?ed=2048', headers: { Host: 'a.example.com' } },
  }),
});

const nodeB = normalizeNode({
  id: 'node-b',
  name: 'Node-B',
  type: 'vless',
  server: '203.0.113.10',
  serverPort: 443,
  enabled: true,
  config: {
    uuid: UUID_B,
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
  },
});

const nodeC = normalizeNode({
  ...parseShareLink(
    'trojan://p%40ss@tr.example.com:443?security=tls&sni=tr.example.com&type=ws&host=tr.example.com&path=%2Ftr&fp=chrome#Node-C',
  ),
  id: 'node-c',
  enabled: true,
});

const nodeD = normalizeNode({
  ...parseShareLink(
    'hysteria2://hy-pass@hy.example.com:443?sni=hy.example.com&obfs=salamander&obfs-password=obfs-pass&alpn=h3&up=100&down=200#Node-D',
  ),
  id: 'node-d',
  enabled: true,
});

const nodeOff = {
  ...nodeA,
  id: 'node-off',
  name: 'Node-Off',
  enabled: false,
};

const CUSTOM_RULES = [
  { id: 'c-domain', type: 'domain', value: 'exact.example.com', target: 'direct', enabled: true },
  { id: 'c-suffix', type: 'domain_suffix', value: '*.corp.example.com, .inner.example.org', target: 'node-b', enabled: true },
  { id: 'c-keyword', type: 'domain_keyword', value: 'tracker', target: 'reject', enabled: true },
  { id: 'c-cidr', type: 'ip_cidr', value: '10.0.0.0/8, 2001:db8::/32', target: 'proxy', enabled: true },
  { id: 'c-disabled', type: 'domain', value: 'disabled.example.com', target: 'proxy', enabled: false },
  { id: 'c-bad-cidr', type: 'ip_cidr', value: 'not-a-cidr', target: 'proxy', enabled: true },
];

function baseArgs(t, overrides = {}) {
  const dummyDir = makeDummyRulesetDir(t);
  const dataDir = makeTempDir('pbox-data-');
  t.after(() => rmrf(dataDir));
  const args = {
    nodes: [nodeA, nodeB, nodeC, nodeD, nodeOff],
    groups: getRouteGroups({}),
    customRules: CUSTOM_RULES,
    settings: { ...DEFAULT_SETTINGS, mixedPort: 17890 },
    secret: 'unit-test-secret',
    controllerPort: 19090,
    rulesetDir: dummyDir,
    dataDir,
    mode: 'rule',
    tun: false,
  };
  return { ...args, ...overrides };
}

function vmessLink() {
  const payload = {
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
  };
  return 'vmess://' + Buffer.from(JSON.stringify(payload)).toString('base64');
}

test('buildSingboxConfig: rule mode outbounds, selector, direct', (t) => {
  const cfg = buildSingboxConfig(baseArgs(t));
  assert.deepEqual(Object.keys(cfg), ['log', 'inbounds', 'outbounds', 'route', 'experimental']);
  assert.deepEqual(cfg.log, { level: 'info', timestamp: true });
  assert.deepEqual(cfg.inbounds, [
    { type: 'mixed', tag: 'mixed-in', listen: '127.0.0.1', listen_port: 17890 },
  ]);
  assert.equal(cfg.outbounds.length, 6, '4 enabled nodes + selector + direct');
  assert.deepEqual(
    cfg.outbounds.slice(0, 4).map((o) => o.tag),
    ['Node-A', 'Node-B', 'Node-C', 'Node-D'],
  );
  const a = cfg.outbounds[0];
  assert.equal(a.type, 'vless');
  assert.equal(a.server, '192.0.2.10');
  assert.equal(a.server_port, 443);
  assert.equal(a.uuid, UUID_A);
  assert.equal(a.transport.path, '/');
  assert.equal(a.transport.max_early_data, 2048);
  assert.equal(a.transport.early_data_header_name, 'Sec-WebSocket-Protocol');
  assert.equal(a.transport.headers.Host, 'a.example.com');

  const b = cfg.outbounds[1];
  assert.equal(b.flow, 'xtls-rprx-vision');
  assert.deepEqual(b.tls.reality, { enabled: true, public_key: PBK, short_id: '152417' });
  assert.equal(b.transport, undefined);

  assert.deepEqual(cfg.outbounds[4], {
    type: 'selector',
    tag: 'proxy',
    outbounds: ['Node-A', 'Node-B', 'Node-C', 'Node-D'],
    default: 'Node-A',
  });
  assert.deepEqual(cfg.outbounds[5], { type: 'direct', tag: 'direct' });
});

test('buildSingboxConfig: rule order = sniff, private-direct, encrypted-DNS block, custom, presets, fallback', (t) => {
  const cfg = buildSingboxConfig(baseArgs(t));
  const rules = cfg.route.rules;
  assert.deepEqual(rules[0], { action: 'sniff', inbound: ['mixed-in'], timeout: '1s' });
  assert.deepEqual(rules[1], { ip_is_private: true, outbound: 'direct' });
  assert.deepEqual(rules[2], { port: 853, action: 'reject' });
  assert.equal(rules[3].action, 'reject');
  assert.ok(rules[3].domain.includes('dns.google') && rules[3].domain.includes('cloudflare-dns.com'));
  assert.deepEqual(rules[4], { domain: ['exact.example.com'], outbound: 'direct' });
  assert.deepEqual(rules[5], {
    domain_suffix: ['corp.example.com', 'inner.example.org'],
    outbound: 'Node-B',
  });
  assert.deepEqual(rules[6], { domain_keyword: ['tracker'], action: 'reject' });
  assert.deepEqual(rules[7], { ip_cidr: ['10.0.0.0/8', '2001:db8::/32'], outbound: 'proxy' });
  assert.equal(rules.length, 4 + 4 + 29, 'base 4 + 4 valid custom + 29 preset rule-sets');
  assert.equal(
    rules.some((r) => r.domain && r.domain.includes('disabled.example.com')),
    false,
  );
  // Ads -> reject (no outbound field)
  const ads = rules.find((r) => r.rule_set === 'geosite-category-ads-all');
  assert.deepEqual(ads, { rule_set: 'geosite-category-ads-all', action: 'reject' });
  // Presets default to proxy, cookie-cutter target proxy
  assert.deepEqual(rules.find((r) => r.rule_set === 'geosite-openai'), {
    rule_set: 'geosite-openai',
    outbound: 'proxy',
  });
  // cn-direct last, direct
  assert.deepEqual(rules[rules.length - 1], { rule_set: 'geoip-cn', outbound: 'direct' });
  const cnIndex = rules.findIndex((r) => r.rule_set === 'geosite-cn');
  assert.ok(cnIndex > rules.findIndex((r) => r.rule_set === 'geosite-apple'));
  assert.ok(cnIndex > rules.findIndex((r) => r.rule_set === 'geosite-google'));
  // contact ads is first preset rule
  assert.equal(rules.findIndex((r) => r.rule_set === 'geosite-category-ads-all'), 8);
});

test('buildSingboxConfig: rule_set definitions only cover referenced sets and are local binary', (t) => {
  const cfg = buildSingboxConfig(baseArgs(t));
  const tags = cfg.route.rule_set.map((r) => r.tag);
  assert.equal(new Set(tags).size, tags.length, 'no duplicate rule_set definitions');
  assert.equal(tags.length, 29);
  assert.ok(!tags.includes('geosite-geolocation-!cn'), 'unused rule-set must not be included');
  assert.ok(!tags.includes('geosite-steam@cn'), 'unused rule-set must not be included');
  for (const rs of cfg.route.rule_set) {
    assert.deepEqual(Object.keys(rs).sort(), ['format', 'path', 'tag', 'type']);
    assert.equal(rs.type, 'local');
    assert.equal(rs.format, 'binary');
    assert.ok(path.isAbsolute(rs.path));
    assert.ok(fs.existsSync(rs.path));
    assert.ok(rs.path.endsWith(`${rs.tag}.srs`));
  }
  const referenced = new Set();
  for (const rule of cfg.route.rules) if (rule.rule_set) referenced.add(rule.rule_set);
  assert.deepEqual([...referenced].sort(), [...tags].sort());
});

test('buildSingboxConfig: overrides decide targets, disabled groups emit no rules, ids map to node names', (t) => {
  const groups = getRouteGroups({
    routeGroups: [
      { id: 'ads', enabled: false },
      { id: 'google', target: 'direct' },
      { id: 'gaming', target: 'node-b' },
      { id: 'streaming', srs: ['geosite-youtube.srs'] },
      { id: 'apple', enabled: false },
    ],
  });
  const cfg = buildSingboxConfig(baseArgs(t, { groups }));
  const rules = cfg.route.rules;
  assert.equal(rules.some((r) => r.rule_set === 'geosite-category-ads-all'), false);
  assert.equal(rules.some((r) => r.rule_set === 'geosite-apple'), false);
  assert.deepEqual(
    rules.filter((r) => r.rule_set === 'geosite-google'),
    [{ rule_set: 'geosite-google', outbound: 'direct' }],
  );
  assert.deepEqual(
    rules.filter((r) => r.rule_set === 'geosite-steam' || r.rule_set === 'geosite-epicgames'),
    [
      { rule_set: 'geosite-steam', outbound: 'Node-B' },
      { rule_set: 'geosite-epicgames', outbound: 'Node-B' },
    ],
  );
  assert.equal(rules.filter((r) => r.rule_set === 'geosite-youtube').length, 1);
  assert.equal(rules.some((r) => r.rule_set === 'geosite-netflix'), false);
  // unknown node target degrades to selector
  const fallback = buildSingboxConfig(
    baseArgs(t, {
      groups: [{ id: 'google', enabled: true, target: 'deleted-node', srs: ['geosite-google.srs'] }],
      customRules: [],
    }),
  );
  assert.deepEqual(fallback.route.rules.find((r) => r.rule_set === 'geosite-google'), {
    rule_set: 'geosite-google',
    outbound: 'proxy',
  });
});

test('buildSingboxConfig: global and direct modes ignore groups + custom rules', (t) => {
  const global = buildSingboxConfig(baseArgs(t, { mode: 'global' }));
  assert.deepEqual(global.route.rules.slice(0, 2), [
    { action: 'sniff', inbound: ['mixed-in'], timeout: '1s' },
    { ip_is_private: true, outbound: 'direct' },
  ]);
  assert.deepEqual(global.route.rules[2], { port: 853, action: 'reject' });
  assert.equal(global.route.rules[3].action, 'reject');
  assert.ok(global.route.rules[3].domain.includes('dns.google'));
  assert.equal(global.route.rules.length, 4);
  assert.equal(global.route.final, 'proxy');
  assert.equal(global.route.rule_set, undefined);
  assert.equal(global.experimental.clash_api.default_mode, 'rule');

  const direct = buildSingboxConfig(baseArgs(t, { mode: 'direct' }));
  assert.deepEqual(direct.route.rules, [{ action: 'sniff', inbound: ['mixed-in'], timeout: '1s' }]);
  assert.equal(direct.route.final, 'direct');
  assert.equal(direct.route.rule_set, undefined);

  // mode arg overrides settings.mode; invalid mode falls back to rule
  const fromSettings = buildSingboxConfig(
    baseArgs(t, { mode: undefined, settings: { ...DEFAULT_SETTINGS, mode: 'direct' } }),
  );
  assert.equal(fromSettings.route.final, 'direct');
  const bogus = buildSingboxConfig(baseArgs(t, { mode: 'bogus' }));
  assert.equal(bogus.route.final, 'proxy');
  assert.equal(bogus.experimental.clash_api.default_mode, 'rule');
});

test('buildSingboxConfig: TUN adds inbound, DNS, hijack rules, resolver and DNS rule-sets', (t) => {
  const cfg = buildSingboxConfig(baseArgs(t, { tun: true }));
  assert.equal(cfg.inbounds.length, 2);
  const expectedTun = {
    type: 'tun',
    tag: 'tun-in',
    address: ['172.19.0.1/30', 'fdfe::1/126'],
    mtu: 9000,
    auto_route: true,
    strict_route: true,
    stack: 'gvisor',
  };
  if (process.platform === 'win32') expectedTun.interface_name = 'PBoxTun';
  assert.deepEqual(cfg.inbounds[1], expectedTun);
  if (process.platform !== 'win32') {
    assert.equal('interface_name' in cfg.inbounds[1], false, 'non-Windows must let sing-box auto-pick utun*');
  }
  assert.deepEqual(cfg.route.rules.slice(0, 5), [
    { action: 'sniff', inbound: ['mixed-in', 'tun-in'], timeout: '1s' },
    { protocol: 'dns', action: 'hijack-dns' },
    { port: 53, action: 'hijack-dns' },
    { ip_is_private: true, outbound: 'direct' },
    { port: 853, action: 'reject' },
  ]);
  assert.equal(cfg.route.rules[5].action, 'reject');
  assert.ok(cfg.route.rules[5].domain.includes('dns.google'));
  assert.deepEqual(cfg.route.rules[6], { domain: ['exact.example.com'], outbound: 'direct' });
  assert.equal(cfg.route.default_domain_resolver, 'dns-direct');
  assert.ok(cfg.dns);
  assert.deepEqual(cfg.dns.servers.map(s=>s.server),['1.1.1.1','8.8.8.8','223.5.5.5','1.12.12.12']);
  assert.ok(cfg.dns.servers.every(s=>s.type==='https' && s.tls.enabled && !s.tls.insecure));
  assert.equal(cfg.dns.final, 'dns-proxy');
  const tags = cfg.route.rule_set.map((r) => r.tag);
  assert.ok(tags.includes('geosite-cn'));
  // all DNS-referenced rule-sets have definitions
  for (const rule of cfg.dns.rules) if(rule.rule_set) assert.ok(tags.includes(rule.rule_set));
});

test('buildSingboxConfig: no TUN/DNS unless requested; direct-mode TUN uses direct DNS', (t) => {
  const plain = buildSingboxConfig(baseArgs(t));
  assert.equal(plain.inbounds.length, 1);
  assert.equal(plain.dns, undefined);
  assert.equal(plain.route.default_domain_resolver, undefined);
  assert.equal(plain.route.rules.some((r) => r.action === 'hijack-dns'), false);

  const directTun = buildSingboxConfig(baseArgs(t, { mode: 'direct', tun: true }));
  assert.equal(directTun.route.final, 'direct');
  assert.equal(directTun.dns.final,'dns-direct');
  assert.deepEqual(directTun.dns.servers.map(s=>s.server),['223.5.5.5','1.12.12.12']);
  assert.ok(directTun.dns.servers.every(s=>s.type==='https' && !s.detour));
  assert.equal(directTun.route.default_domain_resolver, 'dns-direct');
  assert.deepEqual(directTun.route.rules.map((r) => r.action || r.protocol || r.ip_is_private), [
    'sniff',
    'hijack-dns',
    'hijack-dns',
  ]);
});

test('buildSingboxConfig: default DNS block, resolver and hijack rules without TUN', (t) => {
  const cfg = buildSingboxConfig(baseArgs(t, { dns: {} }));
  assert.equal(cfg.dns.final, 'dns-proxy');
  assert.equal(cfg.dns.strategy, 'ipv4_only');
  assert.equal(cfg.dns.disable_cache, false);
  assert.equal(cfg.dns.cache_capacity, 4096);
  assert.deepEqual(cfg.dns.servers, [
    ['dns-proxy', '1.1.1.1', 'cloudflare-dns.com'],
    ['dns-proxy-2', '8.8.8.8', 'dns.google'],
    ['dns-direct', '223.5.5.5', 'dns.alidns.com'],
    ['dns-direct-2', '1.12.12.12', 'doh.pub'],
  ].map(([tag,server,server_name])=>({
    type:'https',tag,server,server_port:443,path:'/dns-query',
    tls:{enabled:true,server_name,insecure:false},...(tag.startsWith('dns-proxy')?{detour:'proxy'}:{}),
  })));
  // CN rule-set first, then private suffixes; no fakeip rule unless requested.
  assert.equal(cfg.dns.rules[0].rule_set,'geosite-cn');
  assert.deepEqual(cfg.dns.rules.filter(r=>r.rule_set).map(r=>r.server),['dns-direct','dns-direct-2']);
  assert.deepEqual(cfg.dns.rules.find(r=>r.domain_suffix).domain_suffix,[...DNS_PRIVATE_DOMAIN_SUFFIXES]);
  assert.equal(cfg.dns.rules.some(r=>r.server==='dns-fakeip'),false);
  assert.equal(cfg.route.default_domain_resolver, 'dns-direct');
  assert.ok(cfg.route.rule_set.some((r) => r.tag === 'geosite-cn'));
  assert.equal(cfg.inbounds.some((i) => i.tag === 'dns-in'), false);
  assert.deepEqual(cfg.route.rules.slice(0, 4), [
    { action: 'sniff', inbound: ['mixed-in'], timeout: '1s' },
    { protocol: 'dns', action: 'hijack-dns' },
    { port: 53, action: 'hijack-dns' },
    { ip_is_private: true, outbound: 'direct' },
  ]);
  // sing-box 1.14 rejects detour on direct DNS servers; only proxy servers get one.
  for (const server of cfg.dns.servers) {
    if (server.tag.startsWith('dns-direct')) assert.equal('detour' in server, false);
  }
});

test('buildSingboxConfig: DNS path follows the proxy mode (rule split, global proxy, direct direct)', (t) => {
  const rule = buildSingboxConfig(baseArgs(t, { mode: 'rule', dns: {} }));
  assert.equal(rule.dns.final, 'dns-proxy');
  assert.ok(rule.dns.rules.some((r) => r.rule_set === 'geosite-cn'));
  assert.ok(rule.dns.rules.some((r) => Array.isArray(r.domain_suffix)));
  assert.ok(rule.dns.servers.some((s) => s.tag === 'dns-proxy' && s.detour === 'proxy'));

  // Global mode ignores final=direct and the domestic/private direct exceptions.
  const global = buildSingboxConfig(baseArgs(t, { mode: 'global', dns: { final: 'direct' } }));
  assert.equal(global.dns.final, 'dns-proxy');
  assert.equal(global.dns.rules.some((r) => r.rule_set === 'geosite-cn'), false);
  assert.equal(global.dns.rules.some((r) => Array.isArray(r.domain_suffix)), false);
  assert.ok(global.dns.servers.some((s) => s.tag === 'dns-proxy' && s.detour === 'proxy'));
  // Direct servers remain for node/bootstrap resolution only.
  assert.ok(global.dns.servers.some((s) => s.tag === 'dns-direct' && !s.detour));

  // Direct mode ignores proxyInDirect/final and removes every proxy DNS server.
  const direct = buildSingboxConfig(baseArgs(t, { mode: 'direct', dns: { final: 'proxy', proxyInDirect: true } }));
  assert.equal(direct.dns.final, 'dns-direct');
  assert.equal(direct.dns.servers.some((s) => s.detour === 'proxy'), false);
  assert.ok(direct.dns.servers.some((s) => s.tag === 'dns-direct'));

  const directFake = buildSingboxConfig(baseArgs(t, { mode: 'direct', dns: { enableFakeIP: true } }));
  assert.equal(directFake.dns.servers.some((s) => s.tag === 'dns-fakeip'), false);
  assert.equal(directFake.dns.rules.some((r) => r.server === 'dns-fakeip'), false);
});

test('buildSingboxConfig: DNS protocols, backups, final, IPv6 and hostname bootstrap mapping', (t) => {
  const cfg = buildSingboxConfig(
    baseArgs(t, {
      dns: {
        final: 'direct',
        enableIPv6: true,
        proxyProtocol: 'tls',
        proxyServer: 'dns.google',
        proxyPort: 853,
        proxyServer2: '1.0.0.1',
        proxyServer3: '',
        directProtocol: 'quic',
        directServer: 'dns.adguard-dns.com',
        directPort: 853,
        directServer2: '9.9.9.9',
        directServer3: '',
      },
    }),
  );
  // hostname DNS servers get domain_resolver => an IP-literal direct server
  assert.deepEqual(cfg.dns.servers, [
    {
      type: 'tls',
      tag: 'dns-proxy',
      server: 'dns.google',
      server_port: 853,
      detour: 'proxy',
      domain_resolver: 'dns-direct-2',
    },
    { type: 'tls', tag: 'dns-proxy-2', server: '1.0.0.1', server_port: 853, detour: 'proxy' },
    {
      type: 'quic',
      tag: 'dns-direct',
      server: 'dns.adguard-dns.com',
      server_port: 853,
      domain_resolver: 'dns-direct-2',
    },
    { type: 'quic', tag: 'dns-direct-2', server: '9.9.9.9', server_port: 853 },
  ]);
  assert.equal(cfg.dns.final, 'dns-direct');
  assert.equal(cfg.dns.strategy, 'prefer_ipv4');
  assert.equal(cfg.route.default_domain_resolver, 'dns-direct');

  // every protocol maps to the matching sing-box server type
  const ports = { https: 443, tls: 853, quic: 853, udp: 53, tcp: 53 };
  for (const protocol of Object.keys(ports)) {
    const c = buildSingboxConfig(
      baseArgs(t, {
        dns: {
          proxyProtocol: protocol,
          proxyPort: ports[protocol],
          directProtocol: protocol,
          directPort: ports[protocol],
          directServer2: '',
          directServer3: '',
        },
      }),
    );
    const proxy = c.dns.servers.find((s) => s.tag === 'dns-proxy');
    const direct = c.dns.servers.find((s) => s.tag === 'dns-direct');
    assert.equal(proxy.type, protocol);
    assert.equal(proxy.server_port, ports[protocol]);
    assert.equal(proxy.detour, 'proxy');
    assert.equal(direct.type, protocol);
    assert.equal(direct.server_port, ports[protocol]);
    assert.equal('detour' in direct, false);
  }
});

test('buildSingboxConfig: hostname-only DNS servers get an appended bootstrap direct resolver', (t) => {
  const cfg = buildSingboxConfig(
    baseArgs(t, {
      dns: {
        proxyServer: 'dns.google',
        directProtocol: 'https',
        directServer: 'doh.pub',
        directPort: 443,
        directServer2: 'dns.alidns.com',
        directServer3: '',
      },
    }),
  );
  assert.deepEqual(
    cfg.dns.servers.map((s) => s.tag),
    ['dns-proxy', 'dns-proxy-2', 'dns-direct', 'dns-direct-2', 'dns-bootstrap'],
  );
  const byTag = Object.fromEntries(cfg.dns.servers.map((s) => [s.tag, s]));
  assert.deepEqual(byTag['dns-bootstrap'], {
    type: 'udp',
    tag: 'dns-bootstrap',
    server: '223.5.5.5',
    server_port: 53,
  });
  // every hostname server points at the bootstrap; no self-reference
  for (const tag of ['dns-proxy', 'dns-direct', 'dns-direct-2']) {
    assert.equal(byTag[tag].domain_resolver, 'dns-bootstrap');
  }
  assert.equal('domain_resolver' in byTag['dns-bootstrap'], false);
});

test('buildSingboxConfig: FakeIP adds server + A/AAAA rule AFTER CN/private direct rules', (t) => {
  const cfg = buildSingboxConfig(
    baseArgs(t, {
      dns: {
        enableFakeIP: true,
        enableIPv6: true,
        fakeipInet4Range: '10.0.0.0/8',
        fakeipInet6Range: 'fd00::/8',
        directServer2: '',
        directServer3: '',
      },
    }),
  );
  assert.deepEqual(cfg.dns.servers.find((s) => s.tag === 'dns-fakeip'), {
    type: 'fakeip',
    tag: 'dns-fakeip',
    inet4_range: '10.0.0.0/8',
    inet6_range: 'fd00::/8',
  });
  const rules = cfg.dns.rules;
  assert.equal(rules[0].rule_set,'geosite-cn');assert.equal(rules[0].server,'dns-direct');
  assert.deepEqual(rules.find(r=>r.domain_suffix).domain_suffix,[...DNS_PRIVATE_DOMAIN_SUFFIXES]);
  assert.deepEqual(rules.find(r=>r.server==='dns-fakeip'), { query_type: ['A', 'AAAA'], server: 'dns-fakeip' });
  assert.ok(rules.findIndex((r) => r.rule_set === 'geosite-cn') < rules.findIndex((r) => r.server === 'dns-fakeip'));
  assert.equal(cfg.dns.strategy, 'prefer_ipv4', 'IPv6 on => prefer_ipv4');

  // IPv6 off keeps ipv4_only and still emits both fakeip ranges
  const v4only = buildSingboxConfig(baseArgs(t, { dns: { enableFakeIP: true } }));
  assert.equal(v4only.dns.strategy, 'ipv4_only');
  assert.deepEqual(v4only.dns.servers.find((s) => s.tag === 'dns-fakeip'), {
    type: 'fakeip',
    tag: 'dns-fakeip',
    inet4_range: '198.18.0.0/15',
    inet6_range: 'fc00::/18',
  });
});

test('buildSingboxConfig: DNS listener adds a direct inbound and hijacks the configured port', (t) => {
  const cfg = buildSingboxConfig(
    baseArgs(t, {
      dns: { enableDNSListen: true, dnsListenAddress: '127.0.0.1', dnsListenPort: 15353 },
    }),
  );
  assert.equal(cfg.inbounds.length, 2);
  assert.deepEqual(cfg.inbounds[1], {
    type: 'direct',
    tag: 'dns-in',
    listen: '127.0.0.1',
    listen_port: 15353,
    network: 'udp',
  });
  assert.deepEqual(cfg.route.rules.slice(0, 4), [
    { action: 'sniff', inbound: ['mixed-in', 'dns-in'], timeout: '1s' },
    { inbound: ['dns-in'], action: 'hijack-dns' },
    { protocol: 'dns', action: 'hijack-dns' },
    { port: 53, action: 'hijack-dns' },
  ]);
  assert.equal(cfg.route.rules[4].ip_is_private, true);
  assert.equal(cfg.route.default_domain_resolver, 'dns-direct');

  // Port 53 is not duplicated and the inbound listens on the actual configured port.
  const on53 = buildSingboxConfig(
    baseArgs(t, { dns: { enableDNSListen: true, dnsListenPort: 53, dnsListenAddress: '::1' } }),
  );
  assert.equal(on53.inbounds[1].listen, '::1');
  assert.equal(on53.inbounds[1].listen_port, 53);
  assert.equal(on53.route.rules.filter((r) => r.port === 53 && r.action === 'hijack-dns').length, 1);
  assert.equal(on53.route.rules.some((r) => r.port === 53 && r.action === 'hijack-dns'), true);
});

test('buildSingboxConfig: enableDNSHijack=false drops global hijack rules; listener/TUN still hijack; DNS off ignores options', (t) => {
  const noHijack = buildSingboxConfig(baseArgs(t, { dns: { enableDNSHijack: false } }));
  assert.equal(noHijack.route.rules.some((r) => r.action === 'hijack-dns'), false);
  assert.deepEqual(noHijack.route.rules[1], { ip_is_private: true, outbound: 'direct' });

  // A DNS listener must never hijack unrelated traffic to the same remote port.
  const listenOnly = buildSingboxConfig(
    baseArgs(t, {
      dns: { enableDNSHijack: false, enableDNSListen: true, dnsListenPort: 15353 },
    }),
  );
  assert.deepEqual(listenOnly.route.rules.slice(0, 3), [
    { action: 'sniff', inbound: ['mixed-in', 'dns-in'], timeout: '1s' },
    { inbound: ['dns-in'], action: 'hijack-dns' },
    { ip_is_private: true, outbound: 'direct' },
  ]);
  assert.equal(listenOnly.route.rules.some((r) => r.protocol === 'dns'), false);

  // TUN always forces DNS hijacking (TUN DNS needs the DNS module).
  const tunNoHijack = buildSingboxConfig(baseArgs(t, { tun: true, dns: { enableDNSHijack: false } }));
  assert.deepEqual(tunNoHijack.route.rules.slice(0, 4), [
    { action: 'sniff', inbound: ['mixed-in', 'tun-in'], timeout: '1s' },
    { protocol: 'dns', action: 'hijack-dns' },
    { port: 53, action: 'hijack-dns' },
    { ip_is_private: true, outbound: 'direct' },
  ]);

  // Master switch off: a stale enableDNSListen/enableFakeIP must be ignored (no dns block/listener/hijack).
  const off = buildSingboxConfig(
    baseArgs(t, { dns: { enabled: false, enableDNSListen: true, enableFakeIP: true, enableDNSHijack: true } }),
  );
  assert.equal(off.dns, undefined);
  assert.equal(off.inbounds.length, 1);
  assert.equal(off.route.rules.some((r) => r.action === 'hijack-dns'), false);
  assert.equal(off.route.default_domain_resolver, undefined);
});

test('buildSingboxConfig: logLevel/tunStack settings and DNS cache flags', (t) => {
  const debugMixed = buildSingboxConfig(
    baseArgs(t, { tun: true, settings: { ...DEFAULT_SETTINGS, logLevel: 'debug', tunStack: 'mixed' } }),
  );
  assert.deepEqual(debugMixed.log, { level: 'debug', timestamp: true });
  assert.equal(debugMixed.inbounds.find((i) => i.tag === 'tun-in').stack, 'mixed');

  const warnSystem = buildSingboxConfig(
    baseArgs(t, { tun: true, settings: { ...DEFAULT_SETTINGS, logLevel: 'warn', tunStack: 'system' } }),
  );
  assert.equal(warnSystem.log.level, 'warn');
  assert.equal(warnSystem.inbounds.find((i) => i.tag === 'tun-in').stack, 'system');

  const invalid = buildSingboxConfig(
    baseArgs(t, { tun: true, settings: { ...DEFAULT_SETTINGS, logLevel: 'verbose', tunStack: 'lwip' } }),
  );
  assert.equal(invalid.log.level, 'info');
  assert.equal(invalid.inbounds.find((i) => i.tag === 'tun-in').stack, 'gvisor');

  const cacheOff = buildSingboxConfig(
    baseArgs(t, { dns: { disableCache: true, cacheCapacity: 8192 } }),
  );
  assert.equal(cacheOff.dns.disable_cache, true);
  assert.equal(cacheOff.dns.cache_capacity, 8192);
  const cacheOn = buildSingboxConfig(baseArgs(t, { dns: { disableCache: false, cacheCapacity: 1024 } }));
  assert.equal(cacheOn.dns.disable_cache, false);
  assert.equal(cacheOn.dns.cache_capacity, 1024);
});

test('buildSingboxConfig: DNS/log settings derive from state.dns/settings; explicit args win', (t) => {
  const state = {
    settings: { ...DEFAULT_SETTINGS, logLevel: 'error', tunStack: 'system' },
    dns: {
      final: 'direct',
      enableFakeIP: true,
      proxyProtocol: 'tcp',
      proxyServer: '8.8.4.4',
      directServer3: '223.6.6.6',
      proxyPort: 53,
      directServer2: '',
    },
    nodes: [],
    routeGroups: [],
    customRules: [],
  };
  const sb = buildSingboxConfig({ state, rulesetDir: makeDummyRulesetDir(t) });
  assert.equal(sb.log.level, 'error');
  assert.equal(sb.route.final, 'proxy');
  assert.equal(sb.dns.final, 'dns-direct');
  assert.equal(sb.dns.servers.find((s) => s.tag === 'dns-proxy').type, 'tcp');
  assert.ok(sb.dns.servers.some((s) => s.tag === 'dns-fakeip'));
  // directServer2 explicitly cleared => its backup slot is omitted (directServer3 remains)
  assert.equal(sb.dns.servers.some((s) => s.tag === 'dns-direct-2'), false);
  assert.ok(sb.dns.servers.some((s) => s.tag === 'dns-direct-3'));

  // args.dns wins over state.dns (even an empty object resets to DNS defaults)
  const overDns = buildSingboxConfig({ state, dns: {}, rulesetDir: makeDummyRulesetDir(t) });
  assert.equal(overDns.dns.final, 'dns-proxy');
  assert.equal(overDns.dns.servers.some((s) => s.tag === 'dns-fakeip'), false);
  const off = buildSingboxConfig({ state, dns: { enabled: false }, rulesetDir: makeDummyRulesetDir(t) });
  assert.equal(off.dns, undefined);

  // explicit args.settings wins over state.settings
  const overSettings = buildSingboxConfig({
    state,
    settings: { ...DEFAULT_SETTINGS, logLevel: 'debug', tunStack: 'mixed' },
    rulesetDir: makeDummyRulesetDir(t),
  });
  assert.equal(overSettings.log.level, 'debug');
});

test('buildSingboxConfig: allowLan, port fallback, cache_file and secret', (t) => {
  const lanArgs = baseArgs(t, {
    settings: { ...DEFAULT_SETTINGS, mixedPort: 18080, allowLan: true },
    controllerPort: 18081,
  });
  const lan = buildSingboxConfig(lanArgs);
  assert.equal(lan.inbounds[0].listen, '0.0.0.0');
  assert.equal(lan.inbounds[0].listen_port, 18080);
  assert.equal(lan.experimental.clash_api.external_controller, '127.0.0.1:18081');
  assert.equal(lan.experimental.clash_api.secret, 'unit-test-secret');
  assert.equal(lan.experimental.clash_api.default_mode, 'rule');
  const expectedCache = path.join(lanArgs.dataDir, 'cache.db');
  assert.equal(lan.experimental.cache_file.enabled, true);
  assert.equal(lan.experimental.cache_file.path, expectedCache);

  const badPort = buildSingboxConfig(
    baseArgs(t, { settings: { ...DEFAULT_SETTINGS, mixedPort: 'nope' }, secret: undefined, dataDir: undefined }),
  );
  assert.equal(badPort.inbounds[0].listen_port, 7890);
  assert.deepEqual(badPort.experimental.cache_file, { enabled: false });
  assert.match(badPort.experimental.clash_api.secret, /^[0-9a-f]{48}$/);
  assert.equal(buildSingboxConfig(baseArgs(t, { secret: undefined })).experimental.clash_api.secret.length, 48);
  const s1 = generateSecret();
  const s2 = generateSecret();
  assert.match(s1, /^[0-9a-f]{48}$/);
  assert.notEqual(s1, s2);
});

test('buildSingboxConfig: duplicate, disabled and reserved node names are skipped safely', (t) => {
  const reserved = normalizeNode({
    ...parseShareLink(`vless://${UUID_A}@reserved.example.com:443?security=tls&sni=reserved.example.com#proxy`),
    id: 'node-reserved',
    enabled: true,
  });
  const duplicate = { ...nodeA, id: 'node-dup' };
  const args = baseArgs(t, {
    nodes: [nodeA, duplicate, reserved, nodeC, nodeOff],
    groups: getRouteGroups({ routeGroups: [{ id: 'gaming', target: 'node-dup' }] }),
    customRules: [],
  });
  const cfg = buildSingboxConfig(args);
  assert.deepEqual(
    cfg.outbounds.slice(0, -2).map((o) => o.tag),
    ['Node-A', 'Node-C'],
  );
  assert.deepEqual(cfg.outbounds[cfg.outbounds.length - 2].outbounds, ['Node-A', 'Node-C']);
  // target by duplicate id resolves to the kept first node
  assert.deepEqual(
    cfg.route.rules.find((r) => r.rule_set === 'geosite-steam'),
    { rule_set: 'geosite-steam', outbound: 'Node-A' },
  );
  // buildSingboxConfig must not mutate its inputs
  assert.equal(args.nodes[0].config.tag, undefined);
  assert.ok(!('tag' in args.nodes[0].config));
});

test('buildSingboxConfig: no enabled nodes still produces a valid selector fallback', (t) => {
  const cfg = buildSingboxConfig(baseArgs(t, { nodes: [nodeOff], groups: [] }));
  assert.deepEqual(cfg.outbounds, [
    { type: 'selector', tag: 'proxy', outbounds: ['direct'], default: 'direct' },
    { type: 'direct', tag: 'direct' },
  ]);
  assert.equal(cfg.route.final, 'proxy');
  assert.deepEqual(cfg.route.rules[0], { action: 'sniff', inbound: ['mixed-in'], timeout: '1s' });
});

test('buildSingboxConfig: derives args from state and merges settings precedence', (t) => {
  const rulesetDir = makeDummyRulesetDir(t);
  const state = {
    settings: { ...DEFAULT_SETTINGS, mixedPort: 18100, mode: 'global', tun: false },
    nodes: [nodeA, nodeB],
    routeGroups: [{ id: 'ads', enabled: false }],
    customRules: [{ id: 'x', type: 'domain', value: 'state.example.com', target: 'direct', enabled: true }],
  };
  const cfg = buildSingboxConfig({ state, rulesetDir });
  assert.equal(cfg.inbounds[0].listen_port, 18100);
  assert.equal(cfg.route.final, 'proxy');
  assert.equal(cfg.route.rules.some((r) => r.rule_set === 'geosite-category-ads-all'), false, 'state override applied');
  assert.equal(cfg.route.rules.some((r) => r.domain && r.domain.includes('state.example.com')), false, 'global ignores custom');
  const cfgRule = buildSingboxConfig({
    state: { ...state, settings: { ...state.settings, mode: 'rule' } },
    rulesetDir,
  });
  assert.ok(cfgRule.route.rules.some((r) => r.domain && r.domain.includes('state.example.com')));
  // explicit args win over state
  const cfgOverride = buildSingboxConfig({ state, groups: [], nodes: [nodeC], rulesetDir });
  assert.deepEqual(
    cfgOverride.outbounds.slice(0, -2).map((o) => o.tag),
    ['Node-C'],
  );
});

test('buildSingboxConfig: missing rule-set files or rulesetDir fail closed; invalid nodes throw with name', (t) => {
  const args = baseArgs(t);
  fs.rmSync(path.join(args.rulesetDir, 'geosite-cn.srs'));
  assert.throws(() => buildSingboxConfig(args), /rule-set file not found: .*geosite-cn\.srs/);
  assert.throws(() => buildSingboxConfig({ ...baseArgs(t), rulesetDir: undefined, dataDir: undefined }), /requires rulesetDir/);
  // mode global/direct don't need rule-set files at all
  assert.doesNotThrow(() => buildSingboxConfig({ ...baseArgs(t), mode: 'global', rulesetDir: undefined, dataDir: undefined }));
  assert.throws(
    () => buildSingboxConfig({ ...baseArgs(t), nodes: [{ ...nodeA, config: { type: 'vless' } }] }),
    /Invalid node: .*Node-A.*missing required field "uuid"/,
  );
});

test('buildCoreConfig accepts only sing-box and rejects unknown core types', (t) => {
  const args = baseArgs(t);
  const sb = buildSingboxConfig(args);
  assert.deepEqual(buildCoreConfig('singbox', args), sb);
  assert.deepEqual(buildCoreConfig('sing-box', args), sb);
  assert.deepEqual(buildCoreConfig(' SingBox ', args), sb);
  // fall back to settings.coreType / state.settings.coreType when coreType is omitted
  assert.deepEqual(
    buildCoreConfig(undefined, { ...args, settings: { ...args.settings, coreType: 'singbox' } }),
    sb,
  );
  const noSettingCore = { ...args, settings: { ...args.settings, coreType: undefined } };
  assert.deepEqual(
    buildCoreConfig(undefined, { ...noSettingCore, state: { settings: { coreType: 'sing-box' } } }),
    sb,
  );
  assert.deepEqual(
    buildCoreConfig(null, { ...noSettingCore, state: { settings: { coreType: 'sing-box' } } }),
    sb,
  );
  // Anything else must fail loudly (removed aliases are not silently accepted).
  const removedCore = ['mi', 'homo'].join('');
  for (const bad of ['xray', 'clash', 'meta', 'sing_box', 'v2ray', removedCore, '']) {
    assert.throws(
      () => buildCoreConfig(bad, args),
      (err) => err instanceof Error && err.message.includes(`Unsupported core type "${bad}"`),
      `${JSON.stringify(bad)} should be rejected`,
    );
  }
  assert.throws(
    () => buildCoreConfig(undefined, { ...args, settings: { ...args.settings, coreType: removedCore } }),
    /Unsupported core type/,
  );
  assert.throws(
    () => buildCoreConfig(undefined, { ...noSettingCore, state: { settings: { coreType: removedCore } } }),
    /Unsupported core type/,
  );
});

// ---------------------------------------------------------------------------
// Real-core schema validation (sing-box check only)
// ---------------------------------------------------------------------------

const canValidateCores = HAS_CORES;

function runSingboxCheck(file) {
  try {
    execFileSync(SINGBOX_BIN, ['check', '-c', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20000 });
  } catch (err) {
    assert.fail(`sing-box check failed: ${(err.stderr || err.stdout || err.message || '').slice(-1200)}`);
  }
}

test('real sing-box validates generated rule/global/direct and TUN configs', { skip: !canValidateCores && 'cores or rulesets not available' }, (t) => {
  const dir = makeTempDir('pbox-validate-');
  t.after(() => rmrf(dir));

  const links = [
    `vless://${UUID_A}@example.com:443?security=tls&sni=ws.example.com&fp=chrome&type=ws&host=ws.example.com&path=%2Fws%3Fed%3D2048&alpn=http%2F1.1&allowInsecure=1#VLESS-WS`,
    `vless://${UUID_B}@203.0.113.10:443?security=reality&sni=www.microsoft.com&fp=chrome&pbk=${PBK}&sid=152417&flow=xtls-rprx-vision&type=tcp#VLESS-Reality`,
    'trojan://p%40ss@tr.example.com:443?security=tls&sni=tr.example.com&type=ws&host=tr.example.com&path=%2Ftr&allowInsecure=1&fp=chrome#Trojan-WS',
    'hysteria2://hy-pass@hy.example.com:443?sni=hy.example.com&insecure=1&obfs=salamander&obfs-password=obfs-pass&alpn=h3&up=100&down=200#HY2',
    `tuic://${UUID_C}:tpass@tuic.example.com:443?sni=tuic.example.com&alpn=h3&congestion_control=bbr&udp_relay_mode=native&allow_insecure=1#TUIC`,
    'ss://' + Buffer.from('aes-128-gcm:sspass').toString('base64') + '@ss.example.com:8388/?plugin=obfs-local%3Bobfs%3Dhttp%3Bobfs-host%3Dobfs.example.com#SS',
    vmessLink(),
  ];
  const nodes = links.map((link, i) => normalizeNode({ ...parseShareLink(link), id: `n-${i}`, enabled: true }));
  const customRules = [
    { id: 'c1', type: 'domain_suffix', value: 'corp.example.com', target: 'n-1', enabled: true },
    { id: 'c2', type: 'ip_cidr', value: '2001:db8::/32', target: 'reject', enabled: true },
    { id: 'c3', type: 'domain_keyword', value: 'tracker', target: 'direct', enabled: true },
  ];
  const base = {
    nodes,
    groups: getRouteGroups({}),
    customRules,
    settings: { ...DEFAULT_SETTINGS, mixedPort: 17890 },
    dns: {},
    secret: 'validation-secret',
    controllerPort: 19090,
    rulesetDir: RULESET_DIR,
    dataDir: dir,
  };
  for (const mode of ['rule', 'global', 'direct']) {
    for (const tun of [false, true]) {
      const name = `${mode}-tun-${tun}`;
      const sbConfig = buildSingboxConfig({ ...base, mode, tun });
      const sbFile = path.join(dir, `sb-${name}.json`);
      fs.writeFileSync(sbFile, JSON.stringify(sbConfig, null, 2));
      runSingboxCheck(sbFile);
    }
  }
});

test('real sing-box validates DNS protocol/fakeip/listen/cache/logLevel/tunStack variants', { skip: !canValidateCores && 'cores or rulesets not available' }, (t) => {
  const dir = makeTempDir('pbox-validate-dns-');
  t.after(() => rmrf(dir));

  const base = {
    nodes: [nodeA, nodeB, nodeC, nodeD],
    groups: getRouteGroups({}),
    customRules: CUSTOM_RULES,
    settings: { ...DEFAULT_SETTINGS, mixedPort: 17890 },
    secret: 'validation-secret',
    controllerPort: 19090,
    rulesetDir: RULESET_DIR,
    dataDir: dir,
    dns: {},
    mode: 'rule',
    tun: false,
  };
  const withSettings = (extra) => ({ ...DEFAULT_SETTINGS, ...extra });
  // Default/tun/mode combinations are covered by the test above (which keeps the legacy
  // behavior when dns is omitted).  This matrix focuses on DNS-specific variants.
  const variants = {
    'dns-off': { dns: { enabled: false } },
    'dns-off-tun': { dns: { enabled: false }, tun: true },
    'proxy-tls': { dns: { proxyProtocol: 'tls', proxyServer: '1.0.0.1', proxyPort: 853 } },
    'proxy-quic': { dns: { proxyProtocol: 'quic', proxyServer: 'dns.adguard-dns.com', proxyPort: 853 } },
    'proxy-udp': { dns: { proxyProtocol: 'udp', proxyServer: '8.8.8.8' } },
    'proxy-tcp': { dns: { proxyProtocol: 'tcp', proxyServer: '8.8.4.4' } },
    'direct-tls': { dns: { directProtocol: 'tls', directServer: '223.5.5.5', directPort: 853 } },
    'direct-https-hostname': {
      dns: { directProtocol: 'https', directServer: 'dns.alidns.com', directPort: 443 },
    },
    'direct-quic-hostname': {
      dns: { directProtocol: 'quic', directServer: 'dns.adguard-dns.com', directPort: 853 },
    },
    'direct-tcp': { dns: { directProtocol: 'tcp', directServer: '223.5.5.5' } },
    'hostname-bootstrap': {
      dns: {
        proxyProtocol: 'https',
        proxyServer: 'dns.google',
        directProtocol: 'https',
        directServer: 'doh.pub',
        directServer2: 'dns.alidns.com',
        directServer3: '',
      },
    },
    backups: {
      dns: {
        proxyServer2: '1.0.0.1',
        proxyServer3: 'dns.google',
        directServer2: '8.8.8.8',
        directServer3: '9.9.9.9',
      },
    },
    fakeip: { dns: { enableFakeIP: true } },
    'fakeip-ipv6': { dns: { enableFakeIP: true, enableIPv6: true } },
    listen: { dns: { enableDNSListen: true, dnsListenPort: 15353 } },
    'listen-ipv6': {
      dns: { enableDNSListen: true, dnsListenAddress: '::1', dnsListenPort: 15353 },
    },
    'listen-hijack-off': {
      dns: { enableDNSListen: true, enableDNSHijack: false, dnsListenPort: 15353 },
    },
    'hijack-off': { dns: { enableDNSHijack: false } },
    'fakeip-listen': {
      dns: { enableFakeIP: true, enableDNSListen: true, dnsListenPort: 15353 },
    },
    'final-direct': { dns: { final: 'direct' } },
    'no-cache': { dns: { disableCache: true } },
    'log-warn': { settings: withSettings({ logLevel: 'warn' }) },
    'tun-system': { tun: true, settings: withSettings({ tunStack: 'system' }) },
    'tun-mixed': { tun: true, settings: withSettings({ tunStack: 'mixed' }) },
    'tun-fakeip-debug-mixed': {
      tun: true,
      dns: { enableFakeIP: true },
      settings: withSettings({ logLevel: 'debug', tunStack: 'mixed' }),
    },
  };
  for (const [name, overrides] of Object.entries(variants)) {
    const sbFile = path.join(dir, `sb-dns-${name}.json`);
    fs.writeFileSync(sbFile, JSON.stringify(buildSingboxConfig({ ...base, ...overrides }), null, 2));
    runSingboxCheck(sbFile);
  }
});

// ── Dedicated local HTTP / SOCKS5 inbounds ────────────────────────────────

test('dedicated HTTP/SOCKS inbounds: disabled by default, custom ports + allowLan, conflict fails closed', (t) => {
  const base = baseArgs(t, { nodes: [], groups: [], customRules: [], mode: 'global' });

  const off = buildSingboxConfig(base);
  assert.deepEqual(
    off.inbounds.map((i) => [i.type, i.tag, i.listen_port]),
    [['mixed', 'mixed-in', 17890]],
  );
  assert.deepEqual(off.route.rules.find((r) => r.action === 'sniff').inbound, ['mixed-in']);

  const on = buildSingboxConfig({
    ...base,
    settings: {
      ...DEFAULT_SETTINGS,
      mixedPort: 17890,
      socksPortEnabled: true,
      socksPort: 17891,
      httpPortEnabled: true,
      httpPort: 17892,
      allowLan: true,
    },
  });
  assert.deepEqual(
    on.inbounds.map((i) => ({ type: i.type, tag: i.tag, listen: i.listen, port: i.listen_port })),
    [
      { type: 'mixed', tag: 'mixed-in', listen: '0.0.0.0', port: 17890 },
      { type: 'socks', tag: 'socks-in', listen: '0.0.0.0', port: 17891 },
      { type: 'http', tag: 'http-in', listen: '0.0.0.0', port: 17892 },
    ],
  );
  assert.deepEqual(
    on.route.rules.find((r) => r.action === 'sniff').inbound,
    ['mixed-in', 'socks-in', 'http-in'],
  );

  // Loopback-only default when allowLan is off.
  const local = buildSingboxConfig({
    ...base,
    settings: {
      ...DEFAULT_SETTINGS,
      mixedPort: 17890,
      socksPortEnabled: true,
      socksPort: 17891,
      httpPortEnabled: true,
      httpPort: 17892,
      allowLan: false,
    },
  });
  assert.ok(local.inbounds.every((i) => i.listen === '127.0.0.1'));

  // Conflicting enabled ports must throw a clear error instead of spawning a
  // core that would fail to bind.
  assert.throws(
    () =>
      buildSingboxConfig({
        ...base,
        settings: { ...DEFAULT_SETTINGS, mixedPort: 17890, httpPortEnabled: true, httpPort: 17890 },
      }),
    /端口冲突：混合端口与本地 HTTP 端口不能相同（17890）/,
  );
  assert.throws(
    () =>
      buildSingboxConfig({
        ...base,
        settings: {
          ...DEFAULT_SETTINGS,
          mixedPort: 17890,
          socksPortEnabled: true,
          socksPort: 17891,
          httpPortEnabled: true,
          httpPort: 17891,
        },
      }),
    /端口冲突：本地 SOCKS5 端口与本地 HTTP 端口不能相同（17891）/,
  );
  // Disabled listeners do not conflict.
  const disabledClash = buildSingboxConfig({
    ...base,
    settings: { ...DEFAULT_SETTINGS, mixedPort: 17890, socksPort: 17890, httpPort: 17890 },
  });
  assert.equal(disabledClash.inbounds.length, 1);
});

test('real sing-box validates dedicated HTTP/SOCKS inbound config', { skip: !canValidateCores && 'cores or rulesets not available' }, (t) => {
  const dir = makeTempDir('pbox-local-in-');
  t.after(() => rmrf(dir));
  const args = baseArgs(t, {
    rulesetDir: RULESET_DIR,
    settings: {
      ...DEFAULT_SETTINGS,
      mixedPort: 17890,
      socksPortEnabled: true,
      socksPort: 17891,
      httpPortEnabled: true,
      httpPort: 17892,
    },
  });
  const file = path.join(dir, 'local-inbounds.json');
  fs.writeFileSync(file, JSON.stringify(buildSingboxConfig(args), null, 2));
  runSingboxCheck(file);
});

test('CF Worker dynamic ECH survives URI import, share and DNS-off runtime and probe',t=>{
  const probe = require('../../node-probe.cjs')
  const {shareNode}=require('../node-share.cjs')
  for (const kind of ['vless','trojan']) {
    const url=kind+'://'+UUID_A+'@192.0.2.5:443?type=ws&security=tls&fp=chrome&sni=demo.example&host=demo.example&path=%2Fws%3Fed%3D2048&ech=1&ech_query_server_name=ech.example#test'
    const node={...parseShareLink(url),enabled:true,id:'test'}
    assert.deepEqual(node.config.tls.ech,{enabled:true,query_server_name:'ech.example'})
    assert.deepEqual(parseShareLink(shareNode(node)).config.tls.ech,node.config.tls.ech)
    const cfg=buildSingboxConfig(baseArgs(t,{nodes:[node],mode:'global',dns:{enabled:false}}))
    const p=probe.config([node],[30234],30304,'sample')
    for(const config of [cfg,p]){
      assert.ok(config.route.default_domain_resolver)
      assert.equal(config.outbounds.find(o=>o.type===kind).tls.ech.query_server_name,'ech.example')
    }
    assert.throws(()=>parseShareLink(url.replace('ech.example','https://example.invalid')))
    assert.throws(()=>parseShareLink(url.replace('ech=1','ech=abc')))
  }
})
