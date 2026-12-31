'use strict';

/**
 * PBox Desktop — standalone local proxy engine.
 *
 * There is no PBox web backend here. This module owns:
 *   - the desktop app's local state (nodes, subscriptions, routing, settings)
 *   - the bundled PBox-modified sing-box core process (web-end fork, sing-box only)
 *   - a tiny loopback-only HTTP control API consumed by the renderer
 *   - live traffic accounting + local daily history, core logs
 *   - OS system-proxy management (macOS `networksetup`, Windows registry)
 *
 * It is intentionally self-contained so the desktop app never depends on
 * `pbox-server`, the legacy web console, SQLite, or any admin modules.
 */

const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const net = require('node:net');
const https = require('node:https');
const tls = require('node:tls');
const os = require('node:os');
const crypto = require('node:crypto');
const tunAuth=require('./tun-authorization.cjs');
const {countryForIp, createCountryResolver} = require('./node-country.cjs');
const { spawn, execFile } = require('node:child_process');
const { setTimeout: probeSleep } = require('node:timers/promises');

const subscriptionInput = require('./subscription-input.cjs');
const { shareNode } = require('./config/node-share.cjs');
const { isDeepStrictEqual } = require('node:util');
const { parseShareLink, normalizeShareText, normalizeNode, nodeDedupeKey } = require('./config/nodes.cjs');
const {
  DEFAULT_SETTINGS,
  ROUTE_PRESETS,
  PRESET_IDS,
  GROUP_CATEGORIES,
  GROUP_RULE_TYPES,
  LOAD_BALANCE_STRATEGIES,
  GROUP_RULE_LIMIT,
  GROUP_OUTBOUND_LIMIT,
  GROUP_SRS_LIMIT,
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
} = require('./config/presets.cjs');
const { buildSingboxConfig } = require('./config/generate.cjs');
const { NetworkTools } = require('./network-tools.cjs');
const { SiteCatalog } = require('./site-catalog.cjs');
const probe = require('./node-probe.cjs');
const { SpeedTestService } = require('./speedtest.cjs');
const { RulesetService } = require('./rulesets.cjs');

const APP_NAME = 'P-BOX';
const CORE_LABEL = 'P-BOX 魔改 sing-box';
const CORE_LABELS = { singbox: CORE_LABEL };
const CORE_VARIANT = Object.freeze({
  variant: 'pbox',
  modified: true,
  displayName: CORE_LABEL,
  source: 'P-BOX Web 端魔改核心（star8618/singboxs）',
});
const MODES = ['rule', 'global', 'direct'];
const CUSTOM_RULE_TYPES = ['domain', 'domain_suffix', 'domain_keyword', 'domain_regex', 'process_name', 'process_path', 'ip_cidr'];
const SPEED_TEST_URL = 'https://speed.cloudflare.com/__down?bytes=10000000';
const SPEED_TEST_TIMEOUT_MS = 20_000;
const SPEED_TEST_MAX_BYTES = 64 * 1024 * 1024;
const SPEED_TEST_MAX_REDIRECTS = 3;

/**
 * Minimal HTTP(S) download through the local mixed proxy, used by download
 * speed tests. HTTP targets use absolute-form requests to the proxy; HTTPS
 * targets open a CONNECT tunnel + TLS socket and read the response body.
 * Only byte counts + elapsed time are returned (no payload is stored).
 */
function downloadThroughHttpProxy(proxyPort, targetUrl, options = {}) {
  const timeoutMs = Math.max(3000, Math.min(120_000, Number(options.timeoutMs) || SPEED_TEST_TIMEOUT_MS));
  const maxBytes = Math.max(1024, Math.min(SPEED_TEST_MAX_BYTES, Number(options.maxBytes) || SPEED_TEST_MAX_BYTES));
  const deadline = Date.now() + timeoutMs;
  let settled = false;
  let cleanup = null;
  let timer = null;
  return new Promise((resolve, reject) => {
    const clearCleanup = () => {
      try {
        cleanup?.();
      } catch {
        /* ignore */
      }
    };
    const finishError = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearCleanup();
      cleanup = null;
      reject(err instanceof Error ? err : new Error(String(err)));
    };
    const finishOk = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearCleanup();
      cleanup = null;
      resolve(value);
    };
    timer = setTimeout(() => finishError(new Error(`下载超时（${Math.round(timeoutMs / 1000)} 秒）`)), timeoutMs);
    (async () => {
      let currentUrl = targetUrl;
      for (let redirect = 0; redirect <= SPEED_TEST_MAX_REDIRECTS; redirect += 1) {
        if (settled) return;
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw new Error(`下载超时（${Math.round(timeoutMs / 1000)} 秒）`);
        let u;
        try {
          u = new URL(currentUrl);
        } catch {
          throw new Error('测速地址不是有效的 URL');
        }
        if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('测速地址仅支持 http/https');
        const out = await fetchViaLocalProxy(proxyPort, u, remaining, maxBytes, (fn) => {
          clearCleanup();
          cleanup = fn;
        });
        if (out.redirect) {
          currentUrl = new URL(out.redirect, currentUrl).href;
          continue;
        }
        finishOk({ bytes: out.bytes, durationMs: out.durationMs, statusCode: out.statusCode, url: currentUrl });
        return;
      }
      throw new Error('测速地址重定向次数过多');
    })().catch(finishError);
  });
}

function fetchViaLocalProxy(proxyPort, u, remainingMs, maxBytes, setCleanup) {
  const headers = {
    Host: u.host,
    'User-Agent': 'PBox-Desktop-SpeedTest/1.0',
    Accept: '*/*',
    'Accept-Encoding': 'identity',
    Connection: 'close',
  };
  const port = u.port ? Number(u.port) : u.protocol === 'https:' ? 443 : 80;
  const path = `${u.pathname || '/'}${u.search || ''}`;
  return new Promise((resolve, reject) => {
    let done = false;
    const cleanups = [];
    const destroyAll = () => {
      for (const fn of cleanups.splice(0)) {
        try {
          fn();
        } catch {
          /* ignore */
        }
      }
    };
    setCleanup(destroyAll);
    const ok = (value) => {
      if (done) return;
      done = true;
      clearTimeout(deadlineTimer);
      resolve(value);
    };
    const bad = (err) => {
      if (done) return;
      done = true;
      clearTimeout(deadlineTimer);
      reject(err instanceof Error ? err : new Error(String(err)));
    };
    const deadlineTimer = setTimeout(() => bad(new Error('下载超时')), Math.max(1, remainingMs));
    cleanups.push(() => clearTimeout(deadlineTimer));

    if (u.protocol === 'http:') {
      const req = http.request(
        { host: '127.0.0.1', port: proxyPort, method: 'GET', path: u.href, headers, agent: false },
        (res) => {
          cleanups.push(() => res.destroy());
          const status = res.statusCode || 0;
          if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
            res.resume();
            ok({ redirect: String(res.headers.location), statusCode: status });
            return;
          }
          if (status < 200 || status >= 300) {
            res.resume();
            bad(new Error(`测速地址返回 HTTP ${status}`));
            return;
          }
          let bytes = 0;
          let firstAt = 0;
          res.on('data', (chunk) => {
            if (done) return;
            if (!firstAt) firstAt = Date.now();
            bytes += chunk.length;
            if (bytes > maxBytes) {
              bad(new Error('下载数据超过上限'));
            }
          });
          res.on('end', () =>
            ok({
              bytes,
              durationMs: Math.max(1, Date.now() - (firstAt || Date.now())),
              statusCode: status,
            }),
          );
          res.on('error', (err) => bad(err));
          res.on('aborted', () => {
            if (!done) bad(new Error('下载连接被中断'));
          });
        },
      );
      cleanups.push(() => req.destroy());
      req.on('error', (err) => bad(err));
      req.end();
      return;
    }

    const connectReq = http.request({
      host: '127.0.0.1',
      port: proxyPort,
      method: 'CONNECT',
      path: `${u.hostname}:${port}`,
      headers: { Host: `${u.hostname}:${port}`, 'Proxy-Connection': 'Keep-Alive' },
      agent: false,
    });
    cleanups.push(() => connectReq.destroy());
    connectReq.on('error', (err) => bad(err));
    connectReq.on('response', (res) => {
      res.resume();
      bad(new Error(`代理 CONNECT 返回 HTTP ${res.statusCode}`));
    });
    connectReq.on('connect', (res, socket, head) => {
      cleanups.push(() => socket.destroy());
      if (res.statusCode !== 200) {
        socket.destroy();
        bad(new Error(`代理 CONNECT 返回 HTTP ${res.statusCode}`));
        return;
      }
      if (head && head.length) {
        socket.destroy();
        bad(new Error('代理 CONNECT 返回了意外的提前数据'));
        return;
      }
      const tlsSocket = tls.connect({
        socket,
        servername: u.hostname,
        ALPNProtocols: ['http/1.1'],
        rejectUnauthorized: true,
      });
      cleanups.push(() => tlsSocket.destroy());
      let headerBuf = Buffer.alloc(0);
      let headersDone = false;
      let statusCode = 0;
      let respHeaders = {};
      let bytes = 0;
      let firstAt = 0;

      const processBody = (chunk) => {
        if (done || !chunk || !chunk.length) return;
        if (!firstAt) firstAt = Date.now();
        bytes += chunk.length;
        if (bytes > maxBytes) {
          bad(new Error('下载数据超过上限'));
          return;
        }
        const declared = Number(respHeaders['content-length']);
        if (Number.isFinite(declared) && declared >= 0 && bytes >= declared) {
          ok({ bytes, durationMs: Math.max(1, Date.now() - (firstAt || Date.now())), statusCode });
        }
      };

      tlsSocket.on('error', (err) => bad(err));
      tlsSocket.on('secureConnect', () => {
        tlsSocket.write(
          `GET ${path} HTTP/1.1\r\nHost: ${u.host}\r\nUser-Agent: PBox-Desktop-SpeedTest/1.0\r\nAccept: */*\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n`,
        );
      });
      tlsSocket.on('close', () => {
        if (done) return;
        if (!headersDone) {
          bad(new Error('下载连接提前关闭'));
          return;
        }
        if (statusCode >= 200 && statusCode < 300) {
          ok({ bytes, durationMs: Math.max(1, Date.now() - (firstAt || Date.now())), statusCode });
        } else {
          bad(new Error(`测速地址返回 HTTP ${statusCode}`));
        }
      });
      tlsSocket.on('data', (chunk) => {
        if (done) return;
        if (!headersDone) {
          headerBuf = Buffer.concat([headerBuf, chunk]);
          const idx = headerBuf.indexOf('\r\n\r\n');
          if (idx < 0) {
            if (headerBuf.length > 128 * 1024) bad(new Error('测速响应头过大'));
            return;
          }
          const headText = headerBuf.subarray(0, idx).toString('latin1');
          const rest = headerBuf.subarray(idx + 4);
          headerBuf = Buffer.alloc(0);
          const lines = headText.split(/\r\n/);
          const m = /^HTTP\/\d(?:\.\d)?\s+(\d{3})/.exec(lines.shift() || '');
          if (!m) {
            bad(new Error('测速响应格式无效'));
            return;
          }
          statusCode = Number(m[1]);
          for (const line of lines) {
            const ci = line.indexOf(':');
            if (ci > 0) respHeaders[line.slice(0, ci).trim().toLowerCase()] = line.slice(ci + 1).trim();
          }
          headersDone = true;
          if ([301, 302, 303, 307, 308].includes(statusCode) && respHeaders.location) {
            ok({ redirect: respHeaders.location, statusCode });
            return;
          }
          if (statusCode < 200 || statusCode >= 300) {
            bad(new Error(`测速地址返回 HTTP ${statusCode}`));
            return;
          }
          if (rest.length) processBody(rest);
          return;
        }
        processBody(chunk);
      });
    });
    connectReq.end();
  });
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

function nowIso() {
  return new Date().toISOString();
}

function localDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function dateKeyOffset(offsetDays, base = new Date()) {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  d.setDate(d.getDate() + offsetDays);
  return localDateKey(d);
}

function stripAnsi(value) {
  return String(value == null ? '' : value).replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '');
}

function extractVersion(value) {
  if (!value) return '';
  const m = String(value).match(/(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)/);
  return m ? m[1] : '';
}

function parseRangeDays(range) {
  const m = String(range || '7d').match(/^(\d{1,3})d$/);
  const n = m ? Number(m[1]) : 7;
  if (n === 30 || n === 90 || n === 365) return n;
  return 7;
}

function normalizePort(value, fallback = 7890) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 65535) return fallback;
  return n;
}

function requestJson(port, requestPath, options = {}) {
  const { method = 'GET', body, headers = {}, timeout = 8000 } = options;
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: requestPath,
        signal: options.signal,
        method,
        headers: {
          Accept: 'application/json',
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.once('aborted', () => reject(new Error('核心响应中断')));
        res.once('error', reject);
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let data = null;
          if (text) {
            try {
              data = JSON.parse(text);
            } catch {
              data = text;
            }
          }
          resolve({ status: res.statusCode || 0, data, text });
        });
      },
    );
    req.setTimeout(timeout, () => req.destroy(new Error('请求超时')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function runCommand(file, args, timeout = 15_000, signal) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout, signal, maxBuffer: 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        exited: !err || (Number.isInteger(err.code) && !err.killed),
        code: err && typeof err.code === 'number' ? err.code : err ? 1 : 0,
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
        error: err ? err.message : '',
      });
    });
  });
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

const {Lease,adapter}=require('./system-proxy.cjs')
const egress = require('./config/egress.cjs');
const mieruFront = require('./config/mieru-front.cjs');

function defaultState() {
  return {
    version: 1,
    settings: { ...DEFAULT_SETTINGS },
    nodes: [],
    subscriptions: [],
    routeGroups: [],
    customRules: [],
    systemProxy: { enabled: false, host: '127.0.0.1', port: 7890 },
    dns: undefined,
  };
}

const LOG_LEVELS = ['debug', 'info', 'warn', 'error'];
const TUN_STACKS = ['gvisor', 'system', 'mixed'];

// Only fixed messages cross IPC. Parser exceptions may contain raw input.
function importIssue(error) {
  const msg=String(error?.message||error);
  if (/gRPC authority|multi mode/i.test(msg)) return '当前核心不支持 gRPC authority 或 multi 模式';
  if (/XHTTP/i.test(msg)) return 'XHTTP 参数无效或当前核心不支持';
  if (/KCP|mkcp|kcp/i.test(msg)) return '当前核心不支持 KCP 传输';
  if (/ECH/i.test(msg)) return 'ECH 配置无效或当前核心不支持此组合';
  if (/pcs|vcn|pinSHA256|pinnedPeer|verifyPeer/i.test(msg)) return '当前核心无法等价验证指定的证书限制，已拒绝该节点';
  if (/fm|raw header|HTTP header/i.test(msg)) return '当前核心不支持该流量伪装或请求头';
  if (/WireGuard/i.test(msg)) return 'WireGuard 需要独立端点配置，暂不支持通过节点导入';
  if (/Naive/i.test(msg)) return '此版本不含 Naive 所需的 Cronet 组件';
  if (/pqv/i.test(msg)) return 'REALITY 验证密钥无效或冲突';
  if (/transport/i.test(msg)) return '此版本不支持该传输方式';
  if (/Clash YAML/i.test(msg)) return 'Clash YAML 内容无效';
  if (/HTML subscription/i.test(msg)) return '收到网页而非节点内容，请检查订阅地址';
  if (/Clash plugin/i.test(msg)) return '插件或插件参数不受支持，已跳过节点';
  if (/insecure Clash TLS/i.test(msg)) return '不接受要求跳过证书校验的 Clash 节点';
  if (/Incomplete response/i.test(msg)) return '补充请求失败，已保留原有节点';
  if (/Clash protocol|JSON protocol/i.test(msg)) return '此版本不支持该节点协议';
  if (/Clash proxy|JSON outbound/i.test(msg)) return '节点配置无效，已跳过';
  if (/file-backed/i.test(msg)) return '订阅不能引用本机文件';
  if (/Snell version/i.test(msg)) return '不支持该 Snell 版本';
  if (/JSON option/i.test(msg)) return '含不支持的节点选项，已跳过';
  if (/SSH host_key/i.test(msg)) return 'SSH 节点需提供 host_key 以验证服务器';
  if (/Encrypted QuantumVeil/i.test(msg)) return '无法导入需要解密的 QuantumVeil 链接';
  if (/^Core rejected [a-z0-9]+$/i.test(msg)) return msg.split(' ').pop().toUpperCase()+' 节点未通过核心校验';
  if (msg==='Core unavailable') return '本地核心无法执行配置校验';
  if (msg==='Validation limit') return '无效节点过多，已停止校验';
  if (msg==='Body too large') return '订阅内容过大（超过 10MB）';
  return '节点链接无效或协议不受支持';
}

// A local subscription edit must keep matching the provider's original
// record, not an unrelated peer at the newly edited endpoint.
function providerKeys(node) {
  const endpoint = [node.type, node.server.toLowerCase(), node.serverPort];
  const name = node.displayName || node.name;
  const credential = [...endpoint, node.config.uuid, node.config.username, node.config.password, node.config.method];
  const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
  return {
    identity: hash(nodeDedupeKey(node)),
    reality: hash(node.config.tls?.reality || null),
    namedCredential: hash([credential, name]),
    credential: hash(credential),
    namedEndpoint: hash([endpoint, name]),
  };
}

function nodeRevision(node) {
  return crypto.createHash('sha256').update(JSON.stringify([node.name, node.displayName, node.config])).digest('hex');
}

const { validHours, schedule, restoreSchedule, SubscriptionScheduler } = require('./subscription-schedule.cjs');

class StandaloneEngine {
  constructor(opts = {}) {
    this.countries = createCountryResolver();
    this.appRoot = opts.appRoot || process.cwd();
    this.resourcesDir = opts.resourcesDir || path.join(this.appRoot, 'resources');
    this.userDataDir = opts.userDataDir;
    this.version = opts.version || '0.0.2';
    this.isDev = !!opts.isDev;
    this.logDir = opts.logDir || path.join(this.userDataDir, 'logs');

    this.coresDir = path.join(this.resourcesDir, 'cores', `${process.platform}-${process.arch}`);
    // Bundled rule sets are read-only templates; the updater copies them into
    // the writable data dir and all generated configs reference that runtime dir.
    this.bundledRulesDir = path.join(this.resourcesDir, 'rulesets', 'singbox');
    this.seedFile = path.join(this.resourcesDir, 'seed', 'state.json');
    this.brandDir = path.join(this.resourcesDir, 'brand');

    this.dataDir = path.join(this.userDataDir, 'desktop-data');
    this.rulesetRoot = path.join(this.dataDir, 'rulesets');
    this.singboxRulesDir = path.join(this.rulesetRoot, 'singbox');
    this.rulesetStateFile = path.join(this.dataDir, 'rulesets.json');
    this.stateFile = path.join(this.dataDir, 'state.json');
    this.trafficFile = path.join(this.dataDir, 'traffic.json');
    this.configDir = path.join(this.dataDir, 'configs');
    this.logFile = path.join(this.logDir, 'core.log');

    this.token = crypto.randomBytes(24).toString('hex');
    this.apiPort = 0;
    this.apiServer = null;

    this.logs = [];
    this.logSeq = 0;
    this.state = defaultState();

    this.child = null;
    this.running = false;
    this.stopping = false;
    this._starting = false;
    this._stopping = false;
    this._spawnError = null;
    this._lastCoreError = '';
    this.coreApiPort = 0;
    this.coreSecret = '';
    this.coreVersion = '';
    this.configPath = '';
    this.startTimeMs = 0;
    this.versionCache = {};
    this._probeAbort = new AbortController();
    this._probeBatch = null;
    this._cancelledTests = new Set();
    this._probePorts = new Set();
    // 站点连通目录（自定义分组/站点/logo）：持久化到 desktop-data/tool-sites.json，
    // 与 NetworkTools 共享同一实例，CRUD 后 getMeta/siteCheck 立即生效。
    this.siteCatalogFile = path.join(this.dataDir, 'tool-sites.json');
    this.siteCatalog = new SiteCatalog({
      file: this.siteCatalogFile,
      log: (message) => this._engineLog(message),
    });
    this.networkTools = new NetworkTools({ siteCatalog: this.siteCatalog });
    this.speedTests = new SpeedTestService({
      proxyPort: () => (this.running ? this.settings.mixedPort : 0),
      historyFile: path.join(this.dataDir, 'speedtest-history.json'),
      log: (message) => this._engineLog(message),
    });
    this.rulesets = new RulesetService({
      bundledDir: this.bundledRulesDir,
      runtimeDir: this.singboxRulesDir,
      stateFile: this.rulesetStateFile,
      coreBin: () => this.coreBin(),
      log: (message) => this._engineLog(message),
      onUpdated: async (info) => {
        const failed = Array.isArray(info && info.failed) ? info.failed.length : 0;
        this._engineLog(
          `规则集更新完成：成功 ${info?.success ?? 0}，失败 ${failed}${info?.kind === 'one' && info?.tag ? `（${info.tag}）` : ''}`,
        );
        if (this.running) {
          try {
            await this._mutateState(() => {});
          } catch (err) {
            this._engineLog(`规则集更新后重载核心失败：${err.message || err}`);
          }
        }
      },
    });
    this.lastTotals = null;
    this.liveUp = 0;
    this.liveDown = 0;
    this.trafficRecords = {};
    this._trafficConnSnapshots = new Map();
    this._trafficTimer = null;
    this._trafficBusy = false;
    this._trafficDirty = false;
    this._trafficSaveTimer = null;
    this._rulesetCatchupTimer = null;
    this._shuttingDown = false;
    this.health = new (require('./health.cjs').Health)(this);
    this._tunAllowed = tunAuth.hasAgent();
    this._tunReason = '当前环境无临时 TUN 权限，请使用普通用户启动完整客户端。';
    this._lease = ['darwin','win32'].includes(process.platform) ? new Lease(this.dataDir,adapter(process.platform,runCommand,this.dataDir)) : null;
    this._opChain = Promise.resolve();
    this.subscriptionScheduler = new SubscriptionScheduler(this);
    this._deferredSubscriptions = new Set();

    this._routes = [];

    // Settings write path — updated by init() so errors are not lost.
    this._logReady = false;
    try {
      fs.mkdirSync(this.logDir, { recursive: true });
      this._rotateLogIfNeeded();
    } catch {
      /* ignore */
    }
    this._buildRoutes();
  }

  get settings() {
    return this.state.settings;
  }

  _dnsHelper() {
    // generate.cjs already imports this module. Keep a single source of defaults.
    return require('./config/dns.cjs');
  }

  // ───────────────────────────── paths / logging ─────────────────────────────

  bundledCoreBin() {
    return path.join(this.coresDir, process.platform === 'win32' ? 'sing-box.exe' : 'sing-box');
  }

  coreBin() {
    // Only the bundled PBox-modified sing-box is supported. Never resolve a
    // user-downloaded/upstream binary here: the web-end fork carries the PBox
    // extensions the desktop config generator and engine rely on.
    return globalThis.pboxUpdates?.paths.core || this.bundledCoreBin();
  }

