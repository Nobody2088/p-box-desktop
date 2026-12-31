'use strict';

// Node imports use only the proxies list. Nothing resolves providers, evaluates
// rules or opens files mentioned by a downloaded profile.
class ImportError extends Error {}
function reject(message = 'Invalid Clash proxy') { throw new ImportError(message); }

function loadClash(text) {
  const fs = require('node:fs');
  const bundle = require('node:path').join(__dirname, '../probe-socks.generated.cjs');
  const yaml = fs.existsSync(bundle) ? require(bundle).yaml : require('js-yaml');
  // Keep passwords, short IDs and numeric-looking user names byte-for-byte.
  // Convert only typed fields below. Disable aliases (including recursive
  // graphs), merge semantics, timestamp conversion and custom constructors.
  return yaml.load(text, {
    schema: yaml.FAILSAFE_SCHEMA,
    maxDepth: 32,
    listener(event, state) {
      if (event === 'close' && state.anchor != null) reject('Invalid Clash YAML');
    },
  });
}

function object(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) reject();
  return value;
}
function scalar(value) {
  if (typeof value !== 'string' && !Number.isSafeInteger(value)) reject();
  return String(value);
}
function bool(value) {
  if (/^(true|1)$/i.test(scalarOrBool(value))) return true;
  if (/^(false|0)$/i.test(scalarOrBool(value))) return false;
  reject();
}
function scalarOrBool(value) { return typeof value === 'boolean' ? String(value) : scalar(value); }
function integer(value) {
  if (!/^\d+$/.test(scalar(value)) || !Number.isSafeInteger(Number(value))) reject();
  return Number(value);
}
function list(value) { return (Array.isArray(value) ? value : [value]).map(scalar); }
function set(out, name, value, convert = scalar) {
  if (value != null) out[name] = convert(value);
}
function seconds(value) { return /^\d+$/.test(scalar(value)) ? value + 's' : scalar(value); }
function mbps(value) { return integer(scalar(value).replace(/\s*mbps$/i, '')); }

function clashTls(p, type, secure) {
  const reality = p['reality-opts'];
  if (p.reality || p['reality-public-key'] || p.pqv || p['mldsa65-verify']) reject('Invalid Clash proxy');
  if (bool(p['skip-cert-verify'] ?? false) || bool(p.insecure ?? false) || bool(p['allow-insecure'] ?? false))
    reject('Unsupported insecure Clash TLS');
  if (p.fingerprint || p['ca-str'] || p.ca || p['client-cert'] || p['client-key'] ||
      p['certificate'] || p['private-key'] || p['pin-sha256'] || p['pinned-certchain-sha256']) reject('Unsupported pinSHA256');
  if (p.ech || (p['ech-opts'] && bool(object(p['ech-opts']).enable ?? true))) reject('Unsupported ECH');
  const required = secure || ['trojan','hysteria','hysteria2','tuic','anytls','shadowtls','juicity'].includes(type);
  if (p.tls != null && !bool(p.tls) && (required || reality)) reject();
  if (!(required || reality || bool(p.tls ?? false))) return;
  if (['socks','shadowsocksr','ssh','mieru','snell'].includes(type)) reject('Unsupported transport');
  const tls = { enabled: true };
  set(tls, 'server_name', p.servername ?? p.sni ?? p['server-name']);
  set(tls, 'insecure', p['skip-cert-verify'], bool);
  set(tls, 'disable_sni', p['disable-sni'], bool);
  set(tls, 'alpn', p.alpn, list);
  if (p['client-fingerprint']) tls.utls = { enabled: true, fingerprint: scalar(p['client-fingerprint']) };
  if (reality) {
    if (!object(reality)['public-key'] || Object.keys(reality).some(k =>
      !['public-key','short-id','mldsa65-verify','mldsa65_verify','pqv','support-x25519mlkem768'].includes(k))) reject();
    // Mihomo capability indicator, not a verification key or a sing-box field.
    if (Object.hasOwn(reality,'support-x25519mlkem768')) bool(reality['support-x25519mlkem768']);
    if (reality['mldsa65-verify'] && reality.mldsa65_verify && reality['mldsa65-verify'] !== reality.mldsa65_verify) reject();
    tls.reality = { enabled: true, public_key: scalar(reality['public-key']) };
    set(tls.reality, 'short_id', reality['short-id']);
    set(tls.reality, 'mldsa65_verify', reality['mldsa65-verify'] ?? reality.mldsa65_verify);
    set(tls.reality, 'pqv', reality.pqv);
  }
  return tls;
}

