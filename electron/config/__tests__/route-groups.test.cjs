'use strict';

/**
 * Routing-group model + node-binding config generation tests.
 * Local/synthetic only; the final test runs `sing-box check` when the bundled core exists.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const {
  GROUP_CATEGORIES,
  LOAD_BALANCE_STRATEGIES,
  ROUTE_PRESETS,
  getRouteGroups,
  groupOutboundTag,
} = require('../presets.cjs');
const { buildSingboxConfig } = require('../generate.cjs');
const { normalizeNode } = require('../nodes.cjs');
const {
  RULESET_DIR,
  SINGBOX_BIN,
  HAS_CORES,
  makeTempDir,
  rmrf,
} = require('./_helpers.cjs');

const UUID_A = '11111111-1111-1111-1111-111111111111';
const UUID_B = '22222222-2222-4222-8222-222222222222';
const UUID_C = '33333333-3333-4333-8333-333333333333';
const UUID_D = '44444444-4444-4444-8444-444444444444';

function mkNode(id, name, server, enabled = true) {
  return normalizeNode({
    id,
    name,
    type: 'vless',
    server,
    serverPort: 443,
    enabled,
    config: { type: 'vless', tag: 'internal', server, server_port: 443, uuid: UUID_A, tls: { enabled: true, server_name: server } },
  });
}

const nodeA = mkNode('node-a', 'Node-A', '192.0.2.10');
const nodeB = mkNode('node-b', 'Node-B', '192.0.2.11');
const nodeC = mkNode('node-c', 'Node-C', '192.0.2.12');
const nodeD = mkNode('node-d', 'Node-D', '192.0.2.13');
const nodeOff = mkNode('node-off', 'Node-Off', '192.0.2.14', false);
const NODES = [nodeA, nodeB, nodeC, nodeD, nodeOff]; // Node names intentionally differ from vless uuid tags.

const USED_SRS = ['geosite-category-ads-all', 'geosite-openai', 'geosite-youtube', 'geosite-steam', 'geosite-github', 'geosite-cn', 'geoip-cn', 'geosite-google', 'geosite-iqiyi', 'geosite-anthropic', 'geosite-disney'];

function makeRulesetDir(t) {
  const dir = makeTempDir('pbox-rg-rs-');
  const tags = new Set([...USED_SRS, ...ROUTE_PRESETS.flatMap((p) => p.srs)]);
  for (const tag of tags) fs.writeFileSync(path.join(dir, `${tag}.srs`), '');
  t.after(() => rmrf(dir));
  return dir;
}

/** Disable all built-in presets so a test only exercises its own groups. */
function onlyPresets(enabledOverrides = {}) {
  return ROUTE_PRESETS.map((p) => ({ id: p.id, enabled: false, ...(enabledOverrides[p.id] || {}) }));
}

function baseArgs(t, overrides = {}) {
  const rulesetDir = makeRulesetDir(t);
  const dataDir = makeTempDir('pbox-rg-data-');
  t.after(() => rmrf(dataDir));
  return {
    nodes: NODES,
    groups: getRouteGroups({ nodes: NODES }),
    customRules: [],
    settings: { mixedPort: 17990 },
    secret: 'rg-test-secret',
    controllerPort: 19091,
    mode: 'rule',
    tun: false,
    rulesetDir,
    dataDir,
    ...overrides,
  };
}

function groupById(state, id) {
  return getRouteGroups(state).find((g) => g.id === id);
}

