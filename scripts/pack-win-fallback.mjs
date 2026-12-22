#!/usr/bin/env node
/**
 * Manual Windows x64 portable-zip fallback for PBox desktop.
 *
 * Used by scripts/build-win.sh only when electron-builder's Windows targets
 * (NSIS/zip) fail on the host. It assembles a runnable portable app without
 * electron-builder:
 *
 *   release/win-unpacked-portable/PBox/
 *     PBox.exe                      (renamed official Electron exe, unsigned)
 *     resources/app.asar            (dist + electron + package.json, no node_modules)
 *     resources/cores/win32-x64/... (sing-box.exe only)
 *     resources/rulesets/...        (singbox/*.srs only)
 *     resources/seed/state.json     (standalone JSON seed: 12 nodes + settings)
 *     resources/brand/...
 *   release/PBox-<version>-win-x64-portable.zip   (contains the PBox/ folder)
 *
 * Source of PBox.exe: the official Electron win32-x64 release zip, downloaded
 * via curl/fetch from GitHub (or reused from electron-builder/electron caches).
 *
 * LIMITATIONS (printed again at the end):
 *   - EXE is unsigned; no icon/version metadata rewrite of PBox.exe (no
 *     rcedit/resedit step). Taskbar icon comes from the app window at runtime.
 *   - No NSIS installer is produced by this fallback; it is a portable zip.
 *   - The Electron runtime is the stock official 39.x win32-x64 build; the
 *     renderer/main code is this project's build.
 *
 * Usage: node scripts/pack-win-fallback.mjs [--keep-stage] [--electron-zip <path>]
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const releaseDir = path.join(projectRoot, 'release');
const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));
const version = pkg.version;
const target = 'win32-x64';
const coresDir = path.join(projectRoot, 'resources', 'cores', target);
const rulesetsDir = path.join(projectRoot, 'resources', 'rulesets');
const seedDir = path.join(projectRoot, 'resources', 'seed');
const seedFile = path.join(seedDir, 'state.json');
const brandDir = path.join(projectRoot, 'resources', 'brand');
const portableRoot = path.join(releaseDir, 'win-unpacked-portable');
const appDir = path.join(portableRoot, 'P-BOX');
const resourcesDir = path.join(appDir, 'resources');
const cacheDir = path.join(releaseDir, '.cache');
const asarOut = path.join(resourcesDir, 'app.asar');
const outputZip = path.join(releaseDir, `P-BOX-${version}-win-x64-portable.zip`);
const stageDir = path.join(releaseDir, '.win-app-stage');

function log(message) {
  process.stdout.write(`[win-fallback] ${message}\n`);
}
function warn(message) {
  process.stderr.write(`[win-fallback] 警告: ${message}\n`);
}
function die(message) {
  const err = new Error(message);
  err.pboxFatal = true;
  throw err;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = bytes;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u += 1;
  }
  return `${v.toFixed(v >= 100 || u === 0 ? 0 : 1)} ${units[u]}`;
}

async function dirSize(dir) {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let entries;
    try {
      entries = await fsp.readdir(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const p = path.join(cur, e.name);
      if (e.isDirectory()) stack.push(p);
      else {
        try {
          total += (await fsp.stat(p)).size;
        } catch {
          /* ignore */
        }
      }
    }
  }
  return total;
}

function commandExists(cmd) {
  const probes = process.platform === 'win32' ? ['where'] : ['which'];
  const r = spawnSync(probes[0], [cmd], { encoding: 'utf8', windowsHide: true });
  return r.status === 0;
}

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
    ...opts,
  });
  if (res.error) throw new Error(`无法执行 ${cmd}: ${res.error.message}`);
  if (res.status !== 0) {
    throw new Error(
      `${cmd} ${args.join(' ')} 失败 (exit=${res.status})\n${(res.stderr || '').trim().slice(0, 1000)}\n${(res.stdout || '').trim().slice(0, 400)}`,
    );
  }
  return res;
}

// ───────────────────────────── locate / download electron ─────────────────────────────

