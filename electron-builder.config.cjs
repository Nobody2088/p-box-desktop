'use strict';

/**
 * electron-builder configuration for PBox standalone desktop (macOS arm64 +
 * Windows x64).
 *
 * The app is fully standalone: Electron main embeds its own Node engine and
 * drives the bundled sing-box core directly. There is NO pbox-server, NO sidecar
 * bundle and NO bundled web console. Packaged resources:
 *
 *   resources/app.asar                      dist/ + electron/ + package.json
 *   resources/cores/<target>/sing-box[.exe] PBox-modified proxy core (only the target arch)
 *   resources/rulesets/singbox/*.srs        local sing-box rule sets
 *   resources/seed/state.json               standalone JSON seed (nodes etc.)
 *   resources/brand/                        icons / tray assets
 *
 * Staging prerequisite (run before packaging):
 *   node scripts/build-resources.mjs --target darwin-arm64
 *   node scripts/build-resources.mjs --target win32-x64
 * or simply `bash scripts/build-mac.sh` / `bash scripts/build-win.sh`.
 *
 * Target selection: PBOX_TARGET env (set by the build scripts), else inferred
 * from `--mac`/`--win` in process.argv, else the host platform. Only the
 * selected target's cores are copied into the package so a macOS build never
 * ships Windows .exe cores and vice versa (cores/<target> stays the same path
 * layout the engine expects under process.resourcesPath).
 *
 * Signing: macOS is ad-hoc signed ("-", hardenedRuntime off, no notarization)
 * so it runs locally on Apple Silicon; Windows packages are unsigned (no
 * certificate). See README.md for Gatekeeper / SmartScreen limitations.
 */

const fs = require('node:fs');
const path = require('node:path');

const projectRoot = __dirname;
const pkg = require('./package.json');
const BRAND_DIR = path.join(projectRoot, 'resources', 'brand');
const RESOURCES_SRC = path.join(projectRoot, 'resources');
const OUTPUT_DIR = 'release';

const TARGETS = {
  'darwin-arm64': { platform: 'darwin', label: 'macOS arm64', suffix: '' },
  'win32-x64': { platform: 'win32', label: 'Windows x64', suffix: '.exe' },
};

function resolveTarget() {
  const envTarget = String(process.env.PBOX_TARGET || '').trim();
  const cli = process.argv.slice(2).join(' ');
  const cliWin = /(^|\s)--win(dows)?(\s|=|$)/.test(cli);
  const cliMac = /(^|\s)--mac(os)?(\s|=|$)/.test(cli);
  let target = envTarget;
  if (!target) {
    if (cliWin) target = 'win32-x64';
    else if (cliMac) target = 'darwin-arm64';
    else target = `${process.platform}-${process.arch}`;
  }
  return { target, envTarget, cliWin, cliMac };
}

const { target, envTarget, cliWin, cliMac } = resolveTarget();
const targetInfo = TARGETS[target];

function fatal(message) {
  const err = new Error(`[electron-builder.config] ${message}`);
  err.stack = `[electron-builder.config] ${message}`;
  throw err;
}

if (!targetInfo) {
  fatal(
    `不支持的 PBOX_TARGET="${target}"。支持: ${Object.keys(TARGETS).join(', ')}。` +
      ' 请设置 PBOX_TARGET 或使用 scripts/build-mac.sh / scripts/build-win.sh。',
  );
}
if (envTarget && envTarget !== target) fatal(`内部不一致: PBOX_TARGET=${envTarget}，解析结果 ${target}`);
if (cliWin && targetInfo.platform !== 'win32') {
  fatal(`命令要求 --win，但 PBOX_TARGET=${target} 是 ${targetInfo.label} 资源；已拒绝跨平台混装。`);
}
if (cliMac && targetInfo.platform !== 'darwin') {
  fatal(`命令要求 --mac，但 PBOX_TARGET=${target} 是 ${targetInfo.label} 资源；已拒绝跨平台混装。`);
}

const coresTargetDir = path.join(RESOURCES_SRC, 'cores', target);
const rulesetsDir = path.join(RESOURCES_SRC, 'rulesets');
const seedDir = path.join(RESOURCES_SRC, 'seed');
const seedFile = path.join(seedDir, 'state.json');

