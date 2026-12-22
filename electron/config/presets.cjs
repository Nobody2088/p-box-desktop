'use strict';

/**
 * Default settings and built-in routing presets for the standalone PBox desktop app.
 *
 * The route presets target the bundled PBox-modified sing-box only: each `srs` entry
 * names a sing-box rule-set file that lives in `<data>/singbox/rulesets/` (the
 * generator appends `.srs` and resolves it relative to `rulesetDir`).
 *
 * Presets are applied in array order.  `cn-direct` is deliberately near the end so the
 * specific proxy/reject groups take precedence when domains overlap; the generator's
 * fallback is `proxy` (rule/global) or `direct` (direct mode).
 */

const DEFAULT_SETTINGS = Object.freeze({
  mixedPort: 7890,
  // Optional dedicated local proxy listeners (sing-box `socks` / `http` inbounds).
  // The always-on mixed inbound (mixedPort) remains the system-proxy endpoint.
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

/**
 * Ordered default routing groups.
 *
 * Shape: { id, name, description, icon, enabled, target, srs: string[] }
 * target is `'proxy' | 'direct' | 'reject'` for built-in presets.  State overrides may also
 * point a group at a specific node name/id; the generator resolves that to the node's tag.
 *
 * Every `srs` file below exists in `<data>/singbox/rulesets`.
 */
const ROUTE_PRESETS = [
  {
    id: 'ads',
    name: '广告拦截',
    description: '拦截广告与追踪域名（规则命中后拒绝连接）',
    icon: 'shield-check',
    enabled: true,
    target: 'reject',
    srs: ['geosite-category-ads-all'],
  },
  {
    id: 'ai',
    name: 'AI 服务',
    description: 'OpenAI、Claude、Gemini、Grok、Cursor 等 AI 平台',
    icon: 'brain',
    enabled: true,
    target: 'proxy',
    srs: [
      'geosite-openai',
      'geosite-anthropic',
      'geosite-google-gemini',
      'geosite-cursor',
      'geosite-xai',
      'geosite-groq',
      'geosite-category-ai-!cn',
    ],
  },
  {
    id: 'google',
    name: 'Google',
    description: 'Google 搜索、邮箱、云服务与账号登录',
    icon: 'search',
    enabled: true,
    target: 'proxy',
    srs: ['geosite-google'],
  },
  {
    id: 'github',
    name: 'GitHub / 开发者',
    description: 'GitHub、Gist、GitHub Pages 与开发者服务',
    icon: 'laptop',
    enabled: true,
    target: 'proxy',
    srs: ['geosite-github'],
  },
  {
    id: 'streaming',
    name: '流媒体',
    description: 'YouTube、Netflix、Disney+、Spotify',
    icon: 'play',
    enabled: true,
    target: 'proxy',
    srs: ['geosite-youtube', 'geosite-netflix', 'geosite-disney', 'geosite-spotify'],
  },
  {
    id: 'social',
    name: '社交媒体',
    description: 'X/Twitter、Facebook、Instagram、Discord、Telegram、WhatsApp',
    icon: 'users',
    enabled: true,
    target: 'proxy',
    srs: [
      'geosite-facebook',
      'geosite-twitter',
      'geosite-instagram',
      'geosite-discord',
      'geosite-telegram',
      'geosite-whatsapp',
    ],
  },
  {
    id: 'gaming',
    name: '游戏平台',
    description: 'Steam、Epic Games 等海外游戏平台',
    icon: 'gamepad-2',
    enabled: true,
    target: 'proxy',
    srs: ['geosite-steam', 'geosite-epicgames'],
  },
  {
    id: 'microsoft',
    name: 'Microsoft',
    description: 'Microsoft 365、Azure、Bing、Xbox 等微软服务',
    icon: 'layout-grid',
    enabled: true,
    target: 'proxy',
    srs: ['geosite-microsoft'],
  },
  {
    id: 'apple',
    name: 'Apple 服务',
    description: 'Apple 官网、iCloud、App Store 等苹果服务',
    icon: 'apple',
    enabled: true,
    target: 'proxy',
    srs: ['geosite-apple'],
  },
  {
    id: 'cn-direct',
    name: '中国直连',
    description: '中国大陆网站、应用与 IP 直连，不经过代理',
    icon: 'home',
    enabled: true,
    target: 'direct',
    srs: [
      'geosite-cn',
      'geosite-bilibili',
      'geosite-iqiyi',
      'geosite-alibaba',
      'geoip-cn',
    ],
  },
];

const PRESET_IDS = new Set(ROUTE_PRESETS.map((p) => p.id));

function clonePreset(preset) {
  return {
      ...preset,
      srs: Array.isArray(preset.srs) ? [...preset.srs] : [],
    };
}

function boolValue(value) {
  return !(value === false || value === 0 || value === '0' || value === 'false');
}

// ───────────────────────────── routing group model ─────────────────────────────

const GROUP_CATEGORIES = ['proxy', 'direct', 'block'];
const GROUP_RULE_TYPES = ['domain', 'domain_suffix', 'domain_keyword', 'domain_regex', 'process_name', 'process_path', 'ip_cidr'];
const LOAD_BALANCE_STRATEGIES = [
  'round-robin',
  'random',
  'hash',
  'concurrent',
  'least-load',
  'bandwidth',
  'p2c',
  'latency-aware',
  'adaptive',
  'sticky-session',
];
const GROUP_RULE_LIMIT = 50;
const GROUP_SRS_LIMIT = 60;
const GROUP_OUTBOUND_LIMIT = 40;
const GROUP_NAME_MAX = 40;
const GROUP_DESC_MAX = 200;

function cleanText(value, max) {
  return String(value == null ? '' : value)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function cleanGroupName(value) {
  return cleanText(value, GROUP_NAME_MAX);
}

/** Stable hidden sing-box outbound tag for multi-node proxy groups. */
function groupOutboundTag(id) {
  const raw = String(id == null ? '' : id)
    .trim()
    .toLowerCase()
    .replace(/^grp-/, '');
  const slug = raw
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 34);
  return `grp-${slug || 'custom'}`;
}

function isValidGroupTestUrl(value) {
  const url = String(value == null ? '' : value).trim();
  if (!url) return true;
  return url.length <= 300 && /^https?:\/\/[^\s]+$/i.test(url);
}

function normalizeGroupTestUrl(value) {
  const url = String(value == null ? '' : value).trim();
  return isValidGroupTestUrl(url) ? url : '';
}

function isValidGroupInterval(value) {
  const m = /^(\d{1,4})(s|m|h)$/i.exec(String(value == null ? '' : value).trim());
  if (!m) return false;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return false;
  const sec = n * (m[2].toLowerCase() === 'h' ? 3600 : m[2].toLowerCase() === 'm' ? 60 : 1);
  return sec >= 5 && sec <= 86400;
}

function normalizeGroupInterval(value) {
  const raw = String(value == null ? '' : value).trim();
  return isValidGroupInterval(raw) ? raw : '3m';
}

function normalizeGroupTolerance(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 50;
  return Math.max(0, Math.min(1000, Math.round(n)));
}

function normalizeGroupSrs(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    let tag = String(item == null ? '' : item).trim();
    if (tag.endsWith('.srs')) tag = tag.slice(0, -4);
    if (!tag || tag.length > 64 || !/^[A-Za-z0-9@._!-]+$/.test(tag)) continue;
    if (!out.includes(tag)) out.push(tag);
    if (out.length >= GROUP_SRS_LIMIT) break;
  }
  return out;
}

function normalizeGroupRules(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const rule of raw) {
    if (!rule || typeof rule !== 'object') continue;
    const type = String(rule.type || '').trim();
    const value = String(rule.value == null ? '' : rule.value).trim();
    if (!GROUP_RULE_TYPES.includes(type) || !value || value.length > 250) continue;
    const item = { type, value };
    if (rule.id !== undefined && rule.id !== null && String(rule.id).trim()) {
      item.id = String(rule.id).trim().slice(0, 64);
    }
    out.push(item);
    if (out.length >= GROUP_RULE_LIMIT) break;
  }
  return out;
}