function clashTransport(p) {
  const net = scalar(p.network ?? 'tcp').toLowerCase();
  if (['tcp','raw','none'].includes(net)) return;
  const o = object(p[net + '-opts'] ?? {});
  if (net === 'grpc') {
    if (o.authority || o['grpc-authority'] || (o.mode && o.mode !== 'gun')) reject('Unsupported gRPC authority or multi mode');
    return { type: 'grpc', service_name: scalar(o['grpc-service-name'] ?? o['service-name'] ?? '') };
  }
  if (!['http','h2','ws','websocket','httpupgrade','xhttp','splithttp','quic'].includes(net)) reject('Unsupported transport');
  if (net === 'quic') return { type: 'quic' };
  const http = net === 'http' || net === 'h2';
  const ws = net === 'ws' || net === 'websocket';
  const upgrade = net === 'httpupgrade' || bool(o['v2ray-http-upgrade'] ?? false);
  const paths = list(o.path ?? p['ws-path'] ?? '/');
  if (paths.length !== 1) reject('Unsupported transport');
  const t = { type: http ? 'http' : upgrade ? 'httpupgrade' : ws ? 'ws' : 'xhttp', path: paths[0] };
  if (o.headers || p['ws-headers']) t.headers = { ...object(o.headers ?? p['ws-headers']) };
  if (http) {
    set(t, 'host', o.host ?? t.headers?.Host ?? t.headers?.host, list);
    if (t.headers) { delete t.headers.Host; delete t.headers.host; }
    set(t, 'method', o.method);
  } else if (t.type === 'ws') {
    if (o.host) t.headers = { ...t.headers, Host: scalar(o.host) };
    set(t, 'max_early_data', o['max-early-data'], integer);
    set(t, 'early_data_header_name', o['early-data-header-name']);
  } else {
    set(t, 'host', o.host ?? t.headers?.Host);
    if (t.type === 'xhttp') {
      set(t, 'mode', o.mode);
      if (o.extra) {
        const extra = typeof o.extra === 'string' ? JSON.parse(o.extra) : o.extra;
        t.extra = object(extra);
        for (const key of ['noGRPCHeader','noSSEHeader']) set(extra, key, extra[key], bool);
        set(extra, 'scMaxBufferedPosts', extra.scMaxBufferedPosts, integer);
        if (extra.xmux) set(extra.xmux, 'hKeepAlivePeriod', extra.xmux.hKeepAlivePeriod, integer);
      }
    }
  }
  return t;
}

// The bundled SIP003 implementation can open a local certificate via cert=.
// Keep the safe built-in modes only and reject escapes instead of interpreting
// a second, subtly different grammar for plugin_opts.
function validatePlugin(c) {
  if (!c.plugin && !c.plugin_opts) return;
  const bad = () => reject('Unsupported Clash plugin');
  if (!['v2ray-plugin','obfs-local','gost','shadow-tls'].includes(c.plugin) || c.transport || c.tls?.enabled) bad();
  if (c.plugin_opts == null && c.plugin !== 'shadow-tls') return;
  if (typeof c.plugin_opts !== 'string' || /[\\\r\n\0]/.test(c.plugin_opts)) bad();
  const seen = new Set();
  for (const part of c.plugin_opts.split(';').filter(Boolean)) {
    const key = part.split('=',1)[0];
    if (seen.has(key)) bad();
    seen.add(key);
    if (c.plugin === 'obfs-local') {
      if (!/^(obfs=(http|tls)|obfs-host=[^\s/;=]+)$/.test(part)) bad();
    } else if (c.plugin === 'gost') {
      if (!/^(mode=(ws|wss)|host=[^\s/;=]+|path=\/[^\s;]*)$/.test(part)) bad();
    } else if (c.plugin === 'shadow-tls') {
      if (!/^(version=[123]|host=[^\s/;=]+|fingerprint=[\w-]+|password=.+)$/.test(part)) bad();
    } else if (!/^(mode=(websocket|quic)|tls(=true|=1)?|host=[^\s/;=]+|path=\/[^\s;]*|mux=\d+)$/.test(part)) bad();
  }
  if (c.plugin === 'shadow-tls' && !seen.has('password') && !c.plugin_opts.split(';').includes('version=1')) bad();
}