function electronVersion() {
  try {
    const p = JSON.parse(fs.readFileSync(path.join(projectRoot, 'node_modules', 'electron', 'package.json'), 'utf8'));
    return p.version;
  } catch {
    die('无法读取 node_modules/electron/package.json；请先 npm install。');
  }
}

function findElectronZip(ver) {
  const name = `electron-v${ver}-win32-x64.zip`;
  const candidates = [];
  if (process.env.PBOX_ELECTRON_WIN_ZIP) candidates.push(path.resolve(process.env.PBOX_ELECTRON_WIN_ZIP));
  candidates.push(path.join(cacheDir, name));
  // Reuse electron's / electron-builder's download caches when present.
  const cacheRoots = [
    process.env.ELECTRON_CACHE,
    path.join(os.homedir(), 'Library', 'Caches', 'electron'),
    path.join(os.homedir(), '.cache', 'electron'),
    path.join(os.homedir(), 'AppData', 'Local', 'electron', 'Cache'),
  ].filter(Boolean);
  for (const root of cacheRoots) {
    candidates.push(path.join(root, name));
    try {
      for (const sub of fs.readdirSync(root, { withFileTypes: true })) {
        if (sub.isDirectory()) candidates.push(path.join(root, sub.name, name));
      }
    } catch {
      /* absent cache */
    }
  }
  for (const c of candidates) {
    try {
      if (fs.statSync(c).isFile() && fs.statSync(c).size > 30 * 1024 * 1024) return c;
    } catch {
      /* keep looking */
    }
  }
  return null;
}

