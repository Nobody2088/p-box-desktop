#!/usr/bin/env node
/**
 * PBox desktop development launcher (Vite + Electron).
 *
 *   npm run dev:desktop
 *   node scripts/dev.mjs
 *
 * Starts (or reuses) the Vite renderer dev server on 127.0.0.1:5175, waits
 * until it actually serves the app, then launches Electron against it with
 * PBOX_DEV_URL set. Logs from both processes are prefixed and forwarded.
 * When Electron exits (or on Ctrl+C / SIGTERM) the Vite child started here is
 * cleaned up; a Vite server that was already running is left untouched.
 *
 * Standalone architecture: no separate backend process is launched here.
 * The Electron main process embeds the new in-process engine and uses
 * the staged resources under resources/{cores,rulesets,seed,brand}.
 *
 * Environment:
 *   PBOX_DEV_URL        dev renderer URL; default http://127.0.0.1:5175
 *   PBOX_DEV_PORT       Vite port when spawning it (default 5175)
 *   PBOX_USER_DATA_DIR  optional isolated Electron userData profile
 *   PBOX_DEV_TIMEOUT    ms to wait for Vite readiness (default 45000)
 *
 * Note: `ELECTRON_RUN_AS_NODE=1` is stripped from Electron's environment so
 * the app starts as a desktop application rather than as plain Node.
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

const DEV_PORT = Number(process.env.PBOX_DEV_PORT || 5175);
const DEFAULT_URL = `http://127.0.0.1:${DEV_PORT}`;
const DEV_URL = (process.env.PBOX_DEV_URL || DEFAULT_URL).replace(/\/+$/, '');
const READY_TIMEOUT_MS = Number(process.env.PBOX_DEV_TIMEOUT || 45_000);
const isWindows = process.platform === 'win32';

function log(message = '') {
  process.stdout.write(`[dev] ${message}\n`);
}
function warn(message) {
  process.stderr.write(`[dev] 警告: ${message}\n`);
}

/** Pipe a child's output with a prefix, line-buffered. */
function forwardOutput(stream, prefix, { enabled = true } = {}) {
  if (!stream) return;
  if (!enabled) {
    stream.resume();
    return;
  }
  let carry = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    carry += chunk;
    const lines = carry.split(/\r?\n/);
    carry = lines.pop() || '';
    for (const l of lines) process.stdout.write(`${prefix}${l}\n`);
  });
  stream.on('end', () => {
    if (carry) process.stdout.write(`${prefix}${carry}\n`);
  });
}

