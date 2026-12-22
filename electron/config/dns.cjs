'use strict';

/**
 * DNS configuration model for the standalone PBox desktop sing-box generator.
 *
 * The UI/engine persist one flat `dns` object (mirrored as `DnsConfig` in
 * `src/lib/types.ts`).  This module owns:
 *   - `DEFAULT_DNS`  — the canonical default shape (23 keys, frozen)
 *   - `normalizeDnsConfig(raw)` — defensive, idempotent normalisation
 *   - sing-box DNS server helpers used by the config generator
 *
 * Design notes:
 *   - Ports are validated strictly (integers 1..65535, otherwise an Error is
 *     thrown); strings are trimmed.  A missing/blank port falls back to the
 *     protocol's standard port (https 443, tls/quic 853, udp/tcp 53), so a
 *     partial object like `{ proxyProtocol: 'tls' }` stays coherent.
 *   - Protocols and `final` fall back to defaults when invalid.
 *   - Primary DNS servers fall back to the built-in default when blank/invalid;
 *     backup servers are allowed to be empty (invalid backups become '').
 *   - CIDRs are validated by address family/prefix and throw a descriptive
 *     Error when malformed.
 *   - `cacheCapacity` is clamped to 16..8192 (matches the engine's DNS patch
 *     validator); default 4096.  `disableCache` is the only real off switch.
 *   - sing-box 1.14 REJECTS `detour: 'direct'` on DNS servers ("detour to an
 *     empty direct outbound makes no sense").  Direct DNS servers therefore
 *     carry NO detour (the default route is direct); proxy DNS servers use
 *     `detour: 'proxy'`.
 *   - The generator targets the bundled PBox-modified sing-box fork
 *     (`star8618/singboxs`, v1.14.10), not upstream.
 */

const net = require('node:net');

const DNS_PROTOCOLS = Object.freeze(['https', 'tls', 'quic', 'udp', 'tcp']);
const DNS_FINALS = Object.freeze(['proxy', 'direct']);
const DNS_PROTOCOL_DEFAULT_PORTS = Object.freeze({
  https: 443,
  tls: 853,
  quic: 853,
  udp: 53,
  tcp: 53,
});

const MIN_CACHE_CAPACITY = 16;
const MAX_CACHE_CAPACITY = 8192;

/**
 * Private/LAN-ish domain suffixes that are always resolved by the direct DNS
 * servers (the bundled ruleset directory has no `geosite-private.srs`).
 */
const DNS_PRIVATE_DOMAIN_SUFFIXES = Object.freeze([
  'local',
  'lan',
  'home.arpa',
  'internal',
  'localhost',
]);

const DEFAULT_DNS = Object.freeze({
  enabled: true,
  final: 'proxy',
  proxyInDirect: false,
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

// Frozen historical signatures. Match the raw JSON, never its normalized projection.
const LEGACY_DNS = Object.freeze({
  enabled: true,
  final: 'proxy',
  proxyInDirect: false,
  proxyProtocol: 'https',
  proxyServer: '1.1.1.1',
  proxyPort: 443,
  proxyServer2: '',
  proxyServer3: '',
  directProtocol: 'udp',
  directServer: '223.5.5.5',
  directPort: 53,
  directServer2: '119.29.29.29',
  directServer3: '180.76.76.76',
  enableIPv6: false,
  enableFakeIP: false,
  fakeipInet4Range: '198.18.0.0/15',
  fakeipInet6Range: 'fc00::/18',
  enableDNSHijack: true,
  enableDNSListen: false,
  dnsListenAddress: '127.0.0.1',
  dnsListenPort: 5353,
  disableCache: false,
  cacheCapacity: 2048,
});

const DNS_DEFAULTS_VERSION = 2;
function isLegacyDefault(raw) {
  if (!isPlainObject(raw)) return false;
  const { proxyInDirect, ...original } = LEGACY_DNS;
  const same = require('node:util').isDeepStrictEqual;
  return same(raw, LEGACY_DNS) || same(raw, original);
}

// Fixed IP for dialing, verified DNS name for SNI and HTTP authority.
// Never infer a provider on a custom port, another protocol or an unknown host.
const DOH_HOSTS = new Map([
  ['223.5.5.5', 'dns.alidns.com'], ['223.6.6.6', 'dns.alidns.com'],
  ['1.12.12.12', 'doh.pub'], ['1.1.1.1', 'cloudflare-dns.com'],
  ['8.8.8.8', 'dns.google'],
]);


// ---------------------------------------------------------------------------
// scalar helpers
// ---------------------------------------------------------------------------

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function trimString(value) {
  return value === undefined || value === null ? '' : String(value).trim();
}

function toBool(value, fallback) {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'boolean') return value;
  if (value === 1 || value === 0) return Boolean(value);
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (['true', '1', 'yes', 'on', 'enabled'].includes(v)) return true;
    if (['false', '0', 'no', 'off', 'disabled'].includes(v)) return false;
  }
  return fallback;
}

