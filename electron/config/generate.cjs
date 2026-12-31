'use strict';

/**
 * Config generator for the standalone PBox desktop app.
 *
 * The only supported core is the bundled PBox-modified sing-box fork
 * (`star8618/singboxs`, v1.14.10) — not upstream sing-box.
 *
 *   buildSingboxConfig(args) -> plain object for the bundled sing-box fork
 *   buildCoreConfig(coreType, args) -> dispatch helper; accepts only 'singbox'/'sing-box'
 *
 * Accepted args (all optional unless noted):
 *   state          - app state; supplies defaults for settings/nodes/routeGroups/customRules
 *   nodes          - array of enabled/disabled node objects (DB rows, normalized nodes, ...)
 *   groups         - merged route groups (from getRouteGroups(state)); overrides state
 *   customRules    - array of { id, type, value, target, enabled }
 *   settings       - settings object, merged over DEFAULT_SETTINGS and state.settings
 *   secret         - Clash API secret; random token generated if omitted
 *   controllerPort - Clash API port on 127.0.0.1 (default 9090)
 *   rulesetDir     - directory containing singbox `*.srs` (default derived from dataDir)
 *   dataDir        - writable data directory (sing-box cache.db, rulesetDir fallback)
 *   mode           - 'rule' | 'global' | 'direct' (overrides settings.mode)
 *   tun            - boolean (overrides settings.tun)
 *   dns            - DNS config (see dns.cjs); args.dns overrides state.dns.  If BOTH are
 *                    omitted the legacy no-custom-DNS behaviour is kept (TUN still gets the
 *                    recommended DoH); pass dns:{} for DEFAULT_DNS (enabled:true).
 *   settings.logLevel - 'debug' | 'info' | 'warn' | 'error' (default 'info')
 *   settings.tunStack - 'gvisor' | 'system' | 'mixed' (default 'gvisor')
 *
 * Ordering (rule mode): base rules (sniff, [DNS hijack], private-IP direct,
 * encrypted-DNS block) -> custom
 * rules -> enabled groups in array order -> fallback (final = proxy).  Custom rules come
 * before presets so a user-defined rule can override a preset.
 */

const fs = require('node:fs');
const egress = require('./egress.cjs');
const path = require('node:path');
const net = require('node:net');
const crypto = require('node:crypto');
const {
  DEFAULT_SETTINGS,
  getRouteGroups,
  getCustomRules,
  GROUP_CATEGORIES,
  groupOutboundTag,
  normalizeLoadBalanceStrategy,
} = require('./presets.cjs');
const { normalizeNode, runtimeOutbound } = require('./nodes.cjs');
const {
  normalizeDnsConfig,
  DNS_PRIVATE_DOMAIN_SUFFIXES,
  dnsServerSpecs,
  singboxDnsServer,
  isIpAddress,
} = require('./dns.cjs');

const RESERVED_NODE_NAMES = new Set([
  'proxy',
  'direct',
  'block',
  'dns',
  'global',
  'reject',
  'reject-drop',
  'pass',
  'compatible',
]);

// Encrypted DNS cannot be rewritten like plain UDP/TCP 53. Reject the standard
// DoT/DoQ port and well-known DoH endpoints after sniffing so applications fall
// back to the core's DNS module instead of leaking queries around the proxy.
const ENCRYPTED_DNS_DOMAINS = Object.freeze([
  'dns.google',
  'dns.google.com',
  'cloudflare-dns.com',
  'mozilla.cloudflare-dns.com',
  'dns.quad9.net',
  'doh.opendns.com',
  'doh.pub',
  'dns.alidns.com',
  'dns.adguard-dns.com',
  'dns.nextdns.io',
  'doh.mullvad.net',
  'dns.mullvad.net',
  'dns.controld.com',
  'doh.cleanbrowsing.org',
  'doh.dns.sb',
  'doh.tiar.app',
  'doh.360.cn',
  'dns.umbrella.com',
  'doh.verisign.com',
  'doh.comodo.com',
  'doh.steadfastdns.co.uk',
]);

const CUSTOM_RULE_TYPES = new Set(['domain', 'domain_suffix', 'domain_keyword', 'domain_regex', 'process_name', 'process_path', 'ip_cidr']);
const LOG_LEVELS = ['debug', 'info', 'warn', 'error'];
const TUN_STACKS = ['gvisor', 'system', 'mixed'];