function normalizeGroupOutbounds(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    const name = String(item == null ? '' : item).trim();
    if (!name || name.length > 120) continue;
    if (!out.includes(name)) out.push(name);
    if (out.length >= GROUP_OUTBOUND_LIMIT) break;
  }
  return out;
}

function normalizeLoadBalanceStrategy(value) {
  const s = String(value == null ? '' : value).trim();
  return LOAD_BALANCE_STRATEGIES.includes(s) ? s : 'round-robin';
}

function basePresetGroup(preset, index) {
  const target = preset.target === 'reject' || preset.target === 'block' ? 'block' : preset.target === 'direct' ? 'direct' : 'proxy';
  return {
    id: preset.id,
    name: preset.name,
    description: preset.description || '',
    icon: preset.icon || 'route',
    enabled: preset.enabled !== false,
    category: target === 'block' ? 'block' : target,
    tag: groupOutboundTag(preset.id),
    order: index,
    custom: false,
    srs: normalizeGroupSrs(preset.srs),
    rules: [],
    outbounds: [],
    testUrl: '',
    interval: '3m',
    tolerance: 50,
    loadBalanceEnabled: false,
    loadBalanceStrategy: 'round-robin',
    // legacy field retained for callers that still read it (derived again below)
    target: preset.target || 'proxy',
  };
}