test('routing groups: built-in defaults keep 10 ordered groups with categories and hidden tags', () => {
  const groups = getRouteGroups({});
  assert.equal(groups.length, ROUTE_PRESETS.length);
  assert.equal(groups.length, 10);
  assert.deepEqual(
    groups.map((g) => g.id),
    ROUTE_PRESETS.map((p) => p.id),
  );
  assert.equal(groups[0].id, 'ads');
  assert.equal(groups[0].category, 'block');
  assert.equal(groups[0].mode, 'block');
  assert.equal(groups[0].target, 'reject');
  assert.equal(groupById({}, 'cn-direct').category, 'direct');
  assert.equal(groupById({}, 'cn-direct').mode, 'direct');
  for (const g of groups.filter((x) => !['ads', 'cn-direct'].includes(x.id))) {
    assert.equal(g.category, 'proxy');
    assert.equal(g.mode, 'manual');
    assert.deepEqual(g.outbounds, []);
    assert.equal(g.target, 'proxy');
  }
  assert.equal(new Set(groups.map((g) => g.tag)).size, groups.length);
  assert.equal(groups[0].tag, 'grp-ads');
  assert.equal(groupOutboundTag('ads'), 'grp-ads');
  assert.equal(groups.every((g) => g.custom === false), true);
  assert.equal(groups.every((g) => Array.isArray(g.srs) && Array.isArray(g.rules) && Array.isArray(g.outbounds)), true);
});

test('routing groups: legacy state overrides migrate on read (target/enable/srs/name/object-map)', () => {
  const legacy = getRouteGroups({
    nodes: NODES,
    routeGroups: [
      { id: 'ads', enabled: false },
      { id: 'apple', target: 'direct' },
      { id: 'gaming', target: 'node-dup' }, // unknown id in state.nodes -> raw binding fallback
      { id: 'google', target: 'node-b' }, // node id -> node name
      { id: 'streaming', srs: ['geosite-youtube.srs'], name: '影音', description: 'custom desc' },
    ],
  });
  assert.equal(legacy.find((g) => g.id === 'ads').enabled, false);
  const apple = legacy.find((g) => g.id === 'apple');
  assert.equal(apple.category, 'direct');
  assert.deepEqual(apple.outbounds, []);
  const gaming = legacy.find((g) => g.id === 'gaming');
  assert.equal(gaming.category, 'proxy');
  assert.deepEqual(gaming.outbounds, ['node-dup']);
  assert.equal(gaming.mode, 'manual');
  const google = legacy.find((g) => g.id === 'google');
  assert.equal(google.category, 'proxy');
  assert.deepEqual(google.outbounds, ['Node-B']);
  assert.equal(google.mode, 'manual');
  assert.equal(google.target, 'Node-B');
  const streaming = legacy.find((g) => g.id === 'streaming');
  assert.equal(streaming.name, '影音');
  assert.equal(streaming.description, 'custom desc');
  assert.deepEqual(streaming.srs, ['geosite-youtube']);
  // object-map form is still accepted
  const mapped = getRouteGroups({ routeGroups: { apple: { target: 'direct' }, custom: { id: 'custom', name: 'X' } } });
  assert.equal(mapped.find((g) => g.id === 'apple').category, 'direct');
  // legacy target 'proxy' with no outbounds means default proxy
  assert.deepEqual(groupById({ nodes: NODES, routeGroups: [{ id: 'github', target: 'proxy' }] }, 'github').outbounds, []);
});