  _rotateLogIfNeeded() {
    try {
      const stat = fs.statSync(this.logFile);
      if (stat.size > 4 * 1024 * 1024) {
        try {
          fs.renameSync(this.logFile, `${this.logFile}.1`);
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* no file yet */
    }
  }

  _writeLogFile(line) {
    if (!this._logReady) return;
    try {
      fs.appendFile(this.logFile, `${line}\n`, () => {});
    } catch {
      /* ignore */
    }
  }

  _pushLog(line) {
    const clean = stripAnsi(String(line == null ? '' : line)).replace(/\r/g, '').trimEnd();
    if (!clean) return;
    this.logs.push(clean.slice(0, 4000));
    if (this.logs.length > 1200) this.logs.splice(0, this.logs.length - 1200);
    this._writeLogFile(clean);
  }

  _engineLog(message) {
    const t = new Date();
    const stamp = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}:${String(t.getSeconds()).padStart(2, '0')}`;
    this._pushLog(`[P-BOX ${stamp}] ${message}`);
  }

  _coreLog(line, isErr = false) {
    const clean = stripAnsi(line).trimEnd();
    if (!clean) return;
    this.health.log(clean);
    this._lastCoreError = clean.slice(0, 400);
    if (this._captureStartup) {
      this._startupLogs = this._startupLogs || [];
      this._startupLogs.push(clean);
      if (this._startupLogs.length > 200) this._startupLogs.splice(0, this._startupLogs.length - 200);
    }
    this._pushLog(isErr ? `[stderr] ${clean}` : clean);
  }

  /**
   * Some cores log a non-fatal TUN startup error and keep serving the mixed
   * port instead of exiting. If we only probe `/version`, the UI would wrongly
   * report "TUN enabled" while traffic bypasses TUN. Detect such errors from
   * the current process's captured output so startup fails and rolls back on
   * the PBox-modified sing-box path too.
   */
  _findTunStartupFailure() {
    const failRe = /(?:open utun|create adapter|Start TUN listening error|configure tun interface|start inbound\/tun|TUN[^\n]*(?:start|listen|configure))[^\n]*(?:operation not permitted|permission denied|access (?:is )?denied|not permitted)/i;
    const lines = this._startupLogs || [];
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      if (!failRe.test(lines[i])) continue;
      return lines[i]
        .replace(/^.*?level=(?:error|fatal)\s+msg="?/i, '')
        .replace(/"$/, '')
        .slice(0, 260);
    }
    return '';
  }

  getLogs(limit = 300) {
    const n = Math.max(1, Math.min(1200, Number(limit) || 300));
    return this.logs.slice(-n);
  }

  // ───────────────────────────── state lifecycle ─────────────────────────────

  _normalizeState(raw) {
    const base = defaultState();
    const src = raw && typeof raw === 'object' ? raw : {};
    const settings = { ...base.settings, ...(src.settings && typeof src.settings === 'object' ? src.settings : {}) };
    settings.mixedPort = normalizePort(settings.mixedPort, 7890);
    settings.socksPortEnabled = !!settings.socksPortEnabled;
    settings.socksPort = normalizePort(settings.socksPort, base.settings.socksPort);
    settings.httpPortEnabled = !!settings.httpPortEnabled;
    settings.httpPort = normalizePort(settings.httpPort, base.settings.httpPort);
    settings.allowLan = !!settings.allowLan;
    settings.tun = !!settings.tun;
    settings.autoStart = !!settings.autoStart;
    settings.mode = MODES.includes(settings.mode) ? settings.mode : 'rule';
    // Single-core product: always the bundled PBox-modified sing-box.
    settings.coreType = 'singbox';
    settings.logLevel = LOG_LEVELS.includes(settings.logLevel) ? settings.logLevel : 'info';
    settings.tunStack = TUN_STACKS.includes(settings.tunStack) ? settings.tunStack : 'gvisor';
    settings.testUrl =
      typeof settings.testUrl === 'string' && /^https?:\/\//i.test(settings.testUrl)
        ? settings.testUrl.slice(0, 500)
        : base.settings.testUrl;
    if (settings.testUrlVersion !== 2 && settings.testUrl === 'https://www.gstatic.com/generate_204')
      settings.testUrl = probe.PING_URL;
    settings.testUrlVersion = 2;

    const disabled = new Set((Array.isArray(src.subscriptions) ? src.subscriptions : [])
      .filter(s=>s?.id && s.url && s.enabled === false).map(s=>String(s.id)));
    const nodes = [];
    const seenIds = new Set();
    for (const rawNode of Array.isArray(src.nodes) ? src.nodes : []) {
      if (disabled.has(rawNode?.subscriptionId)) continue;
      let node;
      try {
        node = normalizeNode(rawNode);
        // Old URI imports used :443 even when the only binding was ?port=.
        // Repair only exact unedited copies, never infer credentials from a URL.
        if (node.type==='mieru' && node.serverPort===443 && !node.localOverride &&
            /^mierus?:\/\//i.test(node.shareUrl || '')) {
          try {
            const source = new URL(node.shareUrl);
            if (!source.port && source.searchParams.has('port')) {
              const parsed = parseShareLink(node.shareUrl);
              const old = {...parsed.config,server_port:443};
              if (isDeepStrictEqual(old,node.config))
                node.config.server_port = node.serverPort = parsed.serverPort;
            }
          } catch { /* Malformed or ambiguous saved link: preserve the record. */ }
        }
      } catch {
        node = null;
      }
      if (!node || !node.name || !node.type || !node.server) continue;
      if (!node.id || seenIds.has(node.id)) node.id = `node-${Date.now().toString(36)}-${nodes.length}`;
      // Cloudflare-managed nodes are gone. Keep previously imported records as
      // ordinary manual nodes instead of dropping them on load.
      if (node.source === 'cloudflare') node.source = node.subscriptionId ? 'subscription' : 'manual';
      if (Object.hasOwn(node, 'cloudflare')) delete node.cloudflare;
      // Only restore measurements belonging to this exact stored record.
      if (node.id !== rawNode.id || !probe.validMeasurement(node.measurement)) delete node.measurement;
      seenIds.add(node.id);
      nodes.push(node);
    }
    this._dedupeNodeNames(nodes);

    const subscriptions = (Array.isArray(src.subscriptions) ? src.subscriptions : [])
      .filter((s) => s && s.id && s.url)
      .map((s) => ({
        id: String(s.id),
        name: typeof s.name === 'string' && s.name.trim() ? s.name.trim() : '未命名订阅',
        url: String(s.url),
        ...(s.enabled!==false && typeof s.mieruFrontId==='string' && s.mieruFrontId ? {mieruFrontId:s.mieruFrontId} : {}),
        ...(s.enabled===false && /^[a-f0-9]{64}$/.test(s.frontFingerprint) ? {frontFingerprint:s.frontFingerprint} : {}),
        ...(s.frontNeedsSetup===true && !s.mieruFrontId ? {frontNeedsSetup:true} : {}),
        ...(Array.isArray(s.supplementalAgents) ? {supplementalAgents:subscriptionInput.agents.filter(a=>s.supplementalAgents.includes(a))} : {}),
        ...(subscriptionInput.agents.includes(s.preferredAgent) ? {preferredAgent:s.preferredAgent} : {}),
        enabled: s.enabled !== false,
        createdAt: s.createdAt || nowIso(),
        updatedAt: s.updatedAt || nowIso(),
        lastError: s.lastError || null,
        ...restoreSchedule(s),
      }));

    // Preserve the full routing-group model (custom groups, node bindings,
    // rule sets, per-group rules, advanced proxy options, order, tombstones).
    // Legacy {id, enabled, target, name} overrides continue to work through
    // getRouteGroups()'s on-read migration; entries are normalized there.
    const routeGroupsRaw = Array.isArray(src.routeGroups)
      ? src.routeGroups
      : src.routeGroups && typeof src.routeGroups === 'object'
        ? Object.keys(src.routeGroups).map((id) => {
            const value = src.routeGroups[id];
            return value && typeof value === 'object' ? { id, ...value } : { id };
          })
        : [];
    const routeGroups = routeGroupsRaw
      .filter((g) => g && typeof g === 'object' && typeof g.id === 'string' && g.id.trim())
      .map((g) => ({ ...g, id: g.id.trim() }));

    const customRules = (Array.isArray(src.customRules) ? src.customRules : [])
      .filter(
        (r) =>
          r &&
          r.id &&
          CUSTOM_RULE_TYPES.includes(r.type) &&
          typeof r.value === 'string' &&
          r.value.trim() &&
          typeof r.target === 'string',
      )
      .map((r) => ({
        id: String(r.id),
        type: r.type,
        value: r.value.trim().slice(0, 250),
        target: r.target,
        enabled: r.enabled !== false,
      }));

    const sp = src.systemProxy && typeof src.systemProxy === 'object' ? src.systemProxy : {};
    const systemProxy = {
      enabled: !!sp.enabled,
      host: '127.0.0.1',
      port: normalizePort(sp.port, settings.mixedPort),
    };

    const { DEFAULT_DNS, LEGACY_DNS, DNS_DEFAULTS_VERSION, normalizeDnsConfig } = this._dnsHelper();
    const dnsDefaultsVersion = src.dnsDefaultsVersion ?? DNS_DEFAULTS_VERSION;
    // Older partial custom records retain their former implicit defaults.
    const defaults = src.dns && src.dnsDefaultsVersion === undefined ? LEGACY_DNS : DEFAULT_DNS;
    let dns;
    try {
      dns = { ...src.dns, ...normalizeDnsConfig(src.dns, defaults) };
    } catch {
      dns = { ...defaults };
    }

    this.state = { version: 1, settings, nodes, subscriptions, routeGroups, customRules, systemProxy, dns, dnsDefaultsVersion, egress: src.egress, egressRevision: Number.isSafeInteger(src.egressRevision)?src.egressRevision:0 };

    // Keep selectedNode valid if possible; default to the first enabled node so
    // merely adding a new node does not silently steal the active selection.
    const sel = this.state.settings.selectedNode;
    if (!sel || !nodes.some((n) => n.name === sel && n.enabled !== false)) {
      const next = nodes.find((n) => n.enabled !== false);
      this.state.settings.selectedNode = next ? next.name : '';
    }
  }

  _dedupeNodeNames(nodes = this.state.nodes) {
    const used = new Set();
    for (const node of nodes) {
      if (!node || !node.name) continue;
      let name = String(node.name).trim() || '节点';
      if (used.has(name)) {
        let i = 2;
        while (used.has(`${name} ${i}`)) i += 1;
        node.displayName ||= node.name;
        node.name = `${name} ${i}`;
        name = node.name;
      }
      used.add(name);
    }
  }

  async _loadState() {
    await fsp.mkdir(this.dataDir, { recursive: true });
    await fsp.mkdir(this.configDir, { recursive: true });
    await fsp.mkdir(this.logDir, { recursive: true });

    let raw = null;
    let source = 'existing';
    try {
      raw = JSON.parse(await fsp.readFile(this.stateFile, 'utf8'));
    } catch {
      raw = null;
    }
    if (!raw) {
      try {
        const seed = JSON.parse(await fsp.readFile(this.seedFile, 'utf8'));
        raw = seed;
        source = 'seed';
      } catch {
        raw = defaultState();
        source = 'empty';
      }
    }
    const { DEFAULT_DNS, DNS_DEFAULTS_VERSION, isLegacyDefault } = this._dnsHelper();
    if (raw.dnsDefaultsVersion === undefined && isLegacyDefault(raw.dns)) {
      const migrated = { ...raw, dns: { ...DEFAULT_DNS }, dnsDefaultsVersion: DNS_DEFAULTS_VERSION };
      // Only use the new policy once its atomic write succeeds. Leave unrelated
      // fields untouched, including those not represented in the current UI.
      if (source === 'existing') {
        try {
          await this._saveState(true, migrated);
          raw = migrated;
        } catch {
          this._engineLog('DNS 默认值更新未写入，继续使用旧设置');
        }
      } else raw = migrated;
    }
    const legacyCloudflareNodes = source === 'existing' && Array.isArray(raw.nodes)
      && raw.nodes.some((node) => node && (node.source === 'cloudflare' || Object.hasOwn(node, 'cloudflare')));
    this._normalizeState(raw);
    if (source === 'existing' && Array.isArray(raw.subscriptions) &&
        raw.subscriptions.some(s=>s?.url && s.id && !validHours(s.autoUpdateHours))) {
      const migrated = raw.subscriptions.map(s=>s?.url && s.id ? { ...s, ...restoreSchedule(s) } : s);
      await this._saveState(false, { ...raw, subscriptions: migrated });
    }
    // Save last so an older schedule rewrite can never restore the legacy
    // Cloudflare fields after normalization.
    if (legacyCloudflareNodes) await this._saveState();

    // A stale "system proxy enabled" flag from a crashed previous run: the OS
    // setting may still point at our old port, so keep the flag (the user can
    // toggle it / connecting will re-apply the new port), but never trust the
    // stored port over the configured mixed port when it is off.
    if (!this.state.systemProxy.enabled) this.state.systemProxy.port = this.settings.mixedPort;

    if (source !== 'existing') {
      await this._saveState();
      this._engineLog(
        source === 'seed'
          ? `已初始化本机独立数据（${this.state.nodes.length} 个节点，${this.state.subscriptions.length} 个订阅）`
          : '已初始化空白本机数据',
      );
    } else {
      this._engineLog(
        `已加载本机数据（${this.state.nodes.length} 个节点，${this.state.nodes.filter((n) => n.enabled !== false).length} 个启用，核心 ${CORE_LABELS[this.settings.coreType]}，模式 ${this.settings.mode}）`,
      );
    }
  }

  async _saveState(strict = false, snapshot = this.state) {
    try {
      await fsp.mkdir(this.dataDir, { recursive: true });
      const tmp = `${this.stateFile}.tmp-${process.pid}`;
      await fsp.writeFile(tmp, `${JSON.stringify(snapshot, null, 2)}\n`, { mode: 0o600 });
      await fsp.rename(tmp, this.stateFile);
    } catch (err) {
      this._engineLog(`保存本机数据失败：${err.message || err}`);
      if (strict) throw err;
    }
  }

  async _loadTraffic() {
    try {
      const raw = JSON.parse(await fsp.readFile(this.trafficFile, 'utf8'));
      const records = raw && typeof raw.records === 'object' ? raw.records : {};
      const cutoff = dateKeyOffset(-370);
      const clean = {};
      for (const [date, rec] of Object.entries(records)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < cutoff || !rec || typeof rec !== 'object') continue;
        const hasNodeMap = rec.nodes && typeof rec.nodes === 'object' && !Array.isArray(rec.nodes);
        const nodes = {};
        if (hasNodeMap) {
          for (const [key, item] of Object.entries(rec.nodes)) {
            if (typeof key !== 'string' || key.length > 200 || !item || typeof item !== 'object') continue;
            if (!key.startsWith('node:') && key !== 'builtin:direct') continue;
            const upload = Number.isFinite(Number(item.upload)) ? Math.max(0, Number(item.upload)) : 0;
            const download = Number.isFinite(Number(item.download)) ? Math.max(0, Number(item.download)) : 0;
            if (!upload && !download) continue;
            nodes[key] = {
              upload,
              download,
              ...(typeof item.name === 'string' && item.name ? { name: item.name.slice(0, 160) } : {}),
            };
          }
        }
        clean[date] = {
          upload: Math.max(0, Number(rec.upload) || 0),
          download: Math.max(0, Number(rec.download) || 0),
          nodes,
          ...(!hasNodeMap || rec.legacy === true ? { legacy: true } : {}),
        };
      }
      this.trafficRecords = clean;
    } catch {
      this.trafficRecords = {};
    }
  }

  async _flushTraffic(force = false) {
    if (!force && !this._trafficDirty) return;
    this._trafficDirty = false;
    try {
      await fsp.mkdir(this.dataDir, { recursive: true });
      const tmp = `${this.trafficFile}.tmp-${process.pid}`;
      await fsp.writeFile(tmp, `${JSON.stringify({ version: 2, records: this.trafficRecords }, null, 2)}\n`);
      await fsp.rename(tmp, this.trafficFile);
    } catch {
      /* ignore */
    }
  }

  _scheduleTrafficSave() {
    this._trafficDirty = true;
    if (this._trafficSaveTimer) return;
    this._trafficSaveTimer = setTimeout(() => {
      this._trafficSaveTimer = null;
      void this._flushTraffic();
    }, 12_000);
    if (typeof this._trafficSaveTimer.unref === 'function') this._trafficSaveTimer.unref();
  }

  // ───────────────────────────── public state shape ─────────────────────────────

  _enabledNodes() {
    return this.state.nodes.filter((n) => n.enabled !== false);
  }

  _selectedNodeName() {
    const enabled = this._enabledNodes();
    const wanted = this.settings.selectedNode;
    if (wanted && enabled.some((n) => n.name === wanted)) return wanted;
    return enabled[0] ? enabled[0].name : '';
  }

  _selectedNode() {
    const name = this._selectedNodeName();
    return this.state.nodes.find((n) => n.name === name) || null;
  }

  /** Direct mode routes everything directly and needs no proxy node. */
  _canRunWithoutNodes() {
    return this.settings.mode === 'direct';
  }

  _nodeItems() {
    return this.state.nodes.map((n) => ({
      id: n.id,
      name: n.name,
      type: n.type,
      server: n.server,
      countryCode: countryForIp(n.server) || this.countries.cached(n.server),
      serverPort: n.serverPort,
      enabled: n.enabled !== false,
      ...(n.subscriptionId ? { subscriptionId: n.subscriptionId } : {}),
      ...(n.source ? { source: n.source } : {}),
      isManual: !n.subscriptionId,
      delay: n.measurement?.delay ?? 0,
      lastTest: n.measurement?.at,
      ...(n.measurement?.delay === 0 && Object.hasOwn(probe.failureLabels, n.measurement.failure)
        ? { delayFailure: n.measurement.failure } : {}),
      downloadFailed: n.measurement?.speed?.failed,
      downloadSpeed: n.measurement?.speed?.mbps,
      downloadSpeedAt: n.measurement?.speed?.testedAt,
      downloadBytes: n.measurement?.speed?.bytes,
      downloadDurationMs: n.measurement?.speed?.durationMs,
      ...(n.displayName ? { displayName: n.displayName } : {}),
      ...(n.localOverride ? { localOverride: true } : {}),
    }));
  }

  _publicSettings() {
    return {
      mixedPort: this.settings.mixedPort,
      socksPortEnabled: !!this.settings.socksPortEnabled,
      socksPort: this.settings.socksPort,
      httpPortEnabled: !!this.settings.httpPortEnabled,
      httpPort: this.settings.httpPort,
      allowLan: !!this.settings.allowLan,
      tun: !!this.settings.tun,
      autoStart: !!this.settings.autoStart,
      testUrl: this.settings.testUrl,
      mode: this.settings.mode,
      coreType: this.settings.coreType,
      selectedNode: this._selectedNodeName(),
      logLevel: this.settings.logLevel || 'info',
      tunStack: this.settings.tunStack || 'gvisor',
    };
  }

  _subscriptionViews() {
    return this.state.subscriptions.map(({ frontFingerprint, ...s }) => ({
      ...s,
      nodeCount: this.state.nodes.filter((n) => n.subscriptionId === s.id).length,
    }));
  }

  _pathsPublic() {
    return {
      dataDir: this.dataDir,
      ...(this.configPath ? { configPath: this.configPath } : {}),
      logsDir: this.logDir,
      rulesDir: this.singboxRulesDir,
      coresDir: this.coresDir,
    };
  }

  getStatus() {
    const secs = this.running && this.startTimeMs ? Math.max(0, Math.floor((Date.now() - this.startTimeMs) / 1000)) : 0;
    return {
      running: this.running,
      stopping: this.stopping,
      healthRevision: this.health.revision,
      starting: this._starting,
      transition: this._transition || undefined,
      coreType: this.settings.coreType,
      coreVersion: this.coreVersion || this.versionCache[this.settings.coreType] || '',
      mode: this.settings.mode,
      mixedPort: this.settings.mixedPort,
      socksPortEnabled: !!this.settings.socksPortEnabled,
      socksPort: this.settings.socksPort,
      httpPortEnabled: !!this.settings.httpPortEnabled,
      httpPort: this.settings.httpPort,
      allowLan: !!this.settings.allowLan,
      tunEnabled: this.running && !!this.settings.tun,
      transparentMode: this.settings.tun ? 'tun' : 'off',
      uptime: secs,
      platform: process.platform,
      arch: process.arch,
      devMode: this.isDev,
      supportedModes: this._tunAllowed?['tun', 'off']:['off'],
      tunUnavailableReason:this._tunAllowed?undefined:this._tunReason,
      startTime: this.running && this.startTimeMs ? new Date(this.startTimeMs).toISOString() : undefined,
      configPath: this.configPath || undefined,
      apiAddress: this.running && this.coreApiPort ? `127.0.0.1:${this.coreApiPort}` : undefined,
      selectedNode: this._selectedNodeName() || undefined,
      egress: this._egressSummary(),
    };
  }

  async _coreVersionFor() {
    if (this.versionCache.singbox) return this.versionCache.singbox;
    const bin = this.coreBin();
    if (!fs.existsSync(bin)) return '';
    const res = await runCommand(bin, ['version'], 8000);
    const text = `${res.stdout}\n${res.stderr}`;
    const version = extractVersion(text);
    if (version) this.versionCache.singbox = version;
    return version;
  }

  async getCoreStatus() {
    const bin = this.coreBin();
    const version = this.running && this.coreVersion ? this.coreVersion : await this._coreVersionFor();
    return {
      currentCore: 'singbox',
      cores: {
        singbox: {
          name: 'sing-box',
          version: version || '',
          installed: fs.existsSync(bin),
          path: bin,
        },
      },
    };
  }

  _versionInfo() {
    return {
      app: this.version,
      electron: process.versions.electron || '',
      chrome: process.versions.chrome || '',
      node: process.versions.node || '',
      platform: process.platform,
      arch: process.arch,
    };
  }

  getDiagnostics() {
    return {
      app: { name: APP_NAME, version: this.version, isDev: this.isDev, platform: process.platform, arch: process.arch },
      core: { ...CORE_VARIANT, version: this.coreVersion || this.versionCache.singbox || '' },
      paths: {
        dataDir: this.dataDir,
        stateFile: this.stateFile,
        trafficFile: this.trafficFile,
        configDir: this.configDir,
        configPath: this.configPath,
        logsDir: this.logDir,
        coreLog: this.logFile,
        coresDir: this.coresDir,
        rulesetsDir: this.rulesetRoot,
        seedFile: this.seedFile,
      },
      status: this.getStatus(),
      coreApi: this.coreApiPort ? `127.0.0.1:${this.coreApiPort}` : null,
      nodes: {
        total: this.state.nodes.length,
        enabled: this._enabledNodes().length,
        subscriptions: this.state.subscriptions.length,
      },
      versionCache: this.versionCache,
      lastError: this._lastCoreError || null,
      traffic: { records: Object.keys(this.trafficRecords).length, dirty: this._trafficDirty },
      logTail: this.getLogs(60),
    };
  }

  // ───────────────────────────── runtime config ─────────────────────────────

  async _writeRuntimeConfig(validate = true, preview = false) {
    await fsp.mkdir(this.configDir, { recursive: true });
    const controllerPort = await findFreePort();
    const secret = crypto.randomBytes(18).toString('hex');


    const args = {
      state: this.state,
      nodes: this._enabledNodes(),
      groups: getRouteGroups(this.state),
      customRules: getCustomRules(this.state),
      settings: this._publicSettings(),
      dns: this.state.dns,
      secret,
      controllerPort,
      rulesetDir: this.singboxRulesDir,
      dataDir: this.dataDir,
      mode: this.settings.mode,
      tun: !!this.settings.tun,
    };
    const config = buildSingboxConfig(args);
    if (!config || typeof config !== 'object') throw new Error('核心配置生成失败');
    if (this.apiBase) for (const group of config.outbounds) {
      if (group.type !== 'failover') continue;
      group.node_switch_webhook = this.apiBase + '/internal/health-event';
      group.all_nodes_failed_webhook = group.node_switch_webhook;
      group.webhook_token = this.health.key;
    }
    if (preview) {
      const trial = path.join(this.configDir, `check-${crypto.randomUUID()}.json`);
      try {
        await fsp.writeFile(trial, JSON.stringify(config), {mode:0o600, flag:'wx'});
        await this._validateConfig(trial);
      } finally { await fsp.unlink(trial).catch(()=>{}); }
      return;
    }
    this.coreApiPort = controllerPort;
    this.coreSecret = secret;
    this._egressAliases = config.egressAliases;
    const file = path.join(this.configDir, 'singbox-config.json');
    await fsp.writeFile(file, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
    this.configPath = file;

    if (validate) await this._validateConfig(file);
    return file;
  }

  async _validateConfig(file) {
    const bin = this.coreBin();
    if (!fs.existsSync(bin)) throw new Error(`找不到 ${CORE_LABEL} 核心：${bin}`);
    const res = await runCommand(bin, ['check', '-c', file], 25_000);
    if (!res.ok) {
      const detail = stripAnsi(`${res.stderr}\n${res.stdout}`).trim().split(/\r?\n/).filter(Boolean).slice(-4).join(' | ');
      throw new Error(`${CORE_LABEL} 配置校验失败${detail ? `：${detail}` : ''}`);
    }
  }

  // ───────────────────────────── core process ─────────────────────────────

  _wireChild(child) {
    let outCarry = '';
    let errCarry = '';
    const feed = (chunk, isErr) => {
      let carry = isErr ? errCarry : outCarry;
      carry += chunk.toString('utf8');
      const lines = carry.split(/\r?\n/);
      carry = lines.pop() || '';
      for (const line of lines) {
        if(isErr&&child.tunSession?.signal(line))continue;
        this._coreLog(line,isErr);
      }
      if (carry.length > 16 * 1024) {
        this._coreLog(carry, isErr);
        carry = '';
      }
      if (isErr) errCarry = carry;
      else outCarry = carry;
    };
    child.stdout?.on('data', (chunk) => feed(chunk, false));
    child.stderr?.on('data', (chunk) => feed(chunk, true));
    child.once('error', (err) => {
      this._spawnError = err;
      this._lastCoreError = err.message;
      this._engineLog(`核心进程错误：${err.message}`);
    });
    child.once('exit', (code, signal) => {
      if (outCarry) this._coreLog(outCarry, false);
      if (errCarry) this._coreLog(errCarry, true);
      outCarry = '';
      errCarry = '';
      this._handleChildExit(child, code, signal);
    });
  }

  _handleChildExit(child, code, signal) {
    if (this.child !== child) return;
    this.child = null;
    if (this._starting || this._stopping) return;
    if (!this.running) return;
    this.running = false;
    this.stopping = false;
    this.startTimeMs = 0;
    this.coreVersion = '';
    this._stopTrafficPolling();
    this.health.event('核心异常退出');
    this._engineLog(`代理核心意外退出（code=${code == null ? '-' : code}, signal=${signal || '-'}）`);
    void this._flushTraffic();
    if (this.state.systemProxy?.enabled) {
      void this._exclusive(async()=>{
        if(!this.running)await this._releaseProxy();
      }).catch(()=>this._engineLog('系统代理尚未恢复，请重试关闭系统代理'));
    }
  }

  async _forceKillChild(child) {
    if (!child) return;
    child.tunSession?.stop();
    try {
      child.kill('SIGKILL');
    } catch {
      /* noop */
    }
    await sleep(120);
    await child.tunSession?.wait();
    if (this.child === child) this.child = null;
  }

  _coreRequest(method, apiPath, options = {}) {
    return requestJson(this.coreApiPort, apiPath, {
      signal: options.signal,
      method,
      body: options.body,
      headers: { Authorization: `Bearer ${this.coreSecret}` },
      timeout: options.timeout || 7000,
    });
  }

  async _checkTunCore(){
    const info=await runCommand(this.coreBin(),['version'],8000);
    if(!info.ok||!/^P-BOX Core version [0-9.]+\r?\nP-BOX revision: (?:[2-9]|[1-9]\d+)\r?\n/.test(info.stdout))
      throw new HttpError(409,'请先更新到支持临时 TUN 授权的核心（r2 或更高）');
  }

  async _startCoreLow(strictSelection = false) {
    if(this._shuttingDown)throw Error('应用正在退出');
    if (this.running && this.child) return this.getStatus();
    if(this.settings.tun&&!this._tunAllowed)throw new HttpError(403,this._tunReason);
    if (this.child) {
      // Leftover from a failed/racy start: clean it first.
      await this._forceKillChild(this.child);
    }
    const enabled = this._enabledNodes();
    if (!enabled.length && !this._canRunWithoutNodes()) throw new Error('还没有可用的节点。请先在「节点」中添加或启用节点。');
    const coreType = 'singbox';
    const bin = this.coreBin();
    if (!fs.existsSync(bin)) throw new Error(`找不到 ${CORE_LABEL} 核心文件：${bin}`);

    if(this.settings.tun)await this._checkTunCore();
    const configPath = await this._writeRuntimeConfig(true);
    this._starting = true;
    this._spawnError = null;
    this._lastCoreError = '';
    this.running = false;
    this.stopping = false;
    this.startTimeMs = 0;
    this.coreVersion = '';
    this.liveUp = 0;
    this.liveDown = 0;
    this.lastTotals = null;
    this._trafficDirty = true;

    const args = ['run', '-c', configPath];
    this._engineLog(
      `启动 ${CORE_LABEL}：${this.settings.mode} 模式${this.settings.tun ? ' · TUN' : ''}，混合端口 ${this.settings.mixedPort}，控制器 127.0.0.1:${this.coreApiPort}`,
    );
    this._startupLogs = [];
    this._captureStartup = true;
    let child;
    const env={...process.env};
    delete env.PBOX_TUN_SESSION;
    if(this.settings.tun)env.PBOX_TUN_SESSION=crypto.randomBytes(32).toString('hex');
    try {
      child = spawn(bin, args, {
        cwd: this.dataDir,
        env,
        stdio: [this.settings.tun?'pipe':'ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (err) {
      this._starting = false;
      throw new Error(`无法启动 ${CORE_LABELS[coreType]}：${err.message || err}`);
    }
    this.child = child;
    if(this.settings.tun){
      child.tunSession=tunAuth.session(child,env.PBOX_TUN_SESSION,this.dataDir);
      if(this._shuttingDown)child.tunSession.cancel();
    }
    this._wireChild(child);

    let versionText = '';
    let ready = false;
    let lastProbeError = '';
    const deadline = Date.now() + (this.settings.tun?125_000:25_000);
    let probeDelay=12;
    try {
      while (Date.now() < deadline) {
        if(child.tunSession?.error)throw Error(child.tunSession.error);
        if (this._spawnError) throw new Error(this._spawnError.message);
        if (this.child !== child) {
          throw new Error(this._lastCoreError || '代理核心启动后立即退出');
        }
        try {
          const res = await this._coreRequest('GET', '/version', { timeout: 1200 });
          if (res.status === 200 && res.data && (!child.tunSession||child.tunSession.active)) {
            versionText = typeof res.data.version === 'string' ? res.data.version : '';
            ready = true;
            break;
          }
          lastProbeError = `HTTP ${res.status}`;
        } catch (err) {
          lastProbeError = err.message || String(err);
        }
        await sleep(probeDelay);
        probeDelay=Math.min(160,probeDelay*2);
      }
      if(!ready&&child.tunSession)throw Error('TUN 授权或启动超时');
      if (!ready) throw new Error(`代理核心启动超时（25 秒）${lastProbeError ? `：${lastProbeError}` : ''}`);

      if (this.settings.tun) {
        // Give the core a brief settle window to report TUN creation failures
        // that may only appear in stderr (sing-box normally exits fatally).
        let tunFailure = '';
        const settleRounds = 3;
        for (let i = 0; i < settleRounds; i += 1) {
          await sleep(100);
          if(child.tunSession?.error)throw Error(child.tunSession.error);
          if (this.child !== child) break;
          tunFailure = this._findTunStartupFailure();
          if (tunFailure) break;
        }
        if (this.child !== child) {
          throw new Error(this._lastCoreError || this._spawnError?.message || '代理核心启动后立即退出');
        }
        if (tunFailure) throw new Error(`TUN 模式启动失败：${tunFailure}`);
      }
      this._captureStartup = false;

      this.running = true;
      this.stopping = false;
      this._starting = false;
      this.startTimeMs = Date.now();
      this.coreVersion = extractVersion(versionText);
      if (this.coreVersion) this.versionCache[coreType] = this.coreVersion;
      this._lastCoreError = '';
      this._engineLog(
        `${CORE_LABEL} 已就绪${this.coreVersion ? `（v${this.coreVersion}）` : ''}，混合端口 127.0.0.1:${this.settings.mixedPort}`,
      );

      const selected = egress.following(this.state.egress) ? 'proxy-main' : this._selectedNodeName();
      if (selected) {
        try {
          const proxies = await this._coreRequest('GET', '/proxies', { timeout: 2500 });
          const groups = proxies.data && proxies.data.proxies ? proxies.data.proxies : {};
          await this._setCoreSelector('proxy', selected);
          if (this.settings.mode === 'global' && groups.GLOBAL) {
            // sing-box exposes a GLOBAL group but may reject selecting into it; the
            // `proxy` selector is authoritative for our generated config, so a
            // GLOBAL failure must not make the restore look unsuccessful.
            try {
              await this._setCoreSelector('GLOBAL', selected);
            } catch {
              /* proxy selector already restored */
            }
          }
          if (!egress.following(this.state.egress)) this.state.settings.selectedNode = selected;
        } catch (err) {
          if (strictSelection || egress.active(this.state.egress)) throw err;
          this._engineLog(`未能恢复节点选择：${err.message || err}`);
        }
      }

      this._deferredSubscriptions.clear();
      this._startTrafficPolling();
      return this.getStatus();
    } catch (err) {
      this._captureStartup = false;
      this._starting = false;
      this.running = false;
      const detail = err.message || String(err);
      this._engineLog(`启动代理核心失败：${detail}${this._lastCoreError && !detail.includes(this._lastCoreError) ? `（${this._lastCoreError}）` : ''}`);
      await this._forceKillChild(child);
      this.stopping = false;
      this._stopTrafficPolling();
      throw new Error(detail);
    }
  }

  async _stopCoreLow() {
    this._stopTrafficPolling();
    const child = this.child;
    if (!child) {
      this.running = false;
      this.stopping = false;
      this._starting = false;
      this._stopping = false;
      this.startTimeMs = 0;
      this.coreVersion = '';
      return;
    }
    child.tunSession?.stop();
    this._stopping = true;
    this.stopping = true;
    this._starting = false;
    let exited = false;
    const exitPromise = new Promise((resolve) => {
      child.once('exit', () => {
        exited = true;
        resolve();
      });
    });
    try {
      child.kill('SIGTERM');
    } catch {
      /* noop */
    }
    await Promise.race([exitPromise, sleep(4500)]);
    if (!exited) {
      try {
        child.kill('SIGKILL');
      } catch {
        /* noop */
      }
      await Promise.race([exitPromise, sleep(1500)]);
    }
    if(!exited && child.exitCode==null && !child.signalCode){
      this._stopping=false;this.stopping=false;
      if(this.running)this._startTrafficPolling();
      throw Error('未能确认核心已停止，请稍后重试');
    }
    if (this.child === child) this.child = null;
    this._stopping = false;
    this.running = false;
    this.stopping = false;
    this.startTimeMs = 0;
    this.coreVersion = '';
    this._lastCoreError = '';
    await child.tunSession?.wait();
    this._engineLog('代理核心已停止');
    await this._flushTraffic(true);
  }

  async _setCoreSelector(group, name) {
    const res = await this._coreRequest('PUT', `/proxies/${encodeURIComponent(group)}`, {
      body: { name },
      timeout: 6000,
    });
    if (res.status >= 200 && res.status < 300) return true;
    const msg =
      (res.data && (res.data.message || res.data.error)) ||
      (typeof res.data === 'string' && res.data.slice(0, 160)) ||
      `HTTP ${res.status}`;
    throw new Error(`核心拒绝切换节点：${msg}`);
  }

  // ───────────────────────────── live traffic ─────────────────────────────

  _startTrafficPolling() {
    this._stopTrafficPolling();
    // Counters start at zero with a fresh core process. Using a zero baseline
    // (instead of waiting for the first poll) means even traffic from the very
    // first second after connecting is accounted for.
    this.lastTotals = { up: 0, down: 0 };
    this.liveUp = 0;
    this.liveDown = 0;
    this._trafficConnSnapshots = new Map();
    this._trafficTimer = setInterval(() => void this._pollTraffic(), 1000);
    if (typeof this._trafficTimer.unref === 'function') this._trafficTimer.unref();
  }

  _stopTrafficPolling() {
    if (this._trafficTimer) {
      clearInterval(this._trafficTimer);
      this._trafficTimer = null;
    }
    this.liveUp = 0;
    this.liveDown = 0;
    this.lastTotals = null;
    this._trafficConnSnapshots = new Map();
  }

  /** Resolve a connection to the real leaf node, never to a selector/failover group. */
  _trafficTarget(chains) {
    if (!Array.isArray(chains)) return null;
    for (const raw of chains) {
      if (typeof raw !== 'string' || !raw) continue;
      const node = this.state.nodes.find((n) => n.name === raw);
      if (node) {
        return { key: `node:${node.id}`, nodeId: node.id, name: node.name, kind: 'node' };
      }
    }
    if (chains[0] === 'direct') {
      return { key: 'builtin:direct', nodeId: null, name: 'direct', kind: 'direct' };
    }
    return null;
  }

  _addTrafficUsage(date, target, upload, download) {
    if (!upload && !download) return;
    let rec = this.trafficRecords[date];
    if (!rec || typeof rec !== 'object') {
      rec = this.trafficRecords[date] = { upload: 0, download: 0, nodes: {} };
    }
    if (!rec.nodes || typeof rec.nodes !== 'object' || Array.isArray(rec.nodes)) rec.nodes = {};
    const entry = rec.nodes[target.key] || (rec.nodes[target.key] = { upload: 0, download: 0 });
    entry.upload += upload;
    entry.download += download;
    if (target.name) entry.name = target.name;
  }

  async _pollTraffic() {
    if (this._trafficBusy || !this.running) return;
    this._trafficBusy = true;
    const pollingChild=this.child;
    try {
      const res = await this._coreRequest('GET', '/connections', { timeout: 1500 });
      if (!res.data || typeof res.data !== 'object'||pollingChild!==this.child||!this.running) return;
      const up = Number(res.data.uploadTotal);
      const down = Number(res.data.downloadTotal);
      if (!Number.isFinite(up) || !Number.isFinite(down)) return;
      const previous = this._trafficConnSnapshots instanceof Map ? this._trafficConnSnapshots : new Map();
      const snapshots = new Map();
      const usage = new Map();
      const rawConnections = Array.isArray(res.data.connections) ? res.data.connections : [];
      for (const conn of rawConnections) {
        if (!conn || typeof conn !== 'object') continue;
        const id = typeof conn.id === 'string' ? conn.id : '';
        if (!id || id.length > 256) continue;
        const connUpload = Number(conn.upload);
        const connDownload = Number(conn.download);
        const currentUp = Number.isFinite(connUpload) && connUpload > 0 ? connUpload : 0;
        const currentDown = Number.isFinite(connDownload) && connDownload > 0 ? connDownload : 0;
        const old = previous.get(id);
        const previousUp = old && Number.isFinite(old.upload) ? old.upload : 0;
        const previousDown = old && Number.isFinite(old.download) ? old.download : 0;
        snapshots.set(id, { upload: currentUp, download: currentDown });
        const deltaUp = Math.max(0, currentUp - previousUp);
        const deltaDown = Math.max(0, currentDown - previousDown);
        if (!deltaUp && !deltaDown) continue;
        const target = this._trafficTarget(conn.chains);
        if (!target) continue;
        const entry = usage.get(target.key) || { ...target, upload: 0, download: 0 };
        entry.upload += deltaUp;
        entry.download += deltaDown;
        usage.set(target.key, entry);
      }
      this._trafficConnSnapshots = snapshots;
      if (this.lastTotals) {
        const deltaUp = Math.max(0, up - this.lastTotals.up);
        const deltaDown = Math.max(0, down - this.lastTotals.down);
        this.liveUp = deltaUp;
        this.liveDown = deltaDown;
        if (deltaUp || deltaDown) {
          const key = localDateKey();
          const rec = this.trafficRecords[key] || (this.trafficRecords[key] = { upload: 0, download: 0, nodes: {} });
          rec.upload += deltaUp;
          rec.download += deltaDown;
          // Counter deltas are bounded by the core's global delta. Short-lived
          // connections that vanished between samples remain in the daily total
          // and are reported as unattributed by _trafficNodeUsage.
          let remainingUp = deltaUp;
          let remainingDown = deltaDown;
          for (const target of usage.values()) {
            const usedUp = Math.min(target.upload, remainingUp);
            const usedDown = Math.min(target.download, remainingDown);
            this._addTrafficUsage(key, target, usedUp, usedDown);
            remainingUp -= usedUp;
            remainingDown -= usedDown;
          }
          this._scheduleTrafficSave();
        }
      }
      this.lastTotals = { up, down };
    } catch {
      // Transient HTTP hiccups during core start/stop are normal.
    } finally {
      this._trafficBusy = false;
    }
  }

  _trafficHistory(days) {
    const startDate = dateKeyOffset(-(days - 1));
    const endDate = dateKeyOffset(0);
    const records = [];
    for (let i = days - 1; i >= 0; i -= 1) {
      const date = dateKeyOffset(-i);
      const rec = this.trafficRecords[date];
      const upload = rec ? rec.upload : 0;
      const download = rec ? rec.download : 0;
      records.push({
        date,
        upload,
        download,
        directUpload: 0,
        directDownload: 0,
        proxyUpload: upload,
        proxyDownload: download,
        coreType: this.settings.coreType,
      });
    }
    return { startDate, endDate, records, coreType: this.settings.coreType };
  }

  _trafficSummary(days) {
    const history = this._trafficHistory(days);
    let totalUpload = 0;
    let totalDownload = 0;
    for (const rec of history.records) {
      totalUpload += rec.upload;
      totalDownload += rec.download;
    }
    return {
      ...history,
      summary: {
        totalUpload,
        totalDownload,
        totalDirectUpload: 0,
        totalDirectDownload: 0,
        totalProxyUpload: totalUpload,
        totalProxyDownload: totalDownload,
      },
    };
  }

  _trafficNodeUsage(days) {
    const history = this._trafficHistory(days);
    const items = new Map();
    const unattributedByDate = [];
    let totalUpload = 0;
    let totalDownload = 0;
    let attributedUpload = 0;
    let attributedDownload = 0;
    const legacyDays = [];
    for (const day of history.records) {
      totalUpload += day.upload;
      totalDownload += day.download;
      const stored = this.trafficRecords[day.date];
      const rawNodes = stored && stored.nodes && typeof stored.nodes === 'object' && !Array.isArray(stored.nodes)
        ? stored.nodes
        : {};
      let dayUpload = 0;
      let dayDownload = 0;
      for (const [key, raw] of Object.entries(rawNodes)) {
        if (!raw || typeof raw !== 'object') continue;
        const upload = Number.isFinite(Number(raw.upload)) ? Math.max(0, Number(raw.upload)) : 0;
        const download = Number.isFinite(Number(raw.download)) ? Math.max(0, Number(raw.download)) : 0;
        if (!upload && !download) continue;
        const direct = key === 'builtin:direct';
        const nodeId = key.startsWith('node:') ? key.slice(5) : null;
        if (!direct && !nodeId) continue;
        const item = items.get(key) || {
          key,
          nodeId,
          name: direct ? 'direct' : typeof raw.name === 'string' ? raw.name.slice(0, 160) : '',
          kind: direct ? 'direct' : 'node',
          upload: 0,
          download: 0,
          total: 0,
          days: [],
        };
        if (!direct && typeof raw.name === 'string' && raw.name) item.name = raw.name.slice(0, 160);
        item.upload += upload;
        item.download += download;
        item.total += upload + download;
        item.days.push({ date: day.date, upload, download, total: upload + download });
        items.set(key, item);
        dayUpload += upload;
        dayDownload += download;
      }
      attributedUpload += Math.min(dayUpload, day.upload);
      attributedDownload += Math.min(dayDownload, day.download);
      const restUpload = Math.max(0, day.upload - dayUpload);
      const restDownload = Math.max(0, day.download - dayDownload);
      if (restUpload || restDownload) {
        unattributedByDate.push({ date: day.date, upload: restUpload, download: restDownload, total: restUpload + restDownload });
      }
      if (stored && stored.legacy === true && (day.upload || day.download)) legacyDays.push(day.date);
    }
    const result = [...items.values()].sort((a, b) => {
      const rank = { node: 0, direct: 1 };
      return (rank[a.kind] - rank[b.kind]) || (b.total - a.total) || (a.name || '').localeCompare(b.name || '');
    });
    const unattributedUpload = Math.max(0, totalUpload - attributedUpload);
    const unattributedDownload = Math.max(0, totalDownload - attributedDownload);
    if (unattributedUpload || unattributedDownload) {
      result.push({
        key: 'unattributed',
        nodeId: null,
        name: 'unattributed',
        kind: 'unattributed',
        upload: unattributedUpload,
        download: unattributedDownload,
        total: unattributedUpload + unattributedDownload,
        days: unattributedByDate,
      });
    }
    return {
      startDate: history.startDate,
      endDate: history.endDate,
      coreType: this.settings.coreType,
      totalUpload,
      totalDownload,
      attributedUpload,
      attributedDownload,
      legacyDays,
      items: result,
    };
  }

  // ───────────────────────────── serialized ops ─────────────────────────────

  _exclusive(fn) {
    const run = this._opChain.then(fn, fn);
    this._opChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  _coreOperation(transition, fn) {
    return this._exclusive(async () => {
      this._transition = transition;
      try { await fn(); }
      finally { this._transition = undefined; }
      return this.getStatus();
    });
  }

  async startCore() {
    return this._coreOperation('connecting', async () => {
      await this._startCoreLow();
      await this._saveState();
    });
  }

  async stopCore() {
    return this._coreOperation('disconnecting', async () => {
      try {
        await this.speedTests.cancelAll('代理已断开，测速已中止');
      } catch {
        /* ignore speedtest cleanup errors */
      }
      if(this.state.systemProxy?.enabled)await this._releaseProxy();
      await this._stopCoreLow();
      await this._saveState(true);
    });
  }

  async restartCore() {
    return this._coreOperation('restarting', async () => {
      const wasRunning = this.running;
      await this._stopCoreLow();
      if (wasRunning) await this._startCoreLow();
      await this._saveState();
    });
  }

  /**
   * Apply a settings patch. Changes that affect the generated core config
   * restart the core; any failure rolls back to the previous working state.
   */
  async _applySettingsChange(patch) {
    return this._exclusive(async () => {
      const prev = { ...this.settings };
      const prevSystemProxy = deepClone(this.state.systemProxy);
      const next = { ...prev };
      const changed = {};

      if ('mixedPort' in patch) {
        const port = Number(patch.mixedPort);
        if (!Number.isInteger(port) || port < 1024 || port > 65535) {
          throw new HttpError(400, '混合端口必须是 1024–65535 之间的整数');
        }
        if (port !== prev.mixedPort) {
          next.mixedPort = port;
          changed.mixedPort = true;
        }
      }
      if ('socksPort' in patch) {
        const port = Number(patch.socksPort);
        if (!Number.isInteger(port) || port < 1024 || port > 65535) {
          throw new HttpError(400, '本地 SOCKS5 端口必须是 1024–65535 之间的整数');
        }
        if (port !== prev.socksPort) {
          next.socksPort = port;
          changed.socksPort = true;
        }
      }
      if ('httpPort' in patch) {
        const port = Number(patch.httpPort);
        if (!Number.isInteger(port) || port < 1024 || port > 65535) {
          throw new HttpError(400, '本地 HTTP 端口必须是 1024–65535 之间的整数');
        }
        if (port !== prev.httpPort) {
          next.httpPort = port;
          changed.httpPort = true;
        }
      }
      if ('socksPortEnabled' in patch) {
        const val = !!patch.socksPortEnabled;
        if (val !== !!prev.socksPortEnabled) {
          next.socksPortEnabled = val;
          changed.socksPortEnabled = true;
        }
      }
      if ('httpPortEnabled' in patch) {
        const val = !!patch.httpPortEnabled;
        if (val !== !!prev.httpPortEnabled) {
          next.httpPortEnabled = val;
          changed.httpPortEnabled = true;
        }
      }
      if ('allowLan' in patch) {
        const val = !!patch.allowLan;
        if (val !== prev.allowLan) {
          next.allowLan = val;
          changed.allowLan = true;
        }
      }
      if ('tun' in patch) {
        const val = !!patch.tun;
        if(val&&!this._tunAllowed)throw new HttpError(403,this._tunReason);
        if (val !== prev.tun) {
          next.tun = val;
          changed.tun = true;
        }
      }
      if ('autoStart' in patch) {
        next.autoStart = !!patch.autoStart;
      }
      if ('logLevel' in patch) {
        if (!LOG_LEVELS.includes(patch.logLevel)) throw new HttpError(400, '无效的日志级别');
        if (patch.logLevel !== prev.logLevel) {
          next.logLevel = patch.logLevel;
          changed.logLevel = true;
        }
      }
      if ('tunStack' in patch) {
        if (!TUN_STACKS.includes(patch.tunStack)) throw new HttpError(400, '无效的 TUN 协议栈');
        if (patch.tunStack !== prev.tunStack) {
          next.tunStack = patch.tunStack;
          changed.tunStack = true;
        }
      }
      if ('testUrl' in patch) {
        const url = String(patch.testUrl || '').trim();
        if (!/^https?:\/\/[^\s]+$/i.test(url) || url.length > 500) {
          throw new HttpError(400, '测试地址必须是以 http:// 或 https:// 开头的有效地址');
        }
        next.testUrl = url;
        next.testUrlVersion = 2;
      }
      if ('mode' in patch) {
        if (!MODES.includes(patch.mode)) throw new HttpError(400, '无效的代理模式');
        if (patch.mode !== prev.mode) {
          next.mode = patch.mode;
          changed.mode = true;
        }
      }
      if ('coreType' in patch) {
        if (patch.coreType !== 'singbox') throw new HttpError(400, '桌面端仅支持随包内置的 P-BOX 魔改 sing-box，不能切换到其它核心');
        next.coreType = 'singbox';
      }
      if ('selectedNode' in patch) {
        const name = String(patch.selectedNode || '');
        if (name && !this._enabledNodes().some((n) => n.name === name)) {
          throw new HttpError(400, '所选节点不存在或已停用');
        }
        next.selectedNode = name;
      }

      const listeners = [
        { label: '混合端口', port: next.mixedPort, enabled: true },
        {label:'DNS 监听',port:this.state.dns?.dnsListenPort,enabled:this.state.dns?.enabled&&this.state.dns?.enableDNSListen},
        { label: '本地 SOCKS5 端口', port: next.socksPort, enabled: !!next.socksPortEnabled },
        { label: '本地 HTTP 端口', port: next.httpPort, enabled: !!next.httpPortEnabled },
      ].filter((item) => item.enabled);
      for (let i = 0; i < listeners.length; i += 1) {
        for (let j = i + 1; j < listeners.length; j += 1) {
          if (listeners[i].port === listeners[j].port) {
            throw new HttpError(400, `${listeners[i].label}与${listeners[j].label}不能相同（${listeners[i].port}）`);
          }
        }
      }

      const needsRestart = Object.keys(changed).some((k) =>
        [
          'mixedPort',
          'socksPortEnabled',
          'socksPort',
          'httpPortEnabled',
          'httpPort',
          'allowLan',
          'tun',
          'mode',
          'logLevel',
          'tunStack',
        ].includes(k),
      );
      if (!needsRestart) {
        this.state.settings = next;
        await this._saveState();
        return this._settingsResponse();
      }
      if (Object.keys(changed).length === 0) {
        return this._settingsResponse();
      }

      const wasRunning=this.running;
      if(next.tun&&this._tunAllowed&&this._enabledNodes().length)await this._checkTunCore();
      // Check before releasing the active proxy. Keep the original OS settings
      // until the replacement process is ready to take traffic.
      this.state.settings=next;
      try{
        if(wasRunning&&this._enabledNodes().length)await this._writeRuntimeConfig(true,true);
      }finally{this.state.settings=prev}
      if(wasRunning)await this._stopCoreLow();
      this.state.settings=next;
      try{
        if(wasRunning)await this._startCoreLow();
        else if(this._enabledNodes().length)await this._writeRuntimeConfig(true);
        if(wasRunning&&next.tun&&prevSystemProxy.enabled)await this._releaseProxy();
        else if(wasRunning&&!next.tun&&((changed.mixedPort&&prevSystemProxy.enabled)||(changed.tun&&patch.restoreProxy===true)))
          await this._claimProxy(next.mixedPort);
        await this._saveState(true);
        return await this._settingsResponse();
      } catch (err) {
        // Roll back to the last known-good settings + config.
        this._engineLog(`应用设置失败，正在回滚：${err.message || err}`);
        this.state.settings=prev;
        try{
          if(this.running||this.child)await this._stopCoreLow();
          if(wasRunning)await this._startCoreLow();
          else if(this._enabledNodes().length)await this._writeRuntimeConfig(false);
          if(wasRunning&&prevSystemProxy.enabled&&!this.state.systemProxy?.enabled)await this._claimProxy(prev.mixedPort);
          else if(!prevSystemProxy.enabled&&this.state.systemProxy?.enabled)await this._releaseProxy();
          else if(prevSystemProxy.enabled&&this.state.systemProxy.port!==prev.mixedPort)await this._claimProxy(prev.mixedPort);
          await this._saveState(true);
        }catch(rollbackErr){
          this._engineLog('无法恢复原代理，请检查系统设置');
          throw new HttpError(500,'配置失败且回滚未完成：'+rollbackErr.message);
        }
        throw new HttpError(400, err.message || String(err));
      }
    });
  }

  async _settingsResponse() {
    return {
      settings: this._publicSettings(),
      status: this.getStatus(),
      core: await this.getCoreStatus(),
      paths: this._pathsPublic(),
      platform: process.platform,
      version: this.version,
    };
  }

  updateSettings(patch) {
    return this._applySettingsChange(patch && typeof patch === 'object' ? patch : {});
  }

  setMode(mode) {
    return this._applySettingsChange({ mode });
  }

  setTun(tun,restoreProxy=false) {
    return this._applySettingsChange({ tun: !!tun,restoreProxy });
  }

  switchCore(coreType) {
    return this._applySettingsChange({ coreType });
  }

  // ───────────────────────────── node selection ─────────────────────────────

  _egressSummary() {
    const p=this.state.egress;
    if (!egress.active(p)) return undefined;
    if(!Array.isArray(p.backups)||!Array.isArray(p.fronts))return undefined;
    const name=id=>this.state.nodes.find(n=>n.id===id)?.name||'';
    return {follow:!!p.follow, primary:name(p.primary),
      strategy:p.enabled?p.strategy:'single',
      backups:p.enabled?p.backups.map(name):[],
      fronts:p.frontEnabled?p.fronts.map(name):[]};
  }

  async saveEgress(input) {
    await this._mutateState(()=>{
      this.state.egress=egress.normalize(input);
    });
    return this.state.egress;
  }

  async _selectNodeLow(name, follow=false) {
    const policy=this.state.egress;
    const node=this._enabledNodes().find(n=>n.name===name);
    if (follow && !egress.active(policy)) throw new HttpError(400,'尚未配置主备或前置');
    if (!follow && !node) throw new HttpError(400,'节点不存在或已停用');
    const previous=this.settings.selectedNode;
    const oldFollow=egress.following(policy);
    const previousRevision=this.state.egressRevision||0;
    const next=follow?'proxy-main':name;
    const old=oldFollow?'proxy-main':previous;
    // A background refresh of an unrelated subscription intentionally left the
    // live core alone. Load its new outbounds before first selecting one.
    if(this.running && !follow && this._deferredSubscriptions.has(node.subscriptionId)){
      await this._writeRuntimeConfig(true,true);
      try {
        await this._stopCoreLow();
        this.settings.selectedNode=name;
        if(policy)policy.follow=false;
        if(egress.active(policy)&&next!==old)this.state.egressRevision=previousRevision+1;
        await this._startCoreLow(true);
        await this._saveState(true);
      } catch(err) {
        this.settings.selectedNode=previous;
        if(policy)policy.follow=oldFollow;
        this.state.egressRevision=previousRevision;
        if(this.child || this.running)await this._stopCoreLow();
        await this._startCoreLow(true);
        throw new HttpError(400,'切换订阅节点失败，已恢复原选择');
      }
      return {selectedNode:next};
    }
    try {
      // The generated route always uses proxy, including in global mode.
      // GLOBAL is a synthetic Clash selector and may not accept writes.
      if(this.running) await this._setCoreSelector('proxy',next);
      if(!follow)this.settings.selectedNode=name;
      if(policy)policy.follow=follow;
      if(this.running&&egress.active(policy)&&next!==old)this.state.egressRevision=previousRevision+1;
      await this._saveState(true);
    } catch(err) {
      if(policy)policy.follow=!!oldFollow;
      this.state.egressRevision=previousRevision;
      this.settings.selectedNode=previous;
      if(this.running&&old&&old!==next){
        try{await this._setCoreSelector('proxy',old)}
        catch{throw new HttpError(500,'切换失败且未能恢复原选择，请检查核心状态')}
      }
      throw new HttpError(400,err.message||String(err));
    }
    return {selectedNode:next};
  }

  selectNode(name) {
    return this._exclusive(() => this._selectNodeLow(String(name || '')));
  }

  async setGroupSelection(group, name) {
    return this._exclusive(async () => {
      if (typeof group !== 'string' || !group) throw new HttpError(400, '缺少代理组');
      if (typeof name !== 'string' || !name) throw new HttpError(400, '缺少节点');
      if (['proxy','GLOBAL'].includes(group)) return this._selectNodeLow(name,name==='proxy-main'&&egress.active(this.state.egress));
      if (group==='proxy-main') throw new HttpError(400,'请在主备策略中调整成员');
      if (this.running) {
        try {
          await this._setCoreSelector(group, name);
        } catch (err) {
          throw new HttpError(400, err.message || String(err));
        }
      }
      return { group, selectedNode: name };
    });
  }

  get _speedTesting() { return !!this._probeBatch; }

  _cancelNodeTests(id) {
    if (typeof id !== 'string' || !id || id.length > 128) throw new HttpError(400, '无效测速批次');
    // A cancellation may arrive before a worker request, or between two pages.
    this._cancelledTests.add(id);
    if (this._cancelledTests.size > 128) this._cancelledTests.delete(this._cancelledTests.values().next().value);
    const batch = this._probeBatch;
    if (batch?.id === id) batch.controller.abort();
    return { cancelled: batch?.id === id };
  }

  _testProgress() {
    const items = [...(this._probeBatch?.jobs.values() || [])].filter(item => item.id);
    return { ...items[0], items };
  }

  async _runProbe({ batchId, mixed, nodeId }, run) {
    if (batchId !== undefined && (typeof batchId !== 'string' || !batchId || batchId.length > 128))
      throw new HttpError(400, '无效测速批次');
    const id = batchId || crypto.randomUUID();
    if (this._cancelledTests.has(id)) throw new HttpError(409, '测速已取消');
    const current = this._probeBatch;
    if (current && (current.id !== id || !current.mixed || !mixed || current.jobs.size >= 10 || current.jobs.has(nodeId)))
      throw new HttpError(409, '已有测速正在进行，请稍候');
    const batch = this._probeBatch ||= { id, mixed, jobs: new Map(), controller: new AbortController() };
    const progress = { id: nodeId };
    batch.jobs.set(nodeId, progress);
    const signal = AbortSignal.any([this._probeAbort.signal, batch.controller.signal]);
    try {
      signal.throwIfAborted();
      return await run(signal, progress);
    } catch (error) {
      if (signal.aborted) throw new HttpError(409, '测速已取消');
      throw error;
    } finally {
      batch.jobs.delete(nodeId);
      if (!batch.jobs.size) this._probeBatch = null;
    }
  }

  async _recordMeasurements(rows, signal = this._probeAbort.signal) {
    await this._exclusive(async () => {
      signal.throwIfAborted();
      const current = new Map(this.state.nodes.map(n => [n.id, n]));
      const changes = [];
      const fronts = mieruFront.resolve(this.state);
      for (const { node, delay, speed, failure } of rows) {
        const target = current.get(node.id);
        if (!target || nodeDedupeKey(target) !== nodeDedupeKey(node) || !mieruFront.unchanged(fronts,node,target)) continue;
        changes.push([target, target.measurement]);
        target.measurement = { ...target.measurement, delay, at: Date.now(), ...(speed ? { speed } : {}) };
        if (!delay && Object.hasOwn(probe.failureLabels, failure)) target.measurement.failure = failure;
        else delete target.measurement.failure;
      }
      if (!changes.length) return;
      try {
        await this._saveState(true);
      } catch (error) {
        for (const [target, before] of changes) target.measurement = before;
        throw error;
      }
      for (const [target] of changes) this.health.sample(target.id, target.measurement.delay, 'HTTP');
    });
  }

  async _testPage(nodes, url, timeout, signal) {
    let delays;
    const failures = [];
    try {
      delays = await this._withProbeCore(nodes, ports =>
        Promise.all(ports.map((port, i) => probe.realPing(port, url, signal, timeout, reason => { failures[i] ||= reason; }))), signal, failures);
    } catch (error) {
      signal.throwIfAborted();
      if (error.code === 'PROBE_CORE') throw error;
      // A bad outbound must not mark every other node as unreachable.
      if (nodes.length > 1 && error.code === 'PROBE_CONFIG') {
        const size = Math.floor(nodes.length / 2);
        if (size <= 10) {
          for (let i = 0; i < nodes.length; i += 10)
            await Promise.all(nodes.slice(i, i + 10).map(n => this._testPage([n], url, timeout, signal)));
        } else {
          for (let i = 0; i < nodes.length; i += size)
            await this._testPage(nodes.slice(i, i + size), url, timeout, signal);
        }
        return;
      }
      if (nodes.length > 1) throw error;
      failures[0] = error.code === 'PROBE_CONFIG' ? 'config' : 'core';
      this._engineLog(probe.failureLabels[failures[0]]);
      delays = [0];
    }
    await this._recordMeasurements(nodes.map((node, i) => ({ node, delay: delays[i], failure: failures[i] })), signal);
  }

  async testNodeDelays(ids, url, timeout = 5000, batchId) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 1000) throw new HttpError(400, '请选择 1–1000 个节点');
    if (url && (typeof url !== 'string' || !/^https?:\/\//i.test(url) || url.length > 1000))
      throw new HttpError(400, '测速地址不是有效的 URL');
    const selected = new Set(ids);
    // Editing a node updates the live record in place. Keep the tested
    // configuration immutable until _recordMeasurements compares identities.
    const fronts = mieruFront.resolve(this.state);
    const nodes = this.state.nodes.filter(n => selected.has(n.id) && n.enabled !== false).map(n=>mieruFront.testNode(fronts,n));
    if (nodes.length !== selected.size) throw new HttpError(400, '节点不存在或已停用');
    return this._runProbe({ batchId }, async signal => {
      await this._testPage(nodes, url || this.settings.testUrl || probe.PING_URL,
        Math.min(15000, Math.max(1000, Math.floor(timeout) || 5000)), signal);
      return this._nodeItems().filter(n => selected.has(n.id)).map(({ id, delay, lastTest, delayFailure }) => ({ id, delay, lastTest, ...(delayFailure ? {delayFailure} : {}) }));
    });
  }

  async probeDelay(name, url, timeout) {
    const node = this.state.nodes.find(n => n.name === name);
    if (!node) throw new HttpError(404, '找不到节点');
    const [row] = await this.testNodeDelays([node.id], url, timeout);
    return { name, delay: row?.delay || 0 };
  }

  async getProxies() {
    if (this.running) {
      try {
        const res = await this._coreRequest('GET', '/proxies', { timeout: 3000 });
        if (res.status === 200 && res.data && res.data.proxies && typeof res.data.proxies === 'object') {
          const proxies = res.data.proxies;
          // Resolve generated clone tags for the UI, retaining the real group's runtime selection.
          if(this._egressAliases?.size) for(const item of Object.values(proxies)){
            if(!item || typeof item!=='object') continue;
            if(this._egressAliases.has(item.now))item.now=this._egressAliases.get(item.now);
            if(Array.isArray(item.all))item.all=item.all.map(n=>this._egressAliases.get(n)||n);
          }
          if (!proxies.proxy) {
            const enabled = this._enabledNodes().map((n) => n.name);
            proxies.proxy = {
              name: 'proxy',
              type: 'Selector',
              now: this._selectedNodeName(),
              all: enabled,
            };
          }
          return { proxies };
        }
      } catch {
        /* fall through to synthetic */
      }
    }
    const enabled = this._enabledNodes();
    const names = enabled.map((n) => n.name);
    const now = egress.following(this.state.egress)?'proxy-main':this._selectedNodeName();
    const proxies = {
      proxy: { name: 'proxy', type: 'Selector', now, all: names },
    };
    const summary=this._egressSummary();
    if(summary){
      proxies.proxy.all=['proxy-main',...names];
      proxies['proxy-main']={name:'proxy-main',type:'Selector',now:this.running?'':summary.primary,all:[summary.primary,...summary.backups]};
    }
    for (const n of enabled) {
      proxies[n.name] = { name: n.name, type: n.type, alive: true };
    }
    return { proxies };
  }

  // ───────────────────────────── node mutations ─────────────────────────────

  async _validateExpressions(next, prior) {
    const values = state => [...getCustomRules(state),...getRouteGroups(state).flatMap(g=>g.rules||[])]
      .filter(r=>r.type==='domain_regex').map(r=>r.value);
    const patterns = values(next);
    if (!patterns.length || (prior && JSON.stringify(patterns)===JSON.stringify(values(prior)))) return;
    // Check with the shipped RE2 implementation, including disabled rules and profiles without nodes.
    await fsp.mkdir(this.configDir,{recursive:true});
    const file = path.join(this.configDir, 're2-'+crypto.randomUUID()+'.json');
    try {
      await fsp.writeFile(file, JSON.stringify({route:{rules:[{domain_regex:patterns,action:'reject'}]}}), {flag:'wx',mode:0o600});
      await this._validateConfig(file);
    } catch { throw new HttpError(400,'域名正则未通过内置核心校验，请检查 RE2 语法与核心可用性'); }
    finally { await fsp.rm(file,{force:true}); }
  }

  async _clearRuntimeConfig() {
    await fsp.rm(path.join(this.configDir,'singbox-config.json'), { force:true });
    this.configPath='';
    this._egressAliases=undefined;
    this.coreSecret='';
    this.coreApiPort=0;
  }

  async _mutateState(mutator, subscriptionChange = null) {
    return this._exclusive(async () => {
      const prevState=deepClone(this.state);
      const wasRunning=this.running;
      let applying=false;
      try {
        const result=await mutator();
        if (subscriptionChange?.unchanged) return result;
        this._dedupeNodeNames();
        egress.validate(this.state);
        await this._validateExpressions(this.state,prevState);
        const enabled=this._enabledNodes();
        if(wasRunning&&!enabled.length)throw new Error('请先断开代理再移除或停用最后一个可用节点');
        if(!enabled.some(n=>n.name===this.settings.selectedNode))this.settings.selectedNode=enabled[0]?.name||'';
        // Validate in a private candidate file while the live controller,
        // runtime config, and child process are still untouched.
        if(wasRunning&&enabled.length)await this._writeRuntimeConfig(true,true);
        if(wasRunning && subscriptionChange && !subscriptionChange.active){
          await this._saveState(true);
          this._deferredSubscriptions.add(subscriptionChange.id);
          return result;
        }
        applying=true;
        if(wasRunning)await this._stopCoreLow();
        if(enabled.length){
          if(wasRunning)await this._startCoreLow(!!subscriptionChange);
          else await this._writeRuntimeConfig(true);
        } else if (subscriptionChange?.disabling) await this._clearRuntimeConfig();
        await this._saveState(true);
        return result;
      }catch(err){
        this.state=prevState;
        if(applying){
          try{
            if(this.running||this.child)await this._stopCoreLow();
            if(wasRunning)await this._startCoreLow();
            else if(this._enabledNodes().length)await this._writeRuntimeConfig(false);
            else await this._clearRuntimeConfig();
          }catch(rollback){
            this._engineLog('恢复配置失败：'+rollback.message);
            throw new HttpError(500,'配置失败且恢复核心失败：'+rollback.message);
          }
        }
        throw new HttpError(400,err.message||String(err));
      }
    });
  }

  _uniqueNodeName(base, excludeId = null) {
    const taken = new Set(this.state.nodes.filter((n) => n.id !== excludeId).map((n) => n.name));
    let name = String(base || '').trim() || '节点';
    if (!taken.has(name)) return name;
    let i = 2;
    while (taken.has(`${name} ${i}`)) i += 1;
    return `${name} ${i}`;
  }

  _makeNode(parsed, extra = {}) {
    const config = { ...(parsed.config && typeof parsed.config === 'object' ? parsed.config : {}) };
    delete config.tag;
    const displayName = extra.displayName || extra.name || parsed.name || `${parsed.server}:${parsed.serverPort}`;
    const name = this._uniqueNodeName(extra.name || displayName);
    return normalizeNode({
      id: `node-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
      name,
      type: parsed.type,
      server: config.server || parsed.server,
      serverPort: Number(config.server_port || parsed.serverPort) || 443,
      enabled: true,
      source: extra.source || 'manual',
      ...(extra.subscriptionId ? { subscriptionId: extra.subscriptionId } : {}),
      ...(name !== displayName ? { displayName } : {}),
      ...(parsed.shareUrl ? { shareUrl: parsed.shareUrl } : {}),
      config,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    });
  }

  async addNode(input) {
    let parsed;
    if (input && typeof input.link === 'string' && input.link.trim()) {
      try {
        parsed = parseShareLink(input.link.trim());
        parsed.shareUrl = normalizeShareText(input.link);
      } catch (err) {
        throw new HttpError(400, importIssue(err));
      }
      if (!parsed) throw new HttpError(400, '无法解析分享链接');
      if (input.name) parsed.name = String(input.name).trim().slice(0, 120);
    } else if (input && typeof input === 'object') {
      // Structured manual node: protocol + server + port + flat credential/TLS fields.
      // The same shape is accepted by the web console's manual-add API.
      const rawCfg =
        input.config && typeof input.config === 'object' && !Array.isArray(input.config) ? { ...input.config } : {};
      const typeRaw = String(input.type || rawCfg.type || rawCfg.protocol || '')
        .trim()
        .toLowerCase();
      if (!typeRaw) throw new HttpError(400, '请提供节点分享链接，或填写协议类型、服务器地址和端口');
      const typeMap = {
        vless: 'vless',
        vmess: 'vmess',
        trojan: 'trojan',
        ss: 'ss',
        shadowsocks: 'ss',
        hysteria2: 'hysteria2',
        hy2: 'hysteria2',
        tuic: 'tuic',
      };
      const type = typeMap[typeRaw];
      if (!type) throw new HttpError(400, '手动添加仅支持 VLESS、VMess、Trojan、Shadowsocks、Hysteria2、TUIC');
      const server = String(input.server ?? rawCfg.server ?? '').trim();
      if (!server) throw new HttpError(400, '请填写服务器地址');
      if (/\s/.test(server)) throw new HttpError(400, '服务器地址不能包含空格');
      const portRaw = input.serverPort ?? input.server_port ?? input.port ?? rawCfg.server_port ?? rawCfg.port ?? 443;
      const serverPort = Number(portRaw);
      if (!Number.isInteger(serverPort) || serverPort < 1 || serverPort > 65535) {
        throw new HttpError(400, '端口必须是 1–65535 的整数');
      }
      const cfg = { ...rawCfg, type, server, server_port: serverPort };
      const required = {
        vless: ['uuid'],
        vmess: ['uuid'],
        trojan: ['password'],
        ss: ['method', 'password'],
        hysteria2: ['password'],
        tuic: ['uuid', 'password'],
      }[type] || [];
      const labels = { uuid: 'UUID', password: '密码', method: '加密方法' };
      for (const key of required) {
        if (cfg[key] === undefined || cfg[key] === null || String(cfg[key]).trim() === '') {
          throw new HttpError(400, `请填写${labels[key] || key}`);
        }
      }
      const toBoolInput = (value) =>
        value === true || value === 1 || ['1', 'true', 'yes', 'on'].includes(String(value || '').trim().toLowerCase());
      for (const key of ['tls_enabled', 'tls_insecure', 'reality_enabled']) {
        if (cfg[key] !== undefined) cfg[key] = toBoolInput(cfg[key]);
      }
      if (type === 'vmess') {
        if (cfg.alter_id === undefined || cfg.alter_id === null || cfg.alter_id === '') cfg.alter_id = 0;
        if (cfg.security === undefined || cfg.security === '') cfg.security = 'auto';
      }
      if (type === 'hysteria2') {
        const obfs = String(cfg.obfs || '').trim().toLowerCase();
        if (obfs === 'salamander' && !String(cfg.obfs_password || '').trim()) {
          throw new HttpError(400, '启用 salamander 混淆时请填写混淆密码');
        }
        if (obfs === 'none' || obfs === '') {
          delete cfg.obfs;
          delete cfg.obfs_password;
        } else {
          cfg.obfs = obfs;
        }
      }
      if (cfg.reality_enabled === true && !String(cfg.reality_public_key || '').trim()) {
        throw new HttpError(400, '启用 REALITY 时请填写公钥');
      }
      const cleanName = String(input.name || '').trim().slice(0, 120) || `${server}:${serverPort}`;
      parsed = { name: cleanName, type, server, serverPort, config: cfg };
    } else {
      throw new HttpError(400, '请提供节点分享链接，或填写协议类型、服务器地址和端口');
    }
    let node;
    try {
      node = this._makeNode(parsed, { source: 'manual' });
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(400, `无法添加节点：${err.message || err}`);
    }
    await this._mutateState(() => {
      this.state.nodes.push(node);
      if (!this.state.settings.selectedNode) this.state.settings.selectedNode = node.name;
    });
    const nodes = this._nodeItems();
    return { nodes, node: nodes.find(item => item.id === node.id) };
  }

  async importNodeLinks(text, {skipExisting=false} = {}) {
    const raw = typeof text === 'string' ? text.trim() : '';
    if (!raw) throw new HttpError(400, '请粘贴节点分享链接');
    let parsed;
    try {
      parsed = await subscriptionInput.validated(raw,this.coreBin());
    } catch (err) {
      throw new HttpError(400, importIssue(err));
    }
    const list = Array.isArray(parsed?.nodes) ? parsed.nodes : [];
    if (!list.length) throw new HttpError(400, [...new Set(parsed.errors.map(importIssue))].slice(0,4).join('；') || importIssue());
    const addedNodes = [];
    await this._mutateState(() => {
      const known = skipExisting ? new Set(this.state.nodes.map(n => nodeDedupeKey(n))) : null;
      for (const item of list) {
        if (known) {
          const key = nodeDedupeKey(normalizeNode(item));
          if (known.has(key)) { parsed.skipped = (parsed.skipped || 0) + 1; continue; }
          known.add(key);
        }
        const node = this._makeNode(item, { source: 'manual' });
        addedNodes.push(node);
        this.state.nodes.push(node);
      }
      if (!this.state.settings.selectedNode && addedNodes[0]) {
        this.state.settings.selectedNode = addedNodes[0].name;
      }
    });
    return {
      nodes: this._nodeItems(),
      added: addedNodes.length,
      skipped: Number(parsed?.skipped) || 0,
      ...(Array.isArray(parsed?.errors) && parsed.errors.length ? { errors: [...new Set(parsed.errors.map(importIssue))].slice(0,8) } : {}),
    };
  }

  nodeDetails(id, share = false) {
    const node = this.state.nodes.find(item => item.id === id);
    if (!node) throw new HttpError(404, '节点不存在');
    if (share) {
      const link = shareNode({ ...node, name: node.displayName || node.name });
      if (!link) throw new HttpError(422, '当前配置不能无损转换为节点 URL，请查看完整配置');
      return { link };
    }
    return { name: node.displayName || node.name, config: deepClone(node.config), revision: nodeRevision(node) };
  }

  async updateNode(id, patch) {
    const node = this.state.nodes.find((n) => n.id === id);
    if (!node) throw new HttpError(404, '节点不存在');
    await this._mutateState(() => {
      const target = this.state.nodes.find((n) => n.id === id);
      if (!target) throw new Error('节点不存在');
      if (patch?.config !== undefined) {
        if (patch.revision !== nodeRevision(target)) throw new Error('节点已变化，请关闭并重新打开编辑窗口');
        const cfg = patch.config;
        if (!cfg || cfg.type !== target.config.type || typeof cfg.server !== 'string' || !cfg.server ||
            /[\s/?#@]/.test(cfg.server)) throw new Error('请检查协议和服务器地址');
        if (!Number.isInteger(cfg.server_port) || cfg.server_port < 1 || cfg.server_port > 65535)
          throw new Error('端口必须是 1–65535 的整数');
        let updated;
        try {
          updated = normalizeNode({ name: target.name, config: cfg });
          if (!isDeepStrictEqual(updated.config, cfg)) throw new Error();
        } catch { throw new Error('配置无效，请检查协议字段、凭据和 TLS 参数'); }
        if (!isDeepStrictEqual(target.config, updated.config)) {
          if (target.subscriptionId) target.localOverride ||= providerKeys(target);
          target.config = updated.config;
          target.server = updated.server;
          target.serverPort = updated.serverPort;
          target.updatedAt = nowIso();
          delete target.shareUrl;
        }
      }
      if (typeof patch?.enabled === 'boolean') target.enabled = patch.enabled;
      if (typeof patch?.name === 'string' && patch.name !== (target.displayName || target.name)) {
        const newName = patch.name.trim();
        if (!newName || newName !== patch.name || /[\r\n]/.test(newName)) throw new Error('请填写有效的节点名称，首尾不能有空格');
        if (this._uniqueNodeName(newName, id) !== newName) throw new Error('节点名称已存在');
        delete target.shareUrl;
        const wasSelected = this.state.settings.selectedNode === target.name;
        for(const g of this.state.routeGroups){
          if(Array.isArray(g.outbounds))g.outbounds=g.outbounds.map(value=>value===target.name?newName:value);
          if(g.target===target.name)g.target=newName;
        }
        for(const r of this.state.customRules)if(r.target===target.name)r.target=newName;
        delete target.displayName;
        target.name = newName;
        target.updatedAt = nowIso();
        if (wasSelected) this.state.settings.selectedNode = newName;
      }
      if (patch?.enabled === false && this.state.settings.selectedNode === target.name) {
        const alt = this.state.nodes.find((n) => n.id !== id && n.enabled !== false);
        this.state.settings.selectedNode = alt ? alt.name : '';
      }
    });
    return { nodes: this._nodeItems() };
  }

  async deleteNode(id) {
    const existing = this.state.nodes.find((n) => n.id === id);
    if (!existing) throw new HttpError(404, '节点不存在');
    await this._mutateState(() => {
      this.state.nodes = this.state.nodes.filter((n) => n.id !== id);
      if (this.state.settings.selectedNode === existing.name) {
        const alt = this.state.nodes.find((n) => n.enabled !== false);
        this.state.settings.selectedNode = alt ? alt.name : '';
      }
    });
    return { nodes: this._nodeItems() };
  }

  /**
   * Batch-delete nodes and/or remove a subscription group.
   *   - ids: delete exactly these nodes (subscription records are kept).
   *   - subscriptionId + deleteSubscription=true: remove the whole group AND
   *     its subscription record, so a later refresh cannot resurrect it.
   *   - subscriptionId without deleteSubscription: delete only the group's
   *     nodes; the subscription stays (refresh may re-import them).
   */
  async deleteNodes(input) {
    const raw = Array.isArray(input) ? { ids: input } : input && typeof input === 'object' ? input : {};
    let ids = Array.isArray(raw.ids) ? [...new Set(raw.ids.map((id) => String(id || '').trim()).filter(Boolean))] : [];
    const subscriptionId = raw.subscriptionId !== undefined && raw.subscriptionId !== null ? String(raw.subscriptionId) : '';
    const deleteSubscriptionFlag = !!raw.deleteSubscription;
    if (!ids.length && !subscriptionId) throw new HttpError(400, '请选择要删除的节点或订阅分组');
    if (ids.length > 1000) throw new HttpError(400, '一次最多删除 1000 个节点');
    if (subscriptionId) {
      const sub = this.state.subscriptions.find((s) => s.id === subscriptionId);
      if (!sub) throw new HttpError(404, '订阅不存在或已删除');
      const groupIds = this.state.nodes.filter((n) => n.subscriptionId === subscriptionId).map((n) => n.id);
      ids = [...new Set([...ids, ...groupIds])];
    }
    const existing = new Map(this.state.nodes.map((n) => [n.id, n]));
    const targetIds = ids.filter((id) => existing.has(id));
    if (!targetIds.length && !(subscriptionId && deleteSubscriptionFlag)) {
      throw new HttpError(404, '未找到要删除的节点');
    }
    const targetSet = new Set(targetIds);
    const removedNames = targetIds.map((id) => existing.get(id).name);
    let subscriptionDeleted = false;
    await this._mutateState(() => {
      this.state.nodes = this.state.nodes.filter((n) => !targetSet.has(n.id));
      if (subscriptionId && deleteSubscriptionFlag) {
        this.state.subscriptions = this.state.subscriptions.filter((s) => s.id !== subscriptionId);
        subscriptionDeleted = true;
      }
      if (removedNames.includes(this.state.settings.selectedNode)) {
        const alt = this._enabledNodes()[0];
        this.state.settings.selectedNode = alt ? alt.name : '';
      }
    });
    this._engineLog(
      `批量删除节点：${targetIds.length} 个${subscriptionDeleted ? `，并移除订阅记录 ${subscriptionId}` : subscriptionId ? `（保留订阅记录 ${subscriptionId}）` : ''}`,
    );
    return {
      nodes: this._nodeItems(),
      subscriptions: this._subscriptionViews(),
      deleted: targetIds.length,
      deletedIds: targetIds,
      subscriptionDeleted,
    };
  }

  async testNodeDownloadSpeed(id, options = {}) {
    const current = this.state.nodes.find(n => n.id === id);
    if (!current || current.enabled === false) throw new HttpError(400, '节点不存在或已停用');
    const node = mieruFront.testNode(mieruFront.resolve(this.state),current);
    const pingUrl = options.pingUrl || this.settings.testUrl || probe.PING_URL;
    if (typeof pingUrl !== 'string' || !/^https?:\/\//i.test(pingUrl) || pingUrl.length > 1000)
      throw new HttpError(400, '延迟测试地址不是有效的 URL');
    const url = options.url || probe.DOWNLOAD_URL;
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url) || url.length > 1000)
      throw new HttpError(400, '测速地址不是有效的 URL');
    const timeout = Math.min(60000, Math.max(10000, Math.floor(Number(options.timeoutMs)) || 10000));
    return this._runProbe({ batchId: options.batchId, nodeId: id, mixed: options.mixed === true }, async (signal, progress) => {
      let delay = 0, speed, failure;
      const failures = [];
      try {
        speed = await this._withProbeCore([node], async ([port]) => {
          delay = await probe.realPing(port, pingUrl, signal, 5000, reason => { failures[0] ||= reason; });
          if (!delay) throw Error('节点延迟测试失败');
          progress.delay = delay;
          return probe.download(port, url, timeout, signal, result => { progress.mbps = result.mbps; });
        }, signal, failures);
      } catch (error) {
        signal.throwIfAborted();
        if (error.code === 'PROBE_CORE') throw error;
        if (error.code === 'PROBE_CONFIG') failures[0] = 'config';
        failure = error;
      }
      const testedAt = nowIso();
      await this._recordMeasurements([{ node, delay, failure: failures[0], speed: speed ? { ...speed, testedAt } : { failed: true, testedAt } }], signal);
      if (failure) throw new HttpError(502, '下载测速失败：' + (!delay && probe.failureLabels[failures[0]] || failure.message));
      return { nodeId: id, nodeName: node.displayName || node.name, downloadMbps: speed.mbps, downloadBytes: speed.bytes,
        durationMs: speed.durationMs, testedAt, url, delay };
    });
  }

  async _withProbeCore(nodes, measure, signal = this._probeAbort.signal, failures = [], makeConfig = probe.config, onFailure) {
    signal.throwIfAborted();
    let child, tempDir, measuring = false, exited = false;
    const onCancel = () => child?.kill('SIGTERM');
    const used = new Set();
    try {
      const bin = this.coreBin();
      tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pbox-speed-'));
      let attempts = 0;
      while (used.size <= nodes.length) {
        if (++attempts > nodes.length * 2 + 16) throw Error('无法分配测速端口');
        signal.throwIfAborted();
        const port = await findFreePort();
        if (this._probePorts.has(port)) continue;
        this._probePorts.add(port);
        used.add(port);
      }
      const [controllerPort, ...ports] = used;
      const secret = crypto.randomBytes(18).toString('hex');
      const config = makeConfig(nodes, ports, controllerPort, secret);
      const configPath = path.join(tempDir, 'speed-config.json');
      await fsp.writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
      const checked = await runCommand(bin, ['check', '-c', configPath], 15_000, signal);
      if (!checked.ok) {
        if (checked.exited) throw Object.assign(new Error('测速配置校验失败'), { code: 'PROBE_CONFIG' });
        throw new Error('无法执行测速核心校验');
      }
      signal.throwIfAborted();
      const env = { ...process.env };
      delete env.PBOX_TUN_SESSION;
      child = spawn(bin, ['run', '-c', configPath], {
        cwd: tempDir,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      signal.addEventListener('abort', onCancel, { once: true });
      const started = Date.now();
      probe.probeLog(child.stdout, failures, nodes.length, onFailure);
      probe.probeLog(child.stderr, failures, nodes.length, onFailure);
      child.once('error', () => { exited = true; });
      child.once('exit', () => { exited = true; });
      let ready = false;
      const readyDeadline = Date.now() + 15_000;
      while (Date.now() < readyDeadline) {
        signal.throwIfAborted();
        if (exited) break;
        try {
          const probe = await requestJson(controllerPort, '/version', {
            headers: { Authorization: `Bearer ${secret}` },
            timeout: 800,
            signal,
          });
          if (probe.status === 200) {
            ready = true;
            break;
          }
        } catch {
          /* not ready yet */
        }
        await sleep(80);
      }
      if (!ready) {
        throw new Error('临时测速核心启动失败');
      }
      await probeSleep(Math.max(0, 1000 - (Date.now() - started)), undefined, { signal });
      signal.throwIfAborted();
      if (exited) throw Error('临时测速核心提前退出');
      measuring = true;
      const result = await measure(ports);
      if (exited) throw Error('临时测速核心提前退出');
      return result;
    } catch (error) {
      signal.throwIfAborted();
      if (error.code === 'PROBE_CONFIG' || (measuring && !exited)) throw error;
      // A local startup failure is not evidence against any node. Never expose
      // filesystem paths or process diagnostics, or retry it once per outbound.
      throw Object.assign(new HttpError(502, probe.failureLabels.core), { code: 'PROBE_CORE' });
    } finally {
      signal.removeEventListener('abort', onCancel);
      if (child) {
        try {
          child.kill('SIGTERM');
        } catch {
          /* ignore */
        }
        await sleep(120);
        try {
          if (child.exitCode === null) child.kill('SIGKILL');
        } catch {
          /* ignore */
        }
      }
      for (const port of used) this._probePorts.delete(port);
      if (tempDir) {
        try {
          await fsp.rm(tempDir, { recursive: true, force: true });
        } catch {
          /* ignore */
        }
      }
    }
  }

  // ───────────────────────────── subscriptions ─────────────────────────────

  async _fetchSubscription(url, nameHint, sub, signal) {
    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch {
      throw new HttpError(400, '订阅地址不是有效的 URL');
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new HttpError(400, '订阅地址仅支持 http/https');
    }
    const old = sub ? this.state.nodes.filter(n=>n.subscriptionId===sub.id && !n.localOverride) : [];
    try {
      const {parsed,agent,supplemental} = await subscriptionInput.negotiate(url,this.coreBin(),old,sub?.preferredAgent,sub?.supplementalAgents,signal);
      return {list:parsed.nodes,skipped:parsed.skipped,agent,supplemental,errors:[...new Set(parsed.errors.map(importIssue))]};
    } catch (err) {
      if (err.name==='TimeoutError') throw new HttpError(502,'获取订阅超时（25 秒）');
      if (/^HTTP [0-9]{3}$/.test(err.message)) throw new HttpError(502,'订阅服务器返回 '+err.message);
      if (err instanceof TypeError) throw new HttpError(502,'获取订阅失败');
      throw new HttpError(400,importIssue(err));
    }
  }

  async listSubscriptions() {
    return { subscriptions: this._subscriptionViews() };
  }

  _checkSubscriptionRemoval(members, checkOnly = false) {
    if (this._speedTesting) throw Error('请等待测速完成或先取消测速');
    const ids=new Set(members.map(n=>n.id));
    const names=new Set(members.map(n=>n.name));
    const policy=egress.normalize(this.state.egress);
    if (this.running && !egress.following(policy) && names.has(this._selectedNodeName()))
      throw Error('请先切换到其他订阅的节点或断开连接');
    const bound=[...(egress.active(policy)?[policy.primary]:[]),
      ...(policy.enabled?policy.backups:[]), ...(policy.frontEnabled?policy.fronts:[]),
      ...policy.groups.flatMap(g=>g.fronts)];
    if (bound.some(id=>ids.has(id))) throw Error('请先在主备与前置代理中解除本组节点绑定');
    const target=value=>{
      const key=String(value || '').trim();
      return ids.has(key) || (names.has(key) && !/^(proxy|proxy-main|direct|block|reject)$/i.test(key));
    };
    if ([...getRouteGroups(this.state), ...this.state.routeGroups].some(g=>target(g.target) ||
        (Array.isArray(g.outbounds) && g.outbounds.some(target))) || this.state.customRules.some(r=>target(r.target)))
      throw Error('请先在分流规则中解除本组节点绑定');
    // Disabled sections can still contain old form values. Never change a live chain.
    if (!checkOnly && this.state.egress) {
      if (ids.has(policy.primary)) policy.primary='';
      policy.backups=policy.backups.filter(id=>!ids.has(id));
      policy.fronts=policy.fronts.filter(id=>!ids.has(id));
      this.state.egress=policy;
    }
    return ids;
  }

  async _disableSubscription(id) {
    const change={id,active:true,disabling:true};
    let removed;
    await this._mutateState(()=>{
      const sub=this.state.subscriptions.find(s=>s.id===id);
      if (!sub) throw Error('订阅不存在');
      if (sub.enabled===false) {
        this.subscriptionScheduler.invalidate(id);
        change.unchanged=true;
        return;
      }
      const members=this.state.nodes.filter(n=>n.subscriptionId===id);
      removed=this._checkSubscriptionRemoval(members);
      this.subscriptionScheduler.invalidate(id);
      const front=members.find(n=>n.id===sub.mieruFrontId);
      if (front) sub.frontFingerprint=providerKeys(front).identity;
      delete sub.mieruFrontId;
      Object.assign(sub,{enabled:false,nextUpdateAt:null,lastError:null,updateFailures:0});
      this.state.nodes=this.state.nodes.filter(n=>!removed.has(n.id));
    },change);
    if (removed) {
      this._deferredSubscriptions.delete(id);
      this.health.data.samples=this.health.data.samples.filter(s=>!removed.has(s.id));
      this.health.last.delete('sub:'+id);
      this.health.revision++;
      await this.health.flush();
    }
    const subscriptions=this._subscriptionViews();
    return {subscription:subscriptions.find(s=>s.id===id),subscriptions,nodes:this._nodeItems()};
  }

  async updateSubscription(id, input) {
    if (Object.hasOwn(input || {},'enabled')) {
      if (typeof input.enabled!=='boolean' || Object.keys(input).length!==1)
        throw new HttpError(400,'订阅开关参数错误');
      if (!input.enabled) return this._disableSubscription(id);
      // Start the job inside the operation queue, but release it during network I/O.
      const {job}=await this._exclusive(()=>{
        const subscriptions=this._subscriptionViews();
        const subscription=subscriptions.find(s=>s.id===id);
        if (!subscription) throw new HttpError(404,'订阅不存在');
        return {job:subscription.enabled===false ? this._queueSubscription(id,null,true) : {subscription,subscriptions}};
      });
      return job;
    }
    if (Object.hasOwn(input || {},'mieruFrontId')) {
      const front = input.mieruFrontId;
      if (typeof front !== 'string' || input.autoUpdateHours !== undefined) throw new HttpError(400,'请选择同一订阅中已启用的 VLESS 前置节点');
      const change={id,active:false};
      await this._mutateState(()=>{
        const sub=this.state.subscriptions.find(s=>s.id===id);
        if (!sub) throw Error('订阅不存在');
        if (sub.enabled===false) throw Error('订阅已关闭，请先开启');
        const peers=this.state.nodes.filter(n=>n.subscriptionId===id);
        const exits=peers.filter(n=>n.type==='mieru');
        if (front && !exits.length) throw Error('该订阅没有 Mieru 节点');
        if (front && !peers.some(n=>n.id===front && n.enabled!==false && n.type==='vless' && !n.config?.detour))
          throw Error('请选择同一订阅中已启用的 VLESS 前置节点');
        if (front) sub.mieruFrontId=front;
        else delete sub.mieruFrontId;
        delete sub.frontNeedsSetup;
        const policy=egress.normalize(this.state.egress);
        const linked=[...(policy.enabled?policy.backups:[]),...(egress.active(policy)?[policy.primary]:[])];
        const groups=getRouteGroups(this.state);
        change.active=exits.some(n=>n.name===this._selectedNodeName() || linked.includes(n.id) ||
          groups.some(g=>g.outbounds?.some(x=>x===n.name||x===n.id)||g.target===n.name||g.target===n.id) ||
          this.state.customRules?.some(r=>r.target===n.name||r.target===n.id));
      },change);
      const subscriptions=this._subscriptionViews();
      return {subscription:subscriptions.find(s=>s.id===id),subscriptions};
    }
    if (!validHours(input?.autoUpdateHours)) throw new HttpError(400,'订阅间隔必须为 0 至 87600 的整数小时');
    return this._exclusive(async () => {
      const s = this.state.subscriptions.find(x=>x.id===id);
      if (!s) throw new HttpError(404,'订阅不存在');
      const previous = {...s};
      Object.assign(s, schedule(input.autoUpdateHours));
      if (s.enabled===false) s.nextUpdateAt=null;
      try { await this._saveState(true); }
      catch (err) { Object.assign(s, previous); throw err; }
      const subscriptions = this._subscriptionViews();
      return {subscription: subscriptions.find(x=>x.id===id), subscriptions};
    });
  }

  async addSubscription(input) {
    if (input?.autoUpdateHours !== undefined && !validHours(input.autoUpdateHours))
      throw new HttpError(400,'订阅间隔必须为 0 至 87600 的整数小时');
    const url = String(input?.url || '').trim();
    if (!url) throw new HttpError(400, '请输入订阅地址');
    const name = String(input?.name || '').trim().slice(0, 80) || (() => {
      try {
        return new URL(url).hostname;
      } catch {
        return '订阅';
      }
    })();
    const fetched = await this._fetchSubscription(url, name);
    const id = `sub-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
    const stamp = nowIso();
    await this._mutateState(() => {
      this.state.subscriptions.push({ id, name, url, preferredAgent:fetched.agent, supplementalAgents:fetched.supplemental, enabled: true, createdAt: stamp, updatedAt: stamp, lastError: null, ...schedule(input.autoUpdateHours) });
      for (const item of fetched.list) {
        this.state.nodes.push(this._makeNode(item, { source: 'subscription', subscriptionId: id }));
      }
      if (!this.state.settings.selectedNode) {
        const first = this._enabledNodes()[0];
        if (first) this.state.settings.selectedNode = first.name;
      }
    }, {id,active:false});
    const subscription = this._subscriptionViews().find((s) => s.id === id) || null;
    return {
      nodes: this._nodeItems(),
      added: fetched.list.length,
      skipped: fetched.skipped,
      errors: fetched.errors?.slice(0,8),
      subscription,
      subscriptions: this._subscriptionViews(),
    };
  }

  refreshSubscription(id, stillValid) {
    if (this.state.subscriptions.find(s=>s.id===id)?.enabled===false)
      return Promise.reject(new HttpError(409,'订阅已关闭，请先开启'));
    return this._queueSubscription(id,stillValid,false);
  }

  _queueSubscription(id, stillValid, enabling) {
    return this.subscriptionScheduler.enqueue(id, async (currentJob,signal) => {
      const valid=()=>currentJob() && !this._shuttingDown && (!stillValid || stillValid());
      if (!valid()) throw new HttpError(409,'订阅计划已变化');
      const sub = structuredClone(this.state.subscriptions.find(s=>s.id===id));
      if (!sub) throw new HttpError(404, '订阅不存在');
      if ((sub.enabled===false)!==enabling) throw new HttpError(409,'订阅计划已变化');
      try {
        const fetched = await this._fetchSubscription(sub.url, sub.name, sub, signal);
        return await this._applySubscription(sub, fetched, valid, enabling);
      } catch (err) {
        if (enabling) throw new HttpError(502,'订阅开启失败，已保持关闭');
        await this._exclusive(async () => {
          const current=this.state.subscriptions.find(s=>s.id===id);
          if (!valid() || !current || current.enabled===false || current.url!==sub.url || current.updatedAt!==sub.updatedAt) return;
          current.lastError = /^订阅中的|^正在使用的节点/.test(err.message) ? err.message : '订阅刷新失败，已保留原配置';
          Object.assign(current, schedule(current.autoUpdateHours, Date.now(), Math.min(11,(current.updateFailures||0)+1)));
          await this._saveState();
        });
        throw err instanceof HttpError ? err : new HttpError(502,'订阅刷新失败');
      }
    });
  }

  async _applySubscription(sub, fetched, stillValid, enabling=false) {
    const id = sub.id;
    const change = { id, active:false };
    let frontNeedsSetup=false;
    await this._mutateState(() => {
      if(this._shuttingDown) throw new Error('应用正在退出');
      const liveSub = this.state.subscriptions.find((s) => s.id === id);
      if ((stillValid && !stillValid()) || !liveSub || sub.url!==liveSub.url || liveSub.updatedAt!==sub.updatedAt) throw new Error('恢复设置或订阅已变化');
      if ((liveSub.enabled===false)!==enabling) throw new Error('订阅已关闭，请先开启');
      if (enabling && !fetched.list?.length) throw new Error('订阅未返回可用节点');
      const old=new Map(this.state.nodes.filter(n=>n.subscriptionId===id).map(n=>[n.name,n]));
      const policy=egress.normalize(this.state.egress);
      const linked=new Set([...(policy.enabled?policy.backups:[]),...(policy.frontEnabled?policy.fronts:[]),
        ...(egress.active(policy)?[policy.primary]:[]),...policy.groups.flatMap(g=>g.fronts)]);
      for(const group of getRouteGroups(this.state)){

        for(const n of old.values())if(group.outbounds?.some(x=>x===n.name||x===n.id)||group.target===n.name||group.target===n.id)linked.add(n.id);
      }
      for(const n of old.values()){
        if(this.state.customRules?.some(r=>r.target===n.name || r.target===n.id))linked.add(n.id);
      }
      const selected = !egress.following(policy) && old.get(this._selectedNodeName());
      change.active = !!selected || [...old.values()].some(n=>linked.has(n.id));
      if(liveSub.mieruFrontId)linked.add(liveSub.mieruFrontId);
      // Resolve stable identities before allocating names. A recycled display
      // name alone never grants access to existing route / failover targets.
      const peers = [...old.values()];
      const claimed = new Set();
      const rows = fetched.list.map(item=>({item}));
      const signatures = new Map();
      const index = (items, key) => {
        const map = new Map();
        for (const item of items) {
          const k = key(item);
          map.set(k, map.has(k) ? null : item);
        }
        return map;
      };
      const keys = n => {
        if (!signatures.has(n)) signatures.set(n, n.localOverride || providerKeys(n));
        return signatures.get(n);
      };
      const credential = n => keys(n).credential;
      const bind = (key, unique = false) => {
        const prev=index(peers,key);
        const next=index(fetched.list,key);
        for(const row of rows) {
          if(row.prior) continue;
          const k=key(row.item), prior=prev.get(k);
          if (!prior || claimed.has(prior.id) || next.get(k)!==row.item) continue;
          if (unique && linked.has(prior.id) && credential(prior)!==credential(row.item)) continue;
          row.prior=prior;
          claimed.add(prior.id);
        }
      };
      bind(n=>keys(n).identity);
      bind(n=>keys(n).namedCredential);
      bind(credential);
      bind(n=>keys(n).namedEndpoint,true);
      // Keep unmatched overrides local to this subscription until explicitly
      // deleted. A changed provider endpoint is a separate, untrusted record.
      const unmatched = peers.filter(n => (n.localOverride || fetched.errors?.length) && !claimed.has(n.id));
      if (unmatched.some(n=>!n.localOverride)) fetched.errors.unshift('部分节点解析失败，已保留未匹配的原节点');
      for (const n of unmatched) claimed.add(n.id);
      if (this.running && selected && !claimed.has(selected.id))
        throw new Error('正在使用的节点已从订阅移除，请先切换节点或断开连接后重试');
      for (const n of peers) if(linked.has(n.id)&&!claimed.has(n.id)) throw new Error('订阅中的策略节点已移除或地址变更，请先重新配置主备或前置');
      const keep = this.state.nodes.filter(n=>n.subscriptionId!==id);
      const reserved = new Set([...keep,...peers.filter(n=>claimed.has(n.id))].map(n=>n.name));
      this.state.nodes = [...keep, ...unmatched];
      for (const {item,prior} of rows) {
        if (prior?.localOverride) {
          const local = providerKeys(prior);
          const incoming = providerKeys(item);
          // Follow a provider short-ID rotation only on the original endpoint
          // with untouched REALITY settings and unchanged verification keys.
          const reality = prior.config.tls?.reality, next = item.config.tls?.reality;
          const followsProvider = local.reality === prior.localOverride.reality;
          if (reality && next && followsProvider && local.credential === incoming.credential &&
              isDeepStrictEqual({...reality,short_id:null}, {...next,short_id:null})) {
            prior.config.tls.reality = deepClone(next);
          }
          prior.localOverride = incoming;
          this.state.nodes.push(prior);
          continue;
        }
        let name = prior?.name || item.name;
        if (!prior) {
          let i=2;
          while(reserved.has(name)) name=item.name+' '+i++;
        }
        reserved.add(name);
        const displayName = prior ? prior.displayName || prior.name : item.name;
        const fresh=this._makeNode(item,{name,displayName,source:'subscription',subscriptionId:id});
        if (prior) {
          fresh.id=prior.id;
          if (prior.measurement) fresh.measurement = prior.measurement;
          fresh.enabled=prior.enabled;
          fresh.createdAt=prior.createdAt;
        }
        this.state.nodes.push(fresh);
      }
      if (enabling) {
        liveSub.enabled=true;
        if (liveSub.frontFingerprint) {
          const peers=this.state.nodes.filter(n=>n.subscriptionId===id);
          const fronts=peers.filter(n=>n.type==='vless' && !n.config.detour && providerKeys(n).identity===liveSub.frontFingerprint);
          if (fronts.length===1) liveSub.mieruFrontId=fronts[0].id;
          else liveSub.frontNeedsSetup=true;
          delete liveSub.frontFingerprint;
        }
        frontNeedsSetup=!!liveSub.frontNeedsSetup;
      }
      if (fetched.agent) {
        liveSub.preferredAgent = fetched.agent;
        liveSub.supplementalAgents = fetched.supplemental;
      }
      liveSub.updatedAt = nowIso();
      Object.assign(liveSub, schedule(liveSub.autoUpdateHours));
      liveSub.lastError = null;
      if (!this._enabledNodes().some((n) => n.name === this.state.settings.selectedNode)) {
        const next = this._enabledNodes()[0];
        this.state.settings.selectedNode = next ? next.name : '';
      }
    }, change);
    this.health.revision++;
    return {
      ...(frontNeedsSetup ? {frontNeedsSetup:true} : {}),
      nodes: this._nodeItems(),
      added: fetched.list.length,
      skipped: fetched.skipped,
      errors: fetched.errors?.slice(0,8),
      subscriptions: this._subscriptionViews(),
      subscription: this._subscriptionViews().find((s) => s.id === id) || null,
    };
  }

  async deleteSubscription(id) {
    const sub = this.state.subscriptions.find((s) => s.id === id);
    if (!sub) throw new HttpError(404, '订阅不存在');
    await this._mutateState(() => {
      this.state.nodes = this.state.nodes.filter((n) => n.subscriptionId !== id);
      this.state.subscriptions = this.state.subscriptions.filter((s) => s.id !== id);
      if (!this._enabledNodes().some((n) => n.name === this.state.settings.selectedNode)) {
        const next = this._enabledNodes()[0];
        this.state.settings.selectedNode = next ? next.name : '';
      }
    });
    return { nodes: this._nodeItems(), subscriptions: this._subscriptionViews() };
  }

  // ───────────────────────────── routing groups / custom rules ─────────────────────────────

  _knownRulesetTags() {
    try {
      return new Set(
        fs
          .readdirSync(this.singboxRulesDir)
          .filter((f) => f.endsWith('.srs'))
          .map((f) => f.slice(0, -4)),
      );
    } catch {
      return new Set();
    }
  }

  _routeGroupsResponse() {
    const groups = getRouteGroups(this.state).map((g) => ({
      id: g.id,
      name: g.name,
      description: g.description || '',
      icon: g.icon || 'route',
      enabled: g.enabled !== false,
      target: g.target || 'proxy',
      ruleCount: Array.isArray(g.srs) ? g.srs.length : 0,
      srs: Array.isArray(g.srs) ? [...g.srs] : [],
      category: g.category,
      tag: g.tag,
      order: g.order,
      custom: !!g.custom,
      rules: Array.isArray(g.rules) ? g.rules.map((r) => ({ ...r })) : [],
      outbounds: Array.isArray(g.outbounds) ? [...g.outbounds] : [],
      testUrl: g.testUrl || '',
      interval: g.interval || '3m',
      tolerance: Number.isFinite(Number(g.tolerance)) ? Number(g.tolerance) : 50,
      loadBalanceEnabled: !!g.loadBalanceEnabled,
      loadBalanceStrategy: g.loadBalanceStrategy || 'round-robin',
      mode: g.mode,
    }));
    const customRules = getCustomRules(this.state).map((r) => ({
      id: r.id,
      type: r.type,
      value: r.value,
      target: r.target,
      enabled: r.enabled !== false,
    }));
    return { groups, customRules };
  }

  _validateRuleItem(input) {
    const type = String(input?.type || '').trim();
    const value = String(input?.value || '').trim();
    if (!CUSTOM_RULE_TYPES.includes(type)) throw new HttpError(400, '不支持的自定义规则类型');
    if (!value) throw new HttpError(400, '规则内容不能为空');
    if (value.length > 250) throw new HttpError(400, '规则内容过长');
    if (/[\x00-\x1f\x7f]/.test(value)) throw new HttpError(400, '规则中不能包含控制字符');
    if (type === 'process_name' && /[\\/]/.test(value)) throw new HttpError(400, '进程名不含目录，请改用进程路径');
    if (type === 'process_path' && !/^(?:[a-zA-Z]:[\\/]|\/).+/.test(value)) throw new HttpError(400, '请使用进程的完整绝对路径');
    if (type === 'ip_cidr') {
      for (const part of value.split(',').map((v) => v.trim()).filter(Boolean)) {
        if (!/^[0-9a-fA-F:.]+(\/\d{1,3})?$/.test(part)) {
          throw new HttpError(400, 'CIDR 格式不正确，例如 10.0.0.0/8');
        }
      }
    }
    return { type, value };
  }

  _validateRouteTarget(target) {
    const raw = String(target == null ? '' : target).trim();
    // A custom rule may target a routing group (by hidden tag or id).
    const group = getRouteGroups(this.state).find((g) => g.tag === raw || g.id === raw);
    if (group) return group.tag;
    if (['proxy', 'direct', 'reject'].includes(raw)) return raw;
    const byId = this.state.nodes.find((n) => n.id === raw);
    if (byId) return byId.id;
    const byName = this.state.nodes.find((n) => n.name === raw);
    if (byName) return byName.id;
    throw new HttpError(400, '无效的分流目标');
  }

  _validateGroupSrs(raw) {
    if (!Array.isArray(raw)) throw new HttpError(400, '规则集列表格式无效');
    if (raw.length > GROUP_SRS_LIMIT) throw new HttpError(400, `每个分组最多选择 ${GROUP_SRS_LIMIT} 个规则集`);
    for (const item of raw) {
      if (typeof item !== 'string') throw new HttpError(400, '规则集列表格式无效');
      const tag = item.trim().replace(/\.srs$/, '');
      if (!tag || tag.length > 64 || !/^[A-Za-z0-9@._!-]+$/.test(tag)) {
        throw new HttpError(400, `规则集名称无效：${String(item).slice(0, 80)}`);
      }
    }
    const tags = normalizeGroupSrs(raw);
    const known = this._knownRulesetTags();
    if (known.size > 0) {
      for (const tag of tags) {
        if (!known.has(tag)) throw new HttpError(400, `规则集不存在：${tag}`);
      }
    }
    return tags;
  }

  _validateGroupRules(raw) {
    if (!Array.isArray(raw)) throw new HttpError(400, '组内规则格式无效');
    if (raw.length > GROUP_RULE_LIMIT) throw new HttpError(400, `每个分组最多添加 ${GROUP_RULE_LIMIT} 条组内规则`);
    return raw.map((item) => {
      const clean = this._validateRuleItem(item);
      if (item && typeof item.id === 'string' && item.id.trim()) clean.id = item.id.trim().slice(0, 64);
      return clean;
    });
  }

  _validateGroupOutbounds(raw) {
    if (!Array.isArray(raw)) throw new HttpError(400, '节点绑定格式无效');
    if (raw.length > GROUP_OUTBOUND_LIMIT) throw new HttpError(400, `每个分组最多绑定 ${GROUP_OUTBOUND_LIMIT} 个节点`);
    const out = [];
    for (const item of raw) {
      if (typeof item !== 'string') throw new HttpError(400, '节点绑定格式无效');
      const name = item.trim();
      if (!name) continue;
      if (name.length > 120) throw new HttpError(400, '节点名称过长');
      if (!out.includes(name)) out.push(name);
    }
    return out;
  }

  /** Validate a create/update payload and return only the fields that were provided. */
  _validateGroupFields(input) {
    const raw = input && typeof input === 'object' ? input : {};
    const patch = {};
    if (raw.name !== undefined) {
      if (typeof raw.name !== 'string') throw new HttpError(400, '请输入分组名称');
      const trimmed = raw.name.trim();
      if (!trimmed) throw new HttpError(400, '请输入分组名称');
      if (trimmed.length > GROUP_NAME_MAX) throw new HttpError(400, `分组名称不能超过 ${GROUP_NAME_MAX} 个字符`);
      patch.name = cleanGroupName(trimmed);
    }
    if (raw.description !== undefined) {
      if (typeof raw.description !== 'string') throw new HttpError(400, '分组描述格式无效');
      const desc = raw.description.trim();
      if (desc.length > GROUP_DESC_MAX) throw new HttpError(400, `分组描述不能超过 ${GROUP_DESC_MAX} 个字符`);
      patch.description = desc;
    }
    if (raw.icon !== undefined) {
      if (typeof raw.icon !== 'string' || (raw.icon && !/^[a-z0-9-]{1,32}$/i.test(raw.icon.trim()))) {
        throw new HttpError(400, '分组图标无效');
      }
      patch.icon = raw.icon.trim() || 'route';
    }
    if (raw.enabled !== undefined) {
      patch.enabled = !(raw.enabled === false || raw.enabled === 0 || raw.enabled === '0' || raw.enabled === 'false');
    }
    if (raw.category !== undefined) {
      if (!GROUP_CATEGORIES.includes(raw.category)) throw new HttpError(400, '分组用途无效');
      patch.category = raw.category;
    }
    if (raw.srs !== undefined) patch.srs = this._validateGroupSrs(raw.srs);
    if (raw.rules !== undefined) patch.rules = this._validateGroupRules(raw.rules);
    if (raw.outbounds !== undefined) patch.outbounds = this._validateGroupOutbounds(raw.outbounds);
    if (raw.testUrl !== undefined) {
      const value = String(raw.testUrl == null ? '' : raw.testUrl).trim();
      if (value && !isValidGroupTestUrl(value)) {
        throw new HttpError(400, '自动测速地址需为 http(s) URL（最长 300 字符）');
      }
      patch.testUrl = value;
    }
    if (raw.interval !== undefined) {
      const value = String(raw.interval == null ? '' : raw.interval).trim();
      if (value && !isValidGroupInterval(value)) throw new HttpError(400, '自动测速间隔格式无效（如 3m / 60s）');
      patch.interval = value || '3m';
    }
    if (raw.tolerance !== undefined) {
      const n = Number(raw.tolerance);
      if (!Number.isFinite(n) || n < 0 || n > 1000) throw new HttpError(400, '自动测速容差需在 0–1000 ms 之间');
      patch.tolerance = Math.round(n);
    }
    if (raw.loadBalanceEnabled !== undefined) {
      patch.loadBalanceEnabled = !(raw.loadBalanceEnabled === false || raw.loadBalanceEnabled === 0 || raw.loadBalanceEnabled === '0' || raw.loadBalanceEnabled === 'false');
    }
    if (raw.loadBalanceStrategy !== undefined) {
      if (!LOAD_BALANCE_STRATEGIES.includes(raw.loadBalanceStrategy)) throw new HttpError(400, '负载均衡策略无效');
      patch.loadBalanceStrategy = normalizeLoadBalanceStrategy(raw.loadBalanceStrategy);
    }

    // Backward compatibility: old clients send `{target}` (proxy/direct/reject/node id|name).
    if (raw.target !== undefined && raw.category === undefined && raw.outbounds === undefined) {
      const target = String(raw.target == null ? '' : raw.target).trim();
      const lower = target.toLowerCase();
      if (lower === 'proxy') {
        if (patch.category === undefined) patch.category = 'proxy';
        if (patch.outbounds === undefined) patch.outbounds = [];
      } else if (lower === 'direct') {
        patch.category = 'direct';
      } else if (lower === 'reject' || lower === 'block') {
        patch.category = 'block';
      } else if (target) {
        const node = this.state.nodes.find((n) => n.id === target || n.name === target);
        if (!node) throw new HttpError(400, '无效的分流目标');
        patch.category = 'proxy';
        patch.outbounds = [node.name];
      }
    }
    return patch;
  }

  _groupEntryFrom(group) {
    const entry = {
      id: group.id,
      name: group.name,
      description: group.description || '',
      icon: group.icon || 'route',
      enabled: group.enabled !== false,
      category: group.category || 'proxy',
      srs: Array.isArray(group.srs) ? [...group.srs] : [],
      rules: Array.isArray(group.rules) ? group.rules.map((r) => ({ ...r })) : [],
      outbounds: Array.isArray(group.outbounds) ? [...group.outbounds] : [],
      testUrl: group.testUrl || '',
      interval: group.interval || '3m',
      tolerance: Number.isFinite(Number(group.tolerance)) ? Number(group.tolerance) : 50,
      loadBalanceEnabled: !!group.loadBalanceEnabled,
      loadBalanceStrategy: group.loadBalanceStrategy || 'round-robin',
      order: Number.isFinite(Number(group.order)) ? Number(group.order) : 0,
    };
    if (group.custom) entry.custom = true;
    return entry;
  }

  _storeRouteGroupEntry(entry) {
    const idx = this.state.routeGroups.findIndex((g) => g && g.id === entry.id);
    if (idx >= 0) this.state.routeGroups[idx] = entry;
    else this.state.routeGroups.push(entry);
  }

  async createRouteGroup(input) {
    const patch = this._validateGroupFields(input || {});
    if (!patch.name) throw new HttpError(400, '请输入分组名称');
    if (!patch.category) throw new HttpError(400, '请选择分组用途');
    const existing = getRouteGroups(this.state);
    const maxOrder = existing.reduce((m, g) => Math.max(m, Number(g.order) || 0), 0);
    const id = `grp-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
    const next = {
      id,
      name: patch.name,
      description: patch.description || '',
      icon: patch.icon || 'route',
      enabled: patch.enabled !== undefined ? patch.enabled : true,
      category: patch.category,
      srs: patch.srs || [],
      rules: patch.rules || [],
      outbounds: patch.outbounds || [],
      testUrl: patch.testUrl || '',
      interval: patch.interval || '3m',
      tolerance: patch.tolerance !== undefined ? patch.tolerance : 50,
      loadBalanceEnabled: patch.loadBalanceEnabled !== undefined ? patch.loadBalanceEnabled : false,
      loadBalanceStrategy: patch.loadBalanceStrategy || 'round-robin',
      custom: true,
      order: maxOrder + 1,
    };
    if (next.category !== 'proxy') {
      next.outbounds = [];
      next.testUrl = '';
      next.loadBalanceEnabled = false;
      next.loadBalanceStrategy = 'round-robin';
    }
    await this._mutateState(() => {
      this._storeRouteGroupEntry(this._groupEntryFrom(next));
    });
    return this._routeGroupsResponse();
  }

  async updateRouteGroup(id, patchInput) {
    const current = getRouteGroups(this.state).find((g) => g.id === id);
    if (!current) throw new HttpError(404, '分流分组不存在');
    const patch = this._validateGroupFields(patchInput || {});
    const next = {
      id: current.id,
      name: patch.name !== undefined ? patch.name : current.name,
      description: patch.description !== undefined ? patch.description : current.description || '',
      icon: patch.icon !== undefined ? patch.icon : current.icon || 'route',
      enabled: patch.enabled !== undefined ? patch.enabled : current.enabled !== false,
      category: patch.category !== undefined ? patch.category : current.category || 'proxy',
      srs: patch.srs !== undefined ? patch.srs : [...(current.srs || [])],
      rules: patch.rules !== undefined ? patch.rules : (current.rules || []).map((r) => ({ ...r })),
      outbounds: patch.outbounds !== undefined ? patch.outbounds : [...(current.outbounds || [])],
      testUrl: patch.testUrl !== undefined ? patch.testUrl : current.testUrl || '',
      interval: patch.interval !== undefined ? patch.interval : current.interval || '3m',
      tolerance: patch.tolerance !== undefined ? patch.tolerance : Number.isFinite(Number(current.tolerance)) ? Number(current.tolerance) : 50,
      loadBalanceEnabled: patch.loadBalanceEnabled !== undefined ? patch.loadBalanceEnabled : !!current.loadBalanceEnabled,
      loadBalanceStrategy: patch.loadBalanceStrategy !== undefined ? patch.loadBalanceStrategy : current.loadBalanceStrategy || 'round-robin',
      custom: !!current.custom,
      order: Number.isFinite(Number(current.order)) ? Number(current.order) : 0,
    };
    if (next.category !== 'proxy') {
      // Web parity: direct/block groups never carry node bindings.
      next.outbounds = [];
      next.testUrl = '';
      next.loadBalanceEnabled = false;
      next.loadBalanceStrategy = 'round-robin';
    }
    await this._mutateState(() => {
      this._storeRouteGroupEntry(this._groupEntryFrom(next));
    });
    return this._routeGroupsResponse();
  }

  async deleteRouteGroup(id) {
    const current = getRouteGroups(this.state).find((g) => g.id === id);
    if (!current) throw new HttpError(404, '分流分组不存在');
    await this._mutateState(() => {
      if (!PRESET_IDS.has(id)) {
        this.state.routeGroups = this.state.routeGroups.filter((g) => g && g.id !== id);
        return;
      }
      const idx = this.state.routeGroups.findIndex((g) => g && g.id === id);
      if (idx >= 0) this.state.routeGroups[idx] = { ...this.state.routeGroups[idx], id, deleted: true };
      else this.state.routeGroups.push({ id, deleted: true });
    });
    return this._routeGroupsResponse();
  }

  async reorderRouteGroups(input) {
    const ids = Array.isArray(input) ? input : Array.isArray(input?.ids) ? input.ids : null;
    const current = getRouteGroups(this.state);
    if (!ids || ids.length !== current.length) throw new HttpError(400, '分组顺序无效，请刷新后重试');
    const currentIds = current.map((g) => g.id);
    const seen = new Set();
    for (const id of ids) {
      if (typeof id !== 'string' || !currentIds.includes(id) || seen.has(id)) {
        throw new HttpError(400, '分组顺序无效，请刷新后重试');
      }
      seen.add(id);
    }
    const orderById = new Map(ids.map((id, index) => [id, index]));
    await this._mutateState(() => {
      for (const g of current) {
        const order = orderById.get(g.id);
        const idx = this.state.routeGroups.findIndex((e) => e && e.id === g.id);
        if (idx >= 0) this.state.routeGroups[idx] = { ...this.state.routeGroups[idx], id: g.id, order };
        else this.state.routeGroups.push({ id: g.id, order });
      }
    });
    return this._routeGroupsResponse();
  }

  async resetRouteGroups() {
    await this._mutateState(() => {
      this.state.routeGroups = [];
    });
    return this._routeGroupsResponse();
  }

  _validateCustomRule(input) {
    const clean = this._validateRuleItem(input || {});
    let target;
    try {
      target = this._validateRouteTarget(String(input?.target || 'proxy'));
    } catch {
      throw new HttpError(400, '请选择规则目标');
    }
    return { ...clean, target };
  }

  async addCustomRule(input) {
    const clean = this._validateCustomRule(input);
    await this._mutateState(() => {
      this.state.customRules.push({
        id: `rule-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
        ...clean,
        enabled: true,
      });
    });
    return this._routeGroupsResponse();
  }

  async updateCustomRule(id, patch) {
    const existing = this.state.customRules.find((r) => r.id === id);
    if (!existing) throw new HttpError(404, '自定义规则不存在');
    if (typeof patch?.enabled !== 'boolean') throw new HttpError(400, '仅支持启用或停用自定义规则');
    await this._mutateState(() => {
      const target = this.state.customRules.find((r) => r.id === id);
      if (target) target.enabled = patch.enabled;
    });
    return this._routeGroupsResponse();
  }

  async deleteCustomRule(id) {
    if (!this.state.customRules.some((r) => r.id === id)) throw new HttpError(404, '自定义规则不存在');
    await this._mutateState(() => {
      this.state.customRules = this.state.customRules.filter((r) => r.id !== id);
    });
    return this._routeGroupsResponse();
  }

  async toggleRule(index, disabled) {
    const groups = getRouteGroups(this.state);
    const custom = getCustomRules(this.state);
    const count = groups.length + custom.length;
    const n = Number(index);
    if (!Number.isInteger(n) || n < 0 || n >= count) throw new HttpError(400, '规则索引无效');
    if (n < groups.length) {
      await this.updateRouteGroup(groups[n].id, { enabled: !disabled });
    } else {
      const rule = custom[n - groups.length];
      await this._mutateState(() => {
        const t = this.state.customRules.find((r) => r.id === rule.id);
        if (t) t.enabled = !disabled;
      });
    }
    return { ok: true };
  }

  _rulesList() {
    const names = new Map(this.state.nodes.map((n) => [n.id, n.name]));
    const groups = getRouteGroups(this.state);
    const groupNames = new Map();
    for (const g of groups) {
      groupNames.set(g.tag, g.name);
      groupNames.set(g.id, g.name);
    }
    const label = (t) =>
      t === 'proxy' ? '代理' : t === 'direct' ? '直连' : t === 'reject' ? '拦截' : groupNames.get(t) || names.get(t) || t;
    const out = [];
    for (const g of groups) {
      out.push({
        index: out.length,
        type: 'rule_set',
        payload: (g.srs || []).join(', ') || g.name,
        proxy: label(g.tag),
        extra: { disabled: g.enabled === false, group: g.name, category: g.category, mode: g.mode, outbounds: g.outbounds || [] },
      });
      for (const r of g.rules || []) {
        out.push({
          index: out.length,
          type: r.type,
          payload: r.value,
          proxy: label(g.tag),
          extra: { disabled: g.enabled === false, group: g.name, grouped: true },
        });
      }
    }
    for (const r of getCustomRules(this.state)) {
      out.push({
        index: out.length,
        type: r.type,
        payload: r.value,
        proxy: label(r.target),
        extra: { disabled: r.enabled === false },
      });
    }
    return out;
  }

  // ───────────────────────────── system proxy ─────────────────────────────

  async _claimProxy(port) {
    if(!this._lease||!this.running||this.settings.tun||port!==this.settings.mixedPort)
      throw new HttpError(400,'请先启动非 TUN 核心，并使用当前混合端口');
    const before=deepClone(this.state.systemProxy);
    try{
      await this._lease.enable(port);
      this.state.systemProxy={enabled:true,host:'127.0.0.1',port};
      await this._saveState(true);
    }catch(err){
      if(!before.enabled){
        try{await this._lease.restore();this.state.systemProxy=before}
        catch{this.state.systemProxy={enabled:true,pending:true,host:'127.0.0.1',port}}
      }
      throw err;
    }
    return this.getSystemProxyStatus();
  }

  async _releaseProxy(){
    try{
      if(this._lease){
        const conflicts=await this._lease.restore();
        if(conflicts)this._engineLog('检测到用户修改的系统代理，已保留手动设置');
      }
      this.state.systemProxy={enabled:false,host:'127.0.0.1',port:this.settings.mixedPort};
      await this._saveState(true);
    }catch(err){
      this.state.systemProxy={...this.state.systemProxy,enabled:true,pending:true};
      await this._saveState();
      throw err;
    }
    return this.getSystemProxyStatus();
  }

  async getSystemProxyStatus(){
    const sp=this.state.systemProxy||{};
    return {enabled:!!sp.enabled,pending:!!sp.pending,host:'127.0.0.1',port:sp.port||this.settings.mixedPort};
  }

  async enableSystemProxy(host,port){
    if(host!=='127.0.0.1')throw new HttpError(400,'仅允许本机系统代理');
    return this._exclusive(()=>this._claimProxy(port));
  }

  disableSystemProxy(){return this._exclusive(()=>this._releaseProxy())}

  // ───────────────────────────── DNS configuration ─────────────────────────────

  _validateDnsPatch(patch, base) {
    const merged = { ...base };
    const checkBool = (key) => {
      if (!(key in patch)) return;
      if (typeof patch[key] !== 'boolean') throw new HttpError(400, `${key} 必须是布尔值`);
      merged[key] = patch[key];
    };
    const checkStr = (key, { required = false, max = 253, cidr = false } = {}) => {
      if (!(key in patch)) return;
      if (typeof patch[key] !== 'string') throw new HttpError(400, `${key} 必须是字符串`);
      const v = patch[key].trim();
      if (required && !v) throw new HttpError(400, `${key} 不能为空`);
      if (v.length > max) throw new HttpError(400, `${key} 过长`);
      if (!cidr && /[\s\u0000-\u001f\/\\]/.test(v)) throw new HttpError(400, `${key} 含有无效字符`);
      merged[key] = v;
    };
    const checkPort = (key) => {
      if (!(key in patch)) return;
      const n = Number(patch[key]);
      if (!Number.isInteger(n) || n < 1 || n > 65535) throw new HttpError(400, `${key} 必须是 1–65535 的整数`);
      merged[key] = n;
    };
    for (const key of ['enabled', 'proxyInDirect', 'enableIPv6', 'enableFakeIP', 'enableDNSHijack', 'enableDNSListen', 'disableCache']) checkBool(key);
    for (const key of ['proxyProtocol', 'directProtocol']) {
      if (key in patch) {
        if (!['https', 'tls', 'quic', 'udp', 'tcp'].includes(patch[key])) throw new HttpError(400, '无效的 DNS 协议');
        merged[key] = patch[key];
      }
    }
    if ('final' in patch) {
      if (!['proxy', 'direct'].includes(patch.final)) throw new HttpError(400, 'DNS 默认上游只能是 proxy 或 direct');
      merged.final = patch.final;
    }
    checkStr('proxyServer', { required: base.enabled !== false });
    checkStr('directServer', { required: base.enabled !== false });
    checkStr('proxyServer2');
    checkStr('proxyServer3');
    checkStr('directServer2');
    checkStr('directServer3');
    checkPort('proxyPort');
    checkPort('directPort');
    checkPort('dnsListenPort');
    checkStr('dnsListenAddress', { required: true, max: 120 });
    if (/[^A-Za-z0-9_.:\[\]-]/.test(merged.dnsListenAddress)) throw new HttpError(400, 'DNS 监听地址格式无效');
    for (const key of ['fakeipInet4Range', 'fakeipInet6Range']) {
      checkStr(key, { required: true, max: 80, cidr: true });
      if (merged[key] && !/^[0-9a-fA-F:.\/]+$/.test(merged[key])) throw new HttpError(400, 'FakeIP 范围格式无效');
    }
    if ('cacheCapacity' in patch) {
      const n = Number(patch.cacheCapacity);
      if (!Number.isInteger(n) || n < 16 || n > 8192) throw new HttpError(400, 'DNS 缓存容量必须是 16–8192 的整数');
      merged.cacheCapacity = n;
    }
    if (merged.proxyServer && !/^[A-Za-z0-9_.:\[\]-]+$/.test(merged.proxyServer)) throw new HttpError(400, '代理 DNS 服务器格式无效');
    if (merged.directServer && !/^[A-Za-z0-9_.:\[\]-]+$/.test(merged.directServer)) throw new HttpError(400, '直连 DNS 服务器格式无效');
    for (const key of ['proxyServer2', 'proxyServer3', 'directServer2', 'directServer3']) {
      if (merged[key] && !/^[A-Za-z0-9_.:\[\]-]+$/.test(merged[key])) throw new HttpError(400, '备用 DNS 服务器格式无效');
    }
    try {
      return this._dnsHelper().normalizeDnsConfig(merged);
    } catch (err) {
      throw new HttpError(400, `DNS 配置无效：${err.message || err}`);
    }
  }

  getDnsConfig() {
    return { dns: deepClone(this.state.dns || this._dnsHelper().DEFAULT_DNS) };
  }

  async _applyDnsChange(patch, { reset = false } = {}) {
    return this._exclusive(async () => {
      const prev = deepClone(this.state.dns);
      const wasRunning = this.running;
      let next;
      try {
        next = reset ? this._validateDnsPatch({}, this._dnsHelper().DEFAULT_DNS) : this._validateDnsPatch(patch || {}, prev);
      } catch (err) {
        throw err instanceof HttpError ? err : new HttpError(400, err.message || String(err));
      }
      if(next.enabled&&next.enableDNSListen&&[this.settings.mixedPort,this.settings.httpPortEnabled&&this.settings.httpPort,this.settings.socksPortEnabled&&this.settings.socksPort].includes(next.dnsListenPort))
        throw new HttpError(400,'DNS 监听端口与代理端口冲突');
      if (!reset && JSON.stringify(next) === JSON.stringify(prev)) {
        return { dns: deepClone(next), status: this.getStatus() };
      }
      if(wasRunning){
        this.state.dns=next;
        try{await this._writeRuntimeConfig(true,true)}finally{this.state.dns=prev}
        await this._stopCoreLow();
      }
      this.state.dns=next;
      try{
        if(wasRunning)await this._startCoreLow();
        else if(this._enabledNodes().length)await this._writeRuntimeConfig(true);
        await this._saveState(true);
        this._engineLog('DNS 设置已更新');
        return { dns: deepClone(next), status: this.getStatus() };
      } catch (err) {
        this._engineLog(`应用 DNS 设置失败，正在回滚：${err.message || err}`);
        if(this.running||this.child)await this._stopCoreLow();
        this.state.dns = prev;
        await this._saveState().catch(() => {});
        try {
          if (this._enabledNodes().length > 0) await this._writeRuntimeConfig(false);
          if (wasRunning) await this._startCoreLow();
        } catch (rollbackErr) {
          this._engineLog(`DNS 回滚核心失败：${rollbackErr.message || rollbackErr}`);
        }
        throw new HttpError(400, err.message || String(err));
      }
    });
  }

  updateDnsConfig(patch) {
    return this._applyDnsChange(patch && typeof patch === 'object' ? patch : {});
  }

  resetDnsConfig() {
    return this._applyDnsChange({}, { reset: true });
  }

  _typeNameFromCode(code, fallback) {
    const map = {
      1: 'A', 2: 'NS', 5: 'CNAME', 6: 'SOA', 12: 'PTR', 15: 'MX', 16: 'TXT',
      28: 'AAAA', 33: 'SRV', 64: 'SVCB', 65: 'HTTPS', 257: 'CAA',
    };
    if (typeof code === 'number' && map[code]) return map[code];
    if (typeof code === 'string') return code.toUpperCase();
    return fallback || '';
  }

  _extractDnsAnswers(data, fallbackType) {
    const records = Array.isArray(data && (data.Answer || data.answer || data.answers))
      ? data.Answer || data.answer || data.answers
      : [];
    const out = [];
    for (const rec of records) {
      if (!rec) continue;
      if (typeof rec === 'string') {
        out.push(rec);
        continue;
      }
      const type = this._typeNameFromCode(rec.type ?? rec.Type ?? rec.recordType, fallbackType);
      const value = rec.data ?? rec.Data ?? rec.value ?? rec.address ?? rec.ip ?? '';
      const name = rec.name ?? rec.Name ?? '';
      if (value !== '') out.push(`${type ? `${type} ` : ''}${String(value)}${name ? ` (${String(name)})` : ''}`);
      else out.push(JSON.stringify(rec));
    }
    return out;
  }

  async queryDns(name, type = 'A') {
    const clean = String(name == null ? '' : name).trim().replace(/\.$/, '');
    const qtype = String(type || 'A').trim().toUpperCase();
    if (!clean || clean.length > 253 || !/^[A-Za-z0-9_]([A-Za-z0-9_.-]*[A-Za-z0-9_])?$/.test(clean)) {
      throw new HttpError(400, '请输入有效的域名，例如 example.com');
    }
    if (!['A', 'AAAA', 'CNAME', 'TXT', 'HTTPS', 'SVCB', 'MX'].includes(qtype)) {
      throw new HttpError(400, '不支持的查询类型');
    }
    const started = Date.now();
    if (this.running) {
      let res;
      try {
        res = await this._coreRequest(
          'GET',
          `/dns/query?name=${encodeURIComponent(clean)}&type=${encodeURIComponent(qtype)}`,
          { timeout: 12_000 },
        );
      } catch (err) {
        throw new HttpError(502, `本机核心 DNS 查询失败：${err.message || err}`);
      }
      if (res.status !== 200 || !res.data || typeof res.data !== 'object') {
        const msg =
          (res.data && (res.data.message || res.data.error)) ||
          (typeof res.data === 'string' && res.data.slice(0, 160)) ||
          `核心返回 HTTP ${res.status}`;
        throw new HttpError(502, `本机核心 DNS 查询失败：${msg}`);
      }
      return {
        name: clean,
        type: qtype,
        elapsedMs: Date.now() - started,
        source: 'core',
        answers: this._extractDnsAnswers(res.data, qtype),
        raw: res.data,
      };
    }
    // Offline fallback: system resolver (useful for comparing with core DNS).
    const dnsPromises = require('node:dns').promises;
    let answers = [];
    try {
      if (qtype === 'A') answers = (await dnsPromises.resolve4(clean)).map((v) => `A ${v}`);
      else if (qtype === 'AAAA') answers = (await dnsPromises.resolve6(clean)).map((v) => `AAAA ${v}`);
      else if (qtype === 'CNAME') answers = (await dnsPromises.resolveCname(clean)).map((v) => `CNAME ${v}`);
      else if (qtype === 'TXT') answers = (await dnsPromises.resolveTxt(clean)).map((v) => `TXT ${Array.isArray(v) ? v.join('') : v}`);
      else if (qtype === 'MX') answers = (await dnsPromises.resolveMx(clean)).map((v) => `MX ${v.exchange} (${v.priority})`);
      else throw new Error(`系统解析暂不支持 ${qtype} 类型`);
    } catch (err) {
      const code = err && err.code ? err.code : '';
      if (code === 'ENOTFOUND' || code === 'ENODATA') {
        return { name: clean, type: qtype, elapsedMs: Date.now() - started, source: 'system', answers: [] };
      }
      throw new HttpError(502, `系统 DNS 查询失败：${err.message || err}`);
    }
    return { name: clean, type: qtype, elapsedMs: Date.now() - started, source: 'system', answers };
  }

  // ───────────────────────────── active connections ─────────────────────────────

  _normalizeConnection(conn) {
    const meta = conn && conn.metadata && typeof conn.metadata === 'object' ? conn.metadata : {};
    const destPort = Number(meta.destinationPort ?? 0) || 0;
    const srcPort = Number(meta.sourcePort ?? 0) || 0;
    const chains = Array.isArray(conn?.chains) ? conn.chains.map((x) => String(x)).filter(Boolean) : [];
    const host = String(meta.host || meta.sniffHost || '').trim();
    const destIp = String(meta.destinationIP || '').trim();
    return {
      id: String(conn?.id || ''),
      host: host || destIp,
      destinationIP: destIp,
      destinationPort: destPort,
      network: String(meta.network || '').toLowerCase(),
      type: String(meta.type || conn?.type || '').toLowerCase(),
      sourceIP: String(meta.sourceIP || ''),
      sourcePort: srcPort,
      process: String(meta.processPath || meta.process || '').trim(),
      upload: Math.max(0, Number(conn?.upload) || 0),
      download: Math.max(0, Number(conn?.download) || 0),
      start: conn?.start ? String(conn.start) : '',
      rule: String(conn?.rule || conn?.rulePayload || '').trim(),
      chains,
      ...(meta.sniffHost ? { sniffHost: String(meta.sniffHost) } : {}),
    };
  }

  async getConnections() {
    if (!this.running) {
      return { connected: false, connections: [], uploadTotal: 0, downloadTotal: 0, updatedAt: Date.now() };
    }
    let res;
    try {
      res = await this._coreRequest('GET', '/connections', { timeout: 4500 });
    } catch (err) {
      throw new HttpError(502, `读取活动连接失败：${err.message || err}`);
    }
    if (res.status !== 200 || !res.data || typeof res.data !== 'object') {
      const msg = (res.data && (res.data.message || res.data.error)) || `HTTP ${res.status}`;
      throw new HttpError(502, `读取活动连接失败：${msg}`);
    }
    const raw = Array.isArray(res.data.connections) ? res.data.connections : [];
    const connections = raw
      .map((conn) => this._normalizeConnection(conn))
      .filter((conn) => conn.id)
      .slice(0, 300);
    return {
      connected: true,
      connections,
      uploadTotal: Math.max(0, Number(res.data.uploadTotal) || 0),
      downloadTotal: Math.max(0, Number(res.data.downloadTotal) || 0),
      ...(typeof res.data.memory === 'number' ? { memory: res.data.memory } : {}),
      updatedAt: Date.now(),
    };
  }

  async closeConnection(id) {
    if (!this.running) throw new HttpError(409, '代理未连接');
    const clean = String(id || '').trim();
    if (!clean || clean.length > 128 || /[\s\/?&#]/.test(clean)) throw new HttpError(400, '无效的连接 ID');
    const res = await this._coreRequest('DELETE', `/connections/${encodeURIComponent(clean)}`, { timeout: 5000 });
    if (res.status >= 200 && res.status < 300) return { ok: true };
    const msg = (res.data && (res.data.message || res.data.error)) || (typeof res.data === 'string' && res.data.slice(0, 120)) || `HTTP ${res.status}`;
    throw new HttpError(502, `断开连接失败：${msg}`);
  }

  async closeAllConnections() {
    if (!this.running) throw new HttpError(409, '代理未连接');
    const res = await this._coreRequest('DELETE', '/connections', { timeout: 5000 });
    if (res.status >= 200 && res.status < 300) return { ok: true };
    const msg = (res.data && (res.data.message || res.data.error)) || (typeof res.data === 'string' && res.data.slice(0, 120)) || `HTTP ${res.status}`;
    throw new HttpError(502, `断开全部连接失败：${msg}`);
  }

  // ───────────────────────────── core information ─────────────────────────────
  // The desktop app ships exactly one core: the PBox Web-modified sing-box
  // fork. There is deliberately no alternate/legacy core and no upstream/GitHub
  // download path, because replacing this binary with an official sing-box
  // build would silently drop the PBox modifications.

  async getCoreManageInfo() {
    const platform = {
      os: process.platform,
      arch: process.arch,
      label: process.platform === 'darwin' ? 'macOS' : process.platform === 'win32' ? 'Windows' : process.platform,
    };
    const bin = this.coreBin();
    const version = (this.running && this.coreVersion) || (await this._coreVersionFor()) || '';
    return {
      currentCore: 'singbox',
      platform,
      ...CORE_VARIANT,
      cores: {
        singbox: {
          name: 'sing-box',
          installed: fs.existsSync(bin),
          version,
          bundledVersion: version,
          latestVersion: '',
          hasUpdate: false,
          custom: false,
          path: bin,
          bundledPath: bin,
        },
      },
      state: this.getStatus(),
    };
  }

  // ───────────────────────────── network toolkit ─────────────────────────────
  // Local diagnostics live in electron/network-tools.cjs. These thin wrappers
  // add proxy-aware pieces that need the running core (current exit IP, DNS
  // leak via core DNS, proxy-mode network speed test) and normalise errors to
  // HttpError so the UI receives Chinese messages with proper status codes.

  _toolHttpError(err) {
    if (err instanceof HttpError) return err;
    const status = Number(err && err.status);
    const message = err && err.message ? String(err.message) : '网络工具执行失败';
    return new HttpError(status >= 400 && status < 600 ? status : 502, message);
  }

  async _runTool(fn) {
    try {
      return await fn();
    } catch (err) {
      throw this._toolHttpError(err);
    }
  }

  async _toolsMeta() {
    return this.networkTools.getMeta();
  }

  async _toolsPing(input) {
    return this._runTool(() => this.networkTools.ping(input || {}));
  }

  async _toolsPortScan(input) {
    return this._runTool(() => this.networkTools.portScan(input || {}));
  }

  async _toolsSiteCheck(input) {
    return this._runTool(() => this.networkTools.siteCheck(input || {}));
  }

  // ── 站点目录 CRUD（自定义分组 / 站点 / logo；内置项只读）──────────────────
  // SiteCatalog 抛出的 SiteCatalogError({status,message}) 经 _runTool 映射为
  // HttpError（400 校验 / 404 不存在 / 409 内置保护或重名 / 500 落盘失败）。

  async _siteGroupCreate(input) {
    return this._runTool(() => this.siteCatalog.createGroup(input || {}));
  }

  async _siteGroupUpdate(id, input) {
    return this._runTool(() => this.siteCatalog.updateGroup(id, input || {}));
  }

  async _siteGroupDelete(id) {
    return this._runTool(() => this.siteCatalog.deleteGroup(id));
  }

  async _siteCreate(input) {
    return this._runTool(() => this.siteCatalog.createSite(input || {}));
  }

  async _siteUpdate(id, input) {
    return this._runTool(() => this.siteCatalog.updateSite(id, input || {}));
  }

  async _siteDelete(id) {
    return this._runTool(() => this.siteCatalog.deleteSite(id));
  }

  async _siteReset() {
    return this._runTool(() => this.siteCatalog.reset());
  }

  async _toolsMyIp(lang = '') {
    // When connected, resolve the current exit IP through the running mixed
    // port. Never send a failed online check through the direct fallback.
    const proxyPort = this.running ? this.settings.mixedPort : 0;
    const language = String(lang || '').toLowerCase().startsWith('en') ? 'en' : 'zh-CN';
    return this._runTool(() => this.networkTools.myIp(proxyPort ? { proxyPort,requireProxy:true,lang:language } : { lang:language }));
  }

  async _toolsLookupIp(input) {
    const ip = String(input && input.ip != null ? input.ip : '').trim();
    if (!ip) return this._toolsMyIp(input && input.lang);
    const language = String(input && input.lang || '').toLowerCase().startsWith('en') ? 'en' : 'zh-CN';
    return this._runTool(() => this.networkTools.lookupIp(ip, language));
  }

  async _toolsDnsLeak(socket) {
    if (!this.running || this.stopping || this._starting) {
      throw new HttpError(400, '请先连接节点后再进行 DNS 泄漏检测（需要运行中的 P-BOX 核心 DNS）');
    }
    const { mixedPort, mode, selectedNode } = this.settings;
    if (mode === 'direct') throw new HttpError(400, '请切换到规则或全局代理模式后再检测');
    const child = this.child;
    const revision = this.state.egressRevision;
    const controller = new AbortController();
    const check = () => {
      if (!this.running || this.stopping || this._starting || this.child !== child ||
          this.settings.mixedPort !== mixedPort || this.settings.mode !== mode ||
          this.settings.selectedNode !== selectedNode || this.state.egressRevision !== revision) {
        controller.abort(new HttpError(409, '连接或节点已变化，请重新检测'));
      }
    };
    const onClose = () => controller.abort(new HttpError(409, 'DNS 泄漏检测已取消'));
    socket?.once('close', onClose);
    const timer = setInterval(check, 150);
    try {
      const result = await this._runTool(() => this.networkTools.dnsLeak({
        proxyPort: mixedPort,
        signal: controller.signal,
        queryDns: async domain => {
          check();
          controller.signal.throwIfAborted();
          // Never call queryDns's offline system-resolver fallback here.
          const res = await this._coreRequest('GET', '/dns/query?name=' + encodeURIComponent(domain) + '&type=A', { timeout: 11000, signal: controller.signal });
          check();
          controller.signal.throwIfAborted();
          const raw = res.data;
          if (res.status !== 200 || ![0, 3].includes(raw?.Status) || raw.TC || raw.Cached ||
              ['reject', 'fakeip'].includes(raw.Outbound?.type)) throw Error('核心 DNS 无有效响应');
          return {
            matchedRule: raw.MatchedRule?.description || '',
            dnsServer: raw.DNSServer?.tag || '',
            dnsServerType: raw.DNSServer?.type || '',
            direct: raw.Outbound?.type === 'direct',
          };
        },
      }));
      check();
      controller.signal.throwIfAborted();
      return result;
    } finally {
      socket?.off('close', onClose);
      clearInterval(timer);
    }
  }

  async _toolsSpeedTest(input) {
    const opts = input && typeof input === 'object' ? input : {};
    const mode = opts.mode === 'proxy' ? 'proxy' : 'direct';
    const rawUrl = typeof opts.url === 'string' && opts.url.trim() ? opts.url.trim() : SPEED_TEST_URL;
    let target;
    try {
      target = new URL(rawUrl);
    } catch {
      throw new HttpError(400, '测速地址不是有效的 URL');
    }
    if ((target.protocol !== 'http:' && target.protocol !== 'https:') || rawUrl.length > 1000) {
      throw new HttpError(400, '测速地址仅支持 http/https（不超过 1000 字符）');
    }
    if (mode === 'direct') {
      return this._runTool(() => this.networkTools.speedTest({ mode: 'direct', url: rawUrl }));
    }
    if (!this.running) throw new HttpError(400, '请先连接节点后再使用代理测速');
    try {
      const dl = await downloadThroughHttpProxy(this.settings.mixedPort, rawUrl, {
        timeoutMs: 20_000,
        maxBytes: SPEED_TEST_MAX_BYTES,
      });
      if (!(dl.bytes > 0)) throw new Error('未收到有效的下载数据');
      const durationMs = Math.max(1, Math.round(dl.durationMs));
      const mbps = Math.round((dl.bytes * 8 / 1e6 / (durationMs / 1000)) * 100) / 100;
      if (!Number.isFinite(mbps) || mbps <= 0) throw new Error('下载速度计算结果无效');
      return {
        mode: 'proxy',
        download_mbps: mbps,
        download_bytes: dl.bytes,
        duration_ms: durationMs,
        url: rawUrl,
        tested_at: nowIso(),
      };
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(502, `代理测速失败：${(err && err.message) || err}`);
    }
  }

  async _toolsCertCheck(input) {
    const opts = input && typeof input === 'object' ? input : {};
    return this._runTool(() => this.networkTools.certCheck({ host: opts.host, port: opts.port }));
  }

  async _toolsCrypto(action, body) {
    return this._runTool(async () => this.networkTools.cryptoOp(String(action || ''), body || {}));
  }

  async _toolsUuid(count) {
    return this._runTool(async () => this.networkTools.cryptoUuid(Number(count) || 1));
  }

  // ───────────────────────────── HTTP control API ─────────────────────────────

  _buildRoutes() {
    const routes = [];
    const add = (method, pattern, handler, raw = false) => {
      let regex;
      if (pattern instanceof RegExp) regex = pattern;
      else {
        const escaped = pattern
          .split('/')
          .map((seg) => {
            if (seg.startsWith(':')) return `(?<${seg.slice(1)}>[^/]+)`;
            return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          })
          .join('/');
        regex = new RegExp(`^${escaped}/?$`);
      }
      routes.push({ method, regex, handler, raw });
    };

    add('GET','/api/desktop/health',()=>this.health.view());
    add('POST','/api/desktop/health',({body})=>this._exclusive(()=>this.health.save(body)));
    add('DELETE','/api/desktop/health',()=>this._exclusive(async()=>{
      this.health.data={events:[],samples:[]};await this.health.flush();return this.health.view();
    }));
    add('GET', '/api/system/info', () => ({
      name: APP_NAME,
      version: this.version,
      platform: process.platform,
      buildTime: '',
    }));
    add('GET', '/api/license/status', () => ({
      success: true,
      license: { valid: true, plan: '独立桌面版', features: ['proxy'] },
    }), true);
    add('GET', '/api/auth/check', () => ({ enabled: false, authenticated: true }));

    add('GET', '/api/proxy/status', () => this.getStatus());
    add('POST', '/api/proxy/start', async () => {
      const st = await this.startCore();
      return { message: '已连接', status: st };
    });
    add('POST', '/api/proxy/stop', async () => {
      const st = await this.stopCore();
      return { message: '已断开', status: st };
    });
    add('POST', '/api/proxy/restart', async () => ({ status: await this.restartCore(), message: '已重启' }));
    add('GET', '/api/proxy/logs', ({ query }) => this.getLogs(query.get('limit') || 300));
    add('GET', '/api/proxy/route-stats', () => ({
      totalHits: 0,
      matchedHits: 0,
      unmatchedHits: 0,
      unmatchedPercent: 0,
      directHits: 0,
      proxyHits: 0,
      directPercent: 0,
      proxyPercent: 0,
      recentUnmatched: [],
      topRules: [],
      lastUpdated: Date.now(),
    }));
    add('PUT', '/api/proxy/mode', async ({ body }) => {
      await this.setMode(body?.mode);
      return { mode: this.settings.mode };
    });
    add('PUT', '/api/proxy/transparent', async ({ body }) => {
      const mode = body?.mode;
      if (mode !== 'tun' && mode !== 'off') throw new HttpError(400, '仅支持 tun 或 off');
      await this.setTun(mode === 'tun',body?.restoreProxy===true);
      return { mode: this.settings.tun ? 'tun' : 'off', settings: this._publicSettings() };
    });
    add('GET', '/api/proxy/config', () => ({
      mixedPort: this.settings.mixedPort,
      socksPort: this.settings.socksPortEnabled?this.settings.socksPort:0,
      httpPort: this.settings.httpPortEnabled?this.settings.httpPort:0,
      socksPortEnabled:!!this.settings.socksPortEnabled,httpPortEnabled:!!this.settings.httpPortEnabled,
      mode: this.settings.mode,
      tunEnabled: !!this.settings.tun,
      transparentMode: this.settings.tun ? 'tun' : 'off',
      autoStart: !!this.settings.autoStart,
      allowLan: !!this.settings.allowLan,
    }));
    add('GET', '/api/proxy/settings', () => ({
      ...this._publicSettings(),
      delayTestUrl: this.settings.testUrl,
    }));
    add('PUT', '/api/proxy/group-selections', async ({ body }) => {
      await this.setGroupSelection(String(body?.group_name || 'proxy'), String(body?.selected_node || ''));
      return { ok: true };
    });

    add('POST', '/api/desktop/nodes/address', async ({ body, req }) => {
      if (this._addressJobs >= 2) throw new HttpError(429, '请稍后再试');
      this._addressJobs = (this._addressJobs || 0) + 1;
      try {
        return await require('./node-address.cjs').inspect(this, body?.id, body?.current === true, req.socket, body?.lang);
      } catch {
        throw new HttpError(409, '当前节点不可用或已切换');
      } finally { this._addressJobs--; }
    });
    add('GET', '/api/nodes', () => this._nodeItems());
    add('GET', /^\/api\/desktop\/nodes\/(?<id>[^/]+)\/country\/?$/, async ({ params }) => {
      const id = decodeURIComponent(params.id);
      const node = this.state.nodes.find(item => item.id === id);
      if (!node) throw new HttpError(404, '节点不存在');
      const server = node.server;
      return {server, countryCode: await this.countries.country(server)};
    });
    add('GET','/api/desktop/egress',()=>egress.normalize(this.state.egress));
    add('PUT','/api/desktop/egress',({body})=>this.saveEgress(body));
    add('POST','/api/desktop/egress/follow',()=>this._exclusive(()=>this._selectNodeLow('',true)));
    add('PUT', '/api/desktop/select-node', ({ body }) => this.selectNode(String(body?.name || '')));
    add('POST', '/api/desktop/nodes/delays', ({ body }) => this.testNodeDelays(body?.ids, body?.url, 5000, body?.batchId));
    add('POST', '/api/desktop/nodes/cancel-tests', ({ body }) => this._cancelNodeTests(body?.batchId));
    add('GET', '/api/desktop/nodes/speed-progress', () => this._testProgress());
    add('GET', '/api/proxy/proxies', () => this.getProxies());
    add('PUT', /^\/api\/proxy\/proxies\/(?<group>[^/]+)\/?$/, async ({ params, body }) => {
      const group = decodeURIComponent(params.group);
      const name = String(body?.name || '');
      if (!name) throw new HttpError(400, '缺少节点名称');
      await this.setGroupSelection(group, name);
      return { ok: true };
    });
    add('GET', /^\/api\/proxy\/proxies\/(?<name>[^/]+)\/delay\/?$/, async ({ params, query }) => {
      const name = decodeURIComponent(params.name);
      return this.probeDelay(name, query.get('url') || '', Number(query.get('timeout')) || 5000);
    });
    add('GET', '/api/proxy/rules', () => ({ rules: this._rulesList() }));
    add('PUT', '/api/proxy/rules/toggle', async ({ body }) => this.toggleRule(body?.index, !!body?.disabled));

    add('GET', '/api/core/status', () => this.getCoreStatus());
    add('POST', '/api/core/switch', async ({ body }) => {
      if (body?.coreType && body.coreType !== 'singbox') {
        throw new HttpError(400, '桌面端仅支持随包内置的 P-BOX 魔改 sing-box，不能切换到其它核心');
      }
      return { currentCore: 'singbox' };
    });

    add('GET', '/api/system/proxy/status', () => this.getSystemProxyStatus());
    add('POST', '/api/system/proxy/enable', async ({ body }) => {
      await this.enableSystemProxy(String(body?.host || '127.0.0.1'), Number(body?.port) || this.settings.mixedPort);
      return { enabled: true };
    });
    add('POST', '/api/system/proxy/disable', async () => {
      await this.disableSystemProxy();
      return { enabled: false };
    });

    add('GET', '/api/traffic/history', ({ query }) => this._trafficHistory(parseRangeDays(query.get('range'))));
    add('GET', '/api/traffic/summary', ({ query }) => this._trafficSummary(parseRangeDays(query.get('range'))));
    add('GET', '/api/traffic/nodes', ({ query }) => this._trafficNodeUsage(parseRangeDays(query.get('range'))));
    add('GET', '/api/traffic/statistics', () => {
      const records = this._trafficHistory(365).records;
      let totalUpload = 0;
      let totalDownload = 0;
      let totalRecords = 0;
      for (const rec of records) {
        if (rec.upload || rec.download) totalRecords += 1;
        totalUpload += rec.upload;
        totalDownload += rec.download;
      }
      return {
        totalUpload,
        totalDownload,
        totalTraffic: totalUpload + totalDownload,
        totalRecords,
        startDate: records[0]?.date,
        endDate: records[records.length - 1]?.date,
        coreStats: {
          [this.settings.coreType]: { upload: totalUpload, download: totalDownload, records: totalRecords },
        },
      };
    });
    add('GET', '/api/traffic/live', () => ({ up: this.liveUp, down: this.liveDown, connected: this.running }));

    // Network toolkit (IP / ping / portscan / site check / DNS leak / speed / cert / crypto)
    add('GET', '/api/desktop/tools/meta', () => this._toolsMeta());
    add('POST', '/api/desktop/tools/ping', ({ body }) => this._toolsPing(body || {}));
    add('POST', '/api/desktop/tools/portscan', ({ body }) => this._toolsPortScan(body || {}));
    add('POST', '/api/desktop/tools/sitecheck', ({ body }) => this._toolsSiteCheck(body || {}));
    // Site catalog: custom groups / sites / logo (built-in 24 sites + 3 groups are read-only).
    add('POST', '/api/desktop/tools/site-groups', ({ body }) => this._siteGroupCreate(body || {}));
    add('PATCH', /^\/api\/desktop\/tools\/site-groups\/(?<id>[^/]+)\/?$/, ({ params, body }) =>
      this._siteGroupUpdate(decodeURIComponent(params.id), body || {}),
    );
    add('DELETE', /^\/api\/desktop\/tools\/site-groups\/(?<id>[^/]+)\/?$/, ({ params }) =>
      this._siteGroupDelete(decodeURIComponent(params.id)),
    );
    add('POST', '/api/desktop/tools/sites/reset', () => this._siteReset());
    add('POST', '/api/desktop/tools/sites', ({ body }) => this._siteCreate(body || {}));
    add('PATCH', /^\/api\/desktop\/tools\/sites\/(?<id>[^/]+)\/?$/, ({ params, body }) =>
      this._siteUpdate(decodeURIComponent(params.id), body || {}),
    );
    add('DELETE', /^\/api\/desktop\/tools\/sites\/(?<id>[^/]+)\/?$/, ({ params }) =>
      this._siteDelete(decodeURIComponent(params.id)),
    );
    add('GET', '/api/desktop/tools/ip/myip', ({ query }) => this._toolsMyIp(query.get('lang') || ''));
    add('POST', '/api/desktop/tools/ip/lookup', ({ body }) => this._toolsLookupIp(body || {}));
    add('GET', '/api/desktop/tools/dnsleak', ({ req }) => this._toolsDnsLeak(req.socket));
    add('POST', '/api/desktop/tools/speedtest', ({ body }) => this._toolsSpeedTest(body || {}));
    add('GET', '/api/desktop/tools/speedtest/options', () => this.speedTests.getOptions());
    add('GET', '/api/desktop/tools/speedtest/servers', ({ query }) =>
      this._runTool(() =>
        this.speedTests.listServers({
          mode: query.get('mode') || 'proxy',
          force: query.get('force') === '1' || query.get('force') === 'true',
        }),
      ),
    );
    add('POST', '/api/desktop/tools/speedtest/start', ({ body }) =>
      this._runTool(() => this.speedTests.start(body || {})),
    );
    add('GET', '/api/desktop/tools/speedtest/status', ({ query }) =>
      this._runTool(() => this.speedTests.getStatus(query.get('testId') || query.get('test_id') || undefined)),
    );
    add('POST', '/api/desktop/tools/speedtest/stop', ({ body }) =>
      this._runTool(() => this.speedTests.stop(body?.testId || body?.test_id || undefined)),
    );
    add('GET', '/api/desktop/tools/speedtest/history', () =>
      this._runTool(() => this.speedTests.getHistory()),
    );
    add('DELETE', '/api/desktop/tools/speedtest/history', () =>
      this._runTool(() => this.speedTests.clearHistory()),
    );
    add('DELETE', /^\/api\/desktop\/tools\/speedtest\/history\/(?<id>[^/]+)\/?$/, ({ params }) =>
      this._runTool(() => this.speedTests.deleteHistory(decodeURIComponent(params.id))),
    );
    add('POST', '/api/desktop/tools/cert', ({ body }) => this._toolsCertCheck(body || {}));
    add('GET', '/api/desktop/tools/crypto/uuid', ({ query }) => this._toolsUuid(query.get('count')));
    add('POST', /^\/api\/desktop\/tools\/crypto\/(?<action>[a-z0-9/]+)\/?$/, ({ params, body }) =>
      this._toolsCrypto(decodeURIComponent(params.action), body || {}),
    );

    // Standalone settings / native management endpoints.
    add('GET', '/api/desktop/settings', () => this._settingsResponse());
    add('PATCH', '/api/desktop/settings', ({ body }) => this.updateSettings(body || {}));
    add('POST', '/api/desktop/nodes', ({ body }) => this.addNode(body || {}));
    add('POST', /^\/api\/desktop\/nodes\/(?<id>[^/]+)\/(?<operation>details|share)\/?$/, ({ params }) =>
      this.nodeDetails(decodeURIComponent(params.id), params.operation === 'share'),
    );
    add('POST', '/api/desktop/nodes/import', ({ body }) => this.importNodeLinks(body?.text || ''));
    add('POST', '/api/desktop/nodes/delete-batch', ({ body }) => this.deleteNodes(body || {}));
    add('POST', /^\/api\/desktop\/nodes\/(?<id>[^/]+)\/speedtest\/?$/, ({ params, body }) =>
      this.testNodeDownloadSpeed(decodeURIComponent(params.id), body || {}),
    );
    add('PATCH', /^\/api\/desktop\/nodes\/(?<id>[^/]+)\/?$/, ({ params, body }) =>
      this.updateNode(decodeURIComponent(params.id), body || {}),
    );
    add('DELETE', /^\/api\/desktop\/nodes\/(?<id>[^/]+)\/?$/, ({ params }) =>
      this.deleteNode(decodeURIComponent(params.id)),
    );
    add('GET', '/api/desktop/subscriptions', () => this.listSubscriptions());
    add('POST', '/api/desktop/subscriptions', ({ body }) => this.addSubscription(body || {}));
    add('POST', /^\/api\/desktop\/subscriptions\/(?<id>[^/]+)\/refresh\/?$/, ({ params }) =>
      this.refreshSubscription(decodeURIComponent(params.id)),
    );
    add('PUT', /^\/api\/desktop\/subscriptions\/(?<id>[^/]+)\/?$/, ({ params, body }) =>
      this.updateSubscription(decodeURIComponent(params.id), body),
    );
    add('DELETE', /^\/api\/desktop\/subscriptions\/(?<id>[^/]+)\/?$/, ({ params }) =>
      this.deleteSubscription(decodeURIComponent(params.id)),
    );
    add('GET', '/api/desktop/route-groups', () => this._routeGroupsResponse());
    add('POST', '/api/desktop/route-groups', ({ body }) => this.createRouteGroup(body || {}));
    add('POST', '/api/desktop/route-groups/reorder', ({ body }) => this.reorderRouteGroups(body || {}));
    add('POST', '/api/desktop/route-groups/reset', () => this.resetRouteGroups());
    add('PATCH', /^\/api\/desktop\/route-groups\/(?<id>[^/]+)\/?$/, ({ params, body }) =>
      this.updateRouteGroup(decodeURIComponent(params.id), body || {}),
    );
    add('DELETE', /^\/api\/desktop\/route-groups\/(?<id>[^/]+)\/?$/, ({ params }) =>
      this.deleteRouteGroup(decodeURIComponent(params.id)),
    );
    add('POST', '/api/desktop/custom-rules', ({ body }) => this.addCustomRule(body || {}));
    add('PATCH', /^\/api\/desktop\/custom-rules\/(?<id>[^/]+)\/?$/, ({ params, body }) =>
      this.updateCustomRule(decodeURIComponent(params.id), body || {}),
    );
    add('DELETE', /^\/api\/desktop\/custom-rules\/(?<id>[^/]+)\/?$/, ({ params }) =>
      this.deleteCustomRule(decodeURIComponent(params.id)),
    );
    // Rule-set updater: status, settings, manual update all / single.
    add('GET', '/api/desktop/rulesets', () => this.rulesets.getStatus());
    add('PATCH', '/api/desktop/rulesets/settings', ({ body }) =>
      this._runTool(() => this.rulesets.saveSettings(body || {})),
    );
    add('POST', '/api/desktop/rulesets/update', () =>
      this._runTool(() => this.rulesets.updateAll()),
    );
    add('POST', /^\/api\/desktop\/rulesets\/update\/(?<tag>[^/]+)\/?$/, ({ params }) =>
      this._runTool(() => this.rulesets.updateOne(decodeURIComponent(params.tag))),
    );
    add('GET', '/api/desktop/version', () => ({ version: this.version, ...this._versionInfo() }));
    add('GET', '/api/desktop/dns', () => this.getDnsConfig());
    add('PATCH', '/api/desktop/dns', ({ body }) => this.updateDnsConfig(body || {}));
    add('POST', '/api/desktop/dns/reset', () => this.resetDnsConfig());
    add('GET', '/api/desktop/dns/query', ({ query }) => this.queryDns(query.get('name') || '', query.get('type') || 'A'));
    add('GET', '/api/desktop/core', () => this.getCoreManageInfo());
    add('GET', '/api/desktop/connections', () => this.getConnections());
    add('DELETE', '/api/desktop/connections', () => this.closeAllConnections());
    add('DELETE', /^\/api\/desktop\/connections\/(?<id>[^/]+)\/?$/, ({ params }) =>
      this.closeConnection(decodeURIComponent(params.id)),
    );
    add('GET', '/api/desktop/diagnostics', () => this.getDiagnostics());

    this._routes = routes;
  }

  _setCors(req, res) {
    const origin = req.headers.origin;
    if (origin && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Accept');
    res.setHeader('Access-Control-Max-Age', '600');
  }

  _readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > 2 * 1024 * 1024) {
          reject(new HttpError(413, '请求体过大'));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (!chunks.length) return resolve({});
        const text = Buffer.concat(chunks).toString('utf8').trim();
        if (!text) return resolve({});
        try {
          const parsed = JSON.parse(text);
          resolve(parsed && typeof parsed === 'object' ? parsed : {});
        } catch {
          reject(new HttpError(400, '请求体不是有效的 JSON'));
        }
      });
      req.on('error', reject);
    });
  }

  _sendJson(res, status, payload) {
    if (res.writableEnded) return;
    try {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify(payload));
    } catch {
      /* ignore */
    }
  }

  async _handleHttp(req, res) {
    this._setCors(req, res);
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }
    let url;
    try {
      url = new URL(req.url || '/', 'http://127.0.0.1');
    } catch {
      this._sendJson(res, 400, { code: 400, message: '无效的请求地址' });
      return;
    }
    if (url.pathname === '/health') {
      this._sendJson(res, 200, {
        ok: true,
        app: APP_NAME,
        version: this.version,
        platform: process.platform,
        running: this.running,
      });
      return;
    }
    if (url.pathname==='/internal/health-event') {
      if (req.method!=='POST'||req.headers['x-pbox-internal-token']!==this.health.key||req.headers.origin) {
        this._sendJson(res,403,{message:'禁止访问'}); return;
      }
      this.health.onEvent(await this._readBody(req));
      this._sendJson(res,200,{ok:true});return;
    }
    const auth = String(req.headers.authorization || '');
    if (auth !== `Bearer ${this.token}`) {
      this._sendJson(res, 401, { code: 401, message: '未授权：请通过桌面端访问本机引擎' });
      return;
    }
    const route = this._routes.find((r) => r.method === req.method && r.regex.test(url.pathname));
    if (!route) {
      this._sendJson(res, 404, { code: 404, message: `未找到接口 ${req.method} ${url.pathname}` });
      return;
    }
    try {
      const match = url.pathname.match(route.regex);
      const params = match && match.groups ? { ...match.groups } : {};
      let body = {};
      if (req.method !== 'GET' && req.method !== 'HEAD') body = await this._readBody(req);
      const result = await route.handler({ req, params, query: url.searchParams, body });
      if (route.raw) this._sendJson(res, 200, result);
      else this._sendJson(res, 200, { code: 0, message: 'success', data: result === undefined ? {} : result });
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      const message = err && err.message ? err.message : String(err);
      if (status >= 500) this._engineLog(`接口错误 ${req.method} ${url.pathname}：${message}`);
      this._sendJson(res, status, { code: status, message, error: message });
    }
  }

  async startApiServer() {
    if (this.apiServer) return this.apiPort;
    this.apiServer = http.createServer((req, res) => {
      void this._handleHttp(req, res).catch((err) => {
        this._sendJson(res, 500, { code: 500, message: err.message || String(err) });
      });
    });
    this.apiServer.keepAliveTimeout = 15_000;
    this.apiServer.headersTimeout = 20_000;
    await new Promise((resolve, reject) => {
      this.apiServer.once('error', reject);
      this.apiServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = this.apiServer.address();
    this.apiPort = addr && typeof addr === 'object' ? addr.port : 0;
    if (!this.apiPort) throw new Error('无法分配本机控制端口');
    return this.apiPort;
  }

  get apiBase() {
    return this.apiPort ? `http://127.0.0.1:${this.apiPort}` : '';
  }

  // ───────────────────────────── lifecycle ─────────────────────────────

  async init() {
    this._logReady = false;
    await this._loadState();
    if(process.platform==='win32'){
      const probe=await runCommand(path.win32.join(process.env.SystemRoot||'C:\\Windows','System32','whoami.exe'),['/groups','/fo','csv','/nh'],4000);
      this._tunAllowed=this._tunAllowed&&probe.ok&&!/S-1-16-(12288|16384)\b/.test(probe.stdout);
    }
    // Never adopt an old boolean flag as evidence of OS setting ownership.
    if(this._lease){
      try{
        if((await this._lease.load()).length)await this._releaseProxy();
        else if(this.state.systemProxy.enabled){
          this.state.systemProxy.enabled=false;
          this._engineLog('旧版本无恢复快照，请手动确认系统代理状态');
          await this._saveState();
        }
      }catch{
        this.state.systemProxy.enabled=true;this.state.systemProxy.pending=true;
        this._engineLog('有未恢复的系统代理，请重试关闭');
      }
    }
    await this._loadTraffic();
    await this.health.init();
    try {
      await this.rulesets.init();
      // Catch up on a due auto-update shortly after launch (the periodic timer
      // only checks every 15 minutes; a due task should not wait that long).
      this._rulesetCatchupTimer = setTimeout(() => {
        this._rulesetCatchupTimer = null;
        if (this._shuttingDown) return;
        this.rulesets.checkAutoUpdate().catch((err) => {
          this._engineLog(`规则集自动更新检查失败：${err.message || err}`);
        });
      }, 8000);
      this._rulesetCatchupTimer.unref?.();
    } catch (err) {
      this._engineLog(`规则集初始化失败：${err.message || err}`);
    }
    this._logReady = true;
    await this.startApiServer();
    this.subscriptionScheduler.start();
    // Warm the bundled PBox-modified sing-box version asynchronously.
    void this._coreVersionFor().catch(() => {});
    return this;
  }

  async shutdown() {
    if (this._shuttingDown) return;
    this._shuttingDown = true;
    this.subscriptionScheduler.stop();
    this._probeAbort.abort();
    this.child?.tunSession?.cancel();
    await this.health.stop();
    try {
      if (this._rulesetCatchupTimer) {
        clearTimeout(this._rulesetCatchupTimer);
        this._rulesetCatchupTimer = null;
      }
      this.rulesets.dispose();
    } catch {
      /* ignore ruleset scheduler cleanup errors */
    }
    try {
      await this.speedTests.cancelAll('应用退出，测速已中止');
    } catch {
      /* ignore speedtest cleanup errors */
    }
    try {
      if (this._trafficSaveTimer) {
        clearTimeout(this._trafficSaveTimer);
        this._trafficSaveTimer = null;
      }
      await this._flushTraffic(true);
    } catch {
      /* ignore */
    }
    try {
      await this._exclusive(async () => {
        if(this.state.systemProxy?.enabled)await this._releaseProxy().catch(()=>this._engineLog('退出时系统代理尚未恢复，已保留快照'));
        await this._stopCoreLow();
        await this._saveState();
      });
    } catch (err) {
      this._engineLog(`关闭核心失败：${err.message || err}`);
      try {
        if (this.child) this.child.kill('SIGKILL');
      } catch {
        /* ignore */
      }
    }
    try {
      if (this.apiServer) {
        await new Promise((resolve) => {
          this.apiServer.close(() => resolve());
          setTimeout(resolve, 800);
        });
      }
    } catch {
      /* ignore */
    }
    this._logReady = false;
  }

  /** Called from main's restart-engine IPC: restart proxy core when running. */
  async restartFromMain() {
    try {
      await this.restartCore();
      return this.getDiagnostics();
    } catch (err) {
      this._engineLog(`重启引擎失败：${err.message || err}`);
      throw err;
    }
  }
}

module.exports = { StandaloneEngine, HttpError, extractVersion, localDateKey };
