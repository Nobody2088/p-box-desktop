#!/usr/bin/env bash
# P-BOX standalone desktop — Windows x64 build script (works on macOS/Linux
# cross-builds and on Windows itself, e.g. Git Bash).
#
#   bash scripts/build-win.sh                 # renderer -> resources -> NSIS + zip
#   bash scripts/build-win.sh --skip-renderer
#   bash scripts/build-win.sh --skip-resources
#
# Outputs (release/):
#   P-BOX-<version>-win-x64-setup.exe     NSIS installer (one-click disabled, choose dir)
#   P-BOX-<version>-win-x64.zip           portable app (P-BOX.exe + resources at zip root)
#   win-unpacked/                        unpacked app used to build the above
#
# Standalone architecture: NO pbox-server / sidecar / bundled web console.
# Packaged resources: resources/cores/win32-x64/sing-box.exe,
# resources/rulesets/singbox/*.srs, resources/seed/state.json,
# resources/brand/... . Only win32-x64 cores are included (macOS cores are
# filtered out by electron-builder.config.cjs).
#
# Fallbacks (never faked; the script prints which path succeeded):
#   1. If NSIS+zip build fails, retries `--win zip` (skipping exe resource edit).
#   2. If electron-builder still fails, `scripts/pack-win-fallback.mjs` assembles a
#      portable zip manually from the official Electron Windows dist + app.asar:
#      release/P-BOX-<version>-win-x64-portable.zip (contains P-BOX/ folder).
#   Windows packages are unsigned (no certificate). Builds from macOS/Linux skip
#   Authenticode signing; exe icon/version resources are still edited with
#   electron-builder's pure-JS resedit (no Wine required).
#
# Prerequisites (not built by this script):
#   dist/ renderer build (done here unless --skip-renderer).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$PROJECT_ROOT"

unset ELECTRON_RUN_AS_NODE || true

TARGET="win32-x64"
SKIP_RENDERER=0
SKIP_RESOURCES=0

usage() {
  sed -n '2,33p' "$0" | sed 's/^# \{0,1\}//'
}

for arg in "$@"; do
  case "$arg" in
    --skip-renderer) SKIP_RENDERER=1 ;;
    --skip-resources) SKIP_RESOURCES=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "[pack:win] 未知参数: $arg（可用: --skip-renderer --skip-resources --help）" >&2; exit 2 ;;
  esac
done

log() { printf '[pack:win] %s\n' "$*"; }
warn() { printf '[pack:win] 警告: %s\n' "$*" >&2; }
die() { printf '[pack:win] 失败: %s\n' "$*" >&2; exit 1; }

[ -x "node_modules/.bin/electron-builder" ] || die "未找到 electron-builder，请先在工程目录运行 npm install。"
command -v node >/dev/null 2>&1 || die "未找到 node。"

HOST_OS="$(uname -s 2>/dev/null || echo unknown)"
VERSION="$(node -p "require('./package.json').version")"
log "P-BOX ${VERSION} — Windows x64 (host: $HOST_OS)"

verify_resources() {
  local missing=0
  for rel in "cores/win32-x64/sing-box.exe" "seed/state.json"; do
    if [ ! -f "resources/$rel" ]; then
      warn "缺少资源: resources/$rel"
      missing=1
    fi
  done
  if [ ! -d "resources/rulesets/singbox" ] || ! compgen -G "resources/rulesets/singbox/*.srs" >/dev/null 2>&1; then
    warn "缺少资源: resources/rulesets/singbox/*.srs"
    missing=1
  fi
  [ "$missing" = "0" ] || die "资源不完整，请运行 node scripts/build-resources.mjs --target $TARGET。"
}

# ── 1. renderer ─────────────────────────────────────────────────────────────
if [ "$SKIP_RENDERER" = "1" ]; then
  [ -f "dist/index.html" ] || die "--skip-renderer 需要已有的 dist/index.html，请先运行 npm run build:renderer。"
  log "跳过渲染器构建（使用已有 dist/）"