test('routing groups: custom groups, tombstones, order and direct/block normalization', () => {
  const state = {
    nodes: NODES,
    routeGroups: [
      { id: 'github', deleted: true },
      { id: 'grp-work', custom: true, name: ' 工作  ', description: ' 办公与协作 ', icon: 'briefcase', category: 'proxy', outbounds: ['Node-A', ' Node-A ', 'Node-B', ''], srs: ['geosite-github.srs', 'geosite-github'], rules: [{ type: 'domain_suffix', value: 'work.example.com' }], testUrl: 'https://www.gstatic.com/generate_204', interval: '5m', tolerance: 80, order: -10 },
      { id: 'grp-bad', custom: true, name: '直连组', category: 'direct', outbounds: ['Node-A'], testUrl: 'https://x.example.com', loadBalanceEnabled: true, order: 3 },
      { id: 'grp-block', custom: true, name: '拦截组', category: 'block', outbounds: ['Node-A'], order: 4 },
      { id: 'grp-badcat', custom: true, name: '未知类别', category: 'nope', outbounds: ['Node-B'], order: 5 },
    ],
  };
  const groups = getRouteGroups(state);
  assert.equal(groups.some((g) => g.id === 'github'), false, 'tombstone hides preset');
  assert.equal(groups[0].id, 'grp-work', 'explicit negative order sorts first');
  const work = groups.find((g) => g.id === 'grp-work');
  assert.equal(work.name, '工作');
  assert.equal(work.description, '办公与协作');
  assert.equal(work.icon, 'briefcase');
  assert.equal(work.custom, true);
  assert.deepEqual(work.outbounds, ['Node-A', 'Node-B']);
  assert.deepEqual(work.srs, ['geosite-github']);
  assert.equal(work.rules.length, 1);
  assert.equal(work.mode, 'urltest');
  assert.equal(work.testUrl, 'https://www.gstatic.com/generate_204');
  assert.equal(work.interval, '5m');
  assert.equal(work.tolerance, 80);
  const direct = groups.find((g) => g.id === 'grp-bad');
  assert.equal(direct.category, 'direct');
  assert.deepEqual(direct.outbounds, [], 'direct groups never keep node bindings');
  assert.equal(direct.testUrl, '');
  assert.equal(direct.loadBalanceEnabled, false);
  assert.equal(direct.target, 'direct');
  const block = groups.find((g) => g.id === 'grp-block');
  assert.equal(block.category, 'block');
  assert.deepEqual(block.outbounds, []);
  assert.equal(block.target, 'reject');
  const badcat = groups.find((g) => g.id === 'grp-badcat');
  assert.equal(badcat.category, 'proxy');
  assert.deepEqual(badcat.outbounds, ['Node-B']);
  assert.equal(badcat.mode, 'manual');
  assert.equal(GROUP_CATEGORIES.includes('proxy') && GROUP_CATEGORIES.includes('direct') && GROUP_CATEGORIES.includes('block'), true);
  assert.equal(LOAD_BALANCE_STRATEGIES.includes('least-load'), true);
  // Input state is never mutated.
  assert.deepEqual(state.routeGroups[1].outbounds, ['Node-A', ' Node-A ', 'Node-B', '']);
});

test('routing groups: bound mode derivation for manual / failover / urltest / loadbalance', () => {
  const mk = (extra) => groupById({ nodes: NODES, routeGroups: [{ id: 'work', custom: true, name: '工作', category: 'proxy', ...extra }] }, 'work');
  assert.equal(mk({ outbounds: [] }).mode, 'manual');
  assert.equal(mk({ outbounds: ['proxy-main'] }).mode, 'manual');
  assert.equal(mk({ outbounds: ['Node-A'] }).mode, 'manual');
  assert.equal(mk({ outbounds: ['Node-A', 'Node-B'] }).mode, 'failover');
  assert.equal(mk({ outbounds: ['Node-A', 'Node-B'], testUrl: 'https://www.gstatic.com/generate_204' }).mode, 'urltest');
  assert.equal(mk({ outbounds: ['Node-A', 'Node-B'], loadBalanceEnabled: true }).mode, 'loadbalance');
  assert.equal(mk({ outbounds: ['Node-A', 'Node-B'], loadBalanceEnabled: true, testUrl: 'https://www.gstatic.com/generate_204' }).mode, 'urltest', 'urltest takes precedence per Web semantics');
  assert.equal(mk({ outbounds: ['Node-A'], loadBalanceEnabled: true }).mode, 'manual', 'loadbalance needs >=2 nodes');
  assert.equal(mk({ outbounds: ['Node-A', 'Node-B'], interval: 'nope', tolerance: -5, loadBalanceStrategy: 'bogus' }).interval, '3m');
  assert.equal(mk({ outbounds: ['Node-A', 'Node-B'], tolerance: -5 }).tolerance, 0);
  assert.equal(mk({ outbounds: ['Node-A', 'Node-B'], loadBalanceStrategy: 'bogus' }).loadBalanceStrategy, 'round-robin');
});