function probe(url, timeoutMs = 1200) {
  return new Promise((resolve) => {
    let target;
    try {
      target = new URL(url);
    } catch (err) {
      resolve({ ok: false, error: err.message });
      return;
    }
    const req = http.request(
      {
        hostname: target.hostname,
        port: target.port || 80,
        path: `${target.pathname || '/'}${target.search || ''}`,
        method: 'GET',
        headers: { Accept: 'text/html,application/xhtml+xml' },
        timeout: timeoutMs,
        agent: false,
      },
      (res) => {
        const chunks = [];
        let size = 0;
        res.on('data', (c) => {
          if (size < 64 * 1024) {
            chunks.push(c);
            size += c.length;
          }
        });
        res.on('end', () => {
          resolve({
            ok: true,
            status: res.statusCode || 0,
            body: Buffer.concat(chunks).toString('utf8'),
            headers: res.headers || {},
          });
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (err) => resolve({ ok: false, error: err.message }));
    req.end();
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function killTree(child, signal = 'SIGTERM') {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (isWindows) {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } else if (child.__pboxGroup) {
      process.kill(-child.pid, signal);
    } else {
      child.kill(signal);
    }
  } catch {
    try {
      child.kill(signal);
    } catch {
      /* already gone */
    }
  }
}

// ───────────────────────────── preflight ─────────────────────────────

const platformKey = `${process.platform}-${process.arch}`;
const resourcesDir = path.join(projectRoot, 'resources');
const coresDir = path.join(resourcesDir, 'cores', platformKey);
const coreSuffix = process.platform === 'win32' ? '.exe' : '';
const rulesetsDir = path.join(resourcesDir, 'rulesets');
const seedFile = path.join(resourcesDir, 'seed', 'state.json');
const missing = [];
if (!fs.existsSync(path.join(coresDir, `sing-box${coreSuffix}`))) {
  missing.push(`resources/cores/${platformKey}/sing-box${coreSuffix}`);
}
if (!fs.existsSync(path.join(rulesetsDir, 'singbox'))) {
  missing.push('resources/rulesets/singbox');
} else if (!fs.readdirSync(path.join(rulesetsDir, 'singbox')).some((n) => n.endsWith('.srs'))) {
  missing.push('resources/rulesets/singbox/*.srs');
}
if (!fs.existsSync(seedFile)) missing.push('resources/seed/state.json');

let electronBinary;
try {
  // The `electron` npm package exports the absolute path of its binary.
  electronBinary = require('electron');
  if (typeof electronBinary !== 'string' || !fs.existsSync(electronBinary)) {
    throw new Error(`electron 二进制不存在: ${electronBinary}`);
  }
} catch (err) {
  process.stderr.write(`[dev] 无法定位 Electron: ${err && err.message ? err.message : err}\n`);
  process.stderr.write('[dev] 请先在工程目录运行 npm install。\n');
  process.exit(1);
}

if (missing.length) {
  warn('独立运行资源尚未就绪（cores / rulesets / seed），应用可能无法启动代理；请先运行 npm run resources:');
  for (const item of missing) warn(`  缺少 ${item}`);
  warn(`  修复: node scripts/build-resources.mjs --target ${platformKey}`);
}

log(`工程: ${projectRoot}`);
log(`渲染器: ${DEV_URL}`);
log(`Electron: ${electronBinary}`);

// ───────────────────────────── process state ─────────────────────────────

let viteChild = null;
let viteOwned = false;
let electronChild = null;
let shuttingDown = false;
let exitCode = 0;
let viteExitInfo = null;

function stopChildren(reason) {
  try {
    if (electronChild && electronChild.exitCode === null && electronChild.signalCode === null) {
      log(`停止 Electron（${reason}）...`);
      killTree(electronChild, 'SIGTERM');
      setTimeout(() => killTree(electronChild, 'SIGKILL'), 4000).unref?.();
    }
  } catch {
    /* ignore */
  }
  if (viteOwned && viteChild) {
    log('停止 Vite dev server...');
    killTree(viteChild, 'SIGTERM');
    setTimeout(() => {
      if (viteChild && viteChild.exitCode === null && viteChild.signalCode === null) {
        killTree(viteChild, 'SIGKILL');
      }
    }, 2500).unref?.();
  }
}

function shutdown(code, reason) {
  if (shuttingDown) return;
  shuttingDown = true;
  exitCode = code;
  stopChildren(reason);
  // Give child 'exit' handlers a moment to flush logs, then force exit.
  const timer = setTimeout(() => process.exit(exitCode), 1500);
  timer.unref?.();
}

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => {
    log(`收到 ${sig}，正在退出...`);
    shutdown(sig === 'SIGINT' ? 130 : 143, sig);
    setTimeout(() => process.exit(exitCode), 1200).unref?.();
  });
}
process.on('exit', () => {
  // Last-resort synchronous cleanup for unexpected throws.
  stopChildren('process exit');
});
process.on('uncaughtException', (err) => {
  process.stderr.write(`[dev] 未捕获异常: ${err && err.stack ? err.stack : err}\n`);
  shutdown(1, 'uncaughtException');
});
process.on('unhandledRejection', (err) => {
  process.stderr.write(`[dev] 未处理的 Promise 拒绝: ${err && err.stack ? err.stack : err}\n`);
});

// ───────────────────────────── Vite ─────────────────────────────

function looksLikeVite(body) {
  return /\/@vite\/client|\/@react-refresh|id="root"|<div id="app"/i.test(body || '');
}

async function ensureVite() {
  // Reuse an already-running Vite dev server (common when iterating on the UI).
  const existing = await probe(`${DEV_URL}/`, 1200);
  if (existing.ok && existing.status === 200 && looksLikeVite(existing.body)) {
    log('检测到已在运行的 Vite dev server，直接复用（退出时不会关闭它）。');
    return;
  }
  if (existing.ok && existing.status === 200 && !looksLikeVite(existing.body)) {
    throw new Error(
      `${DEV_URL} 已被其他服务占用，且不像是 PBox 的 Vite 页面。请关闭占用 ${DEV_PORT} 端口的进程或设置 PBOX_DEV_URL。`,
    );
  }

  if (DEV_URL !== DEFAULT_URL) {
    throw new Error(
      `PBOX_DEV_URL=${DEV_URL} 无法访问，且脚本不会为自定义 URL 启动 Vite。请先手动启动 Vite 或取消 PBOX_DEV_URL。`,
    );
  }

  log(`启动 Vite dev server (npm run dev, 端口 ${DEV_PORT})...`);
  const npmCmd = isWindows ? 'npm.cmd' : 'npm';
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(npmCmd, ['run', 'dev'], {
    cwd: projectRoot,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    shell: isWindows,
    detached: !isWindows, // own process group so npm -> sh -> vite can be stopped together
  });
  // Mark the spawn so killTree uses the process group on POSIX.
  child.__pboxGroup = !isWindows;
  viteChild = child;
  viteOwned = true;
  forwardOutput(child.stdout, '[vite] ');
  forwardOutput(child.stderr, '[vite] ');
  child.once('error', (err) => {
    viteExitInfo = { error: err && err.message ? err.message : String(err) };
  });
  child.once('exit', (code, signal) => {
    viteExitInfo = { code, signal };
    if (!shuttingDown) {
      warn(`Vite 进程提前退出 (exit=${code == null ? 'null' : code}${signal ? `, signal=${signal}` : ''})`);
      if (electronChild) {
        shutdown(1, 'vite-exit');
      }
    }
  });

  const deadline = Date.now() + READY_TIMEOUT_MS;
  let lastError = '尚无响应';
  while (Date.now() < deadline) {
    if (shuttingDown) throw new Error('启动已取消');
    if (viteExitInfo) {
      throw new Error(
        `Vite 启动失败 (exit=${viteExitInfo.code == null ? 'null' : viteExitInfo.code}${viteExitInfo.error ? `, ${viteExitInfo.error}` : ''})`,
      );
    }
    const res = await probe(`${DEV_URL}/`, 1000);
    if (res.ok && res.status === 200 && looksLikeVite(res.body)) {
      log(`Vite 已就绪: ${DEV_URL}`);
      return;
    }
    if (res.error) lastError = res.error;
    else if (res.ok && res.status !== 200) lastError = `HTTP ${res.status}`;
    await sleep(250);
  }
  throw new Error(`等待 Vite 就绪超时（${Math.round(READY_TIMEOUT_MS / 1000)}s，${lastError}）`);
}

// ───────────────────────────── Electron ─────────────────────────────

function launchElectron() {
  const env = { ...process.env };
  // Crucial: a global ELECTRON_RUN_AS_NODE=1 would otherwise make Electron act
  // as plain Node and never open the app window.
  delete env.ELECTRON_RUN_AS_NODE;
  env.PBOX_DEV_URL = DEV_URL;
  // Ensure Electron is treated as a GUI app on Linux/Wayland setups too.
  if (!isWindows) env.ELECTRON_NO_ATTACH_CONSOLE = '1';

  log(`启动 Electron (PBOX_DEV_URL=${DEV_URL})...`);
  const child = spawn(electronBinary, ['.'], {
    cwd: projectRoot,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: false,
  });
  electronChild = child;
  forwardOutput(child.stdout, '[electron] ');
  forwardOutput(child.stderr, '[electron] ');

  child.once('error', (err) => {
    warn(`Electron 启动失败: ${err && err.message ? err.message : err}`);
    shutdown(1, 'electron-error');
  });
  child.once('exit', (code, signal) => {
    if (shuttingDown) return;
    log(`Electron 已退出 (exit=${code == null ? 'null' : code}${signal ? `, signal=${signal}` : ''})`);
    exitCode = typeof code === 'number' ? code : 0;
    shuttingDown = true;
    stopChildren('electron-exit');
    setTimeout(() => process.exit(exitCode), 800).unref?.();
  });
}

// ───────────────────────────── main ─────────────────────────────

async function main() {
  try {
    await ensureVite();
  } catch (err) {
    process.stderr.write(`[dev] Vite 启动失败: ${err && err.message ? err.message : err}\n`);
    shutdown(1, 'vite-failed');
    return;
  }
  launchElectron();
}

main().catch((err) => {
  process.stderr.write(`[dev] 启动失败: ${err && err.stack ? err.stack : err}\n`);
  shutdown(1, 'main-error');
});
