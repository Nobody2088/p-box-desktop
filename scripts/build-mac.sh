#!/usr/bin/env bash
# P-BOX standalone desktop — macOS (arm64) build script.
#
#   bash scripts/build-mac.sh            # renderer -> resources -> .app + dmg + zip
#   bash scripts/build-mac.sh --dir      # renderer -> resources -> unpacked .app only (fast)
#   bash scripts/build-mac.sh --skip-renderer
#   bash scripts/build-mac.sh --skip-resources
#
# Outputs (release/):
#   mac-arm64/P-BOX.app
#   P-BOX-<version>-mac-arm64.dmg        (full build)
#   P-BOX-<version>-mac-arm64.zip        (full build; automatic fallback if dmg fails)
#
# The build is local and unsigned for distribution:
#   - CSC_IDENTITY_AUTO_DISCOVERY=false (never touches the login keychain)
#   - the app is ad-hoc signed ("-") so Apple Silicon will launch it
#   - no Developer ID signature / notarization: Gatekeeper warns on other Macs
#
# Standalone architecture: NO pbox-server / sidecar / bundled web console.
# Runtime resources packaged under Contents/Resources:
#   cores/darwin-arm64/sing-box, rulesets/singbox/*.srs, seed/state.json, brand/...
#
# Prerequisites (this script does not build these from source):
#   npm install (electron, electron-builder, vite)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$PROJECT_ROOT"

unset ELECTRON_RUN_AS_NODE || true

BUILD_MODE="full"       # full | dir
SKIP_RENDERER=0
SKIP_RESOURCES=0
TARGET="darwin-arm64"

usage() {
  sed -n '2,27p' "$0" | sed 's/^# \{0,1\}//'
}

for arg in "$@"; do
  case "$arg" in
    --dir) BUILD_MODE="dir" ;;
    --skip-renderer) SKIP_RENDERER=1 ;;
    --skip-resources) SKIP_RESOURCES=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "[pack:mac] 未知参数: $arg（可用: --dir --skip-renderer --skip-resources --help）" >&2; exit 2 ;;
  esac
done

log() { printf '[pack:mac] %s\n' "$*"; }
warn() { printf '[pack:mac] 警告: %s\n' "$*" >&2; }
die() { printf '[pack:mac] 失败: %s\n' "$*" >&2; exit 1; }

if [ "$(uname -s)" != "Darwin" ]; then
  die "macOS 应用（dmg/zip/.app）只能在 macOS 上构建（当前: $(uname -s)）。"
fi
[ -x "node_modules/.bin/electron-builder" ] || die "未找到 electron-builder，请先在工程目录运行 npm install。"
command -v node >/dev/null 2>&1 || die "未找到 node。"

VERSION="$(node -p "require('./package.json').version")"
log "P-BOX ${VERSION} — macOS arm64 ($BUILD_MODE)"
log "工程: $PROJECT_ROOT"

