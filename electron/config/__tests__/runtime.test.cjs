'use strict';

/**
 * Runtime smoke test: boot the bundled PBox-modified sing-box on ephemeral
 * ports with a config generated from synthetic nodes, then hit the local Clash API to verify
 * version, proxy selector membership/switching and auth.
 *
 * Uses only fake nodes (no outbound requests are made).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildSingboxConfig } = require('../generate.cjs');
const { DEFAULT_SETTINGS, getRouteGroups } = require('../presets.cjs');
const { parseShareLink, normalizeNode } = require('../nodes.cjs');
const {
  RULESET_DIR,
  HAS_CORES,
  makeTempDir,
  rmrf,
  getFreePort,
  waitForCoreApi,
  coreApi,
  startCore,
  sleep,
} = require('./_helpers.cjs');

const canRun = HAS_CORES;

const UUID_A = '11111111-1111-1111-1111-111111111111';
const UUID_B = '22222222-2222-2222-2222-222222222222';
// 43-char base64url x25519 public key (synthetic, valid length for sing-box)
const PBK = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ';

const SYNTHETIC_LINKS = [
  `vless://${UUID_A}@192.0.2.10:443?security=tls&sni=ws.example.com&fp=chrome&type=ws&host=ws.example.com&path=%2Fws%3Fed%3D2048&allowInsecure=1#Runtime-VLESS-WS`,
  `vless://${UUID_B}@203.0.113.10:443?security=reality&sni=www.microsoft.com&fp=chrome&pbk=${PBK}&sid=152417&flow=xtls-rprx-vision&type=tcp#Runtime-VLESS-Reality`,
  'trojan://secret@tr.example.com:443?security=tls&sni=tr.example.com&type=ws&host=tr.example.com&path=%2Ftr&allowInsecure=1#Runtime-Trojan',
];

function syntheticNodes() {
  return SYNTHETIC_LINKS.map((link, i) =>
    normalizeNode({ ...parseShareLink(link), id: `runtime-${i}`, enabled: true, source: 'manual' }),
  );
}

async function waitForPortListen(port) {
  const net = require('node:net');
  const deadline = Date.now() + 6000;
  let lastErr;
  while (Date.now() < deadline) {
    try {
      await new Promise((resolve, reject) => {
        const sock = net.connect({ host: '127.0.0.1', port }, () => {
          sock.destroy();
          resolve();
        });
        sock.setTimeout(300, () => {
          sock.destroy();
          reject(new Error('timeout'));
        });
        sock.on('error', reject);
      });
      return;
    } catch (err) {
      lastErr = err;
      await sleep(80);
    }
  }
  throw lastErr || new Error('port not listening');
}

test('sing-box: generated config boots and serves Clash API on localhost', { skip: !canRun && 'cores or rulesets not available' }, async (t) => {
  const dir = makeTempDir('pbox-runtime-sb-');
  const [mixedPort, controllerPort] = [await getFreePort(), await getFreePort()];
  const secret = 'runtime-singbox-secret';
  const nodes = syntheticNodes();
  const cfg = buildSingboxConfig({
    nodes,
    groups: getRouteGroups({}),
    customRules: [{ id: 'c1', type: 'domain_suffix', value: 'corp.example.com', target: 'runtime-1', enabled: true }],
    settings: { ...DEFAULT_SETTINGS, mixedPort },
    secret,
    controllerPort,
    rulesetDir: RULESET_DIR,
    dataDir: dir,
    mode: 'rule',
    tun: false,
  });
  const configPath = path.join(dir, 'singbox.json');
  fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2));
  const proc = startCore({ configPath, dataDir: dir, outputDir: dir });
  t.after(async () => {
    await proc.stop();
    rmrf(dir);
  });
  try {
    const version = await waitForCoreApi(controllerPort, secret);
    assert.match(version, /sing-box 1\.14/);
    await waitForPortListen(mixedPort);
    // API requires the secret
    const unauth = await coreApi(controllerPort, 'wrong-secret', '/version', { timeoutMs: 1500 });
    assert.equal(unauth.status, 401);
    const proxies = await coreApi(controllerPort, secret, '/proxies', { timeoutMs: 2000 });
    assert.equal(proxies.status, 200);
    const group = proxies.json.proxies.proxy;
    assert.equal(group.type, 'Selector');
    assert.deepEqual(group.all, nodes.map((n) => n.name));
    assert.equal(group.now, nodes[0].name);
    const switched = await coreApi(controllerPort, secret, '/proxies/proxy', {
      method: 'PUT',
      body: { name: nodes[1].name },
      timeoutMs: 2000,
    });
    assert.ok(switched.status >= 200 && switched.status < 300, `selector switch status ${switched.status}`);
    const after = await coreApi(controllerPort, secret, '/proxies/proxy', { timeoutMs: 2000 });
    assert.equal(after.json.now, nodes[1].name);
  } finally {
    await proc.stop();
  }
});

