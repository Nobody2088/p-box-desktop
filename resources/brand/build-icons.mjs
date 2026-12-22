#!/usr/bin/env node
// PBox brand icon pipeline — regenerates every raster/ICNS/ICO asset from app-icon.svg + tray-icon.svg.
// Usage: node resources/brand/build-icons.mjs   (from pbox-desktop/)
// Requirements: macOS (iconutil, iconutil only for .icns), Python 3 + Pillow (for .ico), and either
//   Google Chrome/Chromium/Edge (via playwright-core, preferred for exact SVG filters) or rsvg-convert.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const png = (name) => path.join(here, name);

function findBrowser() {
  const candidates = [
    process.env.PBOX_CHROME,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p));
}

async function renderWithBrowser(svgPath, outPath, size) {
  const pw = await import(pathToFileURL(path.join(root, 'node_modules/playwright-core/index.mjs')).href);
  const svg = fs.readFileSync(svgPath, 'utf8');
  const browser = await pw.chromium.launch({ executablePath: findBrowser(), headless: true, args: ['--no-sandbox', '--force-color-profile=srgb'] });
  try {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    const html = `<!doctype html><html><head><style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style></head><body>${svg}</body></html>`;
    await page.setContent(html);
    await page.screenshot({ path: outPath, omitBackground: true, type: 'png' });
  } finally {
    await browser.close();
  }
}

function renderWithRsvg(svgPath, outPath, size) {
  execFileSync('rsvg-convert', ['-w', String(size), '-h', String(size), '-o', outPath, svgPath], { stdio: 'inherit' });
}

const browserPath = findBrowser();
async function render(svgPath, outPath, size) {
  if (browserPath) await renderWithBrowser(svgPath, outPath, size);
  else renderWithRsvg(svgPath, outPath, size);
}

async function main() {
  console.log(`renderer: ${browserPath ? `Chromium (${browserPath})` : 'rsvg-convert'}`);
  const appSvg = png('app-icon.svg');
  const traySvg = png('tray-icon.svg');

  // 1) Master 1024 px PNGs (used by electron-builder as the app icon source).
  await render(appSvg, png('app-icon-1024.png'), 1024);
  fs.copyFileSync(png('app-icon-1024.png'), png('icon.png'));
  await render(appSvg, png('app-icon-512.png'), 512);

  // 2) ICNS — every slot is rendered from vector at its exact pixel size, then packed with iconutil.
  const iconset = fs.mkdtempSync(path.join(os.tmpdir(), 'pbox-icon-')) + '.iconset';
  fs.mkdirSync(iconset, { recursive: true });
  const slots = [
    ['icon_16x16.png', 16], ['icon_16x16@2x.png', 32],
    ['icon_32x32.png', 32], ['icon_32x32@2x.png', 64],
    ['icon_128x128.png', 128], ['icon_128x128@2x.png', 256],
    ['icon_256x256.png', 256], ['icon_256x256@2x.png', 512],
    ['icon_512x512.png', 512], ['icon_512x512@2x.png', 1024],
  ];
  for (const [name, size] of slots) await render(appSvg, path.join(iconset, name), size);
  execFileSync('iconutil', ['-c', 'icns', iconset, '-o', png('icon.icns')], { stdio: 'inherit' });
  fs.rmSync(iconset, { recursive: true, force: true });

  // 3) ICO — Pillow writes a multi-resolution ICO (PNG-compressed 256 px frame + BMP frames below).
  execFileSync('python3', ['-c', `
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert("RGBA")
im.save(sys.argv[2], format="ICO", sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
`, png('icon.png'), png('icon.ico')], { stdio: 'inherit' });

  // 4) macOS menu-bar template images (black + alpha; "@2x" is 32 px) and a 32 px colour tray fallback.
  await render(traySvg, png('iconTemplate.png'), 16);
  await render(traySvg, png('iconTemplate@2x.png'), 32);
  await render(appSvg, png('tray.png'), 32);

  for (const f of ['app-icon-1024.png', 'app-icon-512.png', 'icon.png', 'icon.icns', 'icon.ico', 'iconTemplate.png', 'iconTemplate@2x.png', 'tray.png']) {
    console.log(`  ${f.padEnd(24)} ${fs.statSync(png(f)).size} bytes`);
  }
  console.log('done');
}

main().catch((e) => { console.error(e); process.exit(1); });