function isEnabled(value) {
  return !(value === false || value === 0 || value === '0' || value === 'false');
}

function toPort(value, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : fallback;
}

function generateSecret() {
  return crypto.randomBytes(24).toString('hex');
}

function resolveArgs(args) {
  const a = args && typeof args === 'object' ? args : {};
  const state = a.state && typeof a.state === 'object' ? a.state : {};
  const stateSettings = state.settings && typeof state.settings === 'object' ? state.settings : {};
  const argSettings = a.settings && typeof a.settings === 'object' ? a.settings : {};
  const settings = { ...DEFAULT_SETTINGS, ...stateSettings, ...argSettings };

  const nodes = Array.isArray(a.nodes) ? a.nodes : Array.isArray(state.nodes) ? state.nodes : [];
  const groups = Array.isArray(a.groups) ? a.groups : getRouteGroups(state);
  const customRules = Array.isArray(a.customRules) ? a.customRules : getCustomRules(state);

  const modeRaw = String((a.mode !== undefined && a.mode !== null ? a.mode : settings.mode) || 'rule')
    .trim()
    .toLowerCase();
  const mode = ['rule', 'global', 'direct'].includes(modeRaw) ? modeRaw : 'rule';
  const tun = a.tun !== undefined && a.tun !== null ? Boolean(a.tun) : Boolean(settings.tun);
  const dnsRaw = a.dns !== undefined ? a.dns : state.dns;
  const dns = normalizeDnsConfig(dnsRaw);
  // Backwards compatibility: callers that pass neither args.dns nor state.dns
  // keep the legacy behaviour (no custom DNS; TUN uses the built-in DoH fallback).
  // The engine always normalises and passes state.dns, so the desktop app gets
  // DEFAULT_DNS (enabled: true).  Pass `dns: {}` to request the defaults.
  if (dnsRaw === undefined) dns.enabled = false;
  const logLevelRaw = String(
    settings.logLevel === undefined || settings.logLevel === null ? '' : settings.logLevel,
  )
    .trim()
    .toLowerCase();
  const logLevel = LOG_LEVELS.includes(logLevelRaw) ? logLevelRaw : 'info';
  const tunStackRaw = String(
    settings.tunStack === undefined || settings.tunStack === null ? '' : settings.tunStack,
  )
    .trim()
    .toLowerCase();
  const tunStack = TUN_STACKS.includes(tunStackRaw) ? tunStackRaw : 'gvisor';
  const mixedPort = toPort(settings.mixedPort, DEFAULT_SETTINGS.mixedPort);
  const socksPortEnabled = Boolean(settings.socksPortEnabled);
  const socksPort = toPort(settings.socksPort, DEFAULT_SETTINGS.socksPort);
  const httpPortEnabled = Boolean(settings.httpPortEnabled);
  const httpPort = toPort(settings.httpPort, DEFAULT_SETTINGS.httpPort);
  const allowLan = Boolean(settings.allowLan);
  const controllerPort = toPort(a.controllerPort, 9090);
  const secret =
    a.secret !== undefined && a.secret !== null && String(a.secret) !== ''
      ? String(a.secret)
      : generateSecret();
  const dataDir = a.dataDir ? path.resolve(String(a.dataDir)) : null;
  return {
    state,
    settings,
    nodes,
    groups,
    customRules,
    mode,
    tun,
    dns,
    logLevel,
    tunStack,
    mixedPort,
    socksPortEnabled,
    socksPort,
    httpPortEnabled,
    httpPort,
    allowLan,
    controllerPort,
    secret,
    dataDir,
    rulesetDirArg: a.rulesetDir ? path.resolve(String(a.rulesetDir)) : null,
  };
}

// ---------------------------------------------------------------------------
// Shared node preparation (enabled filter, normalisation, name dedupe)
// ---------------------------------------------------------------------------