function mapPlugin(p, out) {
  if (out.type !== 'shadowsocks') reject('Unsupported Clash plugin');
  const opts = object(p['plugin-opts'] ?? {});
  const args = [];
  if (['obfs','obfs-local','simple-obfs'].includes(p.plugin)) {
    if (Object.keys(opts).some(k => !['mode','host'].includes(k))) reject('Unsupported Clash plugin');
    out.plugin = 'obfs-local';
    if (opts.mode) args.push('obfs=' + scalar(opts.mode));
    if (opts.host) args.push('obfs-host=' + scalar(opts.host));
  } else if (p.plugin === 'v2ray-plugin') {
    if (Object.keys(opts).some(k => !['mode','tls','host','path','mux','skip-cert-verify'].includes(k)) ||
        bool(opts['skip-cert-verify'] ?? false)) reject('Unsupported Clash plugin');
    out.plugin = p.plugin;
    for (const key of ['mode','host','path']) if (opts[key]) args.push(key + '=' + scalar(opts[key]));
    if (bool(opts.tls ?? false)) args.push('tls');
    if (opts.mux != null) args.push('mux=' + Number(bool(opts.mux)));
  } else if (['gost','shadow-tls'].includes(p.plugin)) {
    out.plugin = p.plugin;
    for (const [key, value] of Object.entries(opts)) args.push(key + '=' + scalar(value));
  } else reject('Unsupported Clash plugin');
  if (args.some(x => x.includes(';'))) reject('Unsupported Clash plugin');
  if (args.length) out.plugin_opts = args.join(';');
}