function baseCustomGroup(raw, index) {
  return {
    id: String(raw.id),
    name: '未命名分组',
    description: '',
    icon: 'route',
    enabled: true,
    category: 'proxy',
    tag: groupOutboundTag(raw.id),
    order: 1000 + index,
    custom: true,
    srs: [],
    rules: [],
    outbounds: [],
    testUrl: '',
    interval: '3m',
    tolerance: 50,
    loadBalanceEnabled: false,
    loadBalanceStrategy: 'round-robin',
    target: 'proxy',
  };
}

const RESERVED_LEGACY_TARGETS = new Set(['proxy', 'direct', 'reject', 'block']);

function applyGroupEntry(group, raw, state, isPreset) {
  const entry = raw && typeof raw === 'object' ? raw : {};

  if (typeof entry.name === 'string' && cleanGroupName(entry.name)) group.name = cleanGroupName(entry.name);
  if (typeof entry.description === 'string') group.description = cleanText(entry.description, GROUP_DESC_MAX);
  if (typeof entry.icon === 'string' && /^[a-z0-9-]{1,32}$/i.test(entry.icon.trim())) group.icon = entry.icon.trim();
  if (entry.enabled !== undefined) group.enabled = boolValue(entry.enabled);
  if (entry.order !== undefined && entry.order !== null && entry.order !== '' && Number.isFinite(Number(entry.order))) {
    group.order = Math.round(Number(entry.order));
  }
  if (Array.isArray(entry.srs)) group.srs = normalizeGroupSrs(entry.srs);
  if (Array.isArray(entry.rules)) group.rules = normalizeGroupRules(entry.rules);

  const legacyTarget = typeof entry.target === 'string' ? entry.target.trim() : '';
  const lowerTarget = legacyTarget.toLowerCase();
  let category = group.category;
  if (GROUP_CATEGORIES.includes(entry.category)) {
    category = entry.category;
  } else if (legacyTarget) {
    if (lowerTarget === 'reject' || lowerTarget === 'block') category = 'block';
    else if (lowerTarget === 'direct') category = 'direct';
    else category = 'proxy';
  }
  group.category = category;

  if (category !== 'proxy') {
    // Direct / block groups never take node bindings or advanced proxy options.
    group.outbounds = [];
    group.testUrl = '';
    group.loadBalanceEnabled = false;
    group.loadBalanceStrategy = 'round-robin';
    group.target = category === 'block' ? 'reject' : 'direct';
    return;
  }

  // Proxy group node binding (node names or node ids; 'proxy-main' means default proxy).
  if (Array.isArray(entry.outbounds)) {
    group.outbounds = normalizeGroupOutbounds(entry.outbounds);
  } else if (legacyTarget && !RESERVED_LEGACY_TARGETS.has(lowerTarget)) {
    // Backward compatibility: old overrides stored { target: '<node id or name>' }.
    let nodeName = legacyTarget;
    if (state && Array.isArray(state.nodes)) {
      const hit = state.nodes.find((n) => n && (n.id === legacyTarget || n.name === legacyTarget));
      if (hit && hit.name) nodeName = hit.name;
    }
    group.outbounds = normalizeGroupOutbounds([nodeName]);
  } else if (!isPreset && !Array.isArray(entry.outbounds) && !legacyTarget) {
    group.outbounds = [];
  }

  if (entry.testUrl !== undefined) group.testUrl = normalizeGroupTestUrl(entry.testUrl);
  if (entry.interval !== undefined) group.interval = normalizeGroupInterval(entry.interval);
  if (entry.tolerance !== undefined) group.tolerance = normalizeGroupTolerance(entry.tolerance);
  if (entry.loadBalanceEnabled !== undefined) group.loadBalanceEnabled = boolValue(entry.loadBalanceEnabled);
  if (entry.loadBalanceStrategy !== undefined) group.loadBalanceStrategy = normalizeLoadBalanceStrategy(entry.loadBalanceStrategy);
}