// Fail with an actionable message instead of producing an app without data.
const missing = [];
const coreFile = path.join(coresTargetDir, 'sing-box' + targetInfo.suffix);
if (!fs.existsSync(coreFile)) missing.push(`核心 ${path.relative(projectRoot, coreFile)}`);
// Only the single PBox-modified sing-box core may live in the target staging
// directory. Refuse to package if another file was left behind there.
try {
  const allowedCore = `sing-box${targetInfo.suffix}`;
  const junk = /^(\.DS_Store|Thumbs\.db|desktop\.ini|\._.*)$/;
  const extraCoreEntries = fs.readdirSync(coresTargetDir).filter((n) => n !== allowedCore && !junk.test(n));
  if (extraCoreEntries.length) missing.push(`cores/${target} 中的非 sing-box 文件: ${extraCoreEntries.join(', ')}`);
} catch {
  /* missing directory already reported above */
}
if (!fs.existsSync(path.join(rulesetsDir, 'singbox'))) {
  missing.push(`规则集 ${path.relative(projectRoot, path.join(rulesetsDir, 'singbox'))}`);
} else {
  let srsCount = 0;
  try {
    srsCount = fs.readdirSync(path.join(rulesetsDir, 'singbox')).filter((n) => n.endsWith('.srs')).length;
  } catch {
    srsCount = 0;
  }
  if (srsCount === 0) missing.push(`规则集 ${path.relative(projectRoot, path.join(rulesetsDir, 'singbox'))}/*.srs（为空）`);
}
// Only the singbox rule-set directory may be staged under resources/rulesets.
try {
  const junk = /^(\.DS_Store|Thumbs\.db|desktop\.ini|\._.*)$/;
  const extraRuleEntries = fs.readdirSync(rulesetsDir).filter((n) => n !== 'singbox' && !junk.test(n));
  if (extraRuleEntries.length) missing.push(`rulesets 中的非 singbox 条目: ${extraRuleEntries.join(', ')}`);
} catch {
  /* rulesets directory reported above when missing */
}
if (!fs.existsSync(seedFile)) missing.push(`种子 ${path.relative(projectRoot, seedFile)}`);
if (!fs.existsSync(path.join(BRAND_DIR, 'icon.icns')) || !fs.existsSync(path.join(BRAND_DIR, 'icon.ico'))) {
  missing.push('品牌图标 resources/brand/icon.{icns,ico}');
}
if (missing.length) {
  fatal(
    `目标 ${target} 的资源尚未准备:\n  - ${missing.join('\n  - ')}\n` +
      `  请先运行: node scripts/build-resources.mjs --target ${target}（或 npm run pack:mac / pack:win）。`,
  );
}

function readElectronVersion() {
  try {
    const p = JSON.parse(fs.readFileSync(path.join(projectRoot, 'node_modules', 'electron', 'package.json'), 'utf8'));
    return typeof p.version === 'string' ? p.version : null;
  } catch {
    return null;
  }
}

const electronVersion = readElectronVersion();
const isWindowsHost = process.platform === 'win32';
const skipWinExeEdit = process.env.PBOX_WIN_SKIP_EXE_EDIT === '1';

const FILTER = ['**/*', '!**/.DS_Store', '!**/Thumbs.db', '!**/._*'];

// Public resource downloads remain pinned until the next signed release.
// Local builds can instead prove the exact staged binary against a signed ZIP.
let pboxCoreVersion = '1.14.10+r2';
if (process.env.PBOX_CORE_MANIFEST) {
  const updates = require('./electron/updates.cjs');
  const file = path.resolve(process.env.PBOX_CORE_MANIFEST);
  const manifest = updates.verify('core', JSON.parse(fs.readFileSync(file, 'utf8')), target);
  const zip = fs.readFileSync(path.join(path.dirname(file), manifest.file));
  const payload = updates.unpack('core', manifest, zip, target);
  if (!payload.equals(fs.readFileSync(coreFile))) fatal('本机核心文件与签名清单不符');
  const version = updates.id(manifest);
  if (updates.newer(pboxCoreVersion, version)) fatal('核心版本早于发行版');
  pboxCoreVersion = version;
}