function clashProxy(p) {
  object(p);
  const kind = scalar(p.type).toLowerCase();
  const aliases = new Map([['ss','shadowsocks'],['ssr','shadowsocksr'],['hy','hysteria'],['hy2','hysteria2'],
    ['socks5','socks'],['https','http'],['http2','http'],['shadow-tls','shadowtls'],['qv','quantumveil']]);
  const type = aliases.get(kind) ?? kind;
  const out = { type, server: scalar(p.server), server_port: integer(p.port) };
  set(out, 'tag', p.name);
  if (p.plugin || p['plugin-opts']) mapPlugin(p, out);
  if (p.transport && !['quantumveil','mieru'].includes(type)) reject('Unsupported transport');
  if (p['dialer-proxy'] || p['pre-proxy'] || p['underlying-proxy']) reject('Unsupported transport');
  if (p.smux && bool(object(p.smux).enabled ?? false)) {
    const mux = out.multiplex = {enabled:true};
    set(mux, 'protocol', p.smux.protocol);
    for (const name of ['max-connections','min-streams','max-streams']) set(mux, name.replace('-', '_'), p.smux[name], integer);
    set(mux, 'padding', p.smux.padding, bool);
  }
  if (['vmess','vless','trojan','shadowsocks'].includes(type)) {
    const transport = clashTransport(p);
    if (transport) out.transport = transport;
  }
  if (['vmess','vless','tuic','juicity','quantumveil','starpass'].includes(type)) set(out, 'uuid', p.uuid);
  if (['trojan','shadowsocks','shadowsocksr','tuic','hysteria2','anytls','http','socks','ssh','shadowtls','juicity','mieru','quantumveil'].includes(type)) set(out, 'password', p.password);
  switch (type) {
    case 'vless':
      set(out, 'flow', p.flow);
      set(out, 'encryption', p.encryption);
      break;
    case 'vmess':
      set(out, 'security', p.cipher ?? 'auto');
      set(out, 'alter_id', p.alterId ?? p['alter-id'], integer);
      set(out, 'global_padding', p['global-padding'], bool);
      set(out, 'authenticated_length', p['authenticated-length'], bool);
      break;
    case 'trojan': break;
    case 'shadowsocks':
      set(out, 'method', p.cipher ?? p.method);
      set(out, 'udp_over_tcp', p['udp-over-tcp'], bool);
      break;
    case 'shadowsocksr':
      set(out, 'method', p.cipher ?? p.method);
      set(out, 'protocol', p.protocol);
      set(out, 'protocol_param', p['protocol-param']);
      set(out, 'obfs', p.obfs);
      set(out, 'obfs_param', p['obfs-param']);
      break;
    case 'socks':
    case 'http':
      set(out, 'username', p.username);
      if (type === 'socks') out.version = '5';
      if (type === 'http' && p.headers) out.headers = object(p.headers);
      break;
    case 'hysteria':
    case 'hysteria2':
      set(out, 'up_mbps', p.up ?? p['up-speed'], mbps);
      set(out, 'down_mbps', p.down ?? p['down-speed'], mbps);
      if (p.ports) out.server_ports = list(p.ports).flatMap(x => x.split(',')).map(x => x.trim().replace('-', ':'));
      set(out, 'hop_interval', p['hop-interval'], seconds);
      if (type === 'hysteria') {
        if (p.protocol && p.protocol !== 'udp') reject('Unsupported transport');
        set(out, 'auth_str', p['auth-str']);
        set(out, 'auth', p.auth);
        set(out, 'obfs', p.obfs);
        set(out, 'recv_window_conn', p['recv-window-conn'], integer);
        set(out, 'recv_window', p['recv-window'], integer);
        set(out, 'disable_mtu_discovery', p['disable-mtu-discovery'], bool);
      } else if (p.obfs && p.obfs !== 'none') {
        out.obfs = {type: scalar(p.obfs), password: scalar(p['obfs-password'])};
      }
      break;
    case 'tuic':
      if (p.token) reject('Unsupported Clash protocol');
      set(out, 'congestion_control', p['congestion-controller'] ?? p['congestion-control']);
      set(out, 'udp_relay_mode', p['udp-relay-mode']);
      set(out, 'zero_rtt_handshake', p['reduce-rtt'], bool);
      break;
    case 'anytls':
      set(out, 'idle_session_check_interval', p['idle-session-check-interval'], seconds);
      set(out, 'idle_session_timeout', p['idle-session-timeout'], seconds);
      set(out, 'min_idle_session', p['min-idle-session'], integer);
      break;
    case 'ssh':
      set(out, 'user', p.username ?? p.user);
      set(out, 'host_key', p['host-key'], list);
      set(out, 'host_key_algorithms', p['host-key-algorithms'], list);
      set(out, 'private_key', p['private-key'], list);
      set(out, 'private_key_passphrase', p['private-key-passphrase']);
      break;
    case 'snell':
      out.version = integer(p.version);
      set(out, 'psk', p.psk);
      set(out, 'userkey', p.userkey);
      set(out, 'obfs_mode', p['obfs-opts']?.mode);
      set(out, 'obfs_host', p['obfs-opts']?.host);
      set(out, 'mode', p.mode);
      break;
    case 'shadowtls': out.version = integer(p.version ?? 3); break;
    case 'juicity': set(out, 'congestion_control', p['congestion-control']); break;
    case 'mieru':
      set(out, 'username', p.username);
      out.transport = scalar(p.transport ?? p.protocol ?? 'TCP').toUpperCase();
      if (!['TCP','UDP'].includes(out.transport)) reject('Unsupported transport');
      set(out, 'handshake_mode', p['handshake-mode']);
      set(out, 'multiplexing', p.multiplexing);
      set(out, 'port_range', p['port-range']);
      break;
    case 'starpass':
      set(out, 'flow', p.flow);
      set(out, 'mux', p.mux, bool);
      set(out, 'zkauth', p.zkauth, bool);
      break;
    case 'quantumveil':
      set(out, 'transport', p.transport);
      set(out, 'transport_modes', p['transport-modes'], list);
      set(out, 'post_quantum', p['post-quantum'], bool);
      set(out, 'transport_fallback', p['transport-fallback'], bool);
      break;
    default: reject('Unsupported Clash protocol');
  }
  if (type === 'vless' || type === 'vmess') {
    set(out, 'packet_encoding', p['packet-encoding'] ?? (bool(p.xudp ?? false) ? 'xudp' : bool(p['packet-addr'] ?? false) ? 'packetaddr' : undefined));
  }
  const tls = clashTls(p, type, kind === 'https' || kind === 'http2' || type === 'quantumveil');
  if (tls) out.tls = tls;
  return out;
}


