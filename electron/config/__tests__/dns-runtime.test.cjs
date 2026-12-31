'use strict';

/**
 * Live DNS tests against the bundled PBox-modified sing-box (v1.14.10).
 *
 * No external network is required: two tiny localhost UDP DNS echo servers act
 * as the configured "proxy" and "direct" upstreams and answer every A query
 * with recognisable IPs.  That lets us verify end-to-end that:
 *   - the configured DNS blocks boot;
 *   - the `dns-in` listener (direct inbound + hijack-dns) actually serves queries;
 *   - proxy-role DNS goes through `detour: proxy` to the proxy upstream, while
 *     CN/private DNS goes to the direct upstream;
 *   - FakeIP returns an address from the configured range for non-CN domains
 *     while CN domains still resolve for real;
 *   - AAAA is rejected/empty when IPv6 is disabled;
 *   - dns.enabled=false still boots (no DNS block).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const dgram = require('node:dgram');
const { buildSingboxConfig } = require('../generate.cjs');
const { DEFAULT_SETTINGS } = require('../presets.cjs');
const {
  HAS_CORES,
  RULESET_DIR,
  makeTempDir,
  rmrf,
  getFreePort,
  waitFor,
  coreApi,
  waitForCoreApi,
  startCore,
} = require('./_helpers.cjs');

const canRun = HAS_CORES;
const PROXY_ECHO_IP = '10.99.0.11';
const DIRECT_ECHO_IP = '10.99.0.22';
const FAKE4 = /^198\.1[89]\./; // default fake-ip pool is 198.18.0.0/15

// ---------------------------------------------------------------------------
// tiny DNS wire helpers + local UDP echo upstream
// ---------------------------------------------------------------------------

function buildDnsQuery(name, type = 'A') {
  const typeNum = type === 'AAAA' ? 28 : 1;
  const labels = String(name)
    .replace(/\.$/, '')
    .split('.')
    .filter(Boolean)
    .map((label) => {
      const b = Buffer.from(label, 'utf8');
      return Buffer.concat([Buffer.from([b.length]), b]);
    });
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0x4d50, 0);
  header.writeUInt16BE(0x0100, 2); // RD
  header.writeUInt16BE(1, 4); // QDCOUNT
  const tail = Buffer.alloc(5);
  tail.writeUInt16BE(typeNum, 0);
  tail.writeUInt16BE(1, 2); // IN
  return Buffer.concat([header, ...labels, Buffer.from([0]), tail]);
}

function skipDnsName(buf, offset) {
  let i = offset;
  while (i < buf.length) {
    const len = buf[i];
    if (len === 0) return i + 1;
    if ((len & 0xc0) === 0xc0) return i + 2;
    i += len + 1;
  }
  return i;
}

function parseDnsMessage(buf) {
  const flags = buf.readUInt16BE(2);
  const out = {
    id: buf.readUInt16BE(0),
    rcode: flags & 0x0f,
    flags,
    answers: [],
  };
  let i = skipDnsName(buf, 12) + 4;
  const ancount = buf.readUInt16BE(6);
  for (let n = 0; n < ancount; n++) {
    i = skipDnsName(buf, i);
    const type = buf.readUInt16BE(i);
    const klass = buf.readUInt16BE(i + 2);
    const ttl = buf.readUInt32BE(i + 4);
    i += 8;
    const rdlen = buf.readUInt16BE(i);
    i += 2;
    const rdata = buf.subarray(i, i + rdlen);
    i += rdlen;
    let data;
    if (type === 1 && rdlen === 4) data = Array.from(rdata).join('.');
    else if (type === 28 && rdlen === 16) {
      const groups = [];
      for (let j = 0; j < 16; j += 2) groups.push(rdata.readUInt16BE(j).toString(16));
      data = groups.join(':');
    } else data = rdata.toString('hex');
    out.answers.push({ type, klass, ttl, data });
  }
  return out;
}

/** Send one UDP DNS query to 127.0.0.1:port and parse the reply. */
function queryDns(port, name, type = 'A', timeoutMs = 1500) {
  return new Promise((resolve, reject) => {
    const sock = dgram.createSocket('udp4');
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        sock.close();
      } catch {
        /* ignore */
      }
      fn(value);
    };
    const timer = setTimeout(() => finish(reject, new Error(`DNS query ${name}/${type} timed out`)), timeoutMs);
    sock.once('error', (err) => finish(reject, err));
    sock.once('message', (msg) => {
      try {
        finish(resolve, parseDnsMessage(msg));
      } catch (err) {
        finish(reject, err);
      }
    });
    sock.send(buildDnsQuery(name, type), port, '127.0.0.1', (err) => {
      if (err) finish(reject, err);
    });
  });
}

