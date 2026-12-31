'use strict';

/**
 * Node parsing / normalisation for the standalone PBox desktop app.
 *
 * A "node" is the app-level object:
 *   { id, name, type, server, serverPort, config, source, createdAt, updatedAt, ... }
 *
 * `config` is ALWAYS a sing-box 1.12+ outbound JSON object (plain object, no `tag`):
 *   { type: "vless", server, server_port: 443, uuid, tls?, transport?, ... }
 *
 * The canonical `type` exposed on the node is one of:
 *   vless | vmess | trojan | ss | hysteria2 | tuic   (other protocols are passed through)
 *
 * `server` and `server_port` are consistently present in `config` as well as on the node
 * ({ server, serverPort }) so generators never have to guess.  `tag` is never stored in
 * `config`; the generator sets it to the external node name.
 */

const crypto = require('node:crypto');
const net = require('node:net');

const extraLinks = require('./extra-links.cjs');
const SUPPORTED_SHARE_SCHEMES = [...extraLinks.schemes,'vless', 'vmess', 'trojan', 'ss', 'hysteria2', 'hy2', 'tuic', 'anytls', 'socks', 'socks5', 'http-proxy', 'https-proxy'];
const KNOWN_NODE_TYPES = ['shadowsocksr','hysteria','ssh','shadowtls','juicity','mieru','quantumveil','starpass','snell','vless', 'vmess', 'trojan', 'ss', 'hysteria2', 'tuic', 'anytls', 'socks', 'http'];

function fail(message, code = 'INVALID_LINK') {
  const err = new Error(message);
  err.code = code;
  return err;
}

function cloneJson(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function toBool(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(v)) return true;
    if (['0', 'false', 'no', 'off', ''].includes(v)) return false;
  }
  return Boolean(value);
}

function firstDefined(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function canonicalNodeType(type) {
  const t = String(type || '').trim().toLowerCase();
  if (!t) return '';
  if (t === 'ssr') return 'shadowsocksr';
  if (t === 'shadowsocks' || t === 'ss') return 'ss';
  if (t === 'hy2' || t === 'hysteria2') return 'hysteria2';
  if (t === 'vmess' || t === 'vless' || t === 'trojan' || t === 'tuic') return t;
  return t;
}

function singboxOutboundType(type) {
  const canonical = canonicalNodeType(type);
  if (canonical === 'ss') return 'shadowsocks';
  return canonical;
}

function isIP(host) {
  const h = String(host || '').replace(/^\[|\]$/g, '');
  return net.isIP(h) !== 0;
}

function cleanHost(host) {
  let h = String(host || '').trim();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  return h;
}

function parseHostPort(hostport) {
  let hp = String(hostport || '').trim().replace(/\/+$/, '');
  if (!hp) throw fail('Missing server address');
  if (hp.startsWith('[')) {
    const end = hp.indexOf(']');
    if (end < 0) throw fail(`Invalid IPv6 address: ${hp}`);
    const host = hp.slice(1, end);
    const rest = hp.slice(end + 1);
    const port = rest.startsWith(':') ? Number(rest.slice(1)) : NaN;
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw fail(`Invalid port in "${hp}"`);
    return { host, port };
  }
  const idx = hp.lastIndexOf(':');
  if (idx < 0) throw fail(`Missing port in "${hp}"`);
  const host = cleanHost(hp.slice(0, idx));
  const port = Number(hp.slice(idx + 1));
  if (!host) throw fail(`Missing server in "${hp}"`);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw fail(`Invalid port in "${hp}"`);
  return { host, port };
}

function decodeBase64Loose(input) {
  let s = String(input || '').replace(/\s+/g, '');
  if (!s) return '';
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  const remainder = s.length % 4;
  if (remainder) s += '='.repeat(4 - remainder);
  return Buffer.from(s, 'base64').toString('utf8');
}

function looksLikeBase64(input) {
  const s = String(input || '').replace(/\s+/g, '');
  return s.length >= 8 && /^[A-Za-z0-9+/_-]+={0,2}$/.test(s);
}

function tryBase64Text(input) {
  const raw = String(input || '').trim();
  if (!looksLikeBase64(raw)) return null;
  try {
    const decoded = decodeBase64Loose(raw);
    if (!decoded || decoded.includes('\uFFFD')) return null;
    return decoded;
  } catch {
    return null;
  }
}

function parseUrl(link, scheme) {
  let u;
  try {
    u = new URL(link);
  } catch {
    throw fail(`Invalid ${scheme.toUpperCase()} link (malformed URL)`);
  }
  return u;
}

function hostFromUrl(u) {
  let host = u.hostname || '';
  try {
    host = decodeURIComponent(host);
  } catch {
    /* keep raw */
  }
  host = cleanHost(host);
  if (!host) throw fail('Link is missing server host');
  return host;
}

function portFromUrl(u, fallback = 443) {
  const port = u.port ? Number(u.port) : fallback;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw fail(`Invalid port "${u.port}"`);
  }
  return port;
}

function fragmentName(u, server, port) {
  let name = '';
  if (u.hash && u.hash.length > 1) {
    const raw = u.hash.slice(1);
    try {
      name = decodeURIComponent(raw);
    } catch {
      name = raw;
    }
  }
  name = String(name || '').trim();
  return name || `${server}:${port}`;
}

function paramBool(params, names) {
  for (const name of names) {
    if (!params.has(name)) continue;
    const v = params.get(name);
    if (v === '' || v === null) return true;
    return toBool(v);
  }
  return false;
}

function paramAlpn(params) {
  const v = params.get('alpn');
  if (!v) return undefined;
  const list = String(v)
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  return list.length ? list : undefined;
}

function defaultServerName(sni, server) {
  if (sni) return String(sni).trim();
  if (server && !isIP(server)) return server;
  return undefined;
}

function splitValues(value) {
  if (Array.isArray(value)) {
    return value.flatMap((v) => splitValues(v));
  }
  return String(value == null ? '' : value)
    .split(/[\s,]+/)
    .map((v) => v.trim())
    .filter(Boolean);
}