function finalizeRouteGroup(group) {
  const category = GROUP_CATEGORIES.includes(group.category) ? group.category : 'proxy';
  const outbounds = category === 'proxy' ? (Array.isArray(group.outbounds) ? [...group.outbounds] : []) : [];
  let mode;
  if (category === 'block') mode = 'block';
  else if (category === 'direct') mode = 'direct';
  else {
    const realNodes = outbounds.filter((n) => n && n !== 'proxy-main' && n !== 'proxy');
    if (group.testUrl && (outbounds.length >= 2 || realNodes.length >= 1)) mode = 'urltest';
    else if (group.loadBalanceEnabled && outbounds.length >= 2) mode = 'loadbalance';
    else if (outbounds.length >= 2) mode = 'failover';
    else mode = 'manual';
  }
  const singleNode = category === 'proxy' && outbounds.length === 1 && !['proxy-main', 'proxy'].includes(outbounds[0]) ? outbounds[0] : '';
  const target = category === 'block' ? 'reject' : category === 'direct' ? 'direct' : singleNode || 'proxy';
  const rules = normalizeGroupRules(group.rules);
  return {
    id: group.id,
    name: cleanGroupName(group.name) || '未命名分组',
    description: cleanText(group.description, GROUP_DESC_MAX),
    icon: group.icon || 'route',
    enabled: group.enabled !== false,
    category,
    tag: group.tag || groupOutboundTag(group.id),
    order: Number.isFinite(Number(group.order)) ? Number(group.order) : 0,
    custom: !!group.custom,
    srs: normalizeGroupSrs(group.srs),
    rules,
    outbounds,
    testUrl: normalizeGroupTestUrl(group.testUrl),
    interval: normalizeGroupInterval(group.interval),
    tolerance: normalizeGroupTolerance(group.tolerance),
    loadBalanceEnabled: category === 'proxy' && !!group.loadBalanceEnabled,
    loadBalanceStrategy: normalizeLoadBalanceStrategy(group.loadBalanceStrategy),
    mode,
    target,
    ruleCount: normalizeGroupSrs(group.srs).length,
  };
}

