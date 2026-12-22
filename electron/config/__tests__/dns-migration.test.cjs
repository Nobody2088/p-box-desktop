'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { StandaloneEngine } = require('../../engine.cjs');
const { DEFAULT_DNS, LEGACY_DNS, isLegacyDefault, singboxDnsServers } = require('../dns.cjs');

function fixture(t, raw) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-dns-migration-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const open = () => new StandaloneEngine({ userDataDir: root, resourcesDir: root });
  const engine = open();
  const read = () => JSON.parse(fs.readFileSync(engine.stateFile));
  if (raw) {
    fs.mkdirSync(engine.dataDir, { recursive: true });
    fs.writeFileSync(engine.stateFile, JSON.stringify(raw));
  }
  return { engine, open, read };
}

test('fresh, seed and reset all use the same defaults', async (t) => {
  for (const seed of [false, true]) {
    const { engine, read } = fixture(t);
    if (seed) {
      fs.mkdirSync(path.dirname(engine.seedFile));
      fs.writeFileSync(engine.seedFile, '{"version":1}');
    }
    await engine._loadState();
    assert.deepEqual(read().dns, DEFAULT_DNS);
    await engine.updateDnsConfig({ proxyServer2: '', directProtocol: 'udp', directPort: 53 });
    assert.equal(read().dns.proxyServer2, '');
    await engine.resetDnsConfig();
    assert.deepEqual(read().dns, DEFAULT_DNS);
  }
});

test('only exact raw 22/23-key legacy signatures migrate, once', async (t) => {
  const { proxyInDirect, ...original } = LEGACY_DNS;
  assert.equal(Object.keys(original).length, 22);
  for (const dns of [original, LEGACY_DNS]) {
    const raw = { version: 1, dns, settings: { custom: 'preserve' }, untouched: [23] };
    const { engine, read, open } = fixture(t, raw);
    await engine._loadState();
    assert.deepEqual(read(), { ...raw, dns: DEFAULT_DNS, dnsDefaultsVersion: 2 });
    await engine.updateDnsConfig(LEGACY_DNS);
    const restarted = open();
    await restarted._loadState();
    assert.deepEqual(restarted.state.dns, LEGACY_DNS);
  }
});

test('custom, partial, unknown and already marked settings never auto-migrate', async (t) => {
  for (const dns of [{ ...LEGACY_DNS, proxyInDirect: true }, { ...LEGACY_DNS, note: 'test' },
    { ...LEGACY_DNS, proxyPort: '443' }, { ...LEGACY_DNS, directServer2: '' }, { directServer: '127.0.0.1' }]) {
    assert.ok(!isLegacyDefault(dns));
    const { engine, read, open } = fixture(t, { dns });
    await engine._loadState();
    assert.deepEqual(read(), { dns });
    assert.equal(engine.state.dns.directProtocol, 'udp');
    await engine._saveState(true);
    const restarted = open();
    await restarted._loadState();
    assert.deepEqual(restarted.state.dns, engine.state.dns);
    assert.equal(read().dnsDefaultsVersion, 2);
  }
});

test('failed migration keeps disk and in-memory DNS unchanged', async t => {
  const { engine, read } = fixture(t, { dns: LEGACY_DNS });
  engine._saveState = async () => { throw Error('fixture'); };
  await engine._loadState();
  assert.deepEqual(engine.state.dns, LEGACY_DNS);
  assert.deepEqual(read(), { dns: LEGACY_DNS });
});

test('custom HTTPS domains, custom ports and non-HTTPS never inherit provider overrides', () => {
  for (const cfg of [{proxyPort:8443},{proxyServer:'dns.example.com'},{proxyProtocol:'tls'}, {proxyServer:'127.0.0.1'}]) {
    const [server] = singboxDnsServers(cfg);
    assert.equal(server.tls,undefined);
    assert.equal(server.path,undefined);
  }
});

test('DNS patch validates CIDRs separately from server names', async t => {
  const { engine } = fixture(t);
  await engine._loadState();
  await engine.updateDnsConfig({fakeipInet4Range:'10.1.0.0/16',fakeipInet6Range:'fd00::/64'});
  await assert.rejects(engine.updateDnsConfig({fakeipInet4Range:'10.1.0.0/33'}));
  await assert.rejects(engine.updateDnsConfig({fakeipInet6Range:'fd00::/64/64'}));
  await assert.rejects(engine.updateDnsConfig({directServer:'host/path'}));
});