function isDnsProtocol(value) {
  return DNS_PROTOCOLS.includes(trimString(value).toLowerCase());
}

/** Standard port for a DNS protocol, or null for an unknown protocol. */
function defaultDnsPort(protocol) {
  return DNS_PROTOCOL_DEFAULT_PORTS[trimString(protocol).toLowerCase()] || null;
}

function invalidPortError(label, value) {
  const shown = typeof value === 'string' ? JSON.stringify(value) : String(value);
  return new Error(`Invalid DNS ${label}: expected an integer between 1 and 65535, got ${shown}`);
}

/**
 * Parse a port.  Missing / null / blank => fallback (typically the protocol's
 * default port).  Anything else must be an integer 1..65535 or an Error is
 * thrown (numeric strings such as "8443" are accepted).
 */
function normalizePort(value, fallback, label) {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'string' && value.trim() === '') return fallback;
  if (typeof value === 'number') {
    if (Number.isInteger(value) && value >= 1 && value <= 65535) return value;
    throw invalidPortError(label, value);
  }
  if (typeof value === 'string' && /^[+-]?\d+$/.test(value.trim())) {
    const n = Number(value.trim());
    if (Number.isInteger(n) && n >= 1 && n <= 65535) return n;
  }
  throw invalidPortError(label, value);
}

function stripBrackets(value) {
  const s = trimString(value);
  return s.startsWith('[') && s.endsWith(']') ? s.slice(1, -1) : s;
}

function isIpAddress(value) {
  return net.isIP(stripBrackets(value)) !== 0;
}

function isHostname(value) {
  if (!value || value.length > 253) return false;
  return /^[A-Za-z0-9_](?:[A-Za-z0-9_-]{0,61}[A-Za-z0-9_])?(?:\.[A-Za-z0-9_](?:[A-Za-z0-9_-]{0,61}[A-Za-z0-9_])?)*\.?$/.test(
    value,
  );
}

/**
 * Normalize a DNS server / listen host.  Surrounding [ ] around IPv6 literals
 * are removed.  Blank or malformed values fall back to `fallback` (for primary
 * servers the built-in default, for backups '').
 */
function normalizeServer(value, fallback) {
  let s = trimString(value);
  if (!s) return fallback;
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  if (net.isIP(s) === 0 && !isHostname(s)) return fallback;
  return s;
}

/**
 * Backup DNS servers: undefined/null => built-in default (so old/partial state
 * keeps the documented defaults), while an explicit empty/invalid value means
 * "no backup" (users must be able to clear directServer2/directServer3).
 */
function normalizeBackupServer(value, fallback) {
  if (value === undefined || value === null) return fallback;
  return normalizeServer(value, '');
}

/**
 * Validate a FakeIP CIDR.  `family` is 4 or 6 and the address must belong to
 * that family; invalid syntax asks for an Error rather than silently changing
 * a user's FakeIP pool.  Blank values fall back to default.
 */
function normalizeCidr(value, fallback, family, label) {
  if (value === undefined || value === null) return fallback;
  const s = String(value).trim();
  if (!s) return fallback;
  const match = /^([^/\s]+)\/(\d{1,3})$/.exec(s);
  const max = family === 4 ? 32 : 128;
  const invalid = (why) => new Error(`Invalid DNS ${label}: ${why} (got ${JSON.stringify(String(value))})`);
  if (!match) throw invalid(`expected an IPv${family} CIDR such as ${fallback}`);
  const address = match[1];
  if (net.isIP(address) !== family) throw invalid(`expected an IPv${family} address`);
  const prefix = Number(match[2]);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > max) {
    throw invalid(`prefix length must be 0-${max}`);
  }
  return `${address}/${prefix}`;
}

