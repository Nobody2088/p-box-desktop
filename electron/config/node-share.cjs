'use strict';

const { isDeepStrictEqual } = require('node:util');
const { parseShareLink, normalizeNode } = require('./nodes.cjs');

// The manual form explicitly stores false and may leave the implicit SNI
// blank. Share URLs use the protocol defaults for these same settings.
function effective(config) {
  if (!config.tls) return config;
  const tls = { ...config.tls };
  if (tls.insecure === false) delete tls.insecure;
  if (tls.server_name === config.server && !require('node:net').isIP(config.server)) delete tls.server_name;
  if (tls.reality?.short_id === '') {
    tls.reality = { ...tls.reality };
    delete tls.reality.short_id;
  }
  return { ...config, tls };
}

// Only return a URL if importing it preserves every effective option. In
// particular never silently omit a certificate pin or REALITY verification key.
function matches(node, link) {
  if (typeof link !== 'string' || /\s/.test(link)) return false;
  try {
    const parsed = normalizeNode(parseShareLink(link));
    return parsed.name === node.name && isDeepStrictEqual(effective(parsed.config), effective(node.config));
  } catch { return false; }
}

function buildLink(node) {
  const c = node.config;
  const tls = c.tls?.enabled ? c.tls : {};
  const r = tls.reality?.enabled ? tls.reality : {};
  const tr = c.transport || {};
  const host = Array.isArray(tr.host) ? tr.host.join(',') : tr.host || tr.headers?.Host;
  const ech = tls.ech?.config?.[0]?.split('\n')[1];
  const common = {
    sni: tls.server_name, fp: tls.utls?.fingerprint, alpn: tls.alpn?.join(','),
    allowInsecure: tls.insecure ? '1' : undefined, pbk: r.public_key, sid: r.short_id,
    pqv: r.mldsa65_verify, ech: ech || (tls.ech?.enabled ? '1' : undefined), ech_query_server_name: tls.ech?.query_server_name, packetEncoding: node.type === 'vless' && c.packet_encoding === '' ? 'none' : c.packet_encoding,
    path: tr.path, host, serviceName: tr.service_name, ed: tr.max_early_data,
    mode: tr.mode, extra: tr.extra && JSON.stringify(tr.extra),
  };
  const security = r.enabled ? 'reality' : tls.enabled ? 'tls' : 'none';
  if (node.type === 'vmess') {
    const value = {
      v: '2', ps: node.name, add: c.server, port: String(c.server_port), id: c.uuid,
      aid: String(c.alter_id || 0), scy: c.security, net: tr.type || 'tcp', type: 'none',
      tls: tls.enabled ? security : '', ...common,
    };
    if (tr.type === 'grpc') value.path = tr.service_name;
    return 'vmess://' + Buffer.from(JSON.stringify(value)).toString('base64');
  }
  const enc = encodeURIComponent;
  let scheme = node.type;
  let auth = '';
  const args = { ...common };
  switch (node.type) {
    case 'mieru':
      auth = enc(c.username) + ':' + enc(c.password);
      scheme = 'mierus';
      Object.assign(args, { port:c.server_port, protocol:c.transport, profile:node.name, multiplexing:c.multiplexing, handshake_mode:c.handshake_mode });
      break;
    case 'vless':
      auth = enc(c.uuid);
      Object.assign(args, { security, type: tr.type || 'tcp', flow: c.flow, encryption: c.encryption || 'none' });
      break;
    case 'trojan':
      auth = enc(c.password);
      Object.assign(args, { security, type: tr.type || 'tcp' });
      break;
    case 'ss':
      auth = Buffer.from(c.method + ':' + c.password).toString('base64url');
      if (c.plugin) args.plugin = [c.plugin, c.plugin_opts].filter(Boolean).join(';');
      break;
    case 'hysteria2':
      auth = enc(c.password);
      Object.assign(args, {
        mport: c.server_ports?.join(',').replace(/:/g, '-'), up: c.up_mbps, down: c.down_mbps,
        obfs: c.obfs?.type, 'obfs-password': c.obfs?.password,
        minPacketSize: c.obfs?.min_packet_size, maxPacketSize: c.obfs?.max_packet_size,
      });
      break;
    case 'tuic':
      auth = enc(c.uuid) + ':' + enc(c.password);
      Object.assign(args, {
        congestion_control: c.congestion_control, udp_relay_mode: c.udp_relay_mode,
        zero_rtt_handshake: c.zero_rtt_handshake || undefined, heartbeat: c.heartbeat,
        disable_sni: tls.disable_sni || undefined,
      });
      break;
    case 'anytls':
      auth = enc(c.password);
      break;
    case 'socks':
    case 'http':
      scheme = node.type === 'socks' ? 'socks5' : tls.enabled ? 'https-proxy' : 'http-proxy';
      if (c.username || c.password) auth = enc(c.username || '') + ':' + enc(c.password || '');
      break;
    default: return null;
  }
  const query = new URLSearchParams();
  for (const [k,v] of Object.entries(args)) if (v != null && v !== '') query.set(k, v);
  const server = c.server.includes(':') ? '[' + c.server + ']' : c.server;
  return scheme + '://' + (auth ? auth + '@' : '') + server + (scheme === 'mierus' ? '' : ':' + c.server_port) +
    (query.size ? '?' + query : '') + '#' + enc(node.name);
}

function shareNode(node) {
  if (matches(node, node.shareUrl)) return node.shareUrl;
  try {
    const link = buildLink(node);
    if (matches(node, link)) return link;
  } catch { /* Do not expose a malformed URL or secret in an error. */ }
  return null;
}

module.exports = { shareNode };
