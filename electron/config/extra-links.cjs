'use strict';

// Additional share formats from P-BOX Web. Build only typed outbound fields,
// never spread provider query strings into the runtime configuration.
const schemes = ['ssr','hysteria','ssh','shadowtls','http','https','http2','juicity','mieru','mierus','qv','quantumveil','starpass'];
function requireValue(value, message = 'Invalid proxy parameters') {
  if (!value) throw new Error(message);
  return value;
}
function decode(s) {
  requireValue(/^[a-z0-9_+/-]+=*$/i.test(s));
  return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.from(s,'base64url'));
}
function result(config, name) {
  const {server, server_port:serverPort, type} = config;
  requireValue(server && !/[\s\x00-\x1f/?#@]/.test(server) && Number.isInteger(serverPort) && serverPort >= 1 && serverPort <= 65535);
  return {type, server, serverPort, config, name:name || server+':'+serverPort};
}
function parseSSR(payload) {
  const raw = decode(payload.split('#')[0]);
  const [authority, params] = raw.split('?');
  const [,host,port,protocol,method,obfs,password] = requireValue(
    authority.replace(/\/$/,'').match(/^(\[[^\]]+\]|[^:]+):(\d+):([^:]+):([^:]+):([^:]+):(.+)$/));
  const q = new URLSearchParams(params);
  const cfg = {type:'shadowsocksr',server:host.replace(/^\[|\]$/g,''),server_port:Number(port),
    method,protocol,obfs,password:requireValue(decode(password))};
  if (q.get('obfsparam')) cfg.obfs_param = decode(q.get('obfsparam'));
  if (q.get('protoparam')) cfg.protocol_param = decode(q.get('protoparam'));
  return result(cfg,q.get('remarks') && decode(q.get('remarks')));
}

function parseExtraLink(text, scheme) {
  let payload = text.slice(scheme.length+3);
  if (scheme === 'ssr') return parseSSR(payload);
  const type = ({qv:'quantumveil',mierus:'mieru',https:'http',http2:'http'})[scheme] || scheme;
  if (type === 'http' && !payload.includes('@') && scheme === 'http2') {
    const [encoded, fragment] = payload.split('#');
    if (!encoded.includes(':')) payload = decode(encoded) + (fragment ? '#'+fragment : '');
  }
  let name;
  if (type === 'quantumveil') {
    requireValue(!payload.startsWith('v2/'),'Encrypted QuantumVeil');
    const index = payload.indexOf('?');
    requireValue(index>=0);
    name = decodeURIComponent(payload.slice(0,index).replace(/\+/g,' '));
    payload = 'qv.invalid'+payload.slice(index);
  }
  const u = new URL('proxy://'+payload);
  const q = u.searchParams;
  const get = key => q.get(key) || '';
  const bool = key => /^(1|true|yes)$/i.test(get(key));
  const csv = key => get(key).split(',').map(s=>s.trim()).filter(Boolean);
  const user = decodeURIComponent(u.username);
  const password = decodeURIComponent(u.password);
  const server = (type==='quantumveil'?get('host'):u.hostname).replace(/^\[|\]$/g,'');
  let port = type==='quantumveil'?get('port'):u.port || (type==='ssh'?22:443);
  if (type==='mieru') {
    // The native mierus URI puts port/protocol in the query, without :port.
    // A single sing-box outbound cannot represent a list of port bindings.
    const ports = q.getAll('port');
    requireValue(ports.length<=1 && q.getAll('protocol').length<=1, 'Unsupported multiple Mieru bindings');
    if (ports.length) {
      requireValue(/^\d{1,5}$/.test(ports[0]) && (!u.port || +u.port===+ports[0]), 'Invalid Mieru port');
      port = ports[0];
    }
    if (get('transport') && get('protocol'))
      requireValue(get('transport').toUpperCase()===get('protocol').toUpperCase(),'Conflicting Mieru protocol');
  }
  const cfg = {type,server,server_port:Number(port)};
  requireValue(!u.pathname || u.pathname==='/');
  for (const key of q.keys()) {
    if (/(?:_path|^file|^script|^command|^exec)/i.test(key)) throw new Error('Unsupported file-backed credentials');
    if (/^pinned|^pin[-_]?sha/i.test(key)) throw new Error('Unsupported pinSHA256');
  }
  const tls = {enabled:true,server_name:get('sni')||get('peer')||get('serverName')||server};
  if (get('alpn') && get('alpn')!=='default') tls.alpn = csv('alpn');
  if (get('fp') || type==='quantumveil') tls.utls = {enabled:true,fingerprint:get('fp')||'chrome'};
  if (get('pbk') || bool('reality') || get('security')==='reality') {
    requireValue(['quantumveil','starpass'].includes(type) && get('pbk'));
    tls.reality = {enabled:true,public_key:get('pbk'),short_id:get('sid')};
    if (get('pqv')) tls.reality.mldsa65_verify = get('pqv');
    tls.utls ||= {enabled:true,fingerprint:'chrome'};
  }
  switch(type) {
    case 'http':
      // Bare HTTP(S) usually points at a subscription, never infer a node
      // from a website, a token query or an unauthenticated service URL.
      requireValue(scheme==='http2' || (user && password && u.port));
      requireValue([...q.keys()].every(k=>['sni','peer','fp','alpn','ech'].includes(k)));
      if (user) cfg.username = user;
      if (password) cfg.password = password;
      if (scheme!=='http') cfg.tls = tls;
      break;
    case 'ssh':
      cfg.user = requireValue(user);
      requireValue(csv('host_key').length,'SSH host_key required');
      cfg.host_key = csv('host_key');
      if (get('host_key_algorithms')) cfg.host_key_algorithms = csv('host_key_algorithms');
      if (get('private_key')) {
        requireValue(/^-----BEGIN [\w ]*PRIVATE KEY-----/.test(get('private_key')),'Unsupported file-backed credentials');
        cfg.private_key = [get('private_key')];
        if (get('private_key_passphrase')) cfg.private_key_passphrase = get('private_key_passphrase');
      }
      if (password) cfg.password = password;
      if (get('client_version')) cfg.client_version = get('client_version');
      requireValue(password || cfg.private_key);
      break;
    case 'hysteria':
      requireValue(!get('protocol') || get('protocol')==='udp','Unsupported transport');
      cfg.tls = tls;
      cfg.up_mbps = Number(get('upmbps')||10);
      cfg.down_mbps = Number(get('downmbps')||50);
      requireValue([cfg.up_mbps,cfg.down_mbps].every(n=>Number.isSafeInteger(n)&&n>0));
      cfg.auth_str = get('auth')||get('password')||user;
      if (get('obfs')) cfg.obfs = get('obfs');
      if (get('ports')) cfg.server_ports = csv('ports').map(p=>p.replace('-',':'));
      if (get('hop_interval')) cfg.hop_interval = get('hop_interval');
      for (const key of ['recv_window_conn','recv_window']) if (get(key)) cfg[key] = Number(get(key));
      if (bool('disable_mtu_discovery')) cfg.disable_mtu_discovery = true;
      break;
    case 'shadowtls':
      cfg.tls = tls;
      cfg.version = Number(get('version')||3);
      requireValue([1,2,3].includes(cfg.version));
      if (cfg.version!==1 || user) cfg.password = requireValue(user)+(password?':'+password:'');
      break;
    case 'juicity':
      cfg.uuid = requireValue(user);
      cfg.password = requireValue(password);
      cfg.tls = tls;
      if (get('congestion_control')) cfg.congestion_control = get('congestion_control');
      break;
    case 'mieru':
      cfg.username = requireValue(user);
      cfg.password = requireValue(password);
      cfg.transport = (get('transport')||get('protocol')||'TCP').toUpperCase();
      requireValue(['TCP','UDP'].includes(cfg.transport),'Unsupported transport');
      if (get('multiplexing')) cfg.multiplexing = get('multiplexing');
      if (get('handshake_mode')||get('handshake-mode')) cfg.handshake_mode = get('handshake_mode')||get('handshake-mode');
      if (get('port_range')) cfg.port_range = get('port_range');
      break;
    case 'quantumveil':
      cfg.uuid = requireValue(get('uuid'));
      cfg.tls = tls;
      if (get('password')) cfg.password = get('password');
      if (get('transport')) cfg.transport = get('transport');
      if (get('modes')||cfg.transport) cfg.transport_modes = get('modes')?csv('modes'):[cfg.transport];
      cfg.transport_fallback = !q.has('fallback')||bool('fallback');
      cfg.post_quantum = bool('pq');
      if (bool('gaming')) cfg.gaming = {enabled:true,fec_redundancy:Number(get('fec')||0.15)};
      if (bool('obfs')||bool('traffic_shaping')) cfg.obfuscation = {traffic_shaping:true,decoy_traffic:0.05,dynamic_path:true};
      break;
    case 'starpass':
      cfg.uuid = requireValue(user);
      if (get('flow') && get('flow')!=='none') cfg.flow = get('flow');
      if (get('type')) cfg.network = get('type');
      if (get('mux')) cfg.mux = bool('mux');
      if (get('zkauth')) cfg.zkauth = bool('zkauth');
      if (bool('chameleon')) cfg.chameleon = {enabled:true,targets:csv('targets'),dynamic:bool('dynamic'),
        timing_jitter:bool('jitter'),behavior_profile:get('behavior')};
      requireValue(['','none','tls','reality'].includes(get('security')));
      if (tls.reality || bool('tls') || get('security')==='tls') cfg.tls = tls;
      break;
    default: throw new Error('Unsupported protocol');
  }
  if (cfg.uuid) requireValue(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(cfg.uuid));
  return result(cfg,name || decodeURIComponent(u.hash.slice(1)) || get('profile'));
}
module.exports = {schemes,parseExtraLink};