function prepareNodes(rawNodes) {
  const normalized = [];
  const nodeTags = [];
  const tagByName = new Map();
  const tagById = new Map();
  const seenTags = new Set();

  for (const rawNode of rawNodes || []) {
    if (!rawNode || typeof rawNode !== 'object') continue;
    if (!isEnabled(rawNode.enabled)) continue;
    let node;
    try {
      node = normalizeNode(rawNode);
    } catch (err) {
      throw new Error(`Invalid node: ${err.message}`);
    }
    const tag = node.name;
    const lowerTag = tag.toLowerCase();
    if (RESERVED_NODE_NAMES.has(lowerTag)) {
      // Reserved outbound/group name: skip the node (engine should prevent this).
      continue;
    }
    if (seenTags.has(tag)) {
      // Duplicate node name: keep the first, remember the duplicate id for target lookup.
      if (rawNode.id !== undefined && rawNode.id !== null) tagById.set(String(rawNode.id), tag);
      continue;
    }
    seenTags.add(tag);
    tagByName.set(tag, tag);
    if (node.id !== undefined && node.id !== null) tagById.set(String(node.id), tag);
    if (rawNode.id !== undefined && rawNode.id !== null) tagById.set(String(rawNode.id), tag);
    nodeTags.push(tag);
    normalized.push({ tag, node });
  }

  return { normalized, nodeTags, tagByName, tagById };
}

// ---------------------------------------------------------------------------
// Custom rule helpers
// ---------------------------------------------------------------------------

function splitRuleValues(value) {
  if (Array.isArray(value)) {
    return value.flatMap((v) => splitRuleValues(v));
  }
  return String(value == null ? '' : value)
    .split(/[\s,]+/)
    .map((v) => v.trim())
    .filter(Boolean);
}

function cleanDomainSuffix(value) {
  let v = String(value || '')
    .trim()
    .toLowerCase();
  if (v.startsWith('*.')) v = v.slice(2);
  v = v.replace(/^\.+/, '');
  return v;
}

function isValidCidr(value) {
  const parts = String(value || '').trim().split('/');
  if (parts.length !== 2) return false;
  const family = net.isIP(parts[0]);
  if (!family) return false;
  if (!/^\d+$/.test(parts[1])) return false;
  const prefix = Number(parts[1]);
  return family === 4 ? prefix >= 0 && prefix <= 32 : prefix >= 0 && prefix <= 128;
}

function normalizeCustomRules(customRules) {
  const list = [];
  for (const rule of customRules || []) {
    if (!rule || typeof rule !== 'object') continue;
    if (!isEnabled(rule.enabled)) continue;
    const type = String(rule.type || '')
      .trim()
      .toLowerCase();
    if (!CUSTOM_RULE_TYPES.has(type)) continue;
    // Commas in RE2 repetitions and spaces in executable paths are literal.
    const exact = ['domain_regex','process_name','process_path'].includes(type);
    let values = exact ? [rule.value].flat().map(v=>String(v ?? '').trim()).filter(Boolean) : splitRuleValues(rule.value);
    if (type === 'domain_suffix') {
      values = values.map(cleanDomainSuffix).filter(Boolean);
    } else if (type === 'domain' || type === 'domain_keyword') {
      values = values.map((v) => v.toLowerCase()).filter(Boolean);
    } else if (type === 'ip_cidr') {
      values = values.map((v) => v.trim()).filter(isValidCidr);
    }
    if (!values.length) continue;
    list.push({
      id: rule.id,
      type,
      values,
      target: rule.target,
    });
  }
  return list;
}

// ---------------------------------------------------------------------------
// sing-box
// ---------------------------------------------------------------------------