verify_resources() {
  local missing=0
  for rel in "cores/darwin-arm64/sing-box" "seed/state.json"; do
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

# ── 1. renderer (desktop React app) ─────────────────────────────────────────
if [ "$SKIP_RENDERER" = "1" ]; then
  [ -f "dist/index.html" ] || die "--skip-renderer 需要已有的 dist/index.html，请先运行 npm run build:renderer。"
  log "跳过渲染器构建（使用已有 dist/）"
else
  log "构建桌面渲染器: npm run build:renderer ..."
  npm run build:renderer || die "渲染器构建失败（npm run build:renderer）。请先修复 TypeScript/Vite 错误。"
fi
[ -f "dist/index.html" ] || die "构建后仍缺少 dist/index.html。"
log "渲染器产物: dist/ ($(du -sh dist | awk '{print $1}'))"

# ── 2. resources: cores + rulesets + seed/state.json ────────────────────────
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
unset CSC_LINK CSC_KEY_PASSWORD CSC_NAME APPLE_ID APPLE_APP_SPECIFIC_PASSWORD APPLE_TEAM_ID APPLE_API_KEY APPLE_API_KEY_ID APPLE_API_ISSUER || true

# ── 3. electron-builder ─────────────────────────────────────────────────────
BUILDER="node_modules/.bin/electron-builder"

run_builder() {
  "$BUILDER" "$@" --arm64 --config electron-builder.config.cjs
}

BUILD_OK=0
ARTIFACT_NOTE=""

if [ "$BUILD_MODE" = "dir" ]; then
  log "electron-builder --mac --arm64 --dir（快速未打包构建）..."
  set +e
  run_builder --mac --dir
  rc=$?
  set -e
  if [ "$rc" -eq 0 ]; then BUILD_OK=1; else warn "electron-builder --dir 失败 (exit=$rc)。"; fi
else
  log "electron-builder --mac --arm64（dmg + zip）..."
  set +e
  run_builder --mac
  rc=$?
  set -e
  if [ "$rc" -eq 0 ]; then
    BUILD_OK=1
  else
    warn "完整构建（dmg + zip）失败 (exit=$rc)，尝试仅 zip 回退..."
    set +e
    run_builder --mac zip
    rc2=$?
    set -e
    if [ "$rc2" -eq 0 ]; then
      BUILD_OK=1
      ARTIFACT_NOTE="仅生成 zip（dmg 失败，已回退；ad-hoc 签名，只可本机/自用）"
      warn "dmg 目标失败，已回退生成 zip。"
    else
      warn "仅 zip 也失败 (exit=$rc2)，尝试 --dir + 手动打包 zip 回退..."
      set +e
      run_builder --mac --dir
      rc3=$?
      set -e
      if [ "$rc3" -eq 0 ]; then
        APP_FALLBACK="$(find release -maxdepth 3 -type d -name 'P-BOX.app' 2>/dev/null | head -n 1 || true)"
        if [ -n "$APP_FALLBACK" ]; then
          ZIP_FALLBACK="release/P-BOX-${VERSION}-mac-arm64.zip"
          rm -f "$ZIP_FALLBACK"
          if ditto -c -k --sequesterRsrc --keepParent "$APP_FALLBACK" "$ZIP_FALLBACK"; then
            BUILD_OK=1
            ARTIFACT_NOTE="仅生成手动 zip（dmg/zip 目标均失败，已用 --dir 的 .app 手动压缩）"
            warn "已用 --dir 产物手动生成 $ZIP_FALLBACK。"
          fi
        fi
      fi
    fi
  fi
fi

# ── 4. sanity checks + summary ──────────────────────────────────────────────
APP="$(find release -maxdepth 3 -type d -name 'P-BOX.app' 2>/dev/null | head -n 1 || true)"
if [ "$BUILD_OK" != "1" ] || [ -z "$APP" ]; then
  warn "未生成可用的 .app。release/ 当前内容："
  ls -la release 2>/dev/null || true
  die "macOS 打包失败。请查看上方 electron-builder 日志；常见原因：资源未组装、磁盘空间不足、签名/公证环境变量干扰。"
fi

RES="$APP/Contents/Resources"
RES_OK=1
for rel in \
  "app.asar" \
  "cores/darwin-arm64/sing-box" \
  "rulesets/singbox" \
  "seed/state.json" \
  "brand/icon.icns"; do
  if [ ! -e "$RES/$rel" ]; then
    warn "打包产物缺少 resources/$rel"
    RES_OK=0
  fi
done
# The packaged app must actually contain sing-box rule sets.
SRS_COUNT="$(find "$RES/rulesets/singbox" -maxdepth 1 -name '*.srs' 2>/dev/null | wc -l | tr -d ' ')"
if [ "$SRS_COUNT" -eq 0 ]; then
  warn "打包产物缺少 resources/rulesets/singbox/*.srs"
  RES_OK=0
fi
# Old web-shell layout must not reappear inside packages.
for legacy in "engine" "seed/data" "seed/darwin-arm64"; do
  if [ -e "$RES/$legacy" ]; then
    warn "打包产物中出现旧架构路径 resources/$legacy"
    RES_OK=0
  fi
done
[ "$RES_OK" = "1" ] || die "打包资源不完整或混入旧架构文件，请检查 electron-builder.config.cjs 与资源组装。"
if [ ! -x "$RES/cores/darwin-arm64/sing-box" ]; then
  warn "打包后的 cores 缺少可执行权限。"
fi
if [ -d "$RES/cores/win32-x64" ]; then
  warn "macOS 包中不应包含 win32-x64 cores（cores filter 失效）"
fi

log "校验 .app 内置资源:"
log "  app           : $APP ($(du -sh "$APP" | awk '{print $1}'))"
log "  cores/mac     : $(du -sh "$RES/cores/darwin-arm64" | awk '{print $1}')"
log "  rulesets      : $(du -sh "$RES/rulesets" | awk '{print $1}') (${SRS_COUNT} 个 .srs)"
log "  seed/state    : $(du -h "$RES/seed/state.json" | awk '{print $1}')"
log "  brand         : $(du -sh "$RES/brand" | awk '{print $1}')"

# Ad-hoc signature status (non-fatal diagnostics).
if command -v codesign >/dev/null 2>&1; then
  SIG_INFO="$(codesign -dv --verbose=2 "$APP" 2>&1 | grep -E '^(Identifier|Signature|TeamIdentifier|Format|CDHash|flags)=' | tr '\n' ' ' || true)"
  if printf '%s' "$SIG_INFO" | grep -q 'Signature=adhoc'; then
    log "代码签名: ad-hoc（本机可运行；非 Developer ID，不可公证/分发免警告）"
  elif printf '%s' "$SIG_INFO" | grep -q 'Signature='; then
    log "代码签名: $SIG_INFO"
  else
    warn "未检测到代码签名（codesign 无 Signature 行）；Apple Silicon 上可能无法启动，可尝试: codesign --force --deep --sign - \"$APP\""
  fi
fi

log "产物:"
if [ "$BUILD_MODE" = "dir" ]; then
  log "  $APP/   （未打包目录，可直接 open 运行）"
else
  found=0
  for f in "release/P-BOX-${VERSION}-mac-arm64.dmg" "release/P-BOX-${VERSION}-mac-arm64.zip"; do
    if [ -f "$f" ]; then
      log "  $f  ($(du -h "$f" | awk '{print $1}'))"
      found=1
    fi
  done
  if [ "$found" = "0" ]; then
    warn "未找到 release/P-BOX-${VERSION}-mac-arm64.{dmg,zip}；但 $APP 已生成。"
  fi
fi
[ -n "$ARTIFACT_NOTE" ] && log "备注: $ARTIFACT_NOTE"

log "完成。运行: open \"$APP\"  （dev: npm run dev:desktop；资源校验: npm run test:smoke）"