async function waitForDns(port, name, type, predicate, timeoutMs = 9000) {
  return waitFor(
    async () => {
      const res = await queryDns(port, name, type, 1200);
      if (res && (predicate ? predicate(res) : true)) return res;
      return null;
    },
    { timeoutMs, intervalMs: 120 },
  );
}

/** Minimal authoritative-ish UDP echo server: A => configured IP, other types => empty. */
async function startEchoDns(ip) {
  const sock = dgram.createSocket('udp4');
  const queries = [];
  sock.on('message', (msg, rinfo) => {
    let qend = 12;
    try {
      qend = skipDnsName(msg, 12) + 4;
      const qtype = msg.readUInt16BE(qend - 4);
      const qnameParts = [];
      let q = 12;
      while (msg[q] !== 0) {
        qnameParts.push(msg.subarray(q + 1, q + 1 + msg[q]).toString('utf8'));
        q += msg[q] + 1;
      }
      const qname = qnameParts.join('.');
      queries.push({ name: qname, type: qtype, at: Date.now() });
      const header = Buffer.from(msg.subarray(0, qend));
      header.writeUInt16BE(0x8180, 2); // QR|RD|RA|NOERROR
      header.writeUInt16BE(qtype === 1 ? 1 : 0, 6);
      header.writeUInt16BE(0, 8);
      header.writeUInt16BE(0, 10);
      let reply = header;
      if (qtype === 1) {
        const answer = Buffer.alloc(16);
        answer.writeUInt16BE(0xc00c, 0);
        answer.writeUInt16BE(1, 2); // A
        answer.writeUInt16BE(1, 4); // IN
        answer.writeUInt32BE(30, 6); // TTL 30
        answer.writeUInt16BE(4, 10);
        // `localhost` resolves to loopback so a hostname DNS server can be tested live.
        const answerIp = qname === 'localhost' ? '127.0.0.1' : ip;
        answerIp.split('.').forEach((octet, idx) => answer.writeUInt8(Number(octet), 12 + idx));
        reply = Buffer.concat([header, answer]);
      }
      sock.send(reply, rinfo.port, rinfo.address);
    } catch {
      /* malformed probe: ignore */
    }
  });
  await new Promise((resolve, reject) => {
    sock.once('error', reject);
    sock.bind(0, '127.0.0.1', resolve);
  });
  return {
    ip,
    port: sock.address().port,
    queries,
    close: () => new Promise((resolve) => sock.close(resolve)),
  };
}

// ---------------------------------------------------------------------------
// sing-box live tests
// ---------------------------------------------------------------------------