test('generator: multi-node bindings emit failover/urltest/loadbalance outbounds and route group rules to them', (t) => {
  const state = {
    nodes: NODES,
    routeGroups: [
      ...onlyPresets({ ai: { enabled: true, target: 'direct' }, 'cn-direct': { enabled: true } }),
      { id: 'grp-multi', custom: true, name: '多节点', category: 'proxy', outbounds: ['Node-A', 'Node-B'], srs: ['geosite-github'], order: 20 },
      { id: 'grp-auto', custom: true, name: '自动测速', category: 'proxy', outbounds: ['Node-A', 'Node-C'], testUrl: 'https://www.gstatic.com/generate_204', interval: '5m', tolerance: 80, srs: ['geosite-steam'], order: 21 },
      { id: 'grp-lb', custom: true, name: '负载均衡', category: 'proxy', outbounds: ['Node-A', 'Node-B', 'Node-C'], loadBalanceEnabled: true, loadBalanceStrategy: 'least-load', srs: ['geosite-youtube'], order: 22 },
      { id: 'grp-single', custom: true, name: '单节点', category: 'proxy', outbounds: ['Node-C'], srs: ['geosite-google'], order: 23 },
      { id: 'grp-none', custom: true, name: '主代理', category: 'proxy', outbounds: ['MISSING'], srs: ['geosite-disney'], order: 24 },
      { id: 'grp-custom', custom: true, name: '自定义', category: 'proxy', outbounds: ['Node-D'], srs: [], rules: [{ type: 'domain_suffix', value: 'corp.example.com' }, { type: 'ip_cidr', value: 'bad' }], order: 25 },
    ],
    customRules: [
      { id: 'c1', type: 'domain', value: 'to-group.example.com', target: 'grp-multi', enabled: true },
      { id: 'c2', type: 'domain_suffix', value: 'disabled-group.example.com', target: 'grp-ads', enabled: true },
    ],
  };
  const cfg = buildSingboxConfig(baseArgs(t, { state, nodes: NODES, groups: getRouteGroups(state), customRules: state.customRules }));
  const byTag = new Map(cfg.outbounds.map((o) => [o.tag, o]));
  // Presets: ads disabled -> no outbound; ai direct -> no group outbound; proxy groups use default proxy.
  assert.equal(byTag.has('grp-ads'), false);
  assert.equal(byTag.has('grp-ai'), false);
  const multi = byTag.get('grp-multi');
  assert.equal(multi.type, 'failover');
  assert.deepEqual(multi.outbounds, ['Node-A', 'Node-B']);
  assert.equal(multi.max_failures, 5);
  assert.equal(multi.recovery_interval, '5m');
  assert.equal(multi.connect_timeout, '5s');
  assert.equal(multi.health_url, 'https://www.gstatic.com/generate_204');
  assert.equal(multi.health_interval, '1m');
  assert.equal(multi.interrupt_exist_connections, false);
  const auto = byTag.get('grp-auto');
  assert.deepEqual({ type: auto.type, outbounds: auto.outbounds, url: auto.url, interval: auto.interval, tolerance: auto.tolerance }, { type: 'urltest', outbounds: ['Node-A', 'Node-C'], url: 'https://www.gstatic.com/generate_204', interval: '5m', tolerance: 80 });
  const lb = byTag.get('grp-lb');
  assert.deepEqual({ type: lb.type, outbounds: lb.outbounds, strategy: lb.strategy }, { type: 'loadbalance', outbounds: ['Node-A', 'Node-B', 'Node-C'], strategy: 'least-load' });
  assert.equal(byTag.has('grp-single'), false, 'single bound node routes directly without an extra outbound');
  assert.equal(byTag.has('grp-none'), false);

  const rules = cfg.route.rules;
  const ruleFor = (tag) => rules.filter((r) => r.rule_set === tag);
  assert.deepEqual(ruleFor('geosite-category-ads-all'), [], 'disabled group emits no rules');
  assert.deepEqual(ruleFor('geosite-openai'), [{ rule_set: 'geosite-openai', outbound: 'direct' }], 'legacy target direct still supported');
  assert.deepEqual(ruleFor('geosite-github'), [{ rule_set: 'geosite-github', outbound: 'grp-multi' }]);
  assert.deepEqual(ruleFor('geosite-steam'), [{ rule_set: 'geosite-steam', outbound: 'grp-auto' }]);
  assert.deepEqual(ruleFor('geosite-youtube'), [{ rule_set: 'geosite-youtube', outbound: 'grp-lb' }]);
  assert.deepEqual(ruleFor('geosite-google'), [{ rule_set: 'geosite-google', outbound: 'Node-C' }]);
  assert.deepEqual(ruleFor('geosite-disney'), [{ rule_set: 'geosite-disney', outbound: 'proxy' }], 'missing bound node falls back to main proxy');
  assert.deepEqual(ruleFor('geoip-cn'), [{ rule_set: 'geoip-cn', outbound: 'direct' }], 'cn-direct direct group');
  assert.deepEqual(
    rules.filter((r) => r.domain_suffix && r.domain_suffix.includes('corp.example.com')),
    [{ domain_suffix: ['corp.example.com'], outbound: 'Node-D' }],
    'per-group extra rules use the group target',
  );
  assert.equal(rules.some((r) => r.ip_cidr && r.ip_cidr.includes('bad')), false, 'invalid group rule dropped');
  // Custom rules targeting groups come first and resolve to the bound target / degrade when disabled.
  assert.deepEqual(rules.find((r) => r.domain && r.domain.includes('to-group.example.com')), { domain: ['to-group.example.com'], outbound: 'grp-multi' });
  assert.deepEqual(rules.find((r) => r.domain_suffix && r.domain_suffix.includes('disabled-group.example.com')), { domain_suffix: ['disabled-group.example.com'], action: 'reject' }, 'custom rule targeting a disabled block group still rejects');
  // Rule set definitions only cover referenced files.
  assert.ok(cfg.route.rule_set.every((rs) => fs.existsSync(rs.path)));
});