// Profile fields are not application settings. Restrict the normalized object
// to fields implemented by the bundled core's outbound options.
const fields = {
  vless: 'uuid flow encryption network multiplex transport packet_encoding tls',
  vmess: 'uuid security alter_id global_padding authenticated_length network packet_encoding multiplex transport tls',
  trojan: 'password network multiplex transport tls',
  shadowsocks: 'method password plugin plugin_opts network udp_over_tcp multiplex transport tls',
  shadowsocksr: 'method password obfs obfs_param protocol protocol_param network',
  socks: 'version username password network udp_over_tcp',
  http: 'username password tls path headers',
  hysteria: 'server_ports hop_interval up up_mbps down down_mbps obfs auth auth_str recv_window_conn recv_window disable_mtu_discovery network tls',
  hysteria2: 'server_ports hop_interval hop_interval_max up_mbps down_mbps obfs password network bbr_profile disable_chrome_parrot tls',
  tuic: 'uuid password congestion_control udp_relay_mode udp_over_stream zero_rtt_handshake heartbeat network tls',
  anytls: 'password idle_session_check_interval idle_session_timeout min_idle_session client_metadata tls',
  ssh: 'user password private_key private_key_passphrase host_key host_key_algorithms client_version cipher mac kex_algorithm',
  snell: 'psk userkey version reuse network mode obfs_mode obfs_host',
  shadowtls: 'version password tls',
  juicity: 'uuid password congestion_control tls',
  mieru: 'username password transport port_range multiplexing handshake_mode udp',
  quantumveil: 'uuid password transport transport_modes transport_fallback post_quantum network gaming obfuscation tls',
  starpass: 'uuid flow network mux zkauth chameleon tls',
};
function validateOutbound(c, checkExtras) {
  if (!Object.hasOwn(fields, c.type)) reject('Unsupported JSON protocol');
  const allowed = new Set(('type server server_port ' + fields[c.type]).split(' '));
  validatePlugin(c);
  if (Object.keys(c).some(k => !allowed.has(k))) reject('Unsupported JSON option');
  if (/[\s/\\?#@\0]/.test(c.server)) reject('Invalid JSON outbound');
  const required = {
    shadowsocksr: ['method','password'], ssh: ['host_key'], snell: ['psk'],
    juicity: ['uuid','password'], mieru: ['username','password'], quantumveil: ['uuid'], starpass: ['uuid'],
  }[c.type] || [];
  for (const key of required) {
    if (c[key] == null || !list(c[key]).length || list(c[key]).some(x => !x.trim())) reject(key === 'host_key' ? 'Missing SSH host_key' : 'Invalid JSON outbound');
  }
  if (c.type === 'ssh' && (!c.user || (!c.password && !c.private_key))) reject('Invalid JSON outbound');
  if (c.private_key && !/^-----BEGIN [\w ]*PRIVATE KEY-----/.test(list(c.private_key).join('\n'))) reject('Unsupported file-backed credentials');
  if (c.type === 'snell' && ![4,6].includes(c.version)) reject('Unsupported Snell version');
  if (c.type === 'shadowtls' && (![1,2,3].includes(c.version) || (c.version > 1 && !c.password))) reject('Invalid JSON outbound');
  if (c.tls?.ech?.enabled && (c.tls.reality || c.tls.utls?.enabled)) reject('Unsupported ECH');
  const tr = c.transport;
  if (tr && !['quantumveil','mieru'].includes(c.type)) {
    if (!['ws','http','grpc','httpupgrade','xhttp','quic'].includes(tr.type)) reject('Unsupported transport');
    if (tr.type === 'grpc' && (tr.authority || tr.mode || tr.multi_mode)) reject('Unsupported gRPC authority or multi mode');
    if (tr.type === 'xhttp') {
      const params = new URLSearchParams();
      if (tr.mode) params.set('mode', tr.mode);
      if (tr.extra != null) params.set('extra', JSON.stringify(tr.extra));
      try { checkExtras(tr, params); } catch { reject('Unsupported XHTTP'); }
    }
  }
}
module.exports = { loadClash, clashProxy, ImportError, validateOutbound, validatePlugin };