test('sing-box: listener + proxy/direct DNS routing + DNS API work live (local echo upstreams)', { skip: !canRun && 'cores or rulesets not available' }, async (t) => {
  const dir = makeTempDir('pbox-dns-live-sb-');
  const [mixedPort, controllerPort, dnsListenPort] = [
    await getFreePort(),
    await getFreePort(),
    await getFreePort(),
  ];
  const proxyEcho = await startEchoDns(PROXY_ECHO_IP);
  const directEcho = await startEchoDns(DIRECT_ECHO_IP);
  const secret = 'dns-live-singbox-secret';
  t.after(async () => {
    await proxyEcho.close();
    await directEcho.close();
    rmrf(dir);
  });

  const cfg = buildSingboxConfig({
    nodes: [],
    groups: [],
    customRules: [],
    settings: { ...DEFAULT_SETTINGS, mixedPort, logLevel: 'warn' },
    secret,
    controllerPort,
    rulesetDir: RULESET_DIR,
    dataDir: dir,
    mode: 'rule',
    tun: false,
    dns: {
      enabled: true,
      final: 'proxy',
      proxyProtocol: 'udp',
      // hostname proxy DNS server: sing-box needs domain_resolver => dns-direct (IP)
      proxyServer: 'localhost',
      proxyPort: proxyEcho.port,
      proxyServer2: '',
      proxyServer3: '',
      directProtocol: 'udp',
      directServer: '127.0.0.1',
      directPort: directEcho.port,
      directServer2: '',
      directServer3: '',
      enableDNSHijack: true,
      enableDNSListen: true,
      dnsListenAddress: '127.0.0.1',
      dnsListenPort,
      disableCache: true,
    },
  });
  assert.equal(cfg.dns.servers.find((s) => s.tag === 'dns-proxy').server_port, proxyEcho.port);
  assert.equal(cfg.dns.servers.find((s) => s.tag === 'dns-proxy').domain_resolver, 'dns-direct');
  assert.equal(cfg.dns.servers.find((s) => s.tag === 'dns-direct').server_port, directEcho.port);
  const configPath = path.join(dir, 'singbox.json');
  fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2));
  const proc = startCore({ configPath, dataDir: dir, outputDir: dir });
  t.after(() => proc.stop());
  await waitForCoreApi(controllerPort, secret, { timeoutMs: 12000 });

  // Non-CN domain => proxy upstream (detour: proxy => selector => direct => local echo).
  const viaProxy = await waitForDns(dnsListenPort, 'example.org', 'A', (r) =>
    r.answers.some((a) => a.type === 1 && a.data === PROXY_ECHO_IP),
  );
  assert.deepEqual(viaProxy.answers.filter((a) => a.type === 1).map((a) => a.data), [PROXY_ECHO_IP]);

  // CN domain (geosite-cn rule) => direct upstream.
  const viaCn = await waitForDns(dnsListenPort, 'www.baidu.com', 'A', (r) =>
    r.answers.some((a) => a.type === 1 && a.data === DIRECT_ECHO_IP),
  );
  assert.equal(viaCn.answers.find((a) => a.type === 1).data, DIRECT_ECHO_IP);

  // Private suffix (.lan) => direct upstream (no geosite-private needed).
  const viaLan = await queryDns(dnsListenPort, 'printer.lan', 'A');
  assert.equal(viaLan.answers.find((a) => a.type === 1).data, DIRECT_ECHO_IP);

  // Clash API /dns/query goes through the same DNS module.
  const apiRes = await coreApi(controllerPort, secret, '/dns/query?name=example.org&type=A');
  assert.equal(apiRes.status, 200);
  const apiJson = JSON.parse(apiRes.text);
  assert.ok(
    Array.isArray(apiJson.Answer) && apiJson.Answer.some((a) => a.data === PROXY_ECHO_IP),
    `unexpected /dns/query response: ${apiRes.text.slice(0, 400)}`,
  );
  assert.ok(proxyEcho.queries.length >= 1, 'proxy upstream must actually be queried');
  assert.ok(directEcho.queries.length >= 1, 'direct upstream must actually be queried');
});