function looksLikeCompleteZip(file) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size < 30 * 1024 * 1024) return false;
    const fd = fs.openSync(file, 'r');
    try {
      const len = Math.min(st.size, 70 * 1024);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, st.size - len);
      return buf.includes(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

async function downloadElectronZip(ver) {
  const name = `electron-v${ver}-win32-x64.zip`;
  const dest = path.join(cacheDir, name);
  const tmp = `${dest}.download-${process.pid}`;
  const url = `https://github.com/electron/electron/releases/download/v${ver}/${name}`;
  await fsp.mkdir(cacheDir, { recursive: true });
  try {
    await fsp.rm(tmp, { force: true });
    log(`下载官方 Electron Windows 运行时: ${url}`);
    let ok = false;
    if (commandExists('curl')) {
      const r = spawnSync(
        'curl',
        ['-fL', '--retry', '3', '--retry-delay', '2', '--connect-timeout', '20', '--max-time', '900', '-o', tmp, url],
        { stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 },
      );
      if (r.status === 0) ok = true;
      else warn(`curl 下载失败 (exit=${r.status}): ${(r.stderr || '').trim().slice(0, 400)}`);
    }
    if (!ok) {
      log('改用 Node fetch 下载...');
      const res = await fetch(url, { redirect: 'follow' });
      if (!res.ok || !res.body) throw new Error(`下载失败: HTTP ${res.status}`);
      const fileStream = fs.createWriteStream(tmp);
      const { Readable } = await import('node:stream');
      await new Promise((resolve, reject) => {
        Readable.fromWeb(res.body).pipe(fileStream);
        fileStream.on('finish', resolve);
        fileStream.on('error', reject);
      });
    }
    if (!looksLikeCompleteZip(tmp)) throw new Error('下载的 Electron zip 不完整或不是有效 zip');
    await fsp.rename(tmp, dest);
    return dest;
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw new Error(
      `无法获取 Electron ${ver} win32-x64 运行时: ${err.message}\n` +
        `  可手动下载 ${url} 后设置 PBOX_ELECTRON_WIN_ZIP 指向该文件，或放到 ${dest}。`,
    );
  }
}

async function extractZip(zip, dest) {
  await fsp.rm(dest, { recursive: true, force: true, maxRetries: 2 });
  await fsp.mkdir(dest, { recursive: true });
  const attempts = [];
  if (process.platform === 'win32') {
    attempts.push({
      cmd: 'powershell',
      args: ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath '${zip.replace(/'/g, "''")}' -DestinationPath '${dest.replace(/'/g, "''")}' -Force`],
    });
  }
  if (commandExists('unzip')) attempts.push({ cmd: 'unzip', args: ['-q', '-o', zip, '-d', dest] });
  if (commandExists('ditto')) attempts.push({ cmd: 'ditto', args: ['-x', '-k', zip, dest] });
  if (commandExists('tar')) attempts.push({ cmd: 'tar', args: ['-xf', zip, '-C', dest] });
  let lastErr = null;
  for (const a of attempts) {
    try {
      run(a.cmd, a.args);
      if (fs.existsSync(path.join(dest, 'electron.exe'))) return;
      lastErr = new Error(`${a.cmd} 解压后未找到 electron.exe`);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('没有可用的 zip 解压工具（unzip / ditto / tar / PowerShell）');
}

// ───────────────────────────── app.asar + resource assembly ─────────────────────────────

async function buildAppAsar() {
  await fsp.rm(stageDir, { recursive: true, force: true });
  await fsp.mkdir(stageDir, { recursive: true });
  await fsp.copyFile(path.join(projectRoot, 'package.json'), path.join(stageDir, 'package.json'));
  for (const dir of ['dist', 'electron']) {
    const src = path.join(projectRoot, dir);
    if (!fs.existsSync(src)) die(`缺少 ${dir}/，请先构建渲染器（npm run build:renderer）。`);
    await fsp.cp(src, path.join(stageDir, dir), {
      recursive: true,
      force: true,
      dereference: false,
      filter: (s) => !/(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/.test(s) && !s.endsWith('.map'),
    });
  }
  // Strip production dependencies from the staged manifest: they are bundled
  // by Vite and node_modules is intentionally absent from the portable app.
  const stagedPkgPath = path.join(stageDir, 'package.json');
  const stagedPkg = JSON.parse(await fsp.readFile(stagedPkgPath, 'utf8'));
  stagedPkg.dependencies = {};
  await fsp.writeFile(stagedPkgPath, `${JSON.stringify(stagedPkg, null, 2)}\n`, 'utf8');

  let asar;
  try {
    asar = require('@electron/asar');
  } catch {
    die('未找到 @electron/asar（应随 electron-builder 安装）；无法生成 app.asar。');
  }
  await fsp.mkdir(resourcesDir, { recursive: true });
  await fsp.rm(asarOut, { force: true });
  await asar.createPackage(stageDir, asarOut);
  const entries = asar.listPackage(asarOut);
  const normalized = entries.map((e) => e.replace(/\\/g, '/').replace(/^\/+/, ''));
  for (const need of ['package.json', 'electron/main.cjs', 'dist/index.html']) {
    if (!normalized.includes(need)) throw new Error(`app.asar 缺少 ${need}`);
  }
  if (normalized.some((e) => e.includes('node_modules'))) {
    warn('app.asar 中出现了 node_modules（本应被排除）');
  }
  return { entries: normalized.length, bytes: (await fsp.stat(asarOut)).size };
}

async function assemble() {
  log(`P-BOX ${version} — 手动便携包回退 (win32-x64)`);
  for (const [label, dir] of [
    ['Windows cores', coresDir],
    ['rulesets 资源', rulesetsDir],
    ['seed 种子', seedFile],
    ['品牌资源', brandDir],
  ]) {
    if (!fs.existsSync(dir)) die(`缺少${label}: ${dir}；请先运行 node scripts/build-resources.mjs --target ${target}。`);
  }
  if (!fs.existsSync(path.join(coresDir, 'sing-box.exe'))) {
    die(`缺少 Windows core: ${path.join(coresDir, 'sing-box.exe')}`);
  }
  const srsDir = path.join(rulesetsDir, 'singbox');
  if (!fs.existsSync(srsDir) || !fs.readdirSync(srsDir).some((n) => n.endsWith('.srs'))) {
    die(`缺少 rulesets 文件: ${srsDir}/*.srs`);
  }
  if (!fs.existsSync(path.join(projectRoot, 'dist', 'index.html'))) {
    die('缺少 dist/index.html；请先构建桌面渲染器（npm run build:renderer）。');
  }

  const ver = electronVersion();
  log(`Electron 版本: ${ver}`);
  let zip = findElectronZip(ver);
  if (zip) {
    log(`使用已缓存的 Electron Windows 运行时: ${zip}`);
  } else {
    zip = await downloadElectronZip(ver);
    log(`Electron Windows 运行时已下载: ${zip} (${formatBytes(fs.statSync(zip).size)})`);
  }

  // 1. Extract Electron runtime into release/win-unpacked-portable/PBox.
  await fsp.rm(portableRoot, { recursive: true, force: true, maxRetries: 2 });
  await fsp.mkdir(appDir, { recursive: true });
  log('解压 Electron 运行时...');
  try {
    await extractZip(zip, appDir);
  } catch (err) {
    // Retry with the in-cache copy if the original cache path misbehaved.
    warn(`解压失败（${err.message}），重试...`);
    await extractZip(zip, appDir);
  }
  const electronExe = path.join(appDir, 'electron.exe');
  if (!fs.existsSync(electronExe)) die('Electron 解压后缺少 electron.exe。');
  const pboxExe = path.join(appDir, 'P-BOX.exe');
  await fsp.rename(electronExe, pboxExe);
  await fsp.rm(path.join(resourcesDir, 'default_app.asar'), { force: true }).catch(() => {});
  log(`已准备 P-BOX.exe（stock Electron ${ver}，未签名）`);

  // 2. app.asar (dist + electron + minimal package.json; no node_modules).
  log('生成 resources/app.asar ...');
  const asarInfo = await buildAppAsar();
  log(`app.asar: ${asarInfo.entries} 个条目, ${formatBytes(asarInfo.bytes)}`);

  // 3. extraResources: cores/<target>, rulesets, seed, brand (same layout as
  //    process.resourcesPath in an electron-builder package).
  log('复制 cores / rulesets / seed / brand 资源...');
  // Copy only the bundled sing-box core (no other binaries from resources/cores).
  await fsp.mkdir(path.join(resourcesDir, 'cores', target), { recursive: true });
  const coreDst = path.join(resourcesDir, 'cores', target, 'sing-box.exe');
  await fsp.copyFile(path.join(coresDir, 'sing-box.exe'), coreDst);
  await fsp.chmod(coreDst, 0o755).catch(() => {});
  // Copy only the sing-box .srs rule sets.
  await fsp.cp(srsDir, path.join(resourcesDir, 'rulesets', 'singbox'), {
    recursive: true,
    force: true,
    dereference: false,
    filter: (s) => !/(^|\/)(\.DS_Store|Thumbs\.db)$/.test(s),
  });
  await fsp.cp(seedDir, path.join(resourcesDir, 'seed'), {
    recursive: true,
    force: true,
    dereference: false,
    filter: (s) => !/(^|\/)(\.DS_Store|Thumbs\.db)$/.test(s),
  });
  await fsp.cp(brandDir, path.join(resourcesDir, 'brand'), {
    recursive: true,
    force: true,
    dereference: false,
    filter: (s) => !/(^|\/)(\.DS_Store|Thumbs\.db)$/.test(s),
  });

  for (const rel of [
    'P-BOX.exe',
    'resources/app.asar',
    'resources/cores/win32-x64/sing-box.exe',
    'resources/rulesets/singbox',
    'resources/seed/state.json',
    'resources/brand/icon.ico',
  ]) {
    if (!fs.existsSync(path.join(appDir, rel))) die(`便携包缺少必需文件: P-BOX/${rel}`);
  }

  // 4. Usage note + zip.
  await fsp.writeFile(
    path.join(appDir, 'README-PORTABLE.txt'),
    [
      `P-BOX ${version} — Windows x64 便携版（手动回退打包）`,
      '',
      '使用方法：将整个 P-BOX 文件夹解压到任意可写目录，双击 P-BOX.exe 即可。',
      '首次启动会把种子状态写入用户数据目录（%APPDATA%\\PBox）；已有用户数据不会被覆盖。',
      '本包未签名，Windows SmartScreen 可能提示“未知发布者”；P-BOX.exe 保留 Electron 默认图标/版本信息。',
      '本包不包含 NSIS 安装程序；如需安装器请在 Windows 上运行 bash scripts/build-win.sh。',
      '',
      '数据目录：%APPDATA%\\PBox（应用界面 → 设置 中可查看实际路径）。',
      '卸载：退出应用后删除 PBox 文件夹与 %APPDATA%\\PBox 即可。',
      '',
    ].join('\r\n'),
    'utf8',
  );
  await fsp.rm(stageDir, { recursive: true, force: true }).catch(() => {});

  log('压缩便携包（zip 内顶层目录为 P-BOX/）...');
  await fsp.rm(outputZip, { force: true });
  const zipAttempts = [];
  if (commandExists('zip')) {
    zipAttempts.push({ cmd: 'zip', args: ['-qry', outputZip, 'P-BOX'], cwd: portableRoot });
  }
  if (commandExists('ditto')) {
    zipAttempts.push({ cmd: 'ditto', args: ['-c', '-k', '--sequesterRsrc', '--keepParent', 'P-BOX', outputZip], cwd: portableRoot });
  }
  if (commandExists('tar')) {
    zipAttempts.push({ cmd: 'tar', args: ['-a', '-cf', outputZip, 'P-BOX'], cwd: portableRoot });
  }
  if (process.platform === 'win32') {
    zipAttempts.push({
      cmd: 'powershell',
      args: [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Compress-Archive -Path '${path.join(portableRoot, 'P-BOX').replace(/'/g, "''")}' -DestinationPath '${outputZip.replace(/'/g, "''")}' -Force`,
      ],
      cwd: portableRoot,
    });
  }
  let zipped = false;
  let lastZipErr = null;
  for (const a of zipAttempts) {
    try {
      run(a.cmd, a.args, { cwd: a.cwd });
      if (fs.existsSync(outputZip) && fs.statSync(outputZip).size > 30 * 1024 * 1024) {
        zipped = true;
        break;
      }
      lastZipErr = new Error(`${a.cmd} 未生成有效的 zip`);
    } catch (err) {
      lastZipErr = err;
    }
  }
  if (!zipped) throw new Error(`创建便携 zip 失败: ${lastZipErr ? lastZipErr.message : '无可用压缩工具'}`);

  if (commandExists('unzip')) {
    try {
      const listing = run('unzip', ['-l', outputZip]).stdout || '';
      for (const need of ['P-BOX/P-BOX.exe', 'P-BOX/resources/app.asar', 'P-BOX/resources/cores/win32-x64/sing-box.exe', 'P-BOX/resources/seed/state.json', 'P-BOX/resources/rulesets/singbox/']) {
        if (!listing.includes(need)) warn(`zip 中未找到 ${need}`);
      }
      if (!/P-BOX\/resources\/rulesets\/singbox\/.+\.srs/.test(listing)) warn('zip 中未找到 .srs 规则集');
    } catch {
      /* verification is best-effort */
    }
  }

  const unpackedSize = await dirSize(portableRoot);
  log('────────────────────────────────────────────────────────────');
  log(`便携包已生成: ${path.relative(projectRoot, outputZip)} (${formatBytes(fs.statSync(outputZip).size)})`);
  log(`解压目录: ${path.relative(projectRoot, appDir)}/ (${formatBytes(unpackedSize)})`);
  log('限制: 无 NSIS 安装包；P-BOX.exe 未签名且保留 Electron 默认图标/版本信息；请在 Windows 上做最终运行验证。');
  log('到 Windows 上验证: 解压后运行 PBox/PBox.exe；查看 %APPDATA%\\PBox 下的日志与状态。');
}

assemble().catch((err) => {
  process.stderr.write(`[win-fallback] 失败: ${err && err.message ? err.message : String(err)}\n`);
  if (!err || !err.pboxFatal) {
    if (err && err.stack) process.stderr.write(`${err.stack}\n`);
  }
  process.exitCode = 1;
});