function normalizeCacheCapacity(value, defaults) {
  if (value === undefined || value === null) return defaults.cacheCapacity;
  if (typeof value !== 'number' && typeof value !== 'string') return defaults.cacheCapacity;
  if (typeof value === 'string' && value.trim() === '') return defaults.cacheCapacity;
  const n = Number(value);
  if (!Number.isFinite(n)) return defaults.cacheCapacity;
  return Math.min(MAX_CACHE_CAPACITY, Math.max(MIN_CACHE_CAPACITY, Math.trunc(n)));
}

// ---------------------------------------------------------------------------
// normalizeDnsConfig
// ---------------------------------------------------------------------------

/**
 * Defensive, idempotent normalisation of a persisted/UI DNS config.
 *
 * @param {any} raw partial or full DNS object (undefined/null/non-object => defaults)
 * @returns {object} fresh object with exactly the DEFAULT_DNS keys
 * @throws {Error} on invalid ports (1..65535) or invalid FakeIP CIDRs
 */
function normalizeDnsConfig(raw, defaults = DEFAULT_DNS) {
  const src = isPlainObject(raw) ? raw : {};

  const finalRaw = trimString(src.final).toLowerCase();
  const final = DNS_FINALS.includes(finalRaw) ? finalRaw : defaults.final;

  const proxyProtocolRaw = trimString(src.proxyProtocol).toLowerCase();
  const proxyProtocol = DNS_PROTOCOLS.includes(proxyProtocolRaw)
    ? proxyProtocolRaw
    : defaults.proxyProtocol;
  const directProtocolRaw = trimString(src.directProtocol).toLowerCase();
  const directProtocol = DNS_PROTOCOLS.includes(directProtocolRaw)
    ? directProtocolRaw
    : defaults.directProtocol;

  const proxyPort = normalizePort(
    src.proxyPort,
    DNS_PROTOCOL_DEFAULT_PORTS[proxyProtocol],
    'proxyPort',
  );
  const directPort = normalizePort(
    src.directPort,
    DNS_PROTOCOL_DEFAULT_PORTS[directProtocol],
    'directPort',
  );

  return {
    enabled: toBool(src.enabled, defaults.enabled),
    final,
    proxyInDirect:toBool(src.proxyInDirect,false),
    proxyProtocol,
    proxyServer: normalizeServer(src.proxyServer, defaults.proxyServer),
    proxyPort,
    proxyServer2: normalizeBackupServer(src.proxyServer2, defaults.proxyServer2),
    proxyServer3: normalizeBackupServer(src.proxyServer3, defaults.proxyServer3),
    directProtocol,
    directServer: normalizeServer(src.directServer, defaults.directServer),
    directPort,
    directServer2: normalizeBackupServer(src.directServer2, defaults.directServer2),
    directServer3: normalizeBackupServer(src.directServer3, defaults.directServer3),
    enableIPv6: toBool(src.enableIPv6, defaults.enableIPv6),
    enableFakeIP: toBool(src.enableFakeIP, defaults.enableFakeIP),
    fakeipInet4Range: normalizeCidr(
      src.fakeipInet4Range,
      defaults.fakeipInet4Range,
      4,
      'fakeipInet4Range',
    ),
    fakeipInet6Range: normalizeCidr(
      src.fakeipInet6Range,
      defaults.fakeipInet6Range,
      6,
      'fakeipInet6Range',
    ),
    enableDNSHijack: toBool(src.enableDNSHijack, defaults.enableDNSHijack),
    enableDNSListen: toBool(src.enableDNSListen, defaults.enableDNSListen),
    dnsListenAddress: normalizeServer(src.dnsListenAddress, defaults.dnsListenAddress),
    dnsListenPort: normalizePort(src.dnsListenPort, defaults.dnsListenPort, 'dnsListenPort'),
    disableCache: toBool(src.disableCache, defaults.disableCache),
    cacheCapacity: normalizeCacheCapacity(src.cacheCapacity, defaults),
  };
}