test('sing-box: fake-ip answers non-CN with fake A, CN bypasses it, AAAA rejected with IPv6 off', { skip: !canRun && 'cores or rulesets not available' }, async (t) => {
  const dir = makeTempDir('pbox-dns-live-sb-fake-');
  const [mixedPort, controllerPort, dnsListenPort] = [
    await getFreePort(),
    await getFreePort(),
    await getFreePort(),
  ];
  const proxyEcho = await startEchoDns(PROXY_ECHO_IP);
  const directEcho = await startEchoDns(DIRECT_ECHO_IP);
  const secret = 'dns-live-singbox-fake-secret';
  t.after(async () => {
    await proxyEcho.close();
    await directEcho.close();
    rmrf(dir);
  });

  const cfg = buildSingboxConfig({
    nodes: [],
    groups: [],
    customRules: [],
    settings: { ...DEFAULT_SETTINGS, mixedPort, logLevel: 'warn' },
    secret,
    controllerPort,
    rulesetDir: RULESET_DIR,
    dataDir: dir,
    mode: 'rule',
    tun: false,
    dns: {
      enabled: true,
      enableFakeIP: true,
      enableIPv6: false,
      enableDNSHijack: false, // listener must still hijack its own inbound
      enableDNSListen: true,
      dnsListenAddress: '127.0.0.1',
      dnsListenPort,
      proxyProtocol: 'udp',
      proxyServer: '127.0.0.1',
      proxyPort: proxyEcho.port,
      proxyServer2: '',
      proxyServer3: '',
      directProtocol: 'udp',
      directServer: '127.0.0.1',
      directPort: directEcho.port,
      directServer2: '',
      directServer3: '',
      disableCache: true,
    },
  });
  const fakeServer = cfg.dns.servers.find((s) => s.tag === 'dns-fakeip');
  assert.ok(fakeServer, 'fakeip server emitted');
  assert.equal(cfg.dns.strategy, 'ipv4_only');
  const configPath = path.join(dir, 'singbox.json');
  fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2));
  const proc = startCore({ configPath, dataDir: dir, outputDir: dir });
  t.after(() => proc.stop());
  await waitForCoreApi(controllerPort, secret, { timeoutMs: 12000 });

  const fake = await waitForDns(dnsListenPort, 'example.org', 'A', (r) =>
    r.answers.some((a) => a.type === 1 && FAKE4.test(a.data)),
  );
  assert.ok(fake.answers.some((a) => a.type === 1 && FAKE4.test(a.data)), JSON.stringify(fake));

  // CN direct rule runs before the fakeip rule -> real answer from the direct echo upstream.
  const cn = await waitForDns(dnsListenPort, 'www.baidu.com', 'A', (r) =>
    r.answers.some((a) => a.type === 1 && a.data === DIRECT_ECHO_IP),
  );
  assert.equal(cn.answers.find((a) => a.type === 1).data, DIRECT_ECHO_IP);

  // ipv4_only rejects AAAA.
  const aaaa = await waitForDns(dnsListenPort, 'example.org', 'AAAA', (r) => r.rcode === 0 && r.answers.length === 0);
  assert.equal(aaaa.answers.length, 0);
  // The fakeip answer must be local: no proxy upstream query for example.org.
  assert.equal(proxyEcho.queries.some((q) => q.name === 'example.org'), false);
});
// ---------------------------------------------------------------------------
// dns.enabled=false still boots
// ---------------------------------------------------------------------------

test('sing-box: dns.enabled=false boots with no custom DNS block or listener', { skip: !canRun && 'cores or rulesets not available' }, async (t) => {
  const dir = makeTempDir('pbox-dns-live-off-');
  const [mixedPort, controllerPort] = [await getFreePort(), await getFreePort()];
  const secret = 'dns-live-off-singbox';
  const cfg = buildSingboxConfig({
    nodes: [],
    groups: [],
    customRules: [],
    settings: { ...DEFAULT_SETTINGS, mixedPort },
    secret,
    controllerPort,
    rulesetDir: RULESET_DIR,
    dataDir: dir,
    mode: 'rule',
    tun: false,
    dns: { enabled: false, enableDNSListen: true, enableFakeIP: true },
  });
  assert.equal(cfg.dns, undefined, 'no dns block when disabled');
  assert.equal(Boolean(cfg.inbounds?.some((i) => i.tag === 'dns-in')), false);
  const configPath = path.join(dir, 'singbox.json');
  fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2));
  const proc = startCore({ configPath, dataDir: dir, outputDir: dir });
  try {
    const version = await waitForCoreApi(controllerPort, secret, { timeoutMs: 12000 });
    assert.ok(version.length > 0, 'sing-box booted without DNS');
  } finally {
    await proc.stop();
    rmrf(dir);
  }
});

