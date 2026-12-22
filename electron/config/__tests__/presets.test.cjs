'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  DEFAULT_SETTINGS,
  ROUTE_PRESETS,
  getRouteGroups,
  getCustomRules,
} = require('../presets.cjs');
const { RULESET_DIR } = require('./_helpers.cjs');

test('DEFAULT_SETTINGS matches the shared contract', () => {
  assert.deepEqual(DEFAULT_SETTINGS, {
    mixedPort: 7890,
    socksPortEnabled: false,
    socksPort: 7891,
    httpPortEnabled: false,
    httpPort: 7892,
    allowLan: false,
    mode: 'rule',
    coreType: 'singbox',
    systemProxy: false,
    tun: false,
    autoStart: false,
    testUrl: 'https://www.gstatic.com/generate_204',
  });
  assert.ok(Object.isFrozen(DEFAULT_SETTINGS));
});

test('ROUTE_PRESETS has 10 well-formed, uniquely identified groups', () => {
  assert.ok(Array.isArray(ROUTE_PRESETS));
  assert.ok(ROUTE_PRESETS.length >= 8 && ROUTE_PRESETS.length <= 12, `got ${ROUTE_PRESETS.length}`);
  const ids = new Set();
  for (const preset of ROUTE_PRESETS) {
    assert.equal(typeof preset.id, 'string');
    assert.ok(preset.id.length > 0);
    assert.ok(!ids.has(preset.id), `duplicate preset id ${preset.id}`);
    ids.add(preset.id);
    assert.equal(typeof preset.name, 'string');
    assert.ok(preset.name.length > 0);
    assert.equal(typeof preset.description, 'string');
    assert.equal(typeof preset.icon, 'string');
    assert.ok(preset.icon.length > 0);
    assert.equal(typeof preset.enabled, 'boolean');
    assert.ok(['proxy', 'direct', 'reject'].includes(preset.target), `${preset.id} target`);
    assert.ok(Array.isArray(preset.srs) && preset.srs.length > 0, `${preset.id} srs`);
    assert.deepEqual(
      Object.keys(preset).sort(),
      ['description', 'enabled', 'icon', 'id', 'name', 'srs', 'target'],
      `${preset.id} shape`,
    );
    for (const entry of preset.srs) {
      assert.equal(typeof entry, 'string');
      assert.ok(entry.length > 0);
    }
  }
  assert.ok(ids.has('ads'));
  assert.ok(ids.has('ai'));
  assert.ok(ids.has('google'));
  assert.ok(ids.has('github'));
  assert.ok(ids.has('streaming'));
  assert.ok(ids.has('social'));
  assert.ok(ids.has('gaming'));
  assert.ok(ids.has('microsoft'));
  assert.ok(ids.has('apple'));
  assert.ok(ids.has('cn-direct'));
});

test('targets: ads rejects, cn-direct is direct, everything else proxies; cn-direct is last', () => {
  for (const preset of ROUTE_PRESETS) {
    if (preset.id === 'ads') assert.equal(preset.target, 'reject');
    else if (preset.id === 'cn-direct') assert.equal(preset.target, 'direct');
    else assert.equal(preset.target, 'proxy', `${preset.id} should proxy by default`);
  }
  assert.equal(ROUTE_PRESETS[0].id, 'ads', 'ads should be matched first');
  assert.equal(ROUTE_PRESETS[ROUTE_PRESETS.length - 1].id, 'cn-direct', 'CN direct should be near the end');
  assert.ok(ROUTE_PRESETS.every((p) => p.enabled === true), 'defaults are all enabled');
});

test('all srs files referenced by presets exist in the bundled rulesets directory', (t) => {
  if (!RULESET_DIR) {
    t.skip('no rulesets directory available');
    return;
  }
  const files = new Set(fs.readdirSync(RULESET_DIR).filter((f) => f.endsWith('.srs')));
  for (const preset of ROUTE_PRESETS) {
    for (const srs of preset.srs) {
      const file = srs.endsWith('.srs') ? srs : `${srs}.srs`;
      assert.ok(files.has(file), `${preset.id}: ${file} missing from ${RULESET_DIR}`);
      assert.ok(!path.isAbsolute(srs) && !srs.includes('/'), `${preset.id}: srs should be a plain filename/tag`);
    }
  }
});

test('presets do not overlap on differently-targeted groups except ads/cn-direct edge cases', () => {
  // All proxy-targeted presets must be pairwise disjoint by rule-set tag; only the
  // direct (cn-direct) and reject (ads) groups may overlap them.
  const seen = new Map();
  for (const preset of ROUTE_PRESETS) {
    if (preset.target !== 'proxy') continue;
    for (const srs of preset.srs) {
      const file = srs.endsWith('.srs') ? srs : `${srs}.srs`;
      if (seen.has(file)) {
        assert.fail(`rule-set ${file} appears in both proxy groups ${seen.get(file)} and ${preset.id}`);
      }
      seen.set(file, preset.id);
    }
  }
});

