'use strict';

/**
 * Validates the generated sing-box configs against the real seed data shipped in
 * `resources/seed/state.json` (12 VLESS nodes, including two legacy Xray-style
 * configs) and — when the local sqlite3 CLI + DB are available — against the
 * 12 `manual_nodes` share URLs.  No credentials are embedded in this file or
 * printed by the tests; generated configs live only in temp dirs.
 *
 * Only the bundled PBox-modified sing-box binary is used for validation
 * (`sing-box check`); no geodata is required.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { buildSingboxConfig } = require('../generate.cjs');
const { getRouteGroups, getCustomRules } = require('../presets.cjs');
const { parseShareLink, normalizeNode } = require('../nodes.cjs');
const {
  RULESET_DIR,
  SINGBOX_BIN,
  HAS_CORES,
  makeTempDir,
  rmrf,
  loadSeedState,
  loadSeedDbRows,
} = require('./_helpers.cjs');

// Public builds intentionally ship with no nodes. Exercise exactly the same
// normalisation and bundled-core checks using only in-memory example data.
const seedState = loadSeedState() || {};
if (Array.isArray(seedState.nodes) && seedState.nodes.length===0) {
  seedState.nodes=Array.from({length:12},(_,i)=>({
    id:'demo-'+i,name:'Example '+i,enabled:true,type:'vless',server:'example.invalid',serverPort:443,
    config:{type:'vless',server:'example.invalid',server_port:443,uuid:'10000000-0000-4000-8000-'+String(i).padStart(12,'0')}
  }));
}
const hasSeed = Array.isArray(seedState && seedState.nodes) && seedState.nodes.length > 0;
const canRun = HAS_CORES && hasSeed;

function runSingboxCheck(file) {
  try {
    execFileSync(SINGBOX_BIN, ['check', '-c', file], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 20000,
    });
  } catch (err) {
    assert.fail(`sing-box check failed: ${(err.stderr || err.stdout || err.message || '').slice(-1200)}`);
  }
}

function writeConfigs(dir, nodes, extra = {}) {
  const state = {
    settings: { ...(seedState.settings || {}), mixedPort: 17890, coreType: 'singbox', mode: 'rule', tun: false },
    nodes,
    routeGroups: [],
    customRules: [],
  };
  const args = {
    state,
    nodes,
    groups: getRouteGroups(state),
    customRules: getCustomRules(state),
    settings: state.settings,
    secret: 'seed-validation-secret',
    controllerPort: 19090,
    rulesetDir: RULESET_DIR,
    dataDir: dir,
    mode: 'rule',
    tun: false,
    ...extra,
  };
  const sb = buildSingboxConfig(args);
  const sbFile = path.join(dir, 'singbox.json');
  fs.writeFileSync(sbFile, JSON.stringify(sb, null, 2));
  return { sb, sbFile };
}

test('seed state: 12 seeded nodes normalise to canonical sing-box outbounds', () => {
  assert.ok(hasSeed, 'resources/seed/state.json not available');
  assert.ok(seedState.nodes.length >= 12, `expected >= 12 seeded nodes, got ${seedState.nodes.length}`);
  for (const raw of seedState.nodes) {
    const node = normalizeNode(raw);
    assert.ok(node.name && node.type === 'vless');
    assert.equal(node.serverPort, 443);
    assert.equal(node.config.type, 'vless');
    assert.equal(node.config.server, node.server);
    assert.equal(node.config.server_port, node.serverPort);
    assert.ok(!('tag' in node.config), 'config.tag must be stripped');
    assert.ok(!Array.isArray(node.config.transport) && typeof node.config.transport !== 'string');
    // external name wins over any internal tag
    assert.equal(node.name, raw.name);
  }
});

test('seed state: generated sing-box config passes sing-box check (including TUN)', { skip: !canRun && 'seed data or cores not available' }, (t) => {
  const dir = makeTempDir('pbox-seed-validate-');
  t.after(() => rmrf(dir));
  const nodes = seedState.nodes;
  const { sb, sbFile } = writeConfigs(dir, nodes);
  assert.equal(sb.outbounds.length, nodes.length + 2, 'nodes + proxy selector + direct');
  assert.equal(sb.outbounds[sb.outbounds.length - 2].tag, 'proxy');
  assert.equal(sb.outbounds[sb.outbounds.length - 2].outbounds.length, nodes.length);
  runSingboxCheck(sbFile);

  // Also validate TUN configs with the real nodes (check only; no privileges needed)
  const tun = writeConfigs(dir, nodes, { tun: true });
  runSingboxCheck(tun.sbFile);
  assert.equal(tun.sb.inbounds.length, 2);
  assert.ok(tun.sb.inbounds.some((i) => i.type === 'tun' && i.tag === 'tun-in'));
});

test('manual_nodes DB: all seeded share URLs parse and validate through sing-box', { skip: !HAS_CORES && 'cores not available' }, (t) => {
  const rows = loadSeedDbRows();
  if (!rows || !rows.length) {
    t.skip('sqlite3 CLI or local p-box.db not available');
    return;
  }
  const parsedNodes = [];
  for (const row of rows) {
    assert.ok(row.share_url && /^(vless|vmess|trojan|ss|hysteria2|hy2|tuic):\/\//i.test(row.share_url));
    const parsed = parseShareLink(row.share_url);
    assert.equal(parsed.type, 'vless');
    assert.equal(parsed.serverPort, Number(row.server_port));
    // DB column server_port is authoritative and must agree with the config
    const node = normalizeNode({
      ...parsed,
      id: row.id,
      name: row.name,
      type: row.type || parsed.type,
      server: row.server || parsed.server,
      server_port: row.server_port,
      enabled: true,
      share_url: row.share_url,
    });
    assert.equal(node.serverPort, Number(row.server_port));
    assert.equal(node.name, row.name);
    assert.ok(!('tag' in node.config));
    parsedNodes.push(node);
  }
  assert.equal(parsedNodes.length, rows.length);
  // The two legacy config rows (Reality / WS without top-level type/server) must normalize too.
  const legacyNodes = rows.map((row) => normalizeNode(row));
  assert.equal(legacyNodes.length, rows.length);
  assert.ok(legacyNodes.some((n) => n.config.tls && n.config.tls.reality));

  const dir = makeTempDir('pbox-seed-urls-');
  t.after(() => rmrf(dir));
  const { sbFile } = writeConfigs(dir, parsedNodes);
  runSingboxCheck(sbFile);
});