test('direct mode DNS always stays on direct servers and fails over within the direct family', {skip:!canRun},async t=>{
 const dir=makeTempDir('pb-dns-fallback-')
 const mixedPort=await getFreePort(),controllerPort=await getFreePort(),dnsListenPort=await getFreePort()
 const echo=await startEchoDns(DIRECT_ECHO_IP),secret='local-fixture'
 const primary=dgram.createSocket('udp4')
 let failed=0,rc=2
 primary.on('message',(message,info)=>{
  failed++
  if(rc<0)return
  const data=Buffer.from(message);data.writeUInt16BE(0x8180|rc,2)
  primary.send(data,info.port,info.address)
 })
 await new Promise(resolve=>primary.bind(0,'127.0.0.1',resolve))
 t.after(async()=>{primary.close();await echo.close();rmrf(dir)})
 const node={id:'a',name:'A',type:'socks',config:{type:'socks',server:'127.0.0.1',server_port:9}}
 const args={nodes:[node],mode:'direct',secret,controllerPort,rulesetDir:RULESET_DIR,dataDir:dir,groups:[],
 settings:{mixedPort},dns:{enabled:true,enableDNSListen:true,dnsListenPort,enableDNSHijack:false,disableCache:true,
  proxyProtocol:'udp',proxyServer:'127.0.0.1',proxyPort:9,proxyServer2:'',directProtocol:'udp',directServer:'127.0.0.1',directPort:primary.address().port,directServer2:'127.0.0.2',directServer3:'127.0.0.3'}}
 const cfg=buildSingboxConfig(args)
 assert.equal(cfg.dns.final,'dns-direct')
 assert(!cfg.dns.servers.some(s=>s.detour==='proxy'))
 assert(!cfg.route.rules.some(r=>r.port===dnsListenPort))
 assert.throws(()=>buildSingboxConfig({...args,dns:{...args.dns,dnsListenPort:mixedPort}}),/端口冲突/)
 // The old proxyInDirect/final exception is ignored: direct mode always uses direct DNS.
 const explicit={...args,dns:{...args.dns,proxyInDirect:true,final:'proxy'}}
 const explicitCfg=buildSingboxConfig(explicit)
 assert.equal(explicitCfg.dns.final,'dns-direct')
 assert(!explicitCfg.dns.servers.some(s=>s.detour==='proxy'))
 assert.doesNotThrow(()=>buildSingboxConfig({...explicit,nodes:[]}))
 const middle=dgram.createSocket('udp4')
 let second=0
 middle.on('message',(message,info)=>{second++;const b=Buffer.from(message);b.writeUInt16BE(0x8185,2);middle.send(b,info.port,info.address)})
 await new Promise(resolve=>middle.bind(0,'127.0.0.1',resolve))
 t.after(()=>middle.close())
 const mid=cfg.dns.servers.find(s=>s.tag==='dns-direct-2')
 mid.server='127.0.0.1';mid.server_port=middle.address().port
 const backup=cfg.dns.servers.find(s=>s.tag==='dns-direct-3')
 backup.server='127.0.0.1';backup.server_port=echo.port
 const configPath=path.join(dir,'config.json');fs.writeFileSync(configPath,JSON.stringify(cfg))
 const proc=startCore({configPath,dataDir:dir,outputDir:dir})
 t.after(()=>proc.stop())
 await waitForCoreApi(controllerPort,secret,{timeoutMs:12000})
 const reply=await queryDns(dnsListenPort,'printer.lan','A',10000)
 console.log('same family SERVFAIL primary',failed,'backup',echo.queries.length,'rcode',reply.rcode)
 assert(failed===1&&second===1&&echo.queries.length===1&&reply.answers.some(a=>a.data===DIRECT_ECHO_IP))
 for(rc of [0,3]){
   const res=await queryDns(dnsListenPort,'empty'+rc+'.lan','A',4000)
   assert.equal(res.rcode,rc);assert.equal(second,1)
 }
 rc=-1
 const timed=await queryDns(dnsListenPort,'timeout.lan','A',8500)
 console.log('timeout fallback',timed.rcode,second,echo.queries.length)
 assert(timed.answers.some(a=>a.data===DIRECT_ECHO_IP));assert.equal(second,2)

})
