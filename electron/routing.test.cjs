'use strict';

/**
 * Engine routing-group / custom-rule / ruleset-settings API integration tests.
 * Uses a temp profile with no nodes so state mutations stay offline and fast
 * (no core is spawned); real config validation lives in config/__tests__.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { StandaloneEngine } = require('./engine.cjs');
const { ROUTE_PRESETS } = require('./config/presets.cjs');

const ROOT = path.resolve(__dirname, '..');
let profile;
let engine;
let base;

async function api(method, urlPath, body) {
  const res = await fetch(base + urlPath, {
    method,
    headers: {
      Authorization: `Bearer ${engine.token}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  if (!res.ok) {
    const err = new Error(json.message || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return json.data;
}

async function expectApiError(method, urlPath, body, status, pattern) {
  await assert.rejects(
    () => api(method, urlPath, body),
    (err) => {
      assert.equal(err.status, status, err.message);
      if (pattern) assert.match(err.message, pattern);
      return true;
    },
  );
}

test.before(async () => {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pbox-routing-test-'));
  const dataDir = path.join(profile, 'desktop-data');
  fs.mkdirSync(dataDir, { recursive: true });
  // Legacy override on read: apple -> direct, no bindings. Must survive.
  fs.writeFileSync(
    path.join(dataDir, 'state.json'),
    JSON.stringify({
      version: 1,
      settings: { mixedPort: 17893, mode: 'rule', coreType: 'singbox', systemProxy: false, tun: false },
      nodes: [],
      routeGroups: [{ id: 'apple', target: 'direct' }],
      customRules: [],
      systemProxy: { enabled: false, host: '127.0.0.1', port: 17893 },
    }),
  );
  engine = new StandaloneEngine({
    appRoot: ROOT,
    resourcesDir: path.join(ROOT, 'resources'),
    userDataDir: profile,
    version: 'routing-test',
    isDev: true,
  });
  await engine.init();
  base = engine.apiBase;
});

test.after(async () => {
  try {
    await engine?.shutdown();
  } catch {
    /* ignore */
  }
  try {
    fs.rmSync(profile, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

test('GET route-groups returns enriched built-in groups and migrates the legacy apple override', async () => {
  const res = await api('GET', '/api/desktop/route-groups');
  assert.equal(res.groups.length, ROUTE_PRESETS.length);
  assert.deepEqual(res.customRules, []);
  for (const g of res.groups) {
    assert.equal(typeof g.name, 'string');
    assert.ok(['proxy', 'direct', 'block'].includes(g.category));
    assert.equal(typeof g.tag, 'string');
    assert.match(g.tag, /^grp-/);
    assert.ok(Array.isArray(g.srs) && Array.isArray(g.rules) && Array.isArray(g.outbounds));
    assert.ok(['manual', 'failover', 'urltest', 'loadbalance', 'direct', 'block'].includes(g.mode));
    assert.equal(g.ruleCount, g.srs.length);
  }
  const apple = res.groups.find((g) => g.id === 'apple');
  assert.equal(apple.category, 'direct');
  assert.equal(apple.target, 'direct');
  assert.equal(apple.custom, false);
  assert.equal(res.groups.find((g) => g.id === 'ads').category, 'block');
  assert.equal(res.groups.find((g) => g.id === 'ai').outbounds.length, 0);
  assert.equal(res.groups.find((g) => g.id === 'ai').mode, 'manual');
});

test('POST route-groups creates a full custom group (node bindings, rule sets, rules, urltest) and persists it', async () => {
  const res = await api('POST', '/api/desktop/route-groups', {
    name: '  工作协作  ',
    description: 'GitHub 与办公域名',
    icon: 'briefcase',
    category: 'proxy',
    outbounds: ['Node-A', 'Node-B'],
    srs: ['geosite-github.srs', 'geosite-github'],
    rules: [{ type: 'domain_suffix', value: 'work.example.com' }],
    testUrl: 'https://www.gstatic.com/generate_204',
    interval: '5m',
    tolerance: 80,
  });
  const created = res.groups.find((g) => g.name === '工作协作');
  assert.ok(created, 'created group present');
  assert.equal(created.custom, true);
  assert.equal(created.category, 'proxy');
  assert.deepEqual(created.outbounds, ['Node-A', 'Node-B']);
  assert.deepEqual(created.srs, ['geosite-github']);
  assert.equal(created.rules.length, 1);
  assert.equal(created.rules[0].type, 'domain_suffix');
  assert.equal(created.rules[0].value, 'work.example.com');
  assert.equal(created.mode, 'urltest');
  assert.equal(created.testUrl, 'https://www.gstatic.com/generate_204');
  assert.equal(created.interval, '5m');
  assert.equal(created.tolerance, 80);
  assert.equal(created.order, Math.max(...res.groups.map((g) => g.order)));
  assert.equal(res.groups.at(-1).id, created.id);
  // persisted to state.json
  const file = JSON.parse(fs.readFileSync(path.join(profile, 'desktop-data', 'state.json'), 'utf8'));
  const stored = file.routeGroups.find((g) => g.id === created.id);
  assert.ok(stored);
  assert.equal(stored.custom, true);
  assert.deepEqual(stored.outbounds, ['Node-A', 'Node-B']);
  // re-read through GET
  const again = await api('GET', '/api/desktop/route-groups');
  assert.deepEqual(again.groups.find((g) => g.id === created.id).outbounds, ['Node-A', 'Node-B']);
  assert.equal(again.groups.length, ROUTE_PRESETS.length + 1);
});

test('POST route-groups validates input and normalizes direct/block groups', async () => {
  await expectApiError('POST', '/api/desktop/route-groups', { name: '   ', category: 'proxy' }, 400, /分组名称/);
  await expectApiError('POST', '/api/desktop/route-groups', { name: 'x'.repeat(41), category: 'proxy' }, 400, /不能超过 40/);
  await expectApiError('POST', '/api/desktop/route-groups', { name: 'A', category: 'nope' }, 400, /分组用途/);
  await expectApiError('POST', '/api/desktop/route-groups', { name: 'A', category: 'proxy', srs: ['geosite-not-real'] }, 400, /规则集不存在/);
  await expectApiError('POST', '/api/desktop/route-groups', { name: 'A', category: 'proxy', srs: ['../evil'] }, 400, /规则集名称无效/);
  await expectApiError('POST', '/api/desktop/route-groups', { name: 'A', category: 'proxy', testUrl: 'ftp://x' }, 400, /自动测速地址/);
  await expectApiError('POST', '/api/desktop/route-groups', { name: 'A', category: 'proxy', interval: '0m' }, 400, /自动测速间隔/);
  await expectApiError('POST', '/api/desktop/route-groups', { name: 'A', category: 'proxy', tolerance: 1001 }, 400, /容差/);
  await expectApiError('POST', '/api/desktop/route-groups', { name: 'A', category: 'proxy', loadBalanceStrategy: 'bogus' }, 400, /负载均衡策略/);
  await expectApiError('POST', '/api/desktop/route-groups', { name: 'A', category: 'proxy', rules: [{ type: 'domain', value: '' }] }, 400, /规则内容/);
  await expectApiError('POST', '/api/desktop/route-groups', { name: 'A', category: 'proxy', rules: [{ type: 'ip_cidr', value: 'nope' }] }, 400, /CIDR/);
  await expectApiError('POST', '/api/desktop/route-groups', { name: 'A', category: 'proxy', description: 'd'.repeat(201) }, 400, /描述/);

  const direct = await api('POST', '/api/desktop/route-groups', {
    name: '内网直连',
    category: 'direct',
    outbounds: ['Node-A', 'Node-B'],
    testUrl: 'https://www.gstatic.com/generate_204',
    loadBalanceEnabled: true,
    srs: ['geoip-cn'],
  });
  const dg = direct.groups.find((g) => g.name === '内网直连');
  assert.equal(dg.category, 'direct');
  assert.deepEqual(dg.outbounds, []);
  assert.equal(dg.testUrl, '');
  assert.equal(dg.loadBalanceEnabled, false);
  assert.equal(dg.target, 'direct');
  assert.equal(dg.mode, 'direct');

  const block = await api('POST', '/api/desktop/route-groups', { name: '拦截测试', category: 'block', outbounds: ['Node-A'], srs: ['geosite-category-ads-all'] });
  const bg = block.groups.find((g) => g.name === '拦截测试');
  assert.equal(bg.category, 'block');
  assert.deepEqual(bg.outbounds, []);
  assert.equal(bg.target, 'reject');
  assert.equal(bg.mode, 'block');
  // clean up the two validation-only groups
  for (const id of [dg.id, bg.id]) await api('DELETE', `/api/desktop/route-groups/${encodeURIComponent(id)}`);
});

test('PATCH route-groups updates bindings/mode, supports legacy target, rejects bad ids and validates', async () => {
  const initial = await api('GET', '/api/desktop/route-groups');
  const work = initial.groups.find((g) => g.name === '工作协作');
  assert.ok(work);
  // 2 nodes + urltest set -> switch to failover by clearing testUrl
  let res = await api('PATCH', `/api/desktop/route-groups/${encodeURIComponent(work.id)}`, { testUrl: '' });
  let cur = res.groups.find((g) => g.id === work.id);
  assert.equal(cur.mode, 'failover');
  assert.deepEqual(cur.outbounds, ['Node-A', 'Node-B']);
  // multi-node + loadbalance (no testUrl) -> loadbalance
  res = await api('PATCH', `/api/desktop/route-groups/${encodeURIComponent(work.id)}`, { loadBalanceEnabled: true, loadBalanceStrategy: 'least-load' });
  cur = res.groups.find((g) => g.id === work.id);
  assert.equal(cur.mode, 'loadbalance');
  assert.equal(cur.loadBalanceStrategy, 'least-load');
  // one node -> manual; single-node load balance flag is retained but mode is manual
  res = await api('PATCH', `/api/desktop/route-groups/${encodeURIComponent(work.id)}`, { outbounds: ['Node-C', 'Node-C'], enabled: false });
  cur = res.groups.find((g) => g.id === work.id);
  assert.equal(cur.mode, 'manual');
  assert.deepEqual(cur.outbounds, ['Node-C']);
  assert.equal(cur.enabled, false);
  // rename + enabled + rules replacement
  res = await api('PATCH', `/api/desktop/route-groups/${encodeURIComponent(work.id)}`, {
    name: '工作协作 2',
    enabled: true,
    rules: [{ type: 'domain', value: 'inner.example.com' }],
    srs: ['geosite-github', 'geosite-openai'],
  });
  cur = res.groups.find((g) => g.id === work.id);
  assert.equal(cur.name, '工作协作 2');
  assert.equal(cur.enabled, true);
  assert.equal(cur.rules.length, 1);
  assert.deepEqual(cur.srs, ['geosite-github', 'geosite-openai']);
  // category -> direct clears bindings and advanced flags
  res = await api('PATCH', `/api/desktop/route-groups/${encodeURIComponent(work.id)}`, { category: 'direct' });
  cur = res.groups.find((g) => g.id === work.id);
  assert.equal(cur.category, 'direct');
  assert.deepEqual(cur.outbounds, []);
  assert.equal(cur.testUrl, '');
  assert.equal(cur.loadBalanceEnabled, false);
  // legacy target patch (old clients): direct/proxy category mapping; node targets
  // are resolved against current nodes (this offline profile has none -> 400).
  res = await api('PATCH', '/api/desktop/route-groups/google', { target: 'direct' });
  assert.equal(res.groups.find((g) => g.id === 'google').category, 'direct');
  res = await api('PATCH', '/api/desktop/route-groups/google', { target: 'proxy' });
  cur = res.groups.find((g) => g.id === 'google');
  assert.equal(cur.category, 'proxy');
  assert.deepEqual(cur.outbounds, []);
  // errors
  await expectApiError('PATCH', '/api/desktop/route-groups/no-such-group', { enabled: true }, 404, /不存在/);
  await expectApiError('PATCH', `/api/desktop/route-groups/${encodeURIComponent(work.id)}`, { name: '  ' }, 400, /分组名称/);
  await expectApiError('PATCH', `/api/desktop/route-groups/${encodeURIComponent(work.id)}`, { category: 'bogus' }, 400, /分组用途/);
  await expectApiError('PATCH', '/api/desktop/route-groups/google', { target: 'Node-A' }, 400, /无效的分流目标/);
});

test('reorder / delete / reset groups work and preserve a consistent order', async () => {
  let res = await api('GET', '/api/desktop/route-groups');
  const before = res.groups.map((g) => g.id);
  const work = res.groups.find((g) => g.name === '工作协作 2');
  assert.ok(work);
  const reversed = [...before].reverse();
  res = await api('POST', '/api/desktop/route-groups/reorder', { ids: reversed });
  assert.deepEqual(res.groups.map((g) => g.id), reversed);
  // custom group can be moved to the front
  res = await api('POST', '/api/desktop/route-groups/reorder', { ids: [work.id, ...reversed.filter((id) => id !== work.id)] });
  assert.equal(res.groups[0].id, work.id);
  // invalid reorder payloads are rejected without changes
  await expectApiError('POST', '/api/desktop/route-groups/reorder', { ids: before.slice(1) }, 400, /顺序无效/);
  await expectApiError('POST', '/api/desktop/route-groups/reorder', { ids: [...before, 'extra-id'] }, 400, /顺序无效/);
  await expectApiError('POST', '/api/desktop/route-groups/reorder', { ids: [before[0], ...before.slice(0, -1)] }, 400, /顺序无效/);
  await expectApiError('POST', '/api/desktop/route-groups/reorder', {}, 400, /顺序无效/);
  let current = await api('GET', '/api/desktop/route-groups');
  assert.deepEqual(current.groups.map((g) => g.id), res.groups.map((g) => g.id));

  // delete custom group
  res = await api('DELETE', `/api/desktop/route-groups/${encodeURIComponent(work.id)}`);
  assert.equal(res.groups.some((g) => g.id === work.id), false);
  // delete preset -> tombstone; GET keeps it hidden and state persists
  res = await api('DELETE', '/api/desktop/route-groups/ads');
  assert.equal(res.groups.some((g) => g.id === 'ads'), false);
  assert.equal(res.groups.length, ROUTE_PRESETS.length - 1);
  const persisted = JSON.parse(fs.readFileSync(path.join(profile, 'desktop-data', 'state.json'), 'utf8'));
  assert.ok(persisted.routeGroups.some((g) => g.id === 'ads' && g.deleted === true));
  // delete preset with an existing override (google was patched above)
  res = await api('DELETE', '/api/desktop/route-groups/google');
  assert.equal(res.groups.some((g) => g.id === 'google'), false);
  await expectApiError('DELETE', '/api/desktop/route-groups/google', undefined, 404, /不存在/);
  // reset restores all default groups and drops tombstones/custom groups
  res = await api('POST', '/api/desktop/route-groups/reset');
  assert.equal(res.groups.length, ROUTE_PRESETS.length);
  assert.deepEqual(res.groups.map((g) => g.id), ROUTE_PRESETS.map((p) => p.id));
  assert.equal(res.groups.find((g) => g.id === 'apple').category, 'proxy', 'reset clears the legacy apple override too');
  assert.equal(res.groups.find((g) => g.id === 'google').category, 'proxy');
});

test('custom rules support group targets, toggling and deletion', async () => {
  let res = await api('POST', '/api/desktop/custom-rules', { type: 'domain_suffix', value: 'team.example.com', target: 'grp-ai' });
  const rule = res.customRules.find((r) => r.value === 'team.example.com');
  assert.ok(rule);
  assert.equal(rule.target, 'grp-ai', 'group target stored as its hidden tag');
  assert.equal(rule.enabled, true);
  // target by group id is canonicalised to the tag too
  res = await api('POST', '/api/desktop/custom-rules', { type: 'domain', value: 'exact.example.com', target: 'apple' });
  assert.equal(res.customRules.find((r) => r.value === 'exact.example.com').target, 'grp-apple');
  // toggle off/on
  res = await api('PATCH', `/api/desktop/custom-rules/${encodeURIComponent(rule.id)}`, { enabled: false });
  assert.equal(res.customRules.find((r) => r.id === rule.id).enabled, false);
  res = await api('PATCH', `/api/desktop/custom-rules/${encodeURIComponent(rule.id)}`, { enabled: true });
  assert.equal(res.customRules.find((r) => r.id === rule.id).enabled, true);
  await expectApiError('PATCH', `/api/desktop/custom-rules/${encodeURIComponent(rule.id)}`, { enabled: 'yes' }, 400, /启用或停用/);
  await expectApiError('PATCH', '/api/desktop/custom-rules/no-such-rule', { enabled: true }, 404, /不存在/);
  // bad targets / values
  await expectApiError('POST', '/api/desktop/custom-rules', { type: 'domain', value: 'x.example.com', target: 'grp-missing' }, 400, /请选择规则目标/);
  await expectApiError('POST', '/api/desktop/custom-rules', { type: 'ip_cidr', value: 'bad-cidr', target: 'proxy' }, 400, /CIDR/);
  await expectApiError('POST', '/api/desktop/custom-rules', { type: 'bogus', value: 'x', target: 'proxy' }, 400, /规则类型/);
  // delete
  res = await api('DELETE', `/api/desktop/custom-rules/${encodeURIComponent(rule.id)}`);
  assert.equal(res.customRules.some((r) => r.id === rule.id), false);
  // clean up the remaining rule
  const rest = res.customRules.find((r) => r.value === 'exact.example.com');
  if (rest) await api('DELETE', `/api/desktop/custom-rules/${encodeURIComponent(rest.id)}`);
});

test('GET/PATCH rulesets: status, settings persistence/validation, non-updatable and unknown tags', async () => {
  let status = await api('GET', '/api/desktop/rulesets');
  assert.equal(status.files.length, 36);
  assert.equal(status.updatable, 34);
  assert.equal(status.updating, false);
  assert.equal(status.settings.autoUpdateDays, 1);
  assert.equal(status.settings.source, 'auto');
  assert.ok(status.nextUpdateAt);
  const groq = status.files.find((f) => f.tag === 'geosite-groq');
  assert.ok(groq && groq.updatable === true && groq.size > 0);
  assert.equal(status.files.find((f) => f.tag === 'geoip-private').updatable, false);
  assert.equal(status.files.find((f) => f.tag === 'geosite-bt').updatable, false);

  status = await api('PATCH', '/api/desktop/rulesets/settings', { autoUpdateDays: 7, source: 'jsdelivr' });
  assert.equal(status.settings.autoUpdateDays, 7);
  assert.equal(status.settings.source, 'jsdelivr');
  assert.ok(status.nextUpdateAt);
  status = await api('PATCH', '/api/desktop/rulesets/settings', { autoUpdateDays: 0 });
  assert.equal(status.settings.autoUpdateDays, 0);
  assert.equal(status.nextUpdateAt, null);
  status = await api('PATCH', '/api/desktop/rulesets/settings', { autoUpdateDays: 1, source: 'custom', geositeBaseUrl: 'https://example.com/geosite', geoipBaseUrl: 'https://example.com/geoip' });
  assert.equal(status.settings.source, 'custom');
  assert.equal(status.settings.geositeBaseUrl, 'https://example.com/geosite');
  // persisted
  const file = JSON.parse(fs.readFileSync(path.join(profile, 'desktop-data', 'rulesets.json'), 'utf8'));
  assert.equal(file.settings.source, 'custom');
  assert.equal(file.settings.autoUpdateDays, 1);
  // invalid settings
  await expectApiError('PATCH', '/api/desktop/rulesets/settings', { autoUpdateDays: 4 }, 400, /自动更新周期/);
  await expectApiError('PATCH', '/api/desktop/rulesets/settings', { source: 'bogus' }, 400, /更新源|下载源|source|规则集源/);
  await expectApiError('PATCH', '/api/desktop/rulesets/settings', { source: 'custom', geositeBaseUrl: '', geoipBaseUrl: '' }, 400, /.+/);
  await expectApiError('PATCH', '/api/desktop/rulesets/settings', { source: 'custom', geositeBaseUrl: 'not-a-url' }, 400, /.+/);
  // update endpoints reject local-only / unknown tags without starting network work
  await expectApiError('POST', '/api/desktop/rulesets/update/geoip-private', undefined, 400, /本地内置/);
  await expectApiError('POST', '/api/desktop/rulesets/update/geosite-bt', undefined, 400, /本地内置/);
  await expectApiError('POST', '/api/desktop/rulesets/update/geosite-nope', undefined, 404, /不存在/);
  // restore defaults
  status = await api('PATCH', '/api/desktop/rulesets/settings', { autoUpdateDays: 1, source: 'auto', geositeBaseUrl: '', geoipBaseUrl: '' });
  assert.equal(status.settings.source, 'auto');
  assert.equal(status.settings.geositeBaseUrl, '');
});

test('process rules and RE2 are preserved, verified by bundled core and reject invalid entries', async ()=>{
  const {buildSingboxConfig}=require('./config/generate.cjs');
  const endpoint='/api/desktop/custom-rules';
  for(const [type,value] of [['process_name','App Helper.exe'],['process_path','/Applications/App Helper.app/Contents/MacOS/App, Helper'],['domain_regex',String.raw`^cdn[0-9]{1,3}\.example\.com$`]]){
    const res=await api('POST',endpoint,{type,value,target:'direct'});
    assert.ok(res.customRules.some(r=>r.type===type && r.value===value));
  }
  const before=JSON.stringify(engine.state.customRules);
  await expectApiError('POST',endpoint,{type:'domain_regex',value:'(?=abc)',target:'direct'},400,/RE2/);
  await expectApiError('POST',endpoint,{type:'process_path',value:'not absolute',target:'direct'},400,/绝对路径/);
  await expectApiError('POST',endpoint,{type:'process_name',value:'a/b',target:'direct'},400,/目录/);
  assert.equal(JSON.stringify(engine.state.customRules),before);
  const args={state:engine.state,mode:'rule',groups:[],nodes:[],rulesetDir:engine.singboxRulesDir,dataDir:engine.dataDir};
  const cfg=buildSingboxConfig(args);
  assert.equal(cfg.route.find_process,true);
  for(const r of engine.state.customRules.slice(-3))assert.deepEqual(cfg.route.rules.find(a=>a[r.type])[r.type],[r.value]);
  const file=path.join(profile,'custom.json');
  fs.writeFileSync(file, JSON.stringify(cfg));
  await engine._validateConfig(file);
  assert.equal(buildSingboxConfig({...args,mode:'direct'}).route.find_process,undefined);
  assert.equal(buildSingboxConfig({...args,mode:'global'}).route.find_process,undefined);
});