else
  log "构建桌面渲染器: npm run build:renderer ..."
  npm run build:renderer || die "渲染器构建失败（npm run build:renderer）。"
fi
[ -f "dist/index.html" ] || die "构建后仍缺少 dist/index.html。"
log "渲染器产物: dist/ ($(du -sh dist | awk '{print $1}'))"

# ── 2. resources: cores (win32-x64) + rulesets + seed/state.json ─────────────
if [ "$SKIP_RESOURCES" = "1" ]; then
  verify_resources
  log "跳过资源组装（使用已有 resources/）"
else
  log "组装独立资源 (--target $TARGET): cores + rulesets + seed/state.json ..."
  node scripts/build-resources.mjs --target "$TARGET" || die "资源组装失败（node scripts/build-resources.mjs --target $TARGET）。"
  verify_resources
fi

export PBOX_TARGET="$TARGET"
export CSC_IDENTITY_AUTO_DISCOVERY=false
unset CSC_LINK CSC_KEY_PASSWORD CSC_NAME WIN_CSC_LINK WIN_CSC_KEY_PASSWORD WIN_CSC_NAME || true

BUILDER="node_modules/.bin/electron-builder"

run_builder() {
  "$BUILDER" "${@:1}" --x64 --config electron-builder.config.cjs
}

# ── 3. electron-builder: NSIS + zip ─────────────────────────────────────────
log "electron-builder --win --x64（NSIS 安装包 + 便携 zip）..."
BUILD_RC=0
set +e
run_builder --win
BUILD_RC=$?
set -e
if [ "$BUILD_RC" -eq 0 ]; then
  BUILD_OK=1
  ARTIFACT_NOTE="electron-builder 原生构建成功（NSIS + zip）"
else
  BUILD_OK=0
  ARTIFACT_NOTE=""
  warn "完整 Windows 构建失败 (exit=$BUILD_RC)。"
  # If the zip target already succeeded before NSIS failed, keep it and still
  # report success; otherwise retry zip-only.
  if compgen -G "release/P-BOX-*-win-x64.zip" >/dev/null 2>&1; then
    BUILD_OK=1
    ARTIFACT_NOTE="NSIS 安装包构建失败，但已生成 electron-builder zip；见上方日志"
    warn "NSIS 未生成，但检测到 zip 产物，接受为部分成功。"
  else
    warn "尝试仅构建 zip 目标..."
    set +e
    # Skipping exe resource editing makes the zip target independent of any
    # external PE tools; P-BOX.exe is still renamed from electron.exe.
    PBOX_WIN_SKIP_EXE_EDIT=1 run_builder --win zip
    ZIP_RC=$?
    set -e
    if [ "$ZIP_RC" -eq 0 ] && compgen -G "release/P-BOX-*-win-x64.zip" >/dev/null 2>&1; then
      BUILD_OK=1
      ARTIFACT_NOTE="NSIS 失败，已回退生成 electron-builder 便携 zip"
      warn "NSIS 失败，已回退到 zip 目标。"
    else
      warn "electron-builder zip 也失败 (exit=$ZIP_RC)，进入手动便携包回退..."
    fi
  fi
fi

# ── 4. manual portable fallback ─────────────────────────────────────────────
if [ "$BUILD_OK" != "1" ]; then
  log "调用手动回退: node scripts/pack-win-fallback.mjs ..."
  set +e
  node scripts/pack-win-fallback.mjs
  FB_RC=$?
  set -e
  if [ "$FB_RC" -eq 0 ] && compgen -G "release/P-BOX-*-win-x64-portable.zip" >/dev/null 2>&1; then
    BUILD_OK=1
    ARTIFACT_NOTE="electron-builder Windows 目标不可用；已生成手动便携 zip（未签名、默认 Electron 图标/元数据；解压后运行 P-BOX/P-BOX.exe）"
    warn "使用手动回退便携 zip；请阅读上方日志与 README 中的限制说明。"
  else
    warn "手动回退也失败 (exit=$FB_RC)。"
  fi
