'use strict';

/**
 * Shared helpers for the electron/config test-suite.
 * No real credentials are stored here; seeded nodes are read from the app's
 * runtime resources at test time and generated configs are written to temp dirs.
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const http = require('node:http');
const { spawn, execFileSync } = require('node:child_process');

const APP_ROOT = path.resolve(__dirname, '..', '..', '..');
const DATA_ROOT_LEGACY = path.join(APP_ROOT,'test-data');

function firstExisting(candidates) {
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

function findRulesetDir() {
  return firstExisting([
    process.env.PBOX_RULESET_DIR,
    path.join(APP_ROOT, 'resources', 'rulesets', 'singbox'),
  ]);
}

function findSingboxBinary() {
  const platformDir = `${process.platform}-${process.arch}`;
  const exe = process.platform === 'win32' ? 'sing-box.exe' : 'sing-box';
  return firstExisting([
    process.env.PBOX_SINGBOX_BIN,
    path.join(APP_ROOT, 'resources', 'cores', platformDir, exe),
    path.join(APP_ROOT, 'resources', 'cores', exe),
  ]);
}

const RULESET_DIR = findRulesetDir();
const SINGBOX_BIN = findSingboxBinary();
// Only the bundled PBox-modified sing-box + its `.srs` rule-set directory are needed.
const HAS_CORES = Boolean(RULESET_DIR && SINGBOX_BIN);

function makeTempDir(prefix = 'pbox-config-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function rmrf(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

function loadSeedState() {
  const candidates = [
    path.join(APP_ROOT, 'resources', 'seed', 'state.json'),
    path.join(APP_ROOT, 'resources', 'seed', 'darwin-arm64', 'state.json'),
  ];
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch {
        /* ignore */
      }
    }
  }
  return null;
}

function loadSeedDbRows() {
  const db = path.join(DATA_ROOT_LEGACY, 'db', 'p-box.db');
  if (!fs.existsSync(db)) return null;
  try {
    const out = execFileSync(
      'sqlite3',
      [
        '-json',
        db,
        'select id,name,type,server,server_port,enabled,config,share_url,created_at from manual_nodes order by created_at;',
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 5000 },
    );
    const rows = JSON.parse(out);
    return Array.isArray(rows) ? rows : null;
  } catch {
    return null;
  }
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(fn, { timeoutMs = 8000, intervalMs = 80 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (err) {
      lastErr = err;
    }
    await sleep(intervalMs);
  }
  throw lastErr || new Error('waitFor timed out');
}

function httpRequest(url, { method = 'GET', headers = {}, body, timeoutMs = 3000 } = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const payload = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.pathname + parsed.search,
        method,
        headers: {
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {}),
          ...headers,
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            /* not json */
          }
          resolve({ status: res.statusCode, text, json });
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('request timed out')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function coreApi(port, secret, apiPath, opts = {}) {
  return httpRequest(`http://127.0.0.1:${port}${apiPath}`, {
    ...opts,
    headers: { Authorization: `Bearer ${secret}`, ...(opts.headers || {}) },
  });
}

async function waitForCoreApi(port, secret, { timeoutMs = 10000 } = {}) {
  return waitFor(
    async () => {
      const res = await coreApi(port, secret, '/version', { timeoutMs: 800 });
      if (res.status === 200 && res.json && res.json.version) return res.json.version;
      return null;
    },
    { timeoutMs, intervalMs: 120 },
  );
}

/**
 * Start a core for a runtime test.  Returns { child, stop, logs }.
 * `outputDir` collects stdout/stderr into a log file for diagnostics.
 */
function startCore({ configPath, dataDir, outputDir }) {
  if (!SINGBOX_BIN) throw new Error('sing-box binary not available');
  const logs = [];
  const child = spawn(SINGBOX_BIN, ['run', '-c', configPath], {
    cwd: dataDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const push = (chunk) => {
    const text = chunk.toString('utf8');
    logs.push(text);
    if (logs.length > 200) logs.shift();
    if (outputDir) {
      try {
        fs.appendFileSync(path.join(outputDir, 'sing-box.log'), text);
      } catch {
        /* ignore */
      }
    }
  };
  child.stdout.on('data', push);
  child.stderr.on('data', push);
  let exited = false;
  let exitInfo = null;
  child.on('exit', (code, signal) => {
    exited = true;
    exitInfo = { code, signal };
  });
  const stop = async () => {
    if (exited) return exitInfo;
    try {
      child.kill('SIGTERM');
    } catch {
      /* ignore */
    }
    const deadline = Date.now() + 3000;
    while (!exited && Date.now() < deadline) await sleep(50);
    if (!exited) {
      try {
        child.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      const deadline2 = Date.now() + 1500;
      while (!exited && Date.now() < deadline2) await sleep(50);
    }
    return exitInfo;
  };
  return {
    child,
    stop,
    get exited() {
      return exited;
    },
    get exitInfo() {
      return exitInfo;
    },
    getLogs() {
      return logs.join('');
    },
  };
}

module.exports = {
  APP_ROOT,
  RULESET_DIR,
  SINGBOX_BIN,
  HAS_CORES,
  makeTempDir,
  rmrf,
  loadSeedState,
  loadSeedDbRows,
  getFreePort,
  sleep,
  waitFor,
  httpRequest,
  coreApi,
  waitForCoreApi,
  startCore,
};