/**
 * Resolve the full ordered routing-group list:
 *   built-in presets (with state overrides by id) + user-created groups.
 *
 * State entries may be:
 *  - preset overrides: `{ id, enabled?, target? (legacy), name?, description?, icon?, srs?,
 *    category?, outbounds?, rules?, testUrl?, interval?, tolerance?, loadBalance*?, order? }`
 *  - preset tombstones: `{ id, deleted: true }`
 *  - custom groups: `{ id, custom: true, name, category, ... }` (unknown ids are custom)
 *
 * Legacy `target` overrides are migrated on read (no write-back):
 * reject/block → block, direct → direct, proxy → default proxy, node id/name → bound node.
 * Returned objects/arrays are fresh copies; callers may mutate them freely.
 *
 * @param {{ routeGroups?: any, nodes?: any[] }} [state]
 * @returns {Array<object>}
 */
function getRouteGroups(state) {
  const presets = ROUTE_PRESETS.map((preset, index) => basePresetGroup(preset, index));
  const presetById = new Map(presets.map((g) => [g.id, g]));
  const raw = state && state.routeGroups;
  let entries = [];
  if (Array.isArray(raw)) {
    entries = raw;
  } else if (raw && typeof raw === 'object') {
    entries = Object.keys(raw).map((id) => {
      const value = raw[id];
      return value && typeof value === 'object' ? { id, ...value } : null;
    });
  }

  const custom = [];
  const tombstones = new Set();
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const id = typeof entry.id === 'string' ? entry.id.trim() : '';
    if (!id) continue;
    if (presetById.has(id)) {
      if (entry.deleted === true) {
        tombstones.add(id);
        continue;
      }
      applyGroupEntry(presetById.get(id), entry, state, true);
    } else {
      if (entry.deleted === true) continue;
      // Unknown ids are only treated as user groups when the entry actually
      // looks like one (created by this app). Stray/legacy ids are ignored.
      if (entry.custom !== true && typeof entry.name !== 'string') continue;
      const group = baseCustomGroup({ ...entry, id }, custom.length);
      applyGroupEntry(group, { ...entry, custom: true }, state, false);
      custom.push(group);
    }
  }

  const out = [...presets.filter((g) => !tombstones.has(g.id)), ...custom];
  // Stable ordering: explicit `order` wins; ties keep base/custom sequence.
  out.forEach((g, index) => {
    if (!Number.isFinite(Number(g.order))) g.order = index;
    g.__seq = index;
  });
  out.sort((a, b) => Number(a.order) - Number(b.order) || a.__seq - b.__seq);
  return out.map((g) => {
    const final = finalizeRouteGroup(g);
    delete final.__seq;
    return final;
  });
}

/**
 * Custom rules from state, defaulting to an empty array.
 * Expected item shape: { id, type: 'domain'|'domain_suffix'|'domain_keyword'|'ip_cidr',
 *                        value, target, enabled }
 *
 * @param {{ customRules?: any }} [state]
 * @returns {Array<object>}
 */
function getCustomRules(state) {
  const raw = state && state.customRules;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((rule) => rule && typeof rule === 'object')
    .map((rule) => ({
      ...rule,
      ...(Array.isArray(rule.value) ? { value: [...rule.value] } : {}),
    }));
}

module.exports = {
  DEFAULT_SETTINGS,
  ROUTE_PRESETS,
  PRESET_IDS,
  GROUP_CATEGORIES,
  GROUP_RULE_TYPES,
  LOAD_BALANCE_STRATEGIES,
  GROUP_RULE_LIMIT,
  GROUP_SRS_LIMIT,
  GROUP_OUTBOUND_LIMIT,
  GROUP_NAME_MAX,
  GROUP_DESC_MAX,
  cleanGroupName,
  groupOutboundTag,
  isValidGroupTestUrl,
  isValidGroupInterval,
  normalizeGroupInterval,
  normalizeGroupTolerance,
  normalizeGroupSrs,
  normalizeGroupRules,
  normalizeGroupOutbounds,
  normalizeLoadBalanceStrategy,
  getRouteGroups,
  getCustomRules,
};