fi

# ── 5. verification + summary ───────────────────────────────────────────────
if [ "$BUILD_OK" != "1" ]; then
  warn "未生成 Windows 产物。release/ 当前内容："
  ls -la release 2>/dev/null || true
  die "Windows 打包失败。请查看上方日志（常见原因：网络无法下载 Electron/NSIS、缺少 Windows 资源、磁盘空间不足）。"
fi

log "产物校验:"
FOUND=0
for f in "release/P-BOX-${VERSION}-win-x64-setup.exe" "release/P-BOX-${VERSION}-win-x64.zip" "release/P-BOX-${VERSION}-win-x64-portable.zip"; do
  if [ -f "$f" ]; then
    FOUND=$((FOUND + 1))
    log "  $f  ($(du -h "$f" | awk '{print $1}'))"
  fi
done
[ "$FOUND" -gt 0 ] || die "未找到预期的 Windows 产物文件，无法确认构建成功。"

# Inspect deliverable zips for the required standalone runtime layout.
inspect_zip() {
  local zipfile="$1"
  local prefix="$2"
  if command -v unzip >/dev/null 2>&1; then
    local listing
    listing="$(unzip -l "$zipfile" 2>/dev/null || true)"
    local missing=0
    for need in \
      "P-BOX.exe" \
      "resources/app.asar" \
      "resources/cores/win32-x64/sing-box.exe" \
      "resources/seed/state.json" \
      "resources/brand/icon.ico"; do
      if printf '%s\n' "$listing" | grep -q "${prefix}${need}"; then :; else warn "$zipfile 中缺少 ${prefix}${need}"; missing=1; fi
    done
    if printf '%s\n' "$listing" | grep -q "${prefix}resources/rulesets/singbox/.*\.srs"; then :; else warn "$zipfile 中缺少 ${prefix}resources/rulesets/singbox/*.srs"; missing=1; fi
    if printf '%s\n' "$listing" | grep -q "${prefix}resources/cores/darwin"; then warn "$zipfile 中混入了 darwin cores"; fi
    if printf '%s\n' "$listing" | grep -q "${prefix}resources/engine/"; then warn "$zipfile 中混入了旧架构 resources/engine/"; missing=1; fi
    [ "$missing" = "0" ] || warn "$zipfile 布局校验存在警告（见上）"
  fi
}
if [ -f "release/P-BOX-${VERSION}-win-x64.zip" ]; then
  inspect_zip "release/P-BOX-${VERSION}-win-x64.zip" ""
fi
if [ -f "release/P-BOX-${VERSION}-win-x64-portable.zip" ]; then
  inspect_zip "release/P-BOX-${VERSION}-win-x64-portable.zip" "P-BOX/"
fi

if [ -d "release/win-unpacked" ]; then
  log "未打包目录: release/win-unpacked/ ($(du -sh release/win-unpacked | awk '{print $1}'))"
  for rel in "P-BOX.exe" "resources/app.asar" "resources/cores/win32-x64/sing-box.exe" "resources/rulesets/singbox" "resources/seed/state.json"; do
    if [ -e "release/win-unpacked/$rel" ]; then log "  ✓ $rel"; else warn "release/win-unpacked 中缺少 $rel"; fi
  done
  if [ -d "release/win-unpacked/resources/cores/darwin-arm64" ]; then
    warn "release/win-unpacked 中不应包含 darwin-arm64 cores（cores filter 失效）"
  fi
fi
[ -n "$ARTIFACT_NOTE" ] && log "备注: $ARTIFACT_NOTE"
log "完成。Windows 上解压 zip 后运行 P-BOX.exe；安装包为未签名的本地构建（SmartScreen 会提示）。"