test('getRouteGroups returns fresh clones when state has no overrides', () => {
  const groups = getRouteGroups({});
  assert.equal(groups.length, ROUTE_PRESETS.length);
  // Base metadata is preserved; groups are enriched with category/tag/bindings.
  assert.deepEqual(
    groups.map((g) => [g.id, g.name, g.description, g.icon, g.enabled, g.srs]),
    ROUTE_PRESETS.map((p) => [p.id, p.name, p.description, p.icon, p.enabled, [...p.srs]]),
  );
  assert.equal(groups.every((g) => g.custom === false && g.category && g.tag && Array.isArray(g.outbounds)), true);
  assert.notEqual(groups, ROUTE_PRESETS);
  assert.notEqual(groups[0], ROUTE_PRESETS[0]);
  assert.notEqual(groups[0].srs, ROUTE_PRESETS[0].srs);
  // mutating the result must not touch the exported presets
  groups[0].enabled = false;
  groups[0].srs.push('bogus.srs');
  assert.equal(ROUTE_PRESETS[0].enabled, true);
  assert.ok(!ROUTE_PRESETS[0].srs.includes('bogus.srs'));
  assert.deepEqual(getRouteGroups(), getRouteGroups({}));
});

test('getRouteGroups merges array overrides by id and preserves order', () => {
  const state = {
    routeGroups: [
      { id: 'ads', enabled: false },
      { id: 'google', target: 'direct' },
      { id: 'gaming', target: 'node-123', enabled: 1 },
      { id: 'streaming', srs: ['geosite-youtube', 'custom-set.srs'] },
      { id: 'not-a-real-group', enabled: false },
      { id: 'grp-user', custom: true, name: '用户分组', category: 'proxy', enabled: true },
    ],
  };
  const groups = getRouteGroups(state);
  assert.deepEqual(
    groups.map((g) => g.id),
    [...ROUTE_PRESETS.map((p) => p.id), 'grp-user'],
    'stray unknown ids are ignored; explicit custom groups are appended',
  );
  const byId = Object.fromEntries(groups.map((g) => [g.id, g]));
  assert.equal(byId.ads.enabled, false);
  assert.equal(byId.ads.target, 'reject');
  assert.equal(byId.google.target, 'direct');
  assert.equal(byId.gaming.target, 'node-123');
  assert.deepEqual(byId.gaming.outbounds, ['node-123']);
  assert.equal(byId.gaming.enabled, true);
  assert.deepEqual(byId.streaming.srs, ['geosite-youtube', 'custom-set']);
  assert.equal(byId.ai.target, 'proxy');
  assert.equal(byId['grp-user'].name, '用户分组');
  assert.equal(byId['grp-user'].custom, true);
  // untouched preset remains pristine
  assert.equal(ROUTE_PRESETS.find((p) => p.id === 'google').target, 'proxy');
  assert.equal(ROUTE_PRESETS.find((p) => p.id === 'ads').enabled, true);
});

test('getRouteGroups accepts an object map keyed by preset id', () => {
  const groups = getRouteGroups({
    routeGroups: {
      ads: { enabled: false },
      google: { target: 'node-google', name: 'Google 直连', description: 'custom', icon: 'globe' },
      'cn-direct': { enabled: 0 },
      bogus: { enabled: true },
    },
  });
  const byId = Object.fromEntries(groups.map((g) => [g.id, g]));
  assert.equal(byId.ads.enabled, false);
  assert.equal(byId.google.target, 'node-google');
  assert.equal(byId.google.name, 'Google 直连');
  assert.equal(byId.google.description, 'custom');
  assert.equal(byId.google.icon, 'globe');
  assert.equal(byId['cn-direct'].enabled, false);
  assert.equal(groups.length, ROUTE_PRESETS.length);
});

test('getRouteGroups ignores malformed input gracefully', () => {
  assert.equal(getRouteGroups(null).length, ROUTE_PRESETS.length);
  assert.equal(getRouteGroups({ routeGroups: null }).length, ROUTE_PRESETS.length);
  assert.deepEqual(
    getRouteGroups({ routeGroups: [null, 'x', { id: 42 }, { id: 'ads', srs: 'nope' }] }).find(
      (g) => g.id === 'ads',
    ).srs,
    ROUTE_PRESETS.find((p) => p.id === 'ads').srs,
  );
  // unknown override fields are not propagated onto the groups
  const ads = getRouteGroups({
    routeGroups: [{ id: 'ads', enabled: true, srs: ['geosite-category-ads-all'], unknownField: 'ignored' }],
  }).find((g) => g.id === 'ads');
  assert.equal('unknownField' in ads, false);
  assert.deepEqual(ads.srs, ['geosite-category-ads-all']);
});

test('getCustomRules defaults to [] and returns defensive copies', () => {
  assert.deepEqual(getCustomRules(), []);
  assert.deepEqual(getCustomRules({}), []);
  assert.deepEqual(getCustomRules({ customRules: null }), []);
  const input = [
    { id: 'r1', type: 'domain', value: 'example.com', target: 'direct', enabled: true },
    { id: 'r2', type: 'domain_suffix', value: ['a.com', 'b.com'], target: 'proxy', enabled: false },
  ];
  const out = getCustomRules({ customRules: input });
  assert.deepEqual(out, input);
  assert.notEqual(out, input);
  assert.notEqual(out[0], input[0]);
  assert.notEqual(out[1].value, input[1].value);
  out[0].target = 'reject';
  out[1].value.push('c.com');
  assert.equal(input[0].target, 'direct');
  assert.deepEqual(input[1].value, ['a.com', 'b.com']);
});