// ---------------------------------------------------------------------------
// sing-box protocol helpers
// ---------------------------------------------------------------------------

/** sing-box DNS server tag: dns-proxy, dns-proxy-2, dns-direct, dns-direct-3, ... */
function dnsServerTag(role, index) {
  if (role !== 'proxy' && role !== 'direct') {
    throw new Error(`Invalid DNS server role "${role}" (expected "proxy" or "direct")`);
  }
  const n = Number(index);
  if (!Number.isInteger(n) || n < 1 || n > 9) {
    throw new Error(`Invalid DNS server index "${index}" (expected 1-9)`);
  }
  return n === 1 ? `dns-${role}` : `dns-${role}-${n}`;
}

/**
 * Expand the normalized config into ordered server specs:
 *   proxy primary, proxy backups, direct primary, direct backups.
 * Each spec: { role: 'proxy'|'direct', index, tag, protocol, server, port }.
 * Empty backup servers are omitted.
 */
function dnsServerSpecs(dns) {
  const config = normalizeDnsConfig(dns);
  const specs = [];
  const add = (role, index, protocol, server, port) => {
    if (index > 1 && !server) return;
    specs.push({ role, index, tag: dnsServerTag(role, index), protocol, server, port });
  };
  add('proxy', 1, config.proxyProtocol, config.proxyServer, config.proxyPort);
  add('proxy', 2, config.proxyProtocol, config.proxyServer2, config.proxyPort);
  add('proxy', 3, config.proxyProtocol, config.proxyServer3, config.proxyPort);
  add('direct', 1, config.directProtocol, config.directServer, config.directPort);
  add('direct', 2, config.directProtocol, config.directServer2, config.directPort);
  add('direct', 3, config.directProtocol, config.directServer3, config.directPort);
  return specs;
}

/**
 * sing-box 1.14 DNS server entry for a server spec.
 *
 * Proxy servers get `detour: 'proxy'`.  Direct servers intentionally have NO
 * detour: sing-box rejects a detour targeting the built-in empty direct
 * outbound; omitting it means "dial directly", which is exactly what we want.
 *
 * @param {object} spec from dnsServerSpecs()
 * @param {{proxyDetour?: string|null}} [options]
 */
function singboxDnsServer(spec, { proxyDetour = 'proxy' } = {}) {
  if (!spec || typeof spec !== 'object' || !DNS_PROTOCOLS.includes(spec.protocol)) {
    throw new Error(`Invalid sing-box DNS server spec: ${JSON.stringify(spec)}`);
  }
  if (!spec.tag || !spec.server) {
    throw new Error(`Invalid sing-box DNS server spec (missing tag/server): ${JSON.stringify(spec)}`);
  }
  const server = {
    type: spec.protocol,
    tag: String(spec.tag),
    server: stripBrackets(spec.server),
    server_port: Number(spec.port),
  };
  if (server.type === 'https' && server.server_port === 443 && DOH_HOSTS.has(server.server)) {
    server.path = '/dns-query';
    server.tls = { enabled: true, server_name: DOH_HOSTS.get(server.server), insecure: false };
  }
  if (spec.role === 'proxy' && proxyDetour) server.detour = String(proxyDetour);
  return server;
}

/** All sing-box DNS servers for a (normalized) config, in dnsServerSpecs order. */
function singboxDnsServers(dns, options = {}) {
  return dnsServerSpecs(dns).map((spec) => singboxDnsServer(spec, options));
}

module.exports = {
  LEGACY_DNS, DNS_DEFAULTS_VERSION, isLegacyDefault,
  DEFAULT_DNS,
  normalizeDnsConfig,
  // constants
  DNS_PROTOCOLS,
  DNS_FINALS,
  DNS_PROTOCOL_DEFAULT_PORTS,
  MIN_CACHE_CAPACITY,
  MAX_CACHE_CAPACITY,
  DNS_PRIVATE_DOMAIN_SUFFIXES,
  // scalar helpers (also useful for tests / engine validation)
  isDnsProtocol,
  defaultDnsPort,
  isIpAddress,
  // protocol / generator helpers
  dnsServerTag,
  dnsServerSpecs,
  singboxDnsServer,
  singboxDnsServers,
};