test('generator: urltest single-node with testUrl, loadbalance fallback, per-group rule targets and disabled groups', (t) => {
  const state = {
    nodes: NODES,
    routeGroups: [
      ...onlyPresets(),
      { id: 'grp-auto1', custom: true, name: '单节点自动测速', category: 'proxy', outbounds: ['Node-A'], testUrl: 'https://www.gstatic.com/generate_204', tolerance: 0, srs: ['geosite-github'], order: 30 },
      { id: 'grp-single-lb', custom: true, name: '单节点负载', category: 'proxy', outbounds: ['Node-B'], loadBalanceEnabled: true, srs: ['geosite-steam'], order: 31 },
      { id: 'grp-empty', custom: true, name: '空绑定', category: 'proxy', outbounds: [], srs: ['geosite-google'], order: 32 },
      { id: 'grp-off', custom: true, name: '停用多节点', category: 'proxy', enabled: false, outbounds: ['Node-A', 'Node-B'], srs: ['geosite-cn'], order: 33 },
    ],
    customRules: [{ id: 'c1', type: 'domain', value: 'off.example.com', target: 'grp-off', enabled: true }],
  };
  const cfg = buildSingboxConfig(baseArgs(t, { groups: getRouteGroups(state), customRules: state.customRules }));
  const byTag = new Map(cfg.outbounds.map((o) => [o.tag, o]));
  const auto1 = byTag.get('grp-auto1');
  assert.equal(auto1.type, 'urltest');
  assert.deepEqual(auto1.outbounds, ['Node-A']);
  assert.equal('tolerance' in auto1, false, 'zero tolerance omitted');
  assert.equal(byTag.has('grp-single-lb'), false, 'loadbalance with one node degrades to direct node target');
  assert.equal(byTag.has('grp-off'), false, 'disabled multi-node group emits no outbound');
  const rules = cfg.route.rules;
  assert.deepEqual(rules.find((r) => r.rule_set === 'geosite-github'), { rule_set: 'geosite-github', outbound: 'grp-auto1' });
  assert.deepEqual(rules.find((r) => r.rule_set === 'geosite-steam'), { rule_set: 'geosite-steam', outbound: 'Node-B' });
  assert.deepEqual(rules.find((r) => r.rule_set === 'geosite-google'), { rule_set: 'geosite-google', outbound: 'proxy' });
  assert.deepEqual(rules.find((r) => r.domain && r.domain.includes('off.example.com')), { domain: ['off.example.com'], outbound: 'proxy' });
});