const config = {
  extraMetadata: { pboxCoreVersion },
  appId: 'com.pbox.desktop',
  productName: 'P-BOX',
  copyright: `Copyright © ${new Date().getFullYear()} P-BOX`,

  directories: {
    output: OUTPUT_DIR,
    buildResources: BRAND_DIR,
  },

  // Only the bundled renderer + Electron main/preload + package.json go into
  // app.asar. The new main process uses Node built-ins only; no runtime
  // node_modules are needed (React is bundled by Vite), so exclude them.
  files: [
    'dist/**/*',
    'electron/**/*',
    '!electron/proxy-batch.bin', // Stale output from the removed 0.0.8 writer.
    'package.json',
    '!node_modules/**/*',
    '!**/*.map',
    '!**/.DS_Store',
    '!electron/**/*.test.cjs',
    '!electron/config/__tests__/**',
  ],
  asar: true,
  npmRebuild: false,
  buildDependenciesFromSource: false,
  compression: 'normal',
  publish: null,
  ...(electronVersion ? { electronVersion } : {}),

  // Packaged paths expected by the new in-process engine under
  // process.resourcesPath (same layout as dev <project>/resources):
  //   cores/<target>/sing-box[.exe]
  //   rulesets/singbox/*.srs
  //   seed/state.json
  //   brand/...
  // Only the selected target's cores are staged, at the same cores/<target>/
  // path the engine uses; rulesets/seed/brand are shared.
  extraResources: [
    { from: coresTargetDir, to: `cores/${target}`, filter: FILTER },
    { from: rulesetsDir, to: 'rulesets', filter: FILTER },
    { from: seedDir, to: 'seed', filter: FILTER },
    { from: BRAND_DIR, to: 'brand', filter: FILTER },
  ],

  mac: {
    category: 'public.app-category.utilities',
    icon: path.join(BRAND_DIR, 'icon.icns'),
    // Local unsigned-distribution build: `-` requests ad-hoc signing so the
    // modified .app launches on Apple Silicon without a Developer ID. Hardened
    // runtime must be off for ad-hoc signing; notarization is disabled.
    identity: '-',
    hardenedRuntime: false,
    gatekeeperAssess: false,
    notarize: false,
    darkModeSupport: true,
    minimumSystemVersion: '12.0',
    extendInfo: {
      NSHighResolutionCapable: true,
      NSHumanReadableCopyright: `Copyright © ${new Date().getFullYear()} P-BOX`,
    },
    target: [
      { target: 'dmg', arch: ['arm64'] },
      { target: 'zip', arch: ['arm64'] },
    ],
    artifactName: '${productName}-${version}-mac-${arch}.${ext}',
  },

  dmg: {
    title: '${productName} ${version}',
    iconSize: 100,
    window: { width: 540, height: 380 },
    contents: [
      { x: 140, y: 200 },
      { x: 400, y: 200, type: 'link', path: '/Applications' },
    ],
  },

  win: {
    icon: path.join(BRAND_DIR, 'icon.ico'),
    target: [
      { target: 'nsis', arch: ['x64'] },
      { target: 'zip', arch: ['x64'] },
    ],
    artifactName: '${productName}-${version}-win-${arch}.${ext}',
    requestedExecutionLevel: 'asInvoker',
    // Cross-building from macOS/Linux: resource editing uses pure-JS resedit
    // (no Wine needed), but Authenticode signing is impossible, so skip it on
    // non-Windows hosts. PBOX_WIN_SKIP_EXE_EDIT=1 (zip fallback retry) skips
    // icon/version resource editing as well, keeping PBox.exe stock-Electron.
    ...(skipWinExeEdit ? { signAndEditExecutable: false } : {}),
  },

  nsis: {
    oneClick: false,
    perMachine: false,
    allowElevation: true,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'P-BOX',
    uninstallDisplayName: 'P-BOX ${version}',
    deleteAppDataOnUninstall: false,
    artifactName: '${productName}-${version}-win-${arch}-setup.${ext}',
  },
};

if (targetInfo.platform === 'win32' && !isWindowsHost) {
  config.win.signExecutable = false;
}

module.exports = config;