function resolveRulesetDir(resolved) {
  if (resolved.rulesetDirArg) return resolved.rulesetDirArg;
  const base = resolved.dataDir;
  if (!base) return null;
  const candidates = [
    path.join(base, 'singbox', 'rulesets'),
    path.join(base, 'rulesets'),
    path.join(base, 'data', 'singbox', 'rulesets'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return candidates[0];
}

function makeRuleSetCollector(rulesetDir) {
  const used = new Map(); // tag -> absolute path
  return {
    used,
    ensure(fileOrTag, { optional = false } = {}) {
      let file = String(fileOrTag || '').trim();
      if (!file) return null;
      if (!file.endsWith('.srs')) file += '.srs';
      const tag = file.slice(0, -4);
      if (used.has(tag)) return tag;
      if (!rulesetDir) {
        if (optional) return null;
        throw new Error(`sing-box rule-set "${file}" requires rulesetDir (or dataDir)`);
      }
      const abs = path.resolve(path.join(rulesetDir, file));
      if (!fs.existsSync(abs)) {
        if (optional) return null;
        throw new Error(`sing-box rule-set file not found: ${abs}`);
      }
      used.set(tag, abs);
      return tag;
    },
  };
}

function resolveSingboxTarget(target, ctx) {
  const t = String(target == null ? '' : target).trim();
  const lower = t.toLowerCase();
  if (!t || lower === 'proxy') return { reject: false, outbound: 'proxy' };
  if (lower === 'direct') return { reject: false, outbound: 'direct' };
  if (lower === 'reject' || lower === 'block') return { reject: true, outbound: null };
  // A custom rule may route to a routing group by its tag (or id).
  if (ctx.groupTargets && ctx.groupTargets.has(t)) return ctx.groupTargets.get(t);
  if (ctx.tagByName.has(t)) return { reject: false, outbound: t };
  if (ctx.tagById.has(t)) return { reject: false, outbound: ctx.tagById.get(t) };
  // Missing/disabled node target: degrade to the selector so traffic still flows.
  return { reject: false, outbound: 'proxy' };
}

/**
 * Resolve routing groups into executable outbound plans.
 *
 * Proxy group bindings (node names / legacy node ids / 'proxy-main'):
 *  - no valid bound node → default main proxy (`proxy`)
 *  - one bound node → route directly to that node
 *  - multiple bound nodes → `failover` by default; `urltest` when testUrl is set;
 *    `loadbalance` when loadBalanceEnabled is on (unless testUrl is set).
 * Direct groups always route `direct`; block groups reject. Direct/block ignore bindings.
 * Missing bound nodes are skipped for this generation only (state is never rewritten) and
 * fall back to the main proxy when none remain.
 */
function buildRouteGroupPlans(groups, ctx) {
  const plans = [];
  const usedTags = new Set(['proxy', 'direct', 'reject', 'block']);
  for (const group of groups || []) {
    if (!group || typeof group !== 'object') continue;
    const id = String(group.id == null ? '' : group.id).trim();
    if (!id) continue;
    const rawCategory = String(group.category || '').trim();
    let category;
    if (GROUP_CATEGORIES.includes(rawCategory)) category = rawCategory;
    else {
      const legacy = String(group.target == null ? '' : group.target).trim().toLowerCase();
      category = legacy === 'reject' || legacy === 'block' ? 'block' : legacy === 'direct' ? 'direct' : 'proxy';
    }
    const enabled = group.enabled !== false;
    let tag = String(group.tag || groupOutboundTag(id)).trim() || groupOutboundTag(id);
    if (usedTags.has(tag.toLowerCase())) {
      const base = groupOutboundTag(id);
      tag = base;
      let n = 2;
      while (usedTags.has(tag.toLowerCase())) tag = `${base}-${n++}`;
    }
    usedTags.add(tag.toLowerCase());

    const plan = {
      group,
      id,
      tag,
      category,
      enabled,
      outbound: null,
      target: { reject: false, outbound: 'proxy' },
      mode: category,
    };

    if (category === 'block') {
      plan.target = { reject: true, outbound: null };
    } else if (category === 'direct') {
      plan.target = { reject: false, outbound: 'direct' };
    } else {
      const effective = [];
      for (const rawBound of Array.isArray(group.outbounds) ? group.outbounds : []) {
        const bound = String(rawBound == null ? '' : rawBound).trim();
        if (!bound) continue;
        let nodeTag = null;
        if (bound === 'proxy' || bound === 'proxy-main') nodeTag = 'proxy';
        else nodeTag = ctx.tagByName.get(bound) || ctx.tagById.get(bound) || null;
        if (nodeTag && ctx.forGroup) nodeTag = ctx.forGroup(id, nodeTag);
        if (nodeTag && !effective.includes(nodeTag)) effective.push(nodeTag);
      }
      if (!effective.length) effective.push('proxy');

      const testUrl = typeof group.testUrl === 'string' ? group.testUrl.trim() : '';
      const hasRealNode = effective.some((t) => t !== 'proxy');
      if (effective.length >= 2 || (testUrl && hasRealNode)) {
        let outbound;
        if (testUrl) {
          outbound = {
            type: 'urltest',
            tag,
            outbounds: effective,
            url: testUrl,
            interval: group.interval || '3m',
          };
          const tol = Number(group.tolerance);
          if (Number.isFinite(tol) && tol > 0) outbound.tolerance = Math.round(Math.min(1000, tol));
          plan.mode = 'urltest';
        } else if (group.loadBalanceEnabled) {
          outbound = {
            type: 'loadbalance',
            tag,
            outbounds: effective,
            strategy: normalizeLoadBalanceStrategy(group.loadBalanceStrategy),
            max_failures: 5,
            recovery_interval: '5m',
            interrupt_exist_connections: false,
          };
          plan.mode = 'loadbalance';
        } else {
          outbound = {
            type: 'failover',
            tag,
            outbounds: effective,
            health_url: 'https://www.gstatic.com/generate_204',
            health_interval: '1m',
            max_failures: 5,
            recovery_interval: '5m',
            connect_timeout: '5s',
            interrupt_exist_connections: false,
          };
          plan.mode = 'failover';
        }
        plan.outbound = outbound;
        plan.target = { reject: false, outbound: tag };
      } else {
        plan.target = { reject: false, outbound: effective[0] };
        plan.mode = 'manual';
      }
    }
    plans.push(plan);
  }
  return plans;
}

/**
 * User-configured sing-box DNS block (1.14.10 schema).
 *
 * Server mapping: proxy primary/backups use the configured protocol with
 * `detour: 'proxy'`; direct primary/backups are plain entries (NO detour —
 * sing-box rejects a detour to the empty built-in direct outbound).
 * Direct resolution takes precedence for CN/private domains; with FakeIP on,
 * all remaining A/AAAA queries go to the fakeip server and everything else to
 * `dns.final`.  IPv6 is off => `ipv4_only` (plus AAAA rejection by strategy).
 */
function orderedDnsFallback(dns){
  // The bundled transport retries errors, but SERVFAIL and REFUSED can
  // arrive as valid messages. Evaluate each configured member in order.
  // Named responses cannot carry over into a different routing branch.
  const tagged=dns.servers.map(s=>s.tag)
  const family=tag=>tagged.filter(t=>t===tag||t.startsWith(tag+'-'))
  const expanded=[]
  let index=0
  function append(rule,final=false){
    const members=family(rule.server)
    if(members.length<2){if(!final)expanded.push(rule);return}
    for(const server of members.slice(0,-1)){
      const tag='pb-answer-'+(++index)
      expanded.push({...rule,server,action:'evaluate',tag,timeout:'2s'})
      for(const response_rcode of [0,3])expanded.push({match_response:tag,response_rcode,action:'respond'})
    }
    expanded.push({...rule,server:members.at(-1)})
  }
  dns.rules.forEach(r=>append(r))
  append({server:dns.final},true)
  if(index){dns.rules=expanded;dns.same_family_fallback=false}
}

function buildSingboxCustomDns(dns, collector, mode = 'rule') {
  const config = normalizeDnsConfig(dns);
  const specs = dnsServerSpecs(config);
  const servers = specs.map((spec) => singboxDnsServer(spec));
  const rules = [];

  // sing-box 1.14 requires an explicit domain resolver whenever a DNS server
  // address is a hostname ("missing domain resolver for domain server
  // address").  Use a direct DNS server with an IP literal as bootstrap; if
  // every configured direct server is a hostname, append the built-in
  // default direct resolver purely for bootstrap.
  let bootstrapTag = null;
  for (const spec of specs) {
    if (spec.role === 'direct' && isIpAddress(spec.server)) {
      bootstrapTag = spec.tag;
      break;
    }
  }
  if (!bootstrapTag) {
    bootstrapTag = 'dns-bootstrap';
    servers.push({ type: 'udp', tag: bootstrapTag, server: '223.5.5.5', server_port: 53 });
  }
  specs.forEach((spec, index) => {
    if (!isIpAddress(spec.server)) servers[index].domain_resolver = bootstrapTag;
  });

  // Proxy modes decide the DNS path:
  // - rule: split DNS (domestic/private direct, otherwise configured final);
  // - global: every query goes to proxy DNS (domestic/private exceptions off);
  // - direct: every query goes to direct DNS (proxy DNS servers are removed).
  if (mode === 'rule') {
    const cnTag = collector.ensure('geosite-cn.srs', { optional: true });
    if (cnTag) rules.push({ rule_set: cnTag, server: 'dns-direct' });
    // The bundled ruleset directory has no geosite-private.srs; only use one if
    // a future bundle provides it (never fail boot because it is absent).
    const privateTag = collector.ensure('geosite-private.srs', { optional: true });
    if (privateTag) rules.push({ rule_set: privateTag, server: 'dns-direct' });
    rules.push({ domain_suffix: [...DNS_PRIVATE_DOMAIN_SUFFIXES], server: 'dns-direct' });
  }

  if (config.enableFakeIP && mode !== 'direct') {
    servers.push({
      type: 'fakeip',
      tag: 'dns-fakeip',
      inet4_range: config.fakeipInet4Range,
      inet6_range: config.fakeipInet6Range,
    });
    // CN/private rules above win: those domains still get real answers.
    rules.push({ query_type: ['A', 'AAAA'], server: 'dns-fakeip' });
  }

  let final = config.final === 'direct' ? 'dns-direct' : 'dns-proxy';
  if (mode === 'global') final = 'dns-proxy';
  else if (mode === 'direct') final = 'dns-direct';

  return {
    servers,
    rules,
    final,
    strategy: config.enableIPv6 ? 'prefer_ipv4' : 'ipv4_only',
    disable_cache: config.disableCache,
    cache_capacity: config.cacheCapacity,
  };
}

/**
 * Build a sing-box 1.14-compatible config object.
 *
 * @param {object} args
 * @returns {object} plain JSON-serialisable config
 */
function buildSingboxConfig(args) {
  const resolved = resolveArgs(args);
  const {
    mode,
    tun,
    dns,
    logLevel,
    tunStack,
    mixedPort,
    socksPortEnabled,
    socksPort,
    httpPortEnabled,
    httpPort,
    allowLan,
    controllerPort,
    secret,
    dataDir,
  } = resolved;
  const { normalized, nodeTags, tagByName, tagById } = prepareNodes(resolved.nodes);
  const rulesetDir = resolveRulesetDir(resolved);
  const collector = makeRuleSetCollector(rulesetDir);
  const ctx = { tagByName, tagById };

  // --- outbounds -----------------------------------------------------------
  const mieruFront = require('./mieru-front.cjs');
  const fronts = mieruFront.resolve({...resolved.state,nodes:resolved.nodes});
  const outbounds = normalized.map(({ tag, node }) => {
    const front = mieruFront.frontFor(fronts,node);
    if (front && !tagById.has(front.id)) throw Error('Mieru 前置节点失效，请先调整订阅前置');
    return {...runtimeOutbound(node),tag,...(front ? {detour:tagById.get(front.id)} : {})};
  });
  const directOnly = mode === 'direct';
  const policy = egress.build({ ...resolved.state, nodes: resolved.nodes }, resolved.groups, outbounds,directOnly);
  const main = egress.active(policy.p);
  const manual = resolved.settings.selectedNode;
  const choices = main ? ['proxy-main', ...nodeTags] : nodeTags.slice();
  outbounds.push({
    type: 'selector',
    tag: 'proxy',
    outbounds: choices.length ? choices : ['direct'],
    default: egress.following(policy.p) ? 'proxy-main'
      : main && nodeTags.includes(manual) ? manual : nodeTags[0] || 'direct',
  });
  outbounds.push({ type: 'direct', tag: 'direct' });

  // --- routing group plans (node binding → outbound) ------------------------
  // Built before rules so custom rules can target a group by tag/id. Group
  // outbounds are only materialised in rule mode (global/direct ignore rules).
  const groupPlans = buildRouteGroupPlans(resolved.groups, { tagByName, tagById, forGroup: mode==='rule' ? policy.forGroup : undefined });
  const groupTargets = new Map();
  for (const plan of groupPlans) {
    // A disabled group has no outbound of its own: degrade targets to the
    // category default so custom rules never reference a dangling outbound.
    const effectiveTarget = plan.enabled
      ? plan.target
      : plan.category === 'block'
        ? { reject: true, outbound: null }
        : plan.category === 'direct'
          ? { reject: false, outbound: 'direct' }
          : { reject: false, outbound: 'proxy' };
    groupTargets.set(plan.tag, effectiveTarget);
    groupTargets.set(plan.id, effectiveTarget);
  }
  ctx.groupTargets = groupTargets;
  if (mode === 'rule') {
    for (const plan of groupPlans) {
      if (plan.enabled && plan.outbound) outbounds.push(plan.outbound);
    }
  }

  // --- inbounds ------------------------------------------------------------
  // Fail closed on colliding enabled local listeners: three binds on one port
  // would otherwise make the core exit with an opaque bind error.
  const enabledListeners = [{ label: '混合端口', port: mixedPort }];
  if(dns.enabled&&dns.enableDNSListen)enabledListeners.push({label:'DNS 监听',port:dns.dnsListenPort});
  if (socksPortEnabled) enabledListeners.push({ label: '本地 SOCKS5 端口', port: socksPort });
  if (httpPortEnabled) enabledListeners.push({ label: '本地 HTTP 端口', port: httpPort });
  for (let i = 0; i < enabledListeners.length; i += 1) {
    for (let j = i + 1; j < enabledListeners.length; j += 1) {
      if (enabledListeners[i].port === enabledListeners[j].port) {
        throw new Error(
          `端口冲突：${enabledListeners[i].label}与${enabledListeners[j].label}不能相同（${enabledListeners[i].port}）`,
        );
      }
    }
  }
  const listenHost = allowLan ? '0.0.0.0' : '127.0.0.1';
  const inbounds = [
    {
      type: 'mixed',
      tag: 'mixed-in',
      listen: listenHost,
      listen_port: mixedPort,
    },
  ];
  if (socksPortEnabled) {
    inbounds.push({
      type: 'socks',
      tag: 'socks-in',
      listen: listenHost,
      listen_port: socksPort,
    });
  }
  if (httpPortEnabled) {
    inbounds.push({
      type: 'http',
      tag: 'http-in',
      listen: listenHost,
      listen_port: httpPort,
    });
  }
  if (tun) {
    const tunInbound = {
      type: 'tun',
      tag: 'tun-in',
      address: ['172.19.0.1/30', 'fdfe::1/126'],
      mtu: 9000,
      auto_route: true,
      strict_route: true,
      stack: tunStack,
    };
    // macOS requires an auto-assigned utun* interface; sing-box rejects custom
    // names there ("bad tun name: PBoxTun").  Only Windows supports a custom name.
    if (process.platform === 'win32') tunInbound.interface_name = 'PBoxTun';
    inbounds.push(tunInbound);
  }
  const listenDns = dns.enabled && dns.enableDNSListen;
  if (listenDns) {
    // sing-box 1.14 has no `dns` inbound type; a UDP `direct` inbound plus a
    // route `hijack-dns` rule serves the same purpose (validated live).
    inbounds.push({
      type: 'direct',
      tag: 'dns-in',
      listen: dns.dnsListenAddress,
      listen_port: dns.dnsListenPort,
      network: 'udp',
    });
  }

  // --- rules ---------------------------------------------------------------
  const rules = [];
  const sniffInbounds = [
    'mixed-in',
    ...(socksPortEnabled ? ['socks-in'] : []),
    ...(httpPortEnabled ? ['http-in'] : []),
    ...(tun ? ['tun-in'] : []),
    ...(listenDns ? ['dns-in'] : []),
  ];
  rules.push({ action: 'sniff', inbound: sniffInbounds, timeout: '1s' });
  if (dns.enabled) {
    if (listenDns) rules.push({ inbound: ['dns-in'], action: 'hijack-dns' });
    if (dns.enableDNSHijack || tun) {
      // TUN must always hijack DNS, even if the user disabled global hijacking.
      rules.push({ protocol: 'dns', action: 'hijack-dns' });
      rules.push({ port: 53, action: 'hijack-dns' });
    }
  } else if (tun) {
    // Master switch off: fall back to the minimal legacy TUN DNS below.
    rules.push({ protocol: 'dns', action: 'hijack-dns' });
    rules.push({ port: 53, action: 'hijack-dns' });
  }

  let dnsBlock = null;
  let defaultDomainResolver = null;
  // TUN still intercepts port 53 when custom DNS is disabled.
  if (dns.enabled || tun) {
    dnsBlock = buildSingboxCustomDns(dns.enabled ? dns : {}, collector, mode);
    if(directOnly){
      dnsBlock.final='dns-direct';
      dnsBlock.servers=dnsBlock.servers.filter(s=>s.detour!=='proxy');
    }
    orderedDnsFallback(dnsBlock);
    defaultDomainResolver = 'dns-direct';
  } else if (outbounds.some(o => o.tls?.ech?.enabled && !o.tls.ech.config?.length)) {
    dnsBlock = { servers: [{ type: 'local', tag: 'ech-local' }] };
    defaultDomainResolver = 'ech-local';
  }

  if (mode !== 'direct') {
    rules.push({ ip_is_private: true, outbound: 'direct' });
    // Keep this after DNS hijacking/private traffic and before custom rules:
    // encrypted DNS must not bypass the configured resolver via user overrides.
    rules.push({ port: 853, action: 'reject' });
    rules.push({ domain: [...ENCRYPTED_DNS_DOMAINS], action: 'reject' });
  }

  if (mode === 'rule') {
    // Custom rules first (explicit user overrides take precedence over presets).
    for (const rule of normalizeCustomRules(resolved.customRules)) {
      const target = resolveSingboxTarget(rule.target, ctx);
      const base = { [rule.type]: rule.values };
      if (target.reject) rules.push({ ...base, action: 'reject' });
      else rules.push({ ...base, outbound: target.outbound });
    }

    // Enabled route groups, in effective array order (presets + custom, reordered).
    // Proxy groups may bind nodes; see buildRouteGroupPlans for failover/urltest/loadbalance.
    for (const plan of groupPlans) {
      if (!plan.enabled) continue;
      const group = plan.group || {};
      const target = plan.target;
      const srsList = Array.isArray(group.srs) ? group.srs : [];
      for (const srs of srsList) {
        const tag = collector.ensure(srs);
        if (!tag) continue;
        if (target.reject) rules.push({ rule_set: tag, action: 'reject' });
        else rules.push({ rule_set: tag, outbound: target.outbound });
      }
      // Per-group extra rules share the group's target and sit right after its sets.
      for (const rule of normalizeCustomRules(group.rules || [])) {
        const base = { [rule.type]: rule.values };
        if (target.reject) rules.push({ ...base, action: 'reject' });
        else rules.push({ ...base, outbound: target.outbound });
      }
    }
  }

  // --- route ---------------------------------------------------------------
  const route = {
    auto_detect_interface: true,
  };
  if (defaultDomainResolver) {
    route.default_domain_resolver = defaultDomainResolver;
  }
  if (rules.some(r => r.process_name || r.process_path)) route.find_process = true;
  route.rules = rules;
  if (collector.used.size > 0) {
    route.rule_set = Array.from(collector.used.entries()).map(([tag, absPath]) => ({
      tag,
      type: 'local',
      format: 'binary',
      path: absPath,
    }));
  }
  route.final = mode === 'direct' ? 'direct' : 'proxy';

  // --- experimental --------------------------------------------------------
  const experimental = {
    clash_api: {
      external_controller: `127.0.0.1:${controllerPort}`,
      secret,
      default_mode: 'rule',
    },
    // Keep cache.db enabled, including rule-set and group caches. A live PUT
    // also mutates LoadSelected in the previous namespace. A new revision
    // prevents a later return to that mode from restoring a stale bypass.
    cache_file: dataDir && fs.existsSync(dataDir)
      ? { enabled: true, path: path.join(dataDir, 'cache.db'), ...(main ? {
          cache_id:'pb-'+crypto.createHash('sha256').update(JSON.stringify([
            policy.p,policy.p.follow?'proxy-main':manual,resolved.state.egressRevision||0
          ])).digest('hex').slice(0,24)
        } : {}) }
      : { enabled: false },
  };

  const config = {
    log: { level: logLevel, timestamp: true },
  };
  if (dnsBlock) config.dns = dnsBlock;
  config.inbounds = inbounds;
  config.outbounds = outbounds;
  config.route = route;
  config.experimental = experimental;
  // Internal lookup only. Never serialize metadata as sing-box options.
  Object.defineProperty(config, 'egressAliases', {value:policy.aliases});
  return config;
}

/**
 * Dispatch to the bundled sing-box generator.
 *
 * Only the PBox-modified sing-box fork is supported: `coreType` must be
 * `'singbox'` or `'sing-box'`.  When omitted it falls back to
 * `args.settings.coreType` / `args.state.settings.coreType` (default `'singbox'`).
 * Any other value throws a clear error instead of silently picking a generator.
 *
 * @param {'singbox'|'sing-box'} [coreType]
 * @param {object} args see buildSingboxConfig
 * @returns {object}
 */
function buildCoreConfig(coreType, args) {
  const a = args && typeof args === 'object' ? args : {};
  const fallback =
    (a.settings && a.settings.coreType) ||
    (a.state && a.state.settings && a.state.settings.coreType) ||
    'singbox';
  const raw = coreType === undefined || coreType === null ? fallback : coreType;
  const type = String(raw).trim().toLowerCase();
  if (type === 'singbox' || type === 'sing-box') return buildSingboxConfig(a);
  throw new Error(
    `Unsupported core type "${raw}" (only the bundled PBox-modified sing-box is supported; use "singbox" or "sing-box")`,
  );
}

module.exports = {
  buildSingboxConfig,
  buildCoreConfig,
  generateSecret,
  // exported for tests / engine reuse
  RESERVED_NODE_NAMES,
};