function transportServerName(network, host) {
  if (!['tcp', 'raw', 'none', 'ws', 'websocket', 'httpupgrade', 'xhttp', 'splithttp'].includes(String(network || 'tcp').toLowerCase())) return;
  const first = String([].concat(host || '')[0] || '').split(',')[0].trim();
  if (isIP(first)) return first;
  return first.match(/^(?:\[([\da-f:]+)\]|([^\s:/?#@]+))(?::\d+)?$/i)?.slice(1).find(Boolean);
}

function cleanWsPathAndEarlyData(path, opts = {}) {
  let p = String(path || '/').trim() || '/';
  let maxEarly = opts.maxEarlyData;
  let headerName = opts.headerName;
  // Preserve the other query fields byte-for-byte, including escaped path signatures.
  const query = p.indexOf('?');
  if (query >= 0) {
    const fields = p.slice(query + 1).split('&');
    const kept = fields.filter(field => {
      if (!/^ed=\d+$/.test(field)) return true;
      if (!maxEarly) maxEarly = Number(field.slice(3));
      return false;
    });
    if (kept.length !== fields.length) p = (p.slice(0, query) || '/') + (kept.length ? '?' + kept.join('&') : '');
    const eh = kept.find(field => /^eh=.+/.test(field));
    if (eh && !headerName) {
      try { headerName = decodeURIComponent(eh.slice(3)); }
      catch { throw fail('Invalid WebSocket early data header'); }
    }
  }
  if (!maxEarly) maxEarly = opts.edParam;
  const out = { path: p };
  if (maxEarly && Number(maxEarly) > 0) {
    if (!Number.isInteger(Number(maxEarly)) || Number(maxEarly) > 2147483647) throw fail('Invalid WebSocket early data size');
    if (headerName && !/^[!#$%&'*+.^_|~\x60a-zA-Z0-9-]+$/.test(headerName)) throw fail('Invalid WebSocket early data header');
    out.maxEarlyData = Number(maxEarly);
    out.headerName = headerName || 'Sec-WebSocket-Protocol';
  }
  return out;
}

function buildWsTransport({ path, host, headers, maxEarlyData, headerName, edParam } = {}) {
  const cleaned = cleanWsPathAndEarlyData(path || '/', { maxEarlyData, headerName, edParam });
  const tr = { type: 'ws', path: cleaned.path };
  if (host) tr.headers = { Host: String(host) };
  if (headers && typeof headers === 'object') tr.headers = { ...tr.headers, ...cloneJson(headers) };
  if (cleaned.maxEarlyData) {
    tr.max_early_data = cleaned.maxEarlyData;
    tr.early_data_header_name = cleaned.headerName;
  }
  return tr;
}

function checkedTransportExtras(tr, q) {
  const mode = q.get('mode');
  if (tr.type === 'grpc') {
    if (q.get('authority') || (mode && mode !== 'gun')) throw fail('Unsupported gRPC authority or multi mode');
    return tr;
  }
  if (mode && !['auto','packet-up','stream-up','stream-one'].includes(mode)) throw fail('Invalid XHTTP mode');
  if (mode) tr.mode = mode;
  const raw = q.get('extra');
  if (!raw) return tr;
  let extra;
  try { extra = JSON.parse(raw); } catch { throw fail('Invalid XHTTP extra JSON'); }
  const validate = (obj, ranges, numbers, flags, xmux) => {
    if (!obj || Array.isArray(obj) || typeof obj !== 'object') throw fail('Invalid XHTTP extra');
    for (const [key,value] of Object.entries(obj)) {
      if (key === 'xmux' && xmux) {
        validate(value,['maxConcurrency','maxConnections','cMaxReuseTimes','hMaxRequestTimes','hMaxReusableSecs'],['hKeepAlivePeriod'],[],false);
      } else if (ranges.includes(key)) {
        const pair = typeof value === 'object' && value && !Array.isArray(value) && Object.keys(value).every(k=>k==='from'||k==='to')
          ? [value.from,value.to] : typeof value === 'string' && /^\d+(-\d+)?$/.test(value) ? value.split('-').map(Number) : [value];
        if (pair.some(x=>!Number.isInteger(x)||x<0||x>2147483647) || pair[0]>pair[1]) throw fail('Invalid XHTTP range');
      } else if (numbers.includes(key) && Number.isSafeInteger(value) && value>=0) continue;
      else if (flags.includes(key) && typeof value === 'boolean') continue;
      else throw fail('Unsupported XHTTP extra option');
    }
  };
  validate(extra,['xPaddingBytes','scMaxEachPostBytes','scMinPostsIntervalMs','scStreamUpServerSecs'],['scMaxBufferedPosts'],['noGRPCHeader','noSSEHeader'],true);
  tr.extra = extra;
  return tr;
}

// Xray leaf-certificate hashes are not sing-box SPKI hashes. Never silently drop a pin.
function securityOptions(q, cfg) {
  for (const key of ['pcs','pinSHA256','vcn','fm','pinnedPeerCertificateChainSha256','verifyPeerCertInNames']) {
    if (q.get(key)) throw fail('Unsupported verification or transport parameter: ' + key);
  }
  const ech = q.get('ech');
  const query = q.get('ech_query_server_name');
  if (query !== null && ech !== '1') throw fail('ECH query requires dynamic ECH');
  if (!ech) return;
  if (ech === '1' && ['vless','trojan'].includes(cfg.type)) {
    if (!cfg.tls?.enabled || cfg.tls.reality || cfg.tls.insecure) throw fail('Invalid dynamic ECH TLS settings');
    if (query !== null && (!query || query.length > 253 || require('node:net').isIP(query) ||
        !query.split('.').every(x => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(x)))) throw fail('Invalid ECH query name');
    cfg.tls.ech = { enabled: true, ...(query ? { query_server_name: query } : {}) };
    return;
  }
  if (!cfg.tls?.enabled || cfg.tls.reality || cfg.tls.utls || ech.includes('://')) throw fail('Unsupported ECH combination or custom resolver');
  const value = ech.replace(/ /g, '+');
  const bytes = Buffer.from(value,'base64');
  if (bytes.length<6 || bytes.readUInt16BE(0)!==bytes.length-2 ||
      bytes.toString('base64').replace(/=+$/, '')!==value.replace(/=+$/, '')) throw fail('Invalid ECH config list');
  cfg.tls.ech = {enabled:true,config:['-----BEGIN ECH CONFIGS-----\n'+bytes.toString('base64')+'\n-----END ECH CONFIGS-----']};
}

function parseSimpleProxy(text, scheme) {
  const any = scheme === 'anytls';
  const http = scheme.endsWith('-proxy');
  if (!any && !http && !text.includes('@')) {
    const [,encoded,fragment=''] = text.match(/^[^:]+:\/\/([^#]+)(#.*)?$/) || [];
    const decoded = encoded && tryBase64Text(encoded);
    if (decoded && decoded.includes('@') && !/[?#\s]/.test(decoded)) text = scheme+'://'+decoded+fragment;
  }
  const u = parseUrl(text,scheme);
  const server=hostFromUrl(u),serverPort=portFromUrl(u,any||scheme==='https-proxy'?443:http?8080:1080);
  const q=u.searchParams;
  if (u.pathname && u.pathname!=='/') throw fail('Invalid proxy link path');
  const type=any?'anytls':http?'http':'socks';
  const cfg={type,server,server_port:serverPort};
  let user, password;
  try { user=decodeURIComponent(u.username);password=decodeURIComponent(u.password); }
  catch { throw fail('Malformed proxy credentials'); }
  if (any) {
    cfg.password=user+(password?':'+password:'');
    if (!cfg.password) throw fail('AnyTLS password required');
  } else {
    if (!http && user && !password) {
      const decoded=tryBase64Text(user);
      if (decoded?.includes(':')) {
        user=decoded.slice(0,decoded.indexOf(':'));password=decoded.slice(user.length+1);
      }
    }
    if (user) cfg.username=user;
    if (password) cfg.password=password;
    if (!http) cfg.version='5';
  }
  if (any || scheme==='https-proxy') {
    const sn=defaultServerName(q.get('sni')||q.get('peer'),server);
    cfg.tls={enabled:true};
    if (sn) cfg.tls.server_name=sn;
    if (paramAlpn(q)) cfg.tls.alpn=paramAlpn(q);
    if (paramBool(q,['insecure','allowInsecure','allow_insecure'])) cfg.tls.insecure=true;
    if (q.get('fp')) cfg.tls.utls={enabled:true,fingerprint:q.get('fp')};
    if (q.get('security')==='reality'||q.get('pbk')) throw fail('Unsupported REALITY on this proxy');
  } else if (q.get('security')==='tls'||q.get('tls')==='1') throw fail('Use an explicit TLS proxy scheme');
  return {name:fragmentName(u,server,serverPort),type,server,serverPort,config:cfg};
}

function buildTransportFromQuery(params, { allowHeaderType = true } = {}) {
  const t = String(params.get('type') || params.get('network') || 'tcp').trim().toLowerCase();
  const path = params.get('path') || '';
  const host = params.get('host') || '';
  const serviceName = params.get('serviceName') || params.get('service_name') || '';
  const headerType = String(params.get('headerType') || '').trim().toLowerCase();
  const ed = params.get('ed') || '';

  if (!t || t === 'tcp' || t === 'raw' || t === 'none') {
    if (allowHeaderType && headerType && headerType !== 'none' && headerType !== 'http') throw fail('Unsupported raw header');
    if (allowHeaderType && headerType === 'http') {
      throw fail('TCP + HTTP header transport is not supported by sing-box');
    }
    return undefined;
  }
  if (t === 'ws' || t === 'websocket') {
    return buildWsTransport({ path, host: host || undefined, edParam: ed, headerName: params.get('eh') });
  }
  if (t === 'grpc') {
    return checkedTransportExtras({ type: 'grpc', service_name: serviceName || path || '' }, params);
  }
  if (t === 'http' || t === 'h2') {
    const tr = { type: 'http', path: path || '/' };
    if (host) {
      tr.host = host
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);
    }
    return tr;
  }
  if (t === 'httpupgrade') {
    const tr = { type: 'httpupgrade', path: path || '/' };
    if (host) tr.host = host;
    return tr;
  }
  if (t === 'xhttp' || t === 'splithttp') {
    const tr = { type: 'xhttp', path: path || '/' };
    if (host) tr.host = host;
    return checkedTransportExtras(tr, params);
  }
  throw fail(`Unsupported transport type "${t}"`);
}

function buildTransportFromRawFields(raw, network) {
  const netType = String(network || raw.network || raw.net || '').toLowerCase();
  if (!netType || netType === 'tcp' || netType === 'raw' || netType === 'none') {
    const headerType = String(raw.headerType || raw.header_type || '').toLowerCase();
    if (headerType === 'http') throw fail('TCP + HTTP header transport is not supported by sing-box');
    return undefined;
  }
  if (netType === 'ws' || netType === 'websocket') {
    const ed = raw.ed !== undefined ? raw.ed : undefined;
    return buildWsTransport({
      path: raw.path || '/',
      host: raw.host || undefined,
      headers: raw.headers && typeof raw.headers === 'object' ? raw.headers : undefined,
      maxEarlyData: raw.max_early_data,
      headerName: raw.early_data_header_name,
      edParam: ed,
    });
  }
  if (netType === 'grpc') {
    return {
      type: 'grpc',
      service_name: String(firstDefined(raw.service_name, raw.serviceName, raw.path, '') || ''),
    };
  }
  if (netType === 'http' || netType === 'h2') {
    const rawHost = firstDefined(raw.host, raw.hosts);
    const hosts = Array.isArray(rawHost)
      ? rawHost.map(String)
      : rawHost
        ? String(rawHost)
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean)
        : [];
    const tr = { type: 'http', path: raw.path || '/' };
    if (hosts.length) tr.host = hosts;
    return tr;
  }
  if (netType === 'httpupgrade') {
    const tr = { type: 'httpupgrade', path: raw.path || '/' };
    if (raw.host) tr.host = String(raw.host);
    return tr;
  }
  if (netType === 'xhttp' || netType === 'splithttp') {
    const tr = { type: 'xhttp', path: raw.path || '/' };
    if (raw.host) tr.host = String(raw.host);
    return tr;
  }
  throw fail(`Unsupported transport type "${netType}"`);
}

function normalizeTransport(tr, raw) {
  if (!tr || typeof tr !== 'object') return null;
  const out = cloneJson(tr);
  if (out.type === 'websocket') out.type = 'ws';
  if (out.type === 'splithttp') out.type = 'xhttp';
  if (out.type === 'grpc') {
    if (out.service_name === undefined) {
      out.service_name = String(firstDefined(out.serviceName, raw && raw.serviceName, raw && raw.service_name, '') || '');
    }
    delete out.serviceName;
    return out;
  }
  if (out.type === 'ws') {
    if (!out.headers && raw && raw.host) out.headers = { Host: String(raw.host) };
    if (typeof out.headers !== 'object' || out.headers === null || Array.isArray(out.headers)) {
      delete out.headers;
    }
    const cleaned = cleanWsPathAndEarlyData(out.path || '/', {
      maxEarlyData: out.max_early_data,
      headerName: out.early_data_header_name,
    });
    out.path = cleaned.path;
    if (cleaned.maxEarlyData) {
      out.max_early_data = cleaned.maxEarlyData;
      out.early_data_header_name = cleaned.headerName;
    }
    return out;
  }
  if (out.type === 'http') {
    if (typeof out.host === 'string') {
      out.host = out.host
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);
    }
    if (!out.path) out.path = '/';
    return out;
  }
  if (out.type === 'httpupgrade') {
    if (!out.path) out.path = '/';
    return out;
  }
  if (out.type === 'xhttp') {
    if (!out.path) out.path = '/';
    return out;
  }
  // Unknown transport: let sing-box validate it if the core supports it.
  return out;
}

/**
 * Web/manual forms use flat, per-transport field names (`ws_path`, `ws_host`,
 * `grpc_service_name`, `http_path`, `http_host`, `httpupgrade_*`, `xhttp_*`).
 * Translate those into the `path` / `host` / `service_name` names consumed by
 * buildTransportFromRawFields without leaking the flat keys into the outbound.
 */
function flatTransportSource(raw, netType) {
  const out = { ...raw };
  if (netType === 'ws' || netType === 'websocket') {
    out.path = firstDefined(raw.ws_path, raw.path);
    out.host = firstDefined(raw.ws_host, raw.host);
    out.max_early_data = firstDefined(raw.max_early_data, raw.ws_max_early_data);
    out.early_data_header_name = firstDefined(raw.early_data_header_name, raw.ws_early_data_header_name);
  } else if (netType === 'grpc') {
    out.service_name = firstDefined(raw.grpc_service_name, raw.service_name, raw.path);
  } else if (netType === 'http' || netType === 'h2') {
    out.path = firstDefined(raw.http_path, raw.path);
    out.host = firstDefined(raw.http_host, raw.http_hosts, raw.host);
  } else if (netType === 'httpupgrade') {
    out.path = firstDefined(raw.httpupgrade_path, raw.http_path, raw.path);
    out.host = firstDefined(raw.httpupgrade_host, raw.http_host, raw.host);
  } else if (netType === 'xhttp' || netType === 'splithttp') {
    out.path = firstDefined(raw.xhttp_path, raw.path);
    out.host = firstDefined(raw.xhttp_host, raw.host);
  }
  return out;
}

/**
 * Convert an arbitrary raw node config (already-canonical sing-box outbound, legacy
 * sing-box/Xray-style config, or flat fields) into a canonical sing-box outbound object.
 */
function toSingboxOutbound(rawInput, nodeType, server, port, name) {
  const raw = rawInput && typeof rawInput === 'object' ? rawInput : {};
  const declaredType = raw.type || raw.protocol || nodeType || '';
  const sbType = singboxOutboundType(declaredType);
  if (!sbType) {
    throw fail(`Node "${name}" has no recognizable protocol type`, 'INVALID_NODE');
  }

  const out = { type: sbType, server, server_port: port };
  const handled = new Set([
    'type',
    'tag',
    'name',
    'id',
    'enabled',
    'server',
    'server_port',
    'port',
    'protocol',
    'network',
    'net',
    'transport',
    'tls',
    'reality',
    'server_name',
    'sni',
    'servername',
    'peer',
    'fp',
    'fingerprint',
    'insecure',
    'allowInsecure',
    'skip-cert-verify',
    'tls_enabled',
    'reality_enabled',
    'tls_server_name',
    'tls_insecure',
    'reality_public_key',
    'reality_short_id',
    'reality_mldsa65_verify',
    'outbound',
    // Flat transport / TLS fields used by the web & desktop manual forms.
    // These are consumed while building tls/transport and must never leak into
    // the outbound JSON (sing-box rejects unknown fields).
    'alpn',
    'ws_path',
    'ws_host',
    'ws_headers',
    'ws_max_early_data',
    'ws_early_data_header_name',
    'grpc_service_name',
    'http_path',
    'http_host',
    'http_hosts',
    'httpupgrade_path',
    'httpupgrade_host',
    'xhttp_path',
    'xhttp_host',
    'xhttp_mode',
    'xhttp_max_upload_size',
    'xhttp_min_upload_interval',
    'path',
    'host',
    'hosts',
    'service_name',
    'ed',
  ]);
  const fieldAliases = {
    alterId: 'alter_id',
    packetEncoding: 'packet_encoding',
    pluginOpts: 'plugin_opts',
    upMbps: 'up_mbps',
    downMbps: 'down_mbps',
    congestionControl: 'congestion_control',
    udpRelayMode: 'udp_relay_mode',
  };

  // Pre-compute hysteria2 obfs aliases.
  const isHy2 = sbType === 'hysteria2';
  const hy2ObfsPassword = firstDefined(raw['obfs-password'], raw.obfs_password, raw.obfsPassword);

  let securityHint = '';
  if (sbType !== 'vmess' && typeof raw.security === 'string') {
    securityHint = raw.security.trim().toLowerCase();
    if (securityHint === 'none') securityHint = '';
  }

  for (const [key, value] of Object.entries(raw)) {
    if (handled.has(key)) continue;
    if (value === undefined || value === null) continue;

    if (key === 'security') {
      if (sbType === 'vmess') out.security = String(value);
      continue;
    }
    if (key === 'cipher') {
      if (sbType === 'shadowsocks') out.method = String(value);
      else if (sbType === 'vmess') out.security = String(value);
      else out.cipher = value;
      continue;
    }
    if (key === 'encryption') {
      if (String(value).trim().toLowerCase() === 'none' || value === '') continue;
      out.encryption = value;
      continue;
    }
    if (isHy2 && (key === 'obfs' || key === 'obfs-password' || key === 'obfs_password' || key === 'obfsPassword')) {
      continue;
    }
    const targetKey = fieldAliases[key] || key;
    if (handled.has(targetKey)) continue;
    out[targetKey] = cloneJson(value);
  }

  // VLESS distinguishes absent (XUDP by default) from an explicit empty
  // packet encoding (no framing). The URI and Clash spelling is "none".
  if (sbType === 'vless' && out.flow) out.flow = vlessFlow(out.flow);
  if (sbType === 'vless' && /^none$/i.test(out.packet_encoding)) out.packet_encoding = '';
  if (sbType === 'vmess') {
    if (!out.security) out.security = 'auto';
    if (out.alter_id === undefined) out.alter_id = 0;
    else out.alter_id = Number(out.alter_id) || 0;
  }
  if (isHy2) {
    if (out.server_ports?.length) {
      out.server_ports = hysteria2Ports(out.server_ports);
      const range = String(out.hop_interval || '').match(/^(\d+)-(\d+)$/);
      if (range) {
        if (+range[1] < 5 || +range[2] < +range[1]) throw fail('Invalid Hysteria2 hop interval');
        out.hop_interval = range[1] + 's';
        out.hop_interval_max = range[2] + 's';
      }
    }
    if (raw.obfs && typeof raw.obfs === 'object') {
      out.obfs = cloneJson(raw.obfs);
    } else if (typeof raw.obfs === 'string' && raw.obfs.trim() && raw.obfs.trim().toLowerCase() !== 'none') {
      out.obfs = { type: raw.obfs.trim(), password: hy2ObfsPassword !== undefined ? String(hy2ObfsPassword) : '' };
    }
    if (out.obfs && typeof out.obfs === 'object' && out.obfs.password === undefined) {
      out.obfs.password = hy2ObfsPassword !== undefined ? String(hy2ObfsPassword) : '';
    }
  }

  // ---- TLS / REALITY -----------------------------------------------------
  let tls = null;
  const rawTls = raw.tls;
  if (rawTls === true) {
    tls = { enabled: true };
  } else if (rawTls && typeof rawTls === 'object') {
    tls = cloneJson(rawTls);
  } else if (toBool(raw.tls_enabled)) {
    tls = {
      enabled: true,
      ...(raw.tls_server_name ? { server_name: String(raw.tls_server_name) } : {}),
      ...(raw.tls_insecure !== undefined ? { insecure: toBool(raw.tls_insecure) } : {}),
      ...(raw.alpn ? { alpn: Array.isArray(raw.alpn) ? raw.alpn.slice() : splitValues(raw.alpn) } : {}),
      ...(raw.fingerprint ? { utls: { enabled: true, fingerprint: String(raw.fingerprint) } } : {}),
    };
  }
  const rawReality = raw.reality && typeof raw.reality === 'object' ? raw.reality : null;
  let realitySrc = null;
  if (tls && tls.reality && typeof tls.reality === 'object') realitySrc = tls.reality;
  else if (rawReality) realitySrc = rawReality;
  else if (toBool(raw.reality_enabled) || raw.reality_public_key || raw.reality_short_id) {
    realitySrc = {
      enabled: true,
      public_key: raw.reality_public_key,
      short_id: raw.reality_short_id,
      mldsa65_verify: raw.reality_mldsa65_verify,
    };
  }

  if (!tls && securityHint) {
    tls = { enabled: true };
  }
  const requiresTls = ['trojan', 'hysteria2', 'tuic'].includes(sbType);
  if (!tls && requiresTls) {
    tls = { enabled: true };
  }
  if (tls && tls.alpn === undefined && raw.alpn !== undefined && raw.alpn !== '') {
    tls.alpn = Array.isArray(raw.alpn) ? raw.alpn.slice() : splitValues(raw.alpn);
  }

  if (tls) {
    if (tls.enabled === undefined) tls.enabled = true;
    if (!tls.server_name) {
      const sni = firstDefined(raw.server_name, raw.sni, raw.servername, raw.peer);
      if (sni) tls.server_name = String(sni);
    }
    if (tls.insecure === undefined) {
      const insecure = firstDefined(raw.insecure, raw.allowInsecure, raw['skip-cert-verify']);
      if (insecure !== undefined) tls.insecure = toBool(insecure);
    }
    if (typeof tls.alpn === 'string') {
      tls.alpn = splitValues(tls.alpn);
      if (!tls.alpn.length) delete tls.alpn;
    }
    const topFp = firstDefined(raw.fp, raw.fingerprint);
    if (tls.utls && typeof tls.utls === 'object') {
      tls.utls = { ...tls.utls };
      if (tls.utls.enabled === undefined) tls.utls.enabled = true;
      if (!tls.utls.fingerprint) {
        if (tls.fingerprint) tls.utls.fingerprint = String(tls.fingerprint);
        else if (topFp) tls.utls.fingerprint = String(topFp);
      }
    } else {
      const fp = tls.fingerprint || topFp;
      if (fp) tls.utls = { enabled: true, fingerprint: String(fp) };
    }
    delete tls.fingerprint;
    if (tls.utls && !tls.utls.fingerprint) delete tls.utls;

    if (realitySrc) {
      const publicKey = firstDefined(realitySrc.public_key, realitySrc.publicKey, realitySrc.pbk);
      const shortId = firstDefined(realitySrc.short_id, realitySrc.shortId, realitySrc.sid);
      const realityEnabled = realitySrc.enabled !== false && (publicKey || shortId !== undefined);
      if (realityEnabled) {
        const reality = { enabled: true };
        if (publicKey) reality.public_key = String(publicKey);
        if (shortId !== undefined && shortId !== null) reality.short_id = String(shortId);
        Object.assign(reality, realityVerification(realitySrc));
        tls.reality = reality;
        tls.enabled = true;
        if (!tls.utls) tls.utls = { enabled: true, fingerprint: 'chrome' };
      } else {
        delete tls.reality;
      }
    }
    if (tls.enabled === false) {
      // keep minimal disabled TLS object if explicitly disabled
      tls = { enabled: false };
    }
  }

  // ---- Transport ---------------------------------------------------------
  if (sbType === 'shadowsocksr' && raw.protocol) out.protocol = raw.protocol;
  if (sbType === 'http' && raw.path) out.path = raw.path;
  if (['quantumveil','mieru'].includes(sbType) && typeof raw.transport === 'string') out.transport = raw.transport;
  if (raw.type && raw.server && raw.server_port && raw.network && [].concat(raw.network).every(x=>['tcp','udp'].includes(x))) out.network = raw.network;
  let transport = null;
  if (raw.transport && typeof raw.transport === 'object') {
    transport = normalizeTransport(raw.transport, raw);
  } else {
    const netType = String(raw.network || raw.net || '').toLowerCase();
    if (!out.network && netType && netType !== 'tcp' && netType !== 'raw' && netType !== 'none') {
      try {
        transport = buildTransportFromRawFields(flatTransportSource(raw, netType), netType);
      } catch (err) {
        throw fail(`Node "${name}": ${err.message}`, err.code || 'INVALID_LINK');
      }
    } else if (String(raw.headerType || raw.header_type || '').toLowerCase() === 'http') {
      throw fail(`Node "${name}": TCP + HTTP header transport is not supported by sing-box`);
    }
  }

  if (sbType === 'tuic' && tls && tls.enabled !== false && !tls.alpn) {
    tls.alpn = ['h3'];
  }

  if (tls?.enabled) {
    if (!tls.server_name && !tls.disable_sni && transport) {
      const host = transport.headers?.Host || transport.headers?.host || transport.host;
      const sn = transportServerName(transport.type, host);
      if (sn) tls.server_name = sn;
    }
  }
  if (tls) out.tls = tls;
  if (transport) out.transport = transport;

  // ---- minimal credential validation ------------------------------------
  const required = {
    vless: ['uuid'],
    vmess: ['uuid'],
    trojan: ['password'],
    anytls: ['password'],
    shadowsocks: ['method', 'password'],
    hysteria2: ['password'],
    tuic: ['uuid', 'password'],
  }[sbType];
  if (required) {
    for (const field of required) {
      if (out[field] === undefined || out[field] === null || String(out[field]) === '') {
        throw fail(`Node "${name}" (${sbType}) is missing required field "${field}"`, 'INVALID_NODE');
      }
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// Share-link parsers
// ---------------------------------------------------------------------------

// REALITY share links use pqv; sing-box expects the nested option below.
// Keep URLSearchParams' single decode and preserve the original key exactly.
function realityVerification(source, fallback) {
  const names = ['mldsa65_verify', 'mldsa65Verify', 'pqv'];
  const query = source instanceof URLSearchParams;
  const keys = names.flatMap(name => query ? source.getAll(name) : [source?.[name]])
    .filter(value => value !== '' && value != null);
  const key = keys[0];
  if (keys.length) {
    // Never silently downgrade a malformed or ambiguous REALITY URI.
    if (query && keys.some(value => value !== key)) throw fail('Conflicting REALITY pqv values');
    if (typeof key !== 'string' || key.length !== 2603 ||
        Buffer.from(key, 'base64url').toString('base64url') !== key) {
      throw fail('Invalid REALITY pqv verification key');
    }
    return { mldsa65_verify: key };
  }
  return fallback ? realityVerification(fallback) : {};
}

function vlessFlow(flow) {
  return flow === 'xtls-rprx-vision-udp443' ? 'xtls-rprx-vision' : flow;
}

function parseVless(link) {
  const u = parseUrl(link, 'vless');
  const server = hostFromUrl(u);
  const serverPort = portFromUrl(u, 443);
  let uuid = '';
  try {
    uuid = decodeURIComponent(u.username || '');
  } catch {
    uuid = u.username || '';
  }
  if (!uuid) throw fail('VLESS link is missing the UUID');

  const q = u.searchParams;
  const security = String(q.get('security') || '').trim().toLowerCase();
  const hasPbk = Boolean(q.get('pbk') || q.get('publicKey') || q.get('public_key'));
  const isReality = security === 'reality' || (!security && hasPbk);
  const isTls = ['tls', 'xtls', 'auto'].includes(security) && !isReality;

  const cfg = { type: 'vless', server, server_port: serverPort, uuid };
  const flow = q.get('flow');
  if (flow) cfg.flow = vlessFlow(flow.trim());
  const encryption = q.get('encryption');
  if (encryption && encryption.trim().toLowerCase() !== 'none') cfg.encryption = encryption.trim();
  const packetEncoding = q.get('packetEncoding') ?? q.get('packet_encoding');
  if (packetEncoding !== null) cfg.packet_encoding = /^none$/i.test(packetEncoding.trim()) ? '' : packetEncoding.trim();

  const sni = firstDefined(q.get('sni'), q.get('peer'), q.get('serverName')) ||
    transportServerName(q.get('type') || q.get('network'), q.get('host'));
  if (sni?.includes('\\')) throw fail('Invalid VLESS server name');
  const fp = firstDefined(q.get('fp'), q.get('fingerprint'));
  const alpn = paramAlpn(q);
  const insecure = paramBool(q, ['allowInsecure', 'allow_insecure', 'insecure', 'skip-cert-verify']);

  if (isReality) {
    const pbk = q.get('pbk') || q.get('publicKey') || q.get('public_key');
    if (!pbk) throw fail('VLESS REALITY link is missing pbk (public key)');
    const sid = q.get('sid') || q.get('shortId') || q.get('short_id') || '';
    cfg.tls = {
      enabled: true,
      server_name: sni || server,
      utls: { enabled: true, fingerprint: fp || 'chrome' },
      reality: { enabled: true, public_key: pbk, short_id: sid, ...realityVerification(q) },
    };
  } else if (isTls) {
    const tls = { enabled: true };
    const sn = defaultServerName(sni, server);
    if (sn) tls.server_name = sn;
    if (insecure) tls.insecure = true;
    if (alpn) tls.alpn = alpn;
    if (fp) tls.utls = { enabled: true, fingerprint: fp };
    cfg.tls = tls;
  } else if (security && security !== 'none') {
    throw fail(`Unsupported VLESS security "${security}"`);
  }

  const transport = buildTransportFromQuery(q);
  if (transport) cfg.transport = transport;

  return {
    name: fragmentName(u, server, serverPort),
    type: 'vless',
    server,
    serverPort,
    config: cfg,
  };
}

function parseVmess(link) {
  let body = link.slice('vmess://'.length).trim();
  let hashName = '';
  const hashIdx = body.indexOf('#');
  if (hashIdx >= 0) {
    const rawHash = body.slice(hashIdx + 1);
    body = body.slice(0, hashIdx);
    try {
      hashName = decodeURIComponent(rawHash);
    } catch {
      hashName = rawHash;
    }
    hashName = hashName.trim();
  }
  body = body.replace(/\s+/g, '');
  if (!body) throw fail('VMess link is empty');

  // v2rayN-style: base64(JSON)
  let json = null;
  if (!body.includes('@') || looksLikeBase64(body)) {
    try {
      const decoded = decodeBase64Loose(body);
      const parsed = JSON.parse(decoded);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) json = parsed;
    } catch {
      json = null;
    }
  }

  if (json) {
    const server = cleanHost(firstDefined(json.add, json.server, json.address));
    if (!server) throw fail('VMess link is missing "add" (server)');
    const serverPort = Number(firstDefined(json.port, json.server_port));
    if (!Number.isInteger(serverPort) || serverPort < 1 || serverPort > 65535) {
      throw fail(`VMess link has an invalid port "${json.port}"`);
    }
    const uuid = String(firstDefined(json.id, json.uuid) || '').trim();
    if (!uuid) throw fail('VMess link is missing "id" (UUID)');
    const cipher = String(firstDefined(json.scy, json.security, 'auto') || 'auto');
    const cfg = {
      type: 'vmess',
      server,
      server_port: serverPort,
      uuid,
      security: cipher,
      alter_id: Number(firstDefined(json.aid, json.alterId, 0)) || 0,
    };
    const packetEncoding = firstDefined(json.packetEncoding, json.packet_encoding);
    if (packetEncoding) cfg.packet_encoding = String(packetEncoding);

    const tlsField = json.tls;
    const tlsOn =
      tlsField === true ||
      (typeof tlsField === 'string' && ['tls', 'reality', 'xtls'].includes(tlsField.toLowerCase()));
    const sni = firstDefined(json.sni, json.servername, json.serverName) || transportServerName(json.net || json.network, json.host);
    const fp = firstDefined(json.fp, json.fingerprint);
    const alpn = Array.isArray(json.alpn)
      ? json.alpn.map(String).filter(Boolean)
      : typeof json.alpn === 'string' && json.alpn.trim()
        ? splitValues(json.alpn)
        : undefined;
    const insecure = toBool(firstDefined(json.allowInsecure, json['skip-cert-verify'], json.insecure, false));
    if (tlsOn) {
      const tls = { enabled: true };
      const sn = defaultServerName(sni, server);
      if (sn) tls.server_name = sn;
      if (insecure) tls.insecure = true;
      if (alpn && alpn.length) tls.alpn = alpn;
      if (fp) tls.utls = { enabled: true, fingerprint: String(fp) };
      if (String(tlsField).toLowerCase() === 'reality' || (json.reality && json.reality.public_key)) {
        const pk = firstDefined(json.pbk, json.reality && json.reality.public_key);
        if (!pk) throw fail('VMess REALITY link is missing pbk (public key)');
        if (tls.insecure) tls.insecure = false;
        tls.reality = {
          enabled: true,
          public_key: String(pk),
          short_id: String(firstDefined(json.sid, json.reality && json.reality.short_id, '') || ''),
          ...realityVerification(json.reality, json),
        };
        if (!tls.utls) tls.utls = { enabled: true, fingerprint: 'chrome' };
      }
      cfg.tls = tls;
    }

    const netType = String(firstDefined(json.net, json.network, 'tcp')).trim().toLowerCase();
    const headerType = String(firstDefined(json.type, json.headerType) || '').trim().toLowerCase();
    const path = json.path ? String(json.path) : '';
    const host = json.host ? String(json.host) : '';
    let transport;
    if (!netType || netType === 'tcp' || netType === 'raw') {
      if (headerType && headerType !== 'none' && headerType !== 'http') throw fail('Unsupported VMess raw header');
      if (headerType === 'http') throw fail('VMess TCP + HTTP header transport is not supported by sing-box');
    } else if (netType === 'ws' || netType === 'websocket') {
      transport = buildWsTransport({ path, host: host || undefined, edParam: json.ed, headerName: json.eh });
    } else if (netType === 'grpc') {
      transport = {
        type: 'grpc',
        service_name: String(firstDefined(json.serviceName, json.service_name, path, '') || ''),
      };
    } else if (netType === 'h2' || netType === 'http') {
      transport = { type: 'http', path: path || '/' };
      if (host) {
        transport.host = host
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean);
      }
    } else if (netType === 'httpupgrade') {
      transport = { type: 'httpupgrade', path: path || '/' };
      if (host) transport.host = host;
    } else if (netType === 'xhttp' || netType === 'splithttp') {
      transport = { type: 'xhttp', path: path || '/' };
      if (host) transport.host = host;
    } else {
      throw fail(`Unsupported VMess transport "${netType}"`);
    }
    const opts=new URLSearchParams();
    for (const k of ['mode','extra','authority','ech','pcs','pinSHA256','vcn','fm','pinnedPeerCertificateChainSha256','verifyPeerCertInNames']) {
      if(json[k])opts.set(k,typeof json[k]==='object'?JSON.stringify(json[k]):String(json[k]));
    }
    securityOptions(opts,cfg);
    if (transport) cfg.transport = ['grpc','xhttp'].includes(transport.type) ? checkedTransportExtras(transport,opts) : transport;

    const psName = typeof json.ps === 'string' ? json.ps.trim() : '';
    const name = hashName || psName || `${server}:${serverPort}`;
    return { name, type: 'vmess', server, serverPort, config: cfg };
  }

  // URL-style vmess://uuid@host:port?...#name (non-standard but easy to support)
  if (body.includes('@')) {
    const u = parseUrl(`vmess://${body}${hashName ? '#' + encodeURIComponent(hashName) : ''}`, 'vmess');
    const server = hostFromUrl(u);
    const serverPort = portFromUrl(u, 443);
    let uuid = '';
    try {
      uuid = decodeURIComponent(u.username || '');
    } catch {
      uuid = u.username || '';
    }
    if (!uuid) throw fail('VMess URL-style link is missing the UUID');
    const q = u.searchParams;
    const cfg = {
      type: 'vmess',
      server,
      server_port: serverPort,
      uuid,
      security: q.get('encryption') || q.get('scy') || 'auto',
      alter_id: Number(q.get('alterId') || q.get('aid') || 0) || 0,
    };
    const security = String(q.get('security') || '').trim().toLowerCase();
    const isReality = security === 'reality';
    const isTls = ['tls', 'xtls', 'auto'].includes(security);
    const sni = firstDefined(q.get('sni'), q.get('peer'), q.get('serverName')) ||
      transportServerName(q.get('type') || q.get('network'), q.get('host'));
    const fp = firstDefined(q.get('fp'), q.get('fingerprint'));
    const alpn = paramAlpn(q);
    const insecure = paramBool(q, ['allowInsecure', 'allow_insecure', 'insecure', 'skip-cert-verify']);
    if (isTls || isReality) {
      const tls = { enabled: true };
      const sn = defaultServerName(sni, server);
      if (sn) tls.server_name = sn;
      if (insecure && !isReality) tls.insecure = true;
      if (alpn) tls.alpn = alpn;
      if (fp || isReality) tls.utls = { enabled: true, fingerprint: fp || 'chrome' };
      if (isReality) {
        const pbk = q.get('pbk');
        if (!pbk) throw fail('VMess REALITY link is missing pbk (public key)');
        tls.reality = {
          enabled: true,
          public_key: pbk,
          short_id: q.get('sid') || '',
          ...realityVerification(q),
        };
      }
      cfg.tls = tls;
    }
    const transport = buildTransportFromQuery(q);
    if (transport) cfg.transport = transport;
    return {
      name: fragmentName(u, server, serverPort),
      type: 'vmess',
      server,
      serverPort,
      config: cfg,
    };
  }

  throw fail('Invalid VMess link (expected base64 JSON or vmess://uuid@host:port)');
}

function parseTrojan(link) {
  const u = parseUrl(link, 'trojan');
  const server = hostFromUrl(u);
  const serverPort = portFromUrl(u, 443);
  const q = u.searchParams;
  let password = '';
  try {
    password = decodeURIComponent(u.username || '');
    if (u.password) password += ':' + decodeURIComponent(u.password);
  } catch {
    password = u.username || '';
  }
  if (!password) password = q.get('password') || '';
  if (!password) throw fail('Trojan link is missing the password');

  const security = String(q.get('security') || 'tls').trim().toLowerCase();
  const sni = firstDefined(q.get('sni'), q.get('peer'), q.get('serverName')) ||
    transportServerName(q.get('type') || q.get('network'), q.get('host'));
  const fp = firstDefined(q.get('fp'), q.get('fingerprint'));
  const alpn = paramAlpn(q);
  const insecure = paramBool(q, ['allowInsecure', 'allow_insecure', 'insecure', 'skip-cert-verify']);

  const tls = { enabled: true };
  const sn = defaultServerName(sni, server);
  if (sn) tls.server_name = sn;
  if (insecure && security !== 'reality') tls.insecure = true;
  if (alpn) tls.alpn = alpn;
  if (fp) tls.utls = { enabled: true, fingerprint: fp };
  if (security === 'reality') {
    const pbk = q.get('pbk');
    if (!pbk) throw fail('Trojan REALITY link is missing pbk (public key)');
    tls.utls = { enabled: true, fingerprint: fp || 'chrome' };
    tls.reality = { enabled: true, public_key: pbk, short_id: q.get('sid') || '', ...realityVerification(q) };
  }

  const cfg = { type: 'trojan', server, server_port: serverPort, password, tls };
  const transport = buildTransportFromQuery(q);
  if (transport) cfg.transport = transport;

  return {
    name: fragmentName(u, server, serverPort),
    type: 'trojan',
    server,
    serverPort,
    config: cfg,
  };
}

function parseSs(link) {
  let rest = link.slice('ss://'.length).trim();
  let name = '';
  const hashIdx = rest.indexOf('#');
  if (hashIdx >= 0) {
    const rawHash = rest.slice(hashIdx + 1);
    rest = rest.slice(0, hashIdx);
    try {
      name = decodeURIComponent(rawHash);
    } catch {
      name = rawHash;
    }
    name = name.trim();
  }

  let pluginParam = '';
  const qIdx = rest.indexOf('?');
  if (qIdx >= 0) {
    const query = rest.slice(qIdx + 1);
    rest = rest.slice(0, qIdx);
    for (const pair of query.split('&')) {
      if (!pair) continue;
      const eq = pair.indexOf('=');
      const key = eq >= 0 ? pair.slice(0, eq) : pair;
      const val = eq >= 0 ? pair.slice(eq + 1) : '';
      if (key === 'plugin') {
        try {
          pluginParam = decodeURIComponent(val.replace(/\+/g, ' '));
        } catch {
          pluginParam = val;
        }
      }
    }
  }

  // Strip trailing slash(es) that belong to the SIP002 URL path.
  rest = rest.replace(/\/+$/, '');
  let method = '';
  let password = '';
  let server = '';
  let serverPort = NaN;

  const at = rest.lastIndexOf('@');
  if (at >= 0) {
    let userinfo = rest.slice(0, at);
    const hostport = rest.slice(at + 1);
    try {
      userinfo = decodeURIComponent(userinfo);
    } catch {
      /* keep raw */
    }
    let creds = '';
    if (userinfo.includes(':')) {
      creds = userinfo;
    } else {
      creds = decodeBase64Loose(userinfo);
      if (!creds.includes(':')) {
        // Some links percent-encode '=' etc. Try raw base64 decode once more.
        creds = decodeBase64Loose(rest.slice(0, at));
      }
    }
    const ci = creds.indexOf(':');
    if (ci < 0) throw fail('Invalid Shadowsocks credentials (expected base64(method:password))');
    method = creds.slice(0, ci).trim();
    password = creds.slice(ci + 1);
    const parsed = parseHostPort(hostport);
    server = parsed.host;
    serverPort = parsed.port;
  } else {
    // Legacy: ss://base64(method:password@host:port)
    const decoded = decodeBase64Loose(rest);
    const at2 = decoded.lastIndexOf('@');
    if (at2 < 0) throw fail('Invalid Shadowsocks link (missing server)');
    const creds = decoded.slice(0, at2);
    const hostport = decoded.slice(at2 + 1);
    const ci = creds.indexOf(':');
    if (ci < 0) throw fail('Invalid Shadowsocks credentials');
    method = creds.slice(0, ci).trim();
    password = creds.slice(ci + 1);
    const parsed = parseHostPort(hostport);
    server = parsed.host;
    serverPort = parsed.port;
  }
  if (!method) throw fail('Shadowsocks link is missing the cipher method');
  if (password === '') throw fail('Shadowsocks link is missing the password');
  if (!server) throw fail('Shadowsocks link is missing the server');

  const cfg = { type: 'shadowsocks', server, server_port: serverPort, method, password };
  if (pluginParam) {
    const semi = pluginParam.indexOf(';');
    const plugin = (semi >= 0 ? pluginParam.slice(0, semi) : pluginParam).trim();
    const opts = semi >= 0 ? pluginParam.slice(semi + 1).trim() : '';
    if (plugin) cfg.plugin = plugin;
    if (opts) cfg.plugin_opts = opts;
    validatePlugin(cfg);
  }
  return {
    name: name || `${server}:${serverPort}`,
    type: 'ss',
    server,
    serverPort,
    config: cfg,
  };
}

function hysteria2Ports(ports) {
  return [].concat(ports).flatMap(value => String(value).split(',')).map(item => {
    const match = item.trim().match(/^(\d+)(?:[-:](\d+))?$/);
    if (!match) throw fail('Invalid Hysteria2 port range');
    const first = Number(match[1]), last = Number(match[2] || first);
    if (first < 1 || last > 65535 || last < first) throw fail('Invalid Hysteria2 port range');
    return first + ':' + last;
  });
}

function parseHysteria2(link) {
  let ports;
  link = link.replace(/^(hy2|hysteria2):\/\/((?:[^/?#@]*@)?(?:\[[^\]]+\]|[^/?#:@]+)):([0-9,:-]+)(?=[/?#]|$)/i,
    (full,scheme,host,list) => {
      if (/^\d+$/.test(list)) return full;
      ports=list;
      return scheme+'://'+host+':'+list.split(/[-,:]/)[0];
    });
  const u = parseUrl(link, 'hysteria2');
  const server = hostFromUrl(u);
  const serverPort = portFromUrl(u, 443);
  const q = u.searchParams;
  let password = '';
  try {
    password = decodeURIComponent(u.username || '');
    if (u.password) password += ':' + decodeURIComponent(u.password);
  } catch {
    password = u.username || '';
  }
  if (!password) password = q.get('password') || q.get('auth') || q.get('auth_str') || '';
  if (!password) throw fail('Hysteria2 link is missing the password');

  const sni = firstDefined(q.get('sni'), q.get('peer'), q.get('serverName'));
  const insecure = paramBool(q, ['allowInsecure', 'allow_insecure', 'insecure', 'skip-cert-verify']);
  const alpn = paramAlpn(q);
  const tls = { enabled: true };
  const sn = defaultServerName(sni, server);
  if (sn) tls.server_name = sn;
  if (insecure) tls.insecure = true;
  if (alpn) tls.alpn = alpn;

  const cfg = { type: 'hysteria2', server, server_port: serverPort, password, tls };
  const portList = q.get('mport') || ports;
  if (portList) {
    cfg.server_ports = hysteria2Ports(portList);
  }
  const obfs = q.get('obfs');
  if (obfs && obfs.trim() && obfs.trim().toLowerCase() !== 'none') {
    cfg.obfs = {
      type: obfs.trim(),
      password: firstDefined(q.get('obfs-password'), q.get('obfs_password'), q.get('obfsPassword'), '') || '',
    };
  }
  if (obfs==='gecko') {
    for (const [key,target] of [['minPacketSize','min_packet_size'],['maxPacketSize','max_packet_size']]) {
      if (!q.has(key)) continue;
      const size=Number(q.get(key));
      if (!Number.isInteger(size)||size<1||size>65535) throw fail('Invalid Gecko packet size');
      cfg.obfs[target]=size;
    }
  } else if (cfg.obfs && obfs!=='salamander') throw fail('Unsupported Hysteria2 obfs');
  const up = firstDefined(q.get('up'), q.get('upmbps'), q.get('up_mbps'));
  const down = firstDefined(q.get('down'), q.get('downmbps'), q.get('down_mbps'));
  if (up !== undefined && Number(up) > 0) cfg.up_mbps = Number(up);
  if (down !== undefined && Number(down) > 0) cfg.down_mbps = Number(down);

  return {
    name: fragmentName(u, server, serverPort),
    type: 'hysteria2',
    server,
    serverPort,
    config: cfg,
  };
}

function parseTuic(link) {
  const u = parseUrl(link, 'tuic');
  const server = hostFromUrl(u);
  const serverPort = portFromUrl(u, 443);
  const q = u.searchParams;
  let uuid = '';
  let password = '';
  try {
    uuid = decodeURIComponent(u.username || '');
    password = decodeURIComponent(u.password || '');
  } catch {
    uuid = u.username || '';
    password = u.password || '';
  }
  if (!uuid) uuid = q.get('uuid') || '';
  if (!password) password = q.get('password') || '';
  if (!uuid) throw fail('TUIC link is missing the UUID');
  if (!password) throw fail('TUIC link is missing the password');

  const sni = firstDefined(q.get('sni'), q.get('peer'), q.get('serverName'));
  const insecure = paramBool(q, [
    'allowInsecure',
    'allow_insecure',
    'insecure',
    'skip-cert-verify',
    'allow_insecure',
  ]);
  const alpn = paramAlpn(q) || ['h3'];
  const tls = { enabled: true, alpn };
  const sn = defaultServerName(sni, server);
  if (sn) tls.server_name = sn;
  if (insecure) tls.insecure = true;
  if (paramBool(q, ['disable_sni', 'disable-sni'])) tls.disable_sni = true;

  const cfg = { type: 'tuic', server, server_port: serverPort, uuid, password, tls };
  const cc = firstDefined(q.get('congestion_control'), q.get('congestion-controller'), q.get('congestion_controller'));
  if (cc) cfg.congestion_control = cc.trim();
  const urm = firstDefined(q.get('udp_relay_mode'), q.get('udp-relay-mode'), q.get('udp_relay_mode'));
  if (urm) cfg.udp_relay_mode = urm.trim();
  if (paramBool(q,['zero_rtt_handshake','zero-rtt-handshake'])) cfg.zero_rtt_handshake=true;
  if (q.has('heartbeat')) {
    if (!/^\d+(ms|s|m|h)$/.test(q.get('heartbeat'))) throw fail('Invalid TUIC heartbeat');
    cfg.heartbeat=q.get('heartbeat');
  }

  return {
    name: fragmentName(u, server, serverPort),
    type: 'tuic',
    server,
    serverPort,
    config: cfg,
  };
}

// Some chat clients Markdown-escape the scheme colon and dots in the SNI.
// Keep credentials, encoded transport options and the fragment byte-for-byte.
function normalizeShareText(value) {
  const text = String(value || '').trim();
  if (!/^vless\\?:\/\//i.test(text)) return text;
  const split = text.indexOf('#');
  const body = (split < 0 ? text : text.slice(0, split)).replace(/^vless\\:/i, 'vless:');
  const q = body.indexOf('?');
  const clean = q < 0 ? body : body.slice(0, q + 1) + body.slice(q + 1).split('&').map(pair => {
    if (!pair.startsWith('sni=') || !pair.includes('\\')) return pair;
    const host = pair.slice(4).replace(/\\\./g, '.');
    if (host.length > 253 || !host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)))
      throw fail('Invalid escaped VLESS server name');
    return 'sni=' + host;
  }).join('&');
  if (clean.includes('\\')) throw fail('Invalid VLESS escape');
  return clean + (split < 0 ? '' : text.slice(split));
}

/**
 * Parse a single proxy share link into a canonical, sing-box-ready node.
 *
 * Supported: vless://, vmess:// (base64 JSON or URL-style), trojan://, ss:// (SIP002 and
 * legacy), hysteria2://, hy2://, tuic://.  HTTP(S) links are rejected on purpose (they
 * are subscription URLs, not nodes).
 *
 * @param {string} link
 * @returns {{ name: string, type: string, server: string, serverPort: number, config: object }}
 * @throws {Error} with `.code` = 'UNSUPPORTED_SCHEME' | 'INVALID_LINK'
 */
function parseShareLink(link) {
  if (typeof link !== 'string') throw fail('Share link must be a string');
  const text = normalizeShareText(link);
  if (!text) throw fail('Share link is empty');
  const match = text.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//);
  if (!match) throw fail('Not a share link (missing scheme://)', 'UNSUPPORTED_SCHEME');
  const scheme = match[1].toLowerCase();

  let node;
  switch (scheme) {
    case 'socks': case 'socks5': case 'anytls': case 'http-proxy': case 'https-proxy':
      node = parseSimpleProxy(text, scheme);
      break;
    case 'vless':
      node = parseVless(text);
      break;
    case 'vmess':
      node = parseVmess(text);
      break;
    case 'trojan':
      node = parseTrojan(text);
      break;
    case 'ss':
      node = parseSs(text);
      break;
    case 'hysteria2':
    case 'hy2':
      node = parseHysteria2(text);
      break;
    case 'tuic':
      node = parseTuic(text);
      break;
    default:
      if (extraLinks.schemes.includes(scheme)) {
        try { node = extraLinks.parseExtraLink(text,scheme); }
        catch (err) {
          if (scheme==='http' || scheme==='https') throw fail('Unsupported share link scheme for subscription URL','UNSUPPORTED_SCHEME');
          throw err;
        }
        break;
      }
      throw fail(`Unsupported share link scheme "${scheme}"`, 'UNSUPPORTED_SCHEME');
  }

  // Defence in depth: run the parsed payload through the same normalisation guarantees.
  if (!node || !node.config || !node.server || !Number.isInteger(node.serverPort)) {
    throw fail(`Invalid ${scheme.toUpperCase()} link`);
  }
  if (scheme !== 'vmess' || text.includes('?')) {
    const params = new URLSearchParams(text.split('#')[0].split('?').slice(1).join('?'));
    securityOptions(params,node.config);
  }
  return node;
}

// ---------------------------------------------------------------------------
// Subscription parsing
// ---------------------------------------------------------------------------

function shortenForError(link) {
  const s = String(link || '').replace(/\s+/g, ' ').trim();
  if (s.length <= 32) return s;
  return s.slice(0, 28) + '…';
}

function describeLinkForError(link) {
  const s = String(link || '').trim();
  const m = s.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//);
  if (!m) return 'Invalid share link';
  return m[1].toLowerCase()+'://…';
}

function nodeDedupeKey(node) {
  const c = (node && node.config) || {};
  const type = canonicalNodeType((node && node.type) || c.type);
  const stable = x => Array.isArray(x) ? x.map(stable) : x && typeof x === 'object'
    ? Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])])) : x;
  const host=String(node.server||c.server||'').toLowerCase();
  const port=node.serverPort||c.server_port;
  const settings={...c,server:host};
  for(const key of ['name','tag','id','source','createdAt','updatedAt','enabled','subscriptionId','speed','delay']) delete settings[key];
  const digest=crypto.createHash('sha256').update(JSON.stringify(stable(settings))).digest('hex');
  return [type,host,port,digest].join('|');
}

const { ImportError, loadClash, clashProxy, validateOutbound, validatePlugin } = require('./clash.cjs');

// Never let a subscription configure local files, controllers or routing.
function filterSubscriptionFields(value, depth = 0) {
  if (!value || typeof value !== 'object') return;
  if (depth > 32) throw new ImportError('Invalid JSON outbound');
  for (const [key, child] of Object.entries(value)) {
    const name = key.toLowerCase().replaceAll('-', '_');
    if (name.endsWith('_path') && !['ws_path','grpc_path','http_path','httpupgrade_path','xhttp_path'].includes(name))
      throw new ImportError('Unsupported file-backed credentials');
    if (child && /^(pinsha256|pin_sha256|pinned_certchain_sha256|pinnedpeercertificatechainsha256|verifypeercertinnames|pcs|vcn)$/.test(name))
      throw new ImportError('Unsupported pinSHA256');
    if (['__proto__','constructor','prototype','inbounds','outbounds','endpoints','route','dns','log','experimental','services','providers','rule_set','script','scripts','command','external_controller','detour','bind_interface','routing_mark','netns','domain_resolver','inet4_bind_address','inet6_bind_address','bind_address_no_port','reuse_addr','network_strategy','network_type','fallback_network_type','domain_strategy','tcp_fast_open','tcp_multi_path','udp_fragment','connect_timeout','tcp_keep_alive','tcp_keep_alive_interval','disable_tcp_keep_alive','fallback_delay'].includes(name)) {
      delete value[key];
    } else filterSubscriptionFields(child, depth + 1);
  }
}

function subscriptionNodeFromOutbound(obj, clash = false) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new ImportError(clash ? 'Invalid Clash proxy' : 'Invalid JSON outbound');
  if (!clash && typeof obj.config === 'string') obj.config = JSON.parse(obj.config);
  const raw = clash ? obj : obj.config?.outbound ?? obj.config ?? obj;
  const type = canonicalNodeType(raw.type || raw.protocol || obj.type);
  if (['selector','urltest','direct','block','dns','load_balance','fallback','reject'].includes(type)) return null;
  if (['naive','naive+https','naive+http'].includes(type)) throw new ImportError('Unsupported Naive');
  if (['wireguard','wg'].includes(type)) throw new ImportError('Unsupported WireGuard');
  filterSubscriptionFields(obj);
  if (clash) obj = clashProxy(obj);
  else if (!KNOWN_NODE_TYPES.includes(type)) throw new ImportError('Unsupported JSON protocol');
  if (!clash) {
    // Reject ambiguous flags before the manual-form normalizer can coerce
    // arbitrary nonempty strings to true or discard malformed TLS/REALITY.
    const flags = [raw.insecure, raw.allowInsecure, raw['skip-cert-verify'], raw.tls_insecure, raw.tls?.insecure];
    if (flags.some(v => v != null && ![true,false,1,0,'true','false','1','0'].includes(v)))
      throw new ImportError('Invalid JSON outbound');
    const reality = raw.tls?.reality ?? raw.reality;
    if (reality && reality.enabled !== false && (!raw.tls || raw.tls.enabled === false ||
        !(reality.public_key || reality.publicKey || reality.pbk))) throw new ImportError('Invalid JSON outbound');
    if (raw.tls != null && typeof raw.tls !== 'boolean' &&
        (typeof raw.tls !== 'object' || Array.isArray(raw.tls))) throw new ImportError('Invalid JSON outbound');
    if (typeof raw.transport === 'string' && !['mieru','quantumveil'].includes(type))
      throw new ImportError('Unsupported transport');
  }
  const normalized = normalizeNode(obj);
  const { name, server, serverPort, config } = normalized;
  validateOutbound(config, checkedTransportExtras);
  return { name, type: normalized.type, server, serverPort, config };
}

/**
 * Parse a subscription body:
 *   - base64-encoded body (standard or URL-safe, with or without padding) containing
 *     share links or JSON
 *   - plain newline-separated share links
 *   - JSON array of share links or sing-box outbounds; { outbounds: [...] } is accepted too
 *   - Clash YAML/JSON with an inline proxies list
 *
 * Dedupe key includes all effective settings (see nodeDedupeKey).
 *
 * @param {string} text
 * @param {{ dedupe?: boolean, namePrefix?: string, retainShareUrl?: boolean }} [opts]
 * @returns {{ nodes: Array<object>, skipped: number, duplicates: number, errors: string[] }}
 */
function parseSubscriptionBody(text, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const errors = [];
  const nodes = [];
  const seen = new Set();
  let skipped = 0;
  let duplicates = 0;
  let totalSeen = 0;

  const addError = (message) => {
    if (errors.length < 20) errors.push(message);
  };

  const addNode = (node, shareUrl) => {
    if (!node || !node.config || !node.server || !Number.isInteger(node.serverPort)) {
      skipped += 1;
      return;
    }
    totalSeen += 1;
    if (options.namePrefix) node.name = `${options.namePrefix}${node.name || ''}`;
    if (options.dedupe !== false) {
      const key = nodeDedupeKey(node);
      if (seen.has(key)) {
        duplicates += 1;
        skipped += 1;
        return;
      }
      seen.add(key);
    }
    nodes.push({
      name: node.name,
      type: node.type,
      server: node.server,
      serverPort: node.serverPort,
      config: node.config,
      ...(options.retainShareUrl && shareUrl ? { shareUrl } : {}),
    });
  };

  const addLink = (link) => {
    const textLink = String(link || '').trim();
    if (!textLink) return;
    try {
      const canonical = normalizeShareText(textLink);
      addNode(parseShareLink(canonical), canonical);
    } catch (err) {
      skipped += 1;
      if (err.code==='UNSUPPORTED_SCHEME') return addError('Unsupported link scheme');
      addError(`${describeLinkForError(textLink)}: ${String(err.message||'Invalid link').replace(/"[^"]*"/g,'').slice(0,100)}`);
    }
  };

  const addJsonValue = (value, clash = false) => {
    if (!clash && typeof value === 'string') return addLink(value);
    try {
      const node = subscriptionNodeFromOutbound(value, clash);
      if (node) addNode(node);
      else skipped += 1;
    } catch (err) {
      skipped += 1;
      addError(err instanceof ImportError ? err.message : clash ? 'Invalid Clash proxy' : 'Invalid JSON outbound');
    }
  };

  let rawText = String(text ?? '').trim();
  const invalid = message => ({ nodes, skipped: 1, duplicates, errors: [message] });
  if (!rawText) return { nodes, skipped, duplicates, errors: ['Empty subscription body'] };
  // A list of independently encoded lines must not be decoded as one stream.
  for (let depth = 0; depth < 3; depth++) {
    if (rawText.includes('\n') && rawText.split(/\r?\n/).filter(Boolean).every(line => /^(?:[\w+.-]+|vless\\):\/\//i.test(tryBase64Text(line) || ''))) break;
    const decoded = tryBase64Text(rawText);
    if (!decoded) break;
    rawText = decoded.trim();
  }
  if (rawText.startsWith('<') || /<\/?(?:html|head|body|script)\b/i.test(rawText)) return invalid('Unsupported HTML subscription');

  const jsonLike = /^[\[{]/.test(rawText);
  const yamlLike = /^[ \t]*(?:\{[ \t]*)?["']?(?:proxies|proxy-providers|proxy-groups)["']?[ \t]*:/m.test(rawText);
  if (jsonLike || yamlLike) {
    let parsed;
    if (jsonLike) {
      try { parsed = JSON.parse(rawText); }
      catch { if (!yamlLike) return invalid('Invalid JSON outbound'); }
    }
    if (parsed === undefined) {
      try { parsed = loadClash(rawText); }
      catch { return invalid('Invalid Clash YAML'); }
    }
    if (Array.isArray(parsed?.proxies)) {
      for (const item of parsed.proxies) addJsonValue(item, true);
      if (!parsed.proxies.length) addError('Invalid Clash proxy');
    } else if (Array.isArray(parsed)) {
      for (const item of parsed) addJsonValue(item);
    } else if (Array.isArray(parsed?.outbounds) || Array.isArray(parsed?.nodes) || Array.isArray(parsed?.endpoints)) {
      for (const item of (Array.isArray(parsed.outbounds) ? parsed.outbounds : Array.isArray(parsed.nodes) ? parsed.nodes : [])) addJsonValue(item);
      if (Array.isArray(parsed.endpoints)) {
        for (const item of parsed.endpoints) {
          skipped++;
          addError(item?.type === 'wireguard' ? 'Unsupported WireGuard' : 'Unsupported JSON protocol');
        }
      }
    } else if (parsed?.type || parsed?.protocol) addJsonValue(parsed);
    else return invalid(yamlLike ? 'Invalid Clash YAML' : 'Invalid JSON outbound');
    return { nodes, skipped, duplicates, errors };
  }

  // 4) Plain text / newline-separated links --------------------------------
  const lines = rawText.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#') || line.startsWith('//')) continue;

    const tokens = line.split(/\s+/).filter(Boolean);
    const linkTokens = tokens.filter((tok) => /^(?:[a-zA-Z][a-zA-Z0-9+.-]*|vless\\):\/\//i.test(tok));
    if (linkTokens.length === 0) {
      // A single line may itself be a base64-encoded share link.
      if (tokens.length === 1) {
        const decoded = tryBase64Text(tokens[0]);
        if (decoded) {
          const trimmed = decoded.trim();
          if (/^(?:[a-zA-Z][a-zA-Z0-9+.-]*|vless\\):\/\//i.test(trimmed) && !trimmed.includes('\n')) {
            addLink(trimmed);
            continue;
          }
        }
      }
      skipped += 1;
      continue;
    }
    let nonLinkTokens = 0;
    for (const tok of linkTokens) {
      if (/^(naive(\+https?)?|wireguard|wg):/i.test(tok)) {
        skipped++;
        addError(/^naive/i.test(tok)?'Naive requires Cronet':'WireGuard requires an endpoint');
        continue;
      }
      if (/^vless\\:/i.test(tok) || SUPPORTED_SHARE_SCHEMES.includes(tok.split(':',1)[0].toLowerCase())) {
        addLink(tok);
      } else {
        nonLinkTokens += 1;
      }
    }
    if (nonLinkTokens > 0) {
      skipped += nonLinkTokens;
      addError(`Unsupported link scheme (saw ${nonLinkTokens} non-node URL${nonLinkTokens > 1 ? 's' : ''})`);
    } else if (tokens.length > linkTokens.length) {
      // Extra non-link tokens on the same line (e.g. subscription name).
      skipped += tokens.length - linkTokens.length;
    }
  }

  return { nodes, skipped, duplicates, errors };
}

// ---------------------------------------------------------------------------
// Node normalisation
// ---------------------------------------------------------------------------

const NODE_RESERVED_TAGS = new Set(['proxy', 'direct', 'block', 'dns', 'global']);

/**
 * Normalise a node from the DB, a subscription, or app state into the canonical shape:
 *   { id, name, type, server, serverPort, config, source, createdAt, updatedAt,
 *     enabled?, shareUrl? }
 *
 * - Keeps an existing `id` when provided.
 * - `config` may be a JSON string or object; already-sing-box outbounds are passed
 *   through (tag stripped, server/server_port filled in); legacy Xray-style configs
 *   (e.g. the two Reality/WS seed rows without top-level `type`/`server`) are converted.
 * - Never mutates the input objects.
 *
 * @param {object} node
 * @returns {object}
 */
function normalizeNode(node) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) {
    throw new Error('normalizeNode expects a node object');
  }
  const rawRow = node;
  let rawConfig = rawRow.config;
  if (typeof rawConfig === 'string') {
    const trimmed = rawConfig.trim();
    if (trimmed) {
      try {
        rawConfig = JSON.parse(trimmed);
      } catch (err) {
        throw new Error(`Node "${rawRow.name || rawRow.id || '?'}" has invalid config JSON: ${err.message}`);
      }
    } else {
      rawConfig = null;
    }
  }
  if (rawConfig && typeof rawConfig === 'object' && rawConfig.outbound && typeof rawConfig.outbound === 'object') {
    rawConfig = rawConfig.outbound;
  }
  // Allow a raw sing-box outbound object to be passed directly as "the node" (no config wrapper).
  if (!rawConfig && (rawRow.uuid || rawRow.password || rawRow.method || rawRow.tls || rawRow.transport || rawRow.type)) {
    rawConfig = rawRow;
  }
  if (!rawConfig || typeof rawConfig !== 'object') {
    throw new Error(`Node "${rawRow.name || rawRow.id || '?'}" has no config`);
  }

  const serverRaw = firstDefined(rawRow.server, rawConfig.server, rawConfig.add);
  const server = cleanHost(serverRaw);
  if (!server) {
    throw new Error(`Node "${rawRow.name || rawRow.id || '?'}" is missing server`);
  }
  const portRaw = firstDefined(
    rawRow.server_port,
    rawRow.serverPort,
    rawRow.port,
    rawConfig.server_port,
    rawConfig.port,
    canonicalNodeType(rawConfig.type || rawRow.type) === 'hysteria2' && rawConfig.server_ports?.length
      ? hysteria2Ports(rawConfig.server_ports)[0].split(':')[0] : undefined,
  );
  const serverPort = Number(portRaw);
  if (!Number.isInteger(serverPort) || serverPort < 1 || serverPort > 65535) {
    throw new Error(`Node "${rawRow.name || rawRow.id || '?'}" has an invalid server port (${portRaw})`);
  }

  const declaredType = firstDefined(rawConfig.type, rawConfig.protocol, rawRow.type);
  const type = canonicalNodeType(declaredType);
  if (!type) {
    throw new Error(`Node "${rawRow.name || rawRow.id || '?'}" has no protocol type`);
  }

  const nameRaw = firstDefined(rawRow.name, rawRow.tag, rawConfig.name, rawConfig.tag);
  const name = String(nameRaw || '').trim() || `${server}:${serverPort}`;

  const config = toSingboxOutbound(rawConfig, type, server, serverPort, name);
  delete config.tag;

  const now = new Date().toISOString();
  const out = {
    id: rawRow.id !== undefined && rawRow.id !== null && rawRow.id !== '' ? rawRow.id : crypto.randomUUID(),
    name,
    type,
    server,
    serverPort,
    config,
    source: rawRow.source || 'manual',
    createdAt: rawRow.createdAt || rawRow.created_at || now,
    updatedAt: rawRow.updatedAt || rawRow.updated_at || now,
    enabled: rawRow.enabled === undefined ? true : toBool(rawRow.enabled),
  };
  const shareUrl = firstDefined(rawRow.shareUrl, rawRow.share_url);
  if (shareUrl) out.shareUrl = shareUrl;
  // Preserve app-level metadata on node records (e.g. subscriptionId, protocolNodeName,
  // nodeGroup) so callers can round-trip nodes through normalizeNode without losing
  // fields the config generator doesn't care about.  Never copy protocol fields from a
  // bare outbound object used as the node.
  if (rawRow.config !== undefined && rawRow.config !== null) {
    const skip = new Set([
      'id',
      'name',
      'type',
      'server',
      'serverPort',
      'server_port',
      'port',
      'config',
      'source',
      'createdAt',
      'created_at',
      'updatedAt',
      'updated_at',
      'enabled',
      'shareUrl',
      'share_url',
      'tag',
    ]);
    for (const [key, value] of Object.entries(rawRow)) {
      if (skip.has(key) || value === undefined) continue;
      out[key] = value;
    }
  }
  return out;
}

// Match the web serializer at the outbound boundary, including records
// already saved by earlier builds. Never re-import a stale URL over edits.
function runtimeOutbound(node) {
  let c = node.config;
  // Keep the editor's stored choices intact. Authentication always wins at runtime.
  const tls = c.tls;
  if (tls?.insecure && (tls.reality?.enabled || tls.certificate?.length || tls.certificate_public_key_sha256?.length)) {
    c = { ...c, tls: { ...tls, insecure: false } };
  }
  if (c.type === 'hysteria2' && c.server_ports?.length) {
    // Keep the display port in storage. Only the range list goes on the wire.
    const { server_port, ...out } = c;
    return { hop_interval: '30s', ...out };
  }
  if (c.type !== 'vless' || c.transport?.type !== 'xhttp' || !node.shareUrl || node.localOverride) return c;
  const transport = { ...c.transport };
  if (!transport.host && c.tls?.server_name) transport.host = c.tls.server_name;
  function ranges(obj, keys) {
    const copy = { ...obj };
    for (const key of keys) {
      const value = copy[key];
      if (typeof value !== 'string' || !/^\d+(-\d+)?$/.test(value)) continue;
      const [from, to = from] = value.split('-').map(Number);
      if (from <= to && to <= 2147483647) copy[key] = { from, to };
    }
    return copy;
  }
  if (transport.extra) {
    transport.extra = ranges(transport.extra, ['xPaddingBytes','scMaxEachPostBytes','scMinPostsIntervalMs','scStreamUpServerSecs']);
    if (transport.extra.xmux) transport.extra.xmux = ranges(transport.extra.xmux, ['maxConcurrency','maxConnections','cMaxReuseTimes','hMaxRequestTimes','hMaxReusableSecs']);
  }
  return { ...c, transport, ...(!c.flow && c.packet_encoding === undefined ? { packet_encoding: 'xudp' } : {}) };
}

module.exports = {
  runtimeOutbound,
  parseShareLink,
  normalizeShareText,
  parseSubscriptionBody,
  normalizeNode,
  // exported helpers (also useful for tests / engine code)
  nodeDedupeKey,
  canonicalNodeType,
  singboxOutboundType,
  SUPPORTED_SHARE_SCHEMES,
  KNOWN_NODE_TYPES,
  NODE_RESERVED_TAGS,
};
