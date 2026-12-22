'use strict';

/**
 * Unit tests for electron/config/dns.cjs:
 *   - DEFAULT_DNS contract + normalizeDnsConfig (graceful, strict ports/CIDRs, idempotent)
 *   - sing-box DNS helpers (tags, server shapes, proxy detour, protocol mapping)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_DNS,
  normalizeDnsConfig,
  DNS_PROTOCOLS,
  DNS_FINALS,
  DNS_PROTOCOL_DEFAULT_PORTS,
  MIN_CACHE_CAPACITY,
  MAX_CACHE_CAPACITY,
  DNS_PRIVATE_DOMAIN_SUFFIXES,
  isDnsProtocol,
  defaultDnsPort,
  isIpAddress,
  dnsServerTag,
  dnsServerSpecs,
  singboxDnsServer,
  singboxDnsServers,
} = require('../dns.cjs');

const DEFAULT_KEYS = [
  'enabled',
  'final',
  'proxyInDirect',
  'proxyProtocol',
  'proxyServer',
  'proxyPort',
  'proxyServer2',
  'proxyServer3',
  'directProtocol',
  'directServer',
  'directPort',
  'directServer2',
  'directServer3',
  'enableIPv6',
  'enableFakeIP',
  'fakeipInet4Range',
  'fakeipInet6Range',
  'enableDNSHijack',
  'enableDNSListen',
  'dnsListenAddress',
  'dnsListenPort',
  'disableCache',
  'cacheCapacity',
];

test('DEFAULT_DNS: frozen, exactly the DnsConfig contract shape and defaults', () => {
  assert.ok(Object.isFrozen(DEFAULT_DNS));
  assert.deepEqual(Object.keys(DEFAULT_DNS), DEFAULT_KEYS);
  assert.deepEqual(DEFAULT_DNS, {
    enabled: true,
    final: 'proxy',
    proxyInDirect:false,
    proxyProtocol: 'https',
    proxyServer: '1.1.1.1',
    proxyPort: 443,
    proxyServer2: '8.8.8.8',
    proxyServer3: '',
    directProtocol: 'https',
    directServer: '223.5.5.5',
    directPort: 443,
    directServer2: '1.12.12.12',
    directServer3: '',
    enableIPv6: false,
    enableFakeIP: false,
    fakeipInet4Range: '198.18.0.0/15',
    fakeipInet6Range: 'fc00::/18',
    enableDNSHijack: true,
    enableDNSListen: false,
    dnsListenAddress: '127.0.0.1',
    dnsListenPort: 5353,
    disableCache: false,
    cacheCapacity: 4096,
  });
  // normalize returns fresh plain objects, never the frozen singleton
  const fresh = normalizeDnsConfig();
  assert.deepEqual(fresh, DEFAULT_DNS);
  assert.notEqual(fresh, DEFAULT_DNS);
  assert.equal(Object.isFrozen(fresh), false);
});

test('normalizeDnsConfig: undefined/null/garbage/partial are graceful', () => {
  assert.deepEqual(normalizeDnsConfig(undefined), { ...DEFAULT_DNS });
  assert.deepEqual(normalizeDnsConfig(null), { ...DEFAULT_DNS });
  assert.deepEqual(normalizeDnsConfig('not-an-object'), { ...DEFAULT_DNS });
  assert.deepEqual(normalizeDnsConfig([]), { ...DEFAULT_DNS });
  assert.deepEqual(normalizeDnsConfig(42), { ...DEFAULT_DNS });
  assert.deepEqual(normalizeDnsConfig({}), { ...DEFAULT_DNS });
  // unknown keys are dropped (the output always has exactly the contract keys)
  const withExtra = normalizeDnsConfig({ bogusKey: 'x', enabled: false, whatever: 1 });
  assert.deepEqual(Object.keys(withExtra), DEFAULT_KEYS);
  assert.equal(withExtra.enabled, false);

  // partial: missing ports follow the selected protocol's standard port
  const tls = normalizeDnsConfig({ proxyProtocol: 'tls' });
  assert.equal(tls.proxyProtocol, 'tls');
  assert.equal(tls.proxyPort, 853);
  assert.equal(tls.directProtocol, 'https');
  assert.equal(tls.directPort, 443);
  assert.equal(tls.proxyServer, '1.1.1.1');
  // ... but an explicitly supplied port is preserved even if non-standard
  assert.equal(normalizeDnsConfig({ proxyProtocol: 'tls', proxyPort: 443 }).proxyPort, 443);
  assert.equal(normalizeDnsConfig({ directProtocol: 'tcp' }).directPort, 53);
  assert.equal(normalizeDnsConfig({ directProtocol: 'https' }).directPort, 443);
  assert.equal(normalizeDnsConfig({ directProtocol: 'quic' }).directPort, 853);
});

test('normalizeDnsConfig: protocols and final fall back; strings are trimmed/lowercased', () => {
  const cfg = normalizeDnsConfig({
    proxyProtocol: '  HTTPS  ',
    directProtocol: 'Tcp',
    final: '  DIRECT ',
  });
  assert.equal(cfg.proxyProtocol, 'https');
  assert.equal(cfg.directProtocol, 'tcp');
  assert.equal(cfg.final, 'direct');

  const bogus = normalizeDnsConfig({
    proxyProtocol: 'doh',
    directProtocol: 'wireguard',
    final: 'anything',
  });
  assert.equal(bogus.proxyProtocol, 'https');
  assert.equal(bogus.directProtocol, 'https');
  assert.equal(bogus.final, 'proxy');
});

test('normalizeDnsConfig: server trimming, IPv6 brackets, empty backups and invalid fallbacks', () => {
  const cfg = normalizeDnsConfig({
    proxyServer: '  dns.google  ',
    proxyServer2: ' 1.0.0.1 ',
    proxyServer3: '   ',
    directServer: ' [2606:4700:4700::1111] ',
    directServer2: '',
    directServer3: '9.9.9.9',
    dnsListenAddress: ' [::1] ',
  });
  assert.equal(cfg.proxyServer, 'dns.google');
  assert.equal(cfg.proxyServer2, '1.0.0.1');
  assert.equal(cfg.proxyServer3, '');
  assert.equal(cfg.directServer, '2606:4700:4700::1111');
  assert.equal(cfg.directServer2, '');
  assert.equal(cfg.directServer3, '9.9.9.9');
  assert.equal(cfg.dnsListenAddress, '::1');

  // primary blank/invalid -> built-in default; backups -> ''
  const blank = normalizeDnsConfig({
    proxyServer: '   ',
    proxyServer2: 'ftp://bad/path',
    directServer: 'bad/host',
    directServer2: 'has space',
    directServer3: 'ok.example.com',
  });
  assert.equal(blank.proxyServer, DEFAULT_DNS.proxyServer);
  assert.equal(blank.proxyServer2, '');
  assert.equal(blank.directServer, DEFAULT_DNS.directServer);
  assert.equal(blank.directServer2, '');
  assert.equal(blank.directServer3, 'ok.example.com');

  // hostname with trailing dot is still a host
  assert.equal(normalizeDnsConfig({ proxyServer: 'dns.google.' }).proxyServer, 'dns.google.');
});

test('normalizeDnsConfig: ports accept numeric strings, reject out-of-range/non-integers with clear errors', () => {
  const cfg = normalizeDnsConfig({
    proxyPort: '8443',
    directPort: ' 5353 ',
    dnsListenPort: '15353',
  });
  assert.equal(cfg.proxyPort, 8443);
  assert.equal(cfg.directPort, 5353);
  assert.equal(cfg.dnsListenPort, 15353);

  for (const [key, value] of [
    ['proxyPort', 0],
    ['proxyPort', 65536],
    ['proxyPort', -1],
    ['proxyPort', 1.5],
    ['proxyPort', 'abc'],
    ['proxyPort', '80/443'],
    ['proxyPort', true],
    ['directPort', 0],
    ['directPort', 99999],
    ['dnsListenPort', 0],
    ['dnsListenPort', 'nope'],
  ]) {
    assert.throws(
      () => normalizeDnsConfig({ [key]: value }),
      (err) => err instanceof Error && err.message.includes(key) && err.message.includes('1 and 65535'),
      `${key}=${JSON.stringify(value)} should throw`,
    );
  }
  // blank port means "use protocol default", not an error
  assert.equal(normalizeDnsConfig({ proxyPort: '' }).proxyPort, 443);
  assert.equal(normalizeDnsConfig({ directPort: null, directProtocol: 'tls' }).directPort, 853);
});

test('normalizeDnsConfig: FakeIP CIDRs require the right address family and valid prefix', () => {
  const cfg = normalizeDnsConfig({
    fakeipInet4Range: ' 10.0.0.0/8 ',
    fakeipInet6Range: ' fd00::/8 ',
  });
  assert.equal(cfg.fakeipInet4Range, '10.0.0.0/8');
  assert.equal(cfg.fakeipInet6Range, 'fd00::/8');
  // blank ranges fall back to defaults
  assert.equal(normalizeDnsConfig({ fakeipInet4Range: '' }).fakeipInet4Range, '198.18.0.0/15');
  assert.equal(normalizeDnsConfig({ fakeipInet6Range: null }).fakeipInet6Range, 'fc00::/18');

  for (const [key, value] of [
    ['fakeipInet4Range', 'not-a-cidr'],
    ['fakeipInet4Range', '198.18.0.0'],
    ['fakeipInet4Range', '198.18.0.0/33'],
    ['fakeipInet4Range', 'fc00::/18'],
    ['fakeipInet4Range', '198.18.0.1/-1'],
    ['fakeipInet6Range', '198.18.0.0/15'],
    ['fakeipInet6Range', 'fc00::/129'],
    ['fakeipInet6Range', 'fc00::/abc'],
    ['fakeipInet4Range', '198.18.0.0/15/extra'],
  ]) {
    assert.throws(
      () => normalizeDnsConfig({ [key]: value }),
      (err) => err instanceof Error && err.message.includes(key),
      `${key}=${JSON.stringify(value)} should throw`,
    );
  }
});

test('normalizeDnsConfig: boolean coercion and cacheCapacity clamping', () => {
  const cfg = normalizeDnsConfig({
    enabled: 'false',
    enableIPv6: 'true',
    enableFakeIP: 1,
    enableDNSHijack: 0,
    enableDNSListen: 'on',
    disableCache: 'yes',
  });
  assert.equal(cfg.enabled, false);
  assert.equal(cfg.enableIPv6, true);
  assert.equal(cfg.enableFakeIP, true);
  assert.equal(cfg.enableDNSHijack, false);
  assert.equal(cfg.enableDNSListen, true);
  assert.equal(cfg.disableCache, true);

  // unrecognised booleans keep the defaults
  const nonsense = normalizeDnsConfig({ enabled: 'maybe', enableFakeIP: 'nope', enableDNSHijack: 42 });
  assert.equal(nonsense.enabled, true);
  assert.equal(nonsense.enableFakeIP, false);
  assert.equal(nonsense.enableDNSHijack, true);

  assert.equal(MIN_CACHE_CAPACITY, 16);
  assert.equal(MAX_CACHE_CAPACITY, 8192);
  assert.equal(normalizeDnsConfig({ cacheCapacity: 16 }).cacheCapacity, 16);
  assert.equal(normalizeDnsConfig({ cacheCapacity: 8192 }).cacheCapacity, 8192);
  assert.equal(normalizeDnsConfig({ cacheCapacity: 99999 }).cacheCapacity, MAX_CACHE_CAPACITY);
  assert.equal(normalizeDnsConfig({ cacheCapacity: 1 }).cacheCapacity, MIN_CACHE_CAPACITY);
  assert.equal(normalizeDnsConfig({ cacheCapacity: 0 }).cacheCapacity, MIN_CACHE_CAPACITY);
  assert.equal(normalizeDnsConfig({ cacheCapacity: -5 }).cacheCapacity, MIN_CACHE_CAPACITY);
  assert.equal(normalizeDnsConfig({ cacheCapacity: 100.9 }).cacheCapacity, 100);
  assert.equal(normalizeDnsConfig({ cacheCapacity: '4096' }).cacheCapacity, 4096);
  assert.equal(normalizeDnsConfig({ cacheCapacity: 'abc' }).cacheCapacity, 4096);
  assert.equal(normalizeDnsConfig({ cacheCapacity: Infinity }).cacheCapacity, 4096);
  assert.equal(normalizeDnsConfig({ cacheCapacity: null }).cacheCapacity, 4096);
});

test('normalizeDnsConfig is idempotent and never mutates its input', () => {
  const raw = {
    enabled: false,
    final: 'direct',
    proxyProtocol: 'tls',
    proxyServer: ' dns.google ',
    proxyPort: '853',
    proxyServer2: '1.0.0.1',
    directProtocol: 'https',
    directServer: 'doh.pub',
    directPort: 8443,
    enableIPv6: true,
    enableFakeIP: true,
    fakeipInet4Range: '10.0.0.0/8',
    fakeipInet6Range: 'fd00::/8',
    enableDNSHijack: false,
    enableDNSListen: true,
    dnsListenAddress: '[::1]',
    dnsListenPort: '15353',
    disableCache: true,
    cacheCapacity: 512,
    extraIgnored: true,
  };
  const before = JSON.stringify(raw);
  const once = normalizeDnsConfig(raw);
  const twice = normalizeDnsConfig(once);
  assert.deepEqual(twice, once);
  assert.equal(JSON.stringify(raw), before, 'input must not be mutated');
  assert.equal(once.proxyPort, 853);
  assert.equal(once.directPort, 8443);
  assert.equal(once.dnsListenAddress, '::1');
  assert.equal(once.enableFakeIP, true);
  assert.equal(once.disableCache, true);
  assert.equal(once.cacheCapacity, 512);
});

test('constants and scalar protocol helpers', () => {
  assert.deepEqual([...DNS_PROTOCOLS], ['https', 'tls', 'quic', 'udp', 'tcp']);
  assert.deepEqual([...DNS_FINALS], ['proxy', 'direct']);
  assert.deepEqual(
    { ...DNS_PROTOCOL_DEFAULT_PORTS },
    { https: 443, tls: 853, quic: 853, udp: 53, tcp: 53 },
  );
  assert.ok(Object.isFrozen(DNS_PROTOCOLS));
  assert.ok(Object.isFrozen(DNS_PROTOCOL_DEFAULT_PORTS));
  assert.ok(Object.isFrozen(DNS_PRIVATE_DOMAIN_SUFFIXES));

  for (const p of DNS_PROTOCOLS) {
    assert.equal(isDnsProtocol(p), true);
    assert.equal(isDnsProtocol(` ${p.toUpperCase()} `), true);
    assert.equal(defaultDnsPort(p), DNS_PROTOCOL_DEFAULT_PORTS[p]);
  }
  assert.equal(isDnsProtocol('doh'), false);
  assert.equal(isDnsProtocol(undefined), false);
  assert.equal(defaultDnsPort('bogus'), null);

  assert.equal(isIpAddress('1.1.1.1'), true);
  assert.equal(isIpAddress('[2606:4700:4700::1111]'), true);
  assert.equal(isIpAddress('dns.google'), false);
  assert.equal(isIpAddress(''), false);

  // sing-box private suffixes cover .local/.lan without needing geosite-private
  assert.deepEqual([...DNS_PRIVATE_DOMAIN_SUFFIXES], ['local', 'lan', 'home.arpa', 'internal', 'localhost']);
});

test('dnsServerTag: tag naming and validation', () => {
  assert.equal(dnsServerTag('proxy', 1), 'dns-proxy');
  assert.equal(dnsServerTag('proxy', 2), 'dns-proxy-2');
  assert.equal(dnsServerTag('direct', 1), 'dns-direct');
  assert.equal(dnsServerTag('direct', 3), 'dns-direct-3');
  assert.throws(() => dnsServerTag('other', 1), /Invalid DNS server role/);
  assert.throws(() => dnsServerTag('proxy', 0), /Invalid DNS server index/);
  assert.throws(() => dnsServerTag('proxy', 'x'), /Invalid DNS server index/);
});

test('dnsServerSpecs: default + backups order, omitted empty backups, shared protocol/port', () => {
  const def = dnsServerSpecs(DEFAULT_DNS);
  assert.deepEqual(
    def.map((s) => [s.role, s.index, s.tag, s.protocol, s.server, s.port]),
    [
      ['proxy', 1, 'dns-proxy', 'https', '1.1.1.1', 443],
      ['proxy', 2, 'dns-proxy-2', 'https', '8.8.8.8', 443],
      ['direct', 1, 'dns-direct', 'https', '223.5.5.5', 443],
      ['direct', 2, 'dns-direct-2', 'https', '1.12.12.12', 443],
    ],
  );

  const custom = dnsServerSpecs({
    proxyProtocol: 'tls',
    proxyServer: '1.0.0.1',
    proxyPort: 853,
    proxyServer2: 'dns.google',
    proxyServer3: '',
    directProtocol: 'https',
    directServer: 'doh.pub',
    directPort: 8443,
    directServer2: '',
    directServer3: '223.5.5.5',
  });
  assert.deepEqual(
    custom.map((s) => [s.tag, s.protocol, s.server, s.port]),
    [
      ['dns-proxy', 'tls', '1.0.0.1', 853],
      ['dns-proxy-2', 'tls', 'dns.google', 853],
      ['dns-direct', 'https', 'doh.pub', 8443],
      ['dns-direct-3', 'https', '223.5.5.5', 8443],
    ],
  );
  // empty server fields are omitted; direct backup defaults remain
  assert.deepEqual(
    dnsServerSpecs({ directServer2: '', directServer3: '' }).map((s) => s.tag),
    ['dns-proxy', 'dns-proxy-2', 'dns-direct'],
  );
});

test('singboxDnsServer: proxy detour, NO detour for direct, protocol/port mapping', () => {
  for (const protocol of DNS_PROTOCOLS) {
    const port = DNS_PROTOCOL_DEFAULT_PORTS[protocol];
    const proxies = singboxDnsServers({ proxyProtocol: protocol, proxyServer: 'proxy.example', proxyPort: port });
    const proxyServer = proxies.find((s) => s.tag === 'dns-proxy');
    assert.deepEqual(proxyServer, {
      type: protocol,
      tag: 'dns-proxy',
      server: 'proxy.example',
      server_port: port,
      detour: 'proxy',
    });
    const directServer = proxies.find((s) => s.tag === 'dns-direct');
    assert.deepEqual(directServer, {
      type: 'https',
      path: '/dns-query',
      tls: {enabled:true,server_name:'dns.alidns.com',insecure:false},
      tag: 'dns-direct',
      server: '223.5.5.5',
      server_port: 443,
    });
    assert.equal('detour' in directServer, false, 'sing-box 1.14 rejects detour on direct DNS servers');
  }

  // direct protocol mapping
  const directHttps = singboxDnsServers({ directProtocol: 'https', directServer: 'doh.pub', directPort: 8443 }).find(
    (s) => s.tag === 'dns-direct',
  );
  assert.deepEqual(directHttps, {
    type: 'https',
    tag: 'dns-direct',
    server: 'doh.pub',
    server_port: 8443,
  });

  // IPv6 brackets are stripped for sing-box; proxyDetour can be disabled
  const v6 = singboxDnsServer({
    role: 'proxy',
    tag: 'dns-proxy',
    protocol: 'udp',
    server: '[2606:4700:4700::1111]',
    port: 53,
  });
  assert.equal(v6.server, '2606:4700:4700::1111');
  assert.equal(v6.detour, 'proxy');
  const noDetour = singboxDnsServer(
    { role: 'proxy', tag: 'dns-proxy', protocol: 'udp', server: '1.1.1.1', port: 53 },
    { proxyDetour: null },
  );
  assert.equal('detour' in noDetour, false);
  assert.throws(() => singboxDnsServer(null), /Invalid sing-box DNS server spec/);
  assert.throws(
    () => singboxDnsServer({ role: 'proxy', tag: 'x', protocol: 'udp', server: '', port: 53 }),
    /missing tag\/server/,
  );
});
