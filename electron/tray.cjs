'use strict';

/**
 * System tray / menu-bar icon for PBox.
 *
 * Uses resources/brand/iconTemplate.png (+@2x) on macOS and resources/brand/icon.png
 * (or icon.ico) elsewhere.  When the brand assets are missing (early dev builds,
 * art not finished yet) a small embedded template PNG is used so the app never
 * crashes or shows an empty tray.
 */

const fs = require('node:fs');
const path = require('node:path');
const { Menu, Tray, nativeImage } = require('electron');
const { normalizeLang, tr } = require('./native-i18n.cjs');

// 32x32 black+alpha rounded square with a "P" — a valid menu-bar template icon.
const FALLBACK_TRAY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAACU0lEQVR4nMWXTWsUQRCGn+7ZCEIkm0RyVBByUPAihuDFg+QD1D+hF/GaWw75Bf4CD/ozQiRnCQnGm0LwoBDygYiKbiB+ZFda3g7F7M5uz2TDFBQ93VP91lvd1dM1jjRxVJNOxXmnTrMzOE/CcAXjYdKJ6TcrRBOwv/fBLCTggTYwBTwB7gM3ZJu6Gh3pe2AVeA58NtiF4tUuArsGqAX8LKktM39XmNZHl2Rq58zENeAhcFnbMN5HmzkNcx4II+LN5XydSlzeSWBfxssMT5aFuS8fXduZqV2R4boZb8jYK9IJqY08tlG85jQM9rqwV3I+/0s03lamzpuxyDQ4+Ah8Bb4A38x+h2w/BF5q6W2EEWNe2Ns5XKyDljRGY4FClD/MfnYMgd9m7JVWwKfg+8giB1x05n+p3QRuAleAq8A14IXmLQC3ddyyFHyndsxENNZjBZpa9kBiuoDgOzm+p342CN+TLoH1CHAMHAjcJlt4/qT+n1RQTzk5EYkLeo573ZZOiqg/DwJeyXYReCYSf0UkOH8K3Cp7eTXKGJukegzcAfbkcBSY1bsPwBuNt4dNwMp1aT4JHwFHZmvcsAh0zPFZAt7Kib1iN5SASdGXJRBJBHkNbBXYDLxyz0IgyqjyIV9kxNPAeRNoG8ddVU4Z8dQsDfNsP7tFmRuXuEq12xPfC8zpltrRh2bGVLQW4JLmlNm6eB/MCHtHvpwNJKUgCZ/gu7poJkyR4vpoqYLE1VmSpRalsRxr6krtpZWK0trKcmc7dfyYuLp/zRgAUNvPaVW7vAxctX/O+8Tg/ghMLwAAAABJRU5ErkJggg==';

function loadImageFromFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const image = nativeImage.createFromPath(filePath);
    if (image.isEmpty()) return null;
    return image;
  } catch {
    return null;
  }
}

function buildTrayImage(brandDir, platform) {
  const candidates =
    platform === 'darwin'
      ? ['iconTemplate.png', 'iconTemplate@2x.png', 'tray.png', 'icon.png']
      : ['icon.png', 'icon.ico', 'tray.png', 'iconTemplate.png'];

  for (const name of candidates) {
    const image = loadImageFromFile(path.join(brandDir, name));
    if (!image) continue;
    try {
      if (platform === 'darwin') {
        // Menu-bar icons look best at ~18pt; keep template rendering (auto light/dark).
        const size = image.getSize();
        const resized = size.height > 22 ? image.resize({ width: 18, height: 18, quality: 'best' }) : image;
        resized.setTemplateImage(true);
        return resized;
      }
      const size = image.getSize();
      const resized = size.width > 24 ? image.resize({ width: 16, height: 16, quality: 'best' }) : image;
      return resized;
    } catch {
      /* try next candidate */
    }
  }

  try {
    let fallback = nativeImage.createFromDataURL(`data:image/png;base64,${FALLBACK_TRAY_PNG_BASE64}`);
    if (platform === 'darwin') {
      fallback = fallback.resize({ width: 18, height: 18, quality: 'best' });
      fallback.setTemplateImage(true);
    } else {
      fallback = fallback.resize({ width: 16, height: 16, quality: 'best' });
    }
    return fallback;
  } catch {
    return nativeImage.createEmpty();
  }
}

