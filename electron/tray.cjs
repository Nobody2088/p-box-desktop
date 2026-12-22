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
 */
function createTray(opts) {
  const {
    brandDir,
    platform = process.platform,
    version = '',
    onShow,
    onQuick=onShow,
    onRestartEngine,
    onQuit,
    onLog = () => {},
  } = opts;

  const image = buildTrayImage(brandDir, platform);
  const tray = new Tray(image);
  tray.setToolTip(`P-BOX ${version}`.trim());

  let statusText = '代理未连接';

  let transitioning = false
  let contextMenu
  function rebuildMenu() {
    if (tray.isDestroyed()) return;
    const template = [
      { label: '显示 P-BOX', click: () => onShow() },
      { type: 'separator' },
      { label: statusText, enabled: false },
      { label: '重载本机代理核心', enabled: !transitioning, click: () => onRestartEngine() },
      { type: 'separator' },
      { label: '退出 P-BOX', click: () => onQuit() },
    ];
    try {
      contextMenu=Menu.buildFromTemplate(template)
      if(platform!=='darwin')tray.setContextMenu(contextMenu)
    } catch (err) {
      onLog(`warn: failed to set tray menu: ${err && err.message ? err.message : err}`);
    }
  }

  function update({ running, error, transition, blocked } = {}) {
    if (tray.isDestroyed()) return;
    transitioning = !!transition || !!blocked
    if (transition) {
      const text = transition === 'connecting' ? '正在连接' : transition === 'disconnecting' ? '正在断开连接' : '正在重载'
      statusText = '代理核心：' + text
      tray.setToolTip(('P-BOX ' + version + ' — ' + text).trim())
    } else if (error) {
      statusText = '代理核心：发生错误';
      tray.setToolTip(`P-BOX ${version} — ${String(error).slice(0, 100)}`);
    } else if (running) {
      statusText = '代理核心：运行中';
      tray.setToolTip(`P-BOX ${version} — 代理核心运行中`.trim());
    } else {
      statusText = '代理核心：未连接';
      tray.setToolTip(`P-BOX ${version} — 独立桌面代理客户端`.trim());
    }
    rebuildMenu();
  }

  if(platform==='darwin')tray.setIgnoreDoubleClickEvents(true)
  tray.on('click', () => onQuick())
  tray.on('right-click', () => {
    if(platform==='darwin'&&contextMenu)tray.popUpContextMenu(contextMenu)
  })

  rebuildMenu();
  update({ running: false });

  return {
    tray,
    update,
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