test('generator: disabled bound nodes are skipped for this generation only and fall back sensibly', (t) => {
  const state = {
    nodes: NODES,
    routeGroups: [
      ...onlyPresets(),
      { id: 'grp-one', custom: true, name: '一可用', category: 'proxy', outbounds: ['Node-Off', 'Node-A', 'Missing'], srs: ['geosite-github'], order: 40 },
      { id: 'grp-zero', custom: true, name: '全不可用', category: 'proxy', outbounds: ['Node-Off', 'Missing'], srs: ['geosite-cn'], order: 41 },
    ],
  };
  const frozen = JSON.stringify(state.routeGroups);
  const cfg = buildSingboxConfig(baseArgs(t, { groups: getRouteGroups(state) }));
  const byTag = new Map(cfg.outbounds.map((o) => [o.tag, o]));
  assert.equal(byTag.has('grp-one'), false, 'one enabled node -> direct node target');
  assert.equal(byTag.has('grp-zero'), false);
  assert.deepEqual(cfg.route.rules.find((r) => r.rule_set === 'geosite-github'), { rule_set: 'geosite-github', outbound: 'Node-A' });
  assert.deepEqual(cfg.route.rules.find((r) => r.rule_set === 'geosite-cn'), { rule_set: 'geosite-cn', outbound: 'proxy' });
  assert.equal(JSON.stringify(state.routeGroups), frozen, 'generation must not rewrite bindings');
});

test('generator: real PBox core accepts failover, urltest and loadbalance group outbounds', { skip: !HAS_CORES && 'bundled core/rulesets unavailable' }, (t) => {
  if (!RULESET_DIR) return;
  const groups = getRouteGroups({
    nodes: NODES,
    routeGroups: [
      ...onlyPresets(),
      { id: 'grp-multi', custom: true, name: '故障转移', category: 'proxy', outbounds: ['Node-A', 'Node-B'], srs: ['geosite-openai'], order: 1 },
      { id: 'grp-auto', custom: true, name: '自动测速', category: 'proxy', outbounds: ['Node-A', 'Node-C'], testUrl: 'https://www.gstatic.com/generate_204', interval: '3m', tolerance: 50, srs: ['geosite-github'], order: 2 },
      { id: 'grp-lb', custom: true, name: '负载均衡', category: 'proxy', outbounds: ['Node-A', 'Node-B', 'Node-C'], loadBalanceEnabled: true, loadBalanceStrategy: 'round-robin', srs: ['geosite-youtube'], order: 3 },
    ],
  });
  const dir = makeTempDir('pbox-rg-core-');
  t.after(() => rmrf(dir));
  const cfg = buildSingboxConfig({
    nodes: NODES,
    groups,
    customRules: [],
    settings: { mixedPort: 17991 },
    secret: 'core-check',
    controllerPort: 19092,
    mode: 'rule',
    tun: false,
    rulesetDir: RULESET_DIR,
    dataDir: dir,
  });
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify(cfg));
  const out = execFileSync(SINGBOX_BIN, ['check', '-c', file], { encoding: 'utf8', timeout: 15000 });
  assert.equal(out.includes('FATAL'), false);
  assert.deepEqual(cfg.outbounds.find((o) => o.tag === 'grp-multi').outbounds, ['Node-A', 'Node-B']);
  assert.equal(cfg.outbounds.find((o) => o.tag === 'grp-auto').type, 'urltest');
  assert.equal(cfg.outbounds.find((o) => o.tag === 'grp-lb').type, 'loadbalance');
  for (const tag of ['grp-multi', 'grp-auto', 'grp-lb']) {
    assert.ok(cfg.outbounds.some((o) => o.tag === tag), `outbound ${tag} exists`);
  }
});