/**
 * @param {object} opts
 * @param {string} opts.brandDir
 * @param {string} opts.platform  process.platform
 * @param {string} opts.version
 * @param {() => void} opts.onShow
 * @param {() => void} opts.onRestartEngine
 * @param {() => void} opts.onQuit
 * @param {(msg: string) => void} [opts.onLog]
 * @param {string} [opts.language]  'zh' | 'en' (native menu / tooltip)
 */
function createTray(opts) {
  const {
    brandDir,
    platform = process.platform,
    version = '',
    onShow,
    onQuick = onShow,
    onRestartEngine,
    onQuit,
    onLog = () => {},
    language: initialLanguage = 'zh',
  } = opts;

  const image = buildTrayImage(brandDir, platform);
  const tray = new Tray(image);
  let language = normalizeLang(initialLanguage);
  let current = { running: false, error: '', transition: '', blocked: false };
  let transitioning = false;
  let contextMenu;
  const T = (key, vars) => tr(language, key, vars);

  function statusInfo() {
    if (current.transition) {
      const key = current.transition === 'connecting' ? 'connecting'
        : current.transition === 'disconnecting' ? 'disconnecting' : 'reloading';
      const text = T(key);
      return { status: T('proxyCoreStatus', { status: text }), tooltip: `P-BOX ${version} — ${text}`.trim() };
    }
    if (current.error) {
      return { status: T('proxyCoreStatus', { status: T('error') }), tooltip: `P-BOX ${version} — ${T('trayCoreError')}`.trim() };
    }
    if (current.running) {
      return { status: T('proxyCoreStatus', { status: T('running') }), tooltip: T('trayTooltipRunning', { version }).trim() };
    }
    return { status: T('proxyNotConnected'), tooltip: T('trayTooltipIdle', { version }).trim() };
  }

  function rebuildMenu(statusText) {
    if (tray.isDestroyed()) return;
    const template = [
      { label: T('trayShow'), click: () => onShow() },
      { type: 'separator' },
      { label: statusText, enabled: false },
      { label: T('trayRestart'), enabled: !transitioning && !!current.running, click: () => onRestartEngine() },
      { type: 'separator' },
      { label: T('trayQuit'), click: () => onQuit() },
    ];
    try {
      contextMenu = Menu.buildFromTemplate(template);
      if (platform !== 'darwin') tray.setContextMenu(contextMenu);
    } catch (err) {
      onLog(`warn: failed to set tray menu: ${err && err.message ? err.message : err}`);
    }
  }

  function refresh() {
    if (tray.isDestroyed()) return;
    const info = statusInfo();
    tray.setToolTip(info.tooltip);
    rebuildMenu(info.status);
  }

  function update(next = {}) {
    if (tray.isDestroyed()) return;
    // quick:phase always includes `transition` (undefined when a transition
    // finishes), while main's running-only updates omit the key. Treat an
    // explicit undefined as "cleared" so a finished reconnect does not leave
    // the reload item stuck in the disabled transitioning state.
    const hasTransition = Object.prototype.hasOwnProperty.call(next, 'transition');
    current = {
      running: next.running !== undefined ? !!next.running : current.running,
      error: next.error !== undefined ? next.error : current.error,
      transition: hasTransition ? (next.transition || '') : current.transition,
      blocked: next.blocked !== undefined ? !!next.blocked : current.blocked,
    };
    transitioning = !!current.transition || !!current.blocked;
    refresh();
  }

  function setLanguage(next) {
    language = normalizeLang(next);
    refresh();
  }

  if (platform === 'darwin') tray.setIgnoreDoubleClickEvents(true);
  tray.on('click', () => onQuick());
  tray.on('right-click', () => {
    if (platform === 'darwin' && contextMenu) tray.popUpContextMenu(contextMenu);
  });

  update({ running: false });

  return {
    tray,
    canQuit: () => !tray.isDestroyed() && !!contextMenu,
    update,
    setLanguage,
    destroy() {
      try {
        if (!tray.isDestroyed()) tray.destroy();
      } catch {
        /* ignore */
      }
    },
  };
}

module.exports = { createTray };
