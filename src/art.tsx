import GlobeWorker from './lib/globe.worker?worker&inline'
import { GLOBE_R, GLOBE_W, GLOBE_H, GLOBE_X, GLOBE_Y, GLOBE_DEG, paintGlobe, projectGlobe } from './lib/globe'
import { useI18n } from './i18n'
export {projectGlobe}
/**
 * PBox · concept art port (`src/art.tsx`)
 *
 * Ported from the original PBox desktop concept prototype that sits next to this
 * project (`pbox-desktop-concepts/`):
 *   · `icons.js`   — Lucide line icons (ISC licence, see Lucide-LICENSE.txt)
 *   · `art.js`     — canvas illustrations: 星航 globe
 *   · `seasons.js` — 晴川 snowfall stage over two bundled photographs
 *   · `app.js`     — `flagShapes`, globe projection and the user-authorized origin → node route
 *
 * Everything here is self-contained: no runtime imports from outside the Vite
 * root, no external dependencies, no screenshot bitmaps. The canvas artwork is
 * re-drawn from the original procedural code and respects devicePixelRatio.
 *
 * Notes for integrators
 *   · `<Icon>` and `<Flag>` default to the concept's `.icon` / `.flag` classes so
 *     the existing `skins.css` rules keep working; pass `className` to extend them.
 *   · `<ForestScene>`, `<GlobeScene>` and `<DeepSea>` are background layers:
 *     they absolutely fill their nearest positioned ancestor (`inset: 0`), so put
 *     them in a `position: relative` box with a real height (`.forest`, `.space`
 *     and `.pb-home-c` in the concept already do this).
 *   · All three scenes respect `prefers-reduced-motion` and a `still` class on the
 *     component (the concept's "减少动态效果" / reduced-motion preference).
 */
import {
  useEffect,
  useRef,
  type CSSProperties,
} from 'react'

/** Join a default base class with an optional caller-supplied class list. */
function withBaseClass(base: string, className?: string): string {
  if (!className) return base
  const extra = className.split(/\s+/).filter(Boolean)
  return extra.includes(base) ? extra.join(' ') : [base, ...extra].join(' ')
}

/**
 * Backing-store size for a scene canvas. The concept always supersampled 2×;
 * we follow that floor and go up to 3× on hi-dpi displays, with a pixel budget
 * so a very large window cannot allocate an unbounded bitmap.
 */
function backingSize(
  cssWidth: number,
  cssHeight: number,
  maxPixels = 6_000_000,
): { width: number; height: number } {
  const dpr = typeof window === 'undefined' ? 2 : window.devicePixelRatio || 1
  const quality = Math.min(3, Math.max(2, dpr))
  let width = Math.max(2, Math.round(cssWidth * quality))
  let height = Math.max(2, Math.round(cssHeight * quality))
  const pixels = width * height
  if (pixels > maxPixels) {
    const factor = Math.sqrt(maxPixels / pixels)
    width = Math.max(2, Math.floor(width * factor))
    height = Math.max(2, Math.floor(height * factor))
  }
  return { width, height }
}

/** Shared layout for the three scene roots: fill the positioned parent, stay transparent to input. */
const SCENE_FILL_STYLE: CSSProperties = {
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
  overflow: 'hidden',
  pointerEvents: 'none',
  isolation: 'isolate',
}

/** Shared layout for scene canvases: always fill the scene root (overrides `.silk canvas` centring). */
const SCENE_CANVAS_STYLE: CSSProperties = {
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
  display: 'block',
  transform: 'none',
  pointerEvents: 'none',
}

/* ------------------------------------------------------------------ */
/* Lucide icons — ported 1:1 from ../icons.js (Lucide ISC licence).    */
/* The extra names after the source set are Lucide-style fallbacks.    */
/* ------------------------------------------------------------------ */

const ICON_PATHS: Readonly<Record<string, string>> = {
  "power": "<path d=\"M12 2v10\"/><path d=\"M18.4 6.6a9 9 0 1 1-12.77.04\"/>",
  "layout-dashboard": "<rect width=\"7\" height=\"9\" x=\"3\" y=\"3\" rx=\"1\"/><rect width=\"7\" height=\"5\" x=\"14\" y=\"3\" rx=\"1\"/><rect width=\"7\" height=\"9\" x=\"14\" y=\"12\" rx=\"1\"/><rect width=\"7\" height=\"5\" x=\"3\" y=\"16\" rx=\"1\"/>",
  "panels-top-left": "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\"/><path d=\"M3 9h18\"/><path d=\"M9 21V9\"/>",
  "panel-left": "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\"/><path d=\"M9 3v18\"/>",
  "house": "<path d=\"M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8\"/><path d=\"M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z\"/>",
  "globe": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20\"/><path d=\"M2 12h20\"/>",
  "monitor": "<rect width=\"20\" height=\"14\" x=\"2\" y=\"3\" rx=\"2\"/><line x1=\"8\" x2=\"16\" y1=\"21\" y2=\"21\"/><line x1=\"12\" x2=\"12\" y1=\"17\" y2=\"21\"/>",
  "cloud": "<path d=\"M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z\"/>",
  "cloud-upload": "<path d=\"M12 13v8\"/><path d=\"M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242\"/><path d=\"m8 17 4-4 4 4\"/>",
  "check": "<path d=\"M20 6 9 17l-5-5\"/>",
  "chevron-down": "<path d=\"m6 9 6 6 6-6\"/>",
  "chevron-right": "<path d=\"m9 18 6-6-6-6\"/>",
  "arrow-up-right": "<path d=\"M7 7h10v10\"/><path d=\"M7 17 17 7\"/>",
  "arrow-down-left": "<path d=\"M17 7 7 17\"/><path d=\"M17 17H7V7\"/>",
  "arrow-left": "<path d=\"m12 19-7-7 7-7\"/><path d=\"M19 12H5\"/>",
  "arrow-up": "<path d=\"m5 12 7-7 7 7\"/><path d=\"M12 19V5\"/>",
  "arrow-down": "<path d=\"M12 5v14\"/><path d=\"m19 12-7 7-7-7\"/>",
  "cable": "<path d=\"M17 21v-2a1 1 0 0 1-1-1v-1a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1a1 1 0 0 1-1 1\"/><path d=\"M19 15V6.5a1 1 0 0 0-7 0v11a1 1 0 0 1-7 0V9\"/><path d=\"M21 21v-2h-4\"/><path d=\"M3 5h4V3\"/><path d=\"M7 5a1 1 0 0 1 1 1v1a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a1 1 0 0 1 1-1V3\"/>",
  "server": "<rect width=\"20\" height=\"8\" x=\"2\" y=\"2\" rx=\"2\" ry=\"2\"/><rect width=\"20\" height=\"8\" x=\"2\" y=\"14\" rx=\"2\" ry=\"2\"/><line x1=\"6\" x2=\"6.01\" y1=\"6\" y2=\"6\"/><line x1=\"6\" x2=\"6.01\" y1=\"18\" y2=\"18\"/>",
  "settings": "<path d=\"M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/>",
  "sliders-horizontal": "<line x1=\"21\" x2=\"14\" y1=\"4\" y2=\"4\"/><line x1=\"10\" x2=\"3\" y1=\"4\" y2=\"4\"/><line x1=\"21\" x2=\"12\" y1=\"12\" y2=\"12\"/><line x1=\"8\" x2=\"3\" y1=\"12\" y2=\"12\"/><line x1=\"21\" x2=\"16\" y1=\"20\" y2=\"20\"/><line x1=\"12\" x2=\"3\" y1=\"20\" y2=\"20\"/><line x1=\"14\" x2=\"14\" y1=\"2\" y2=\"6\"/><line x1=\"8\" x2=\"8\" y1=\"10\" y2=\"14\"/><line x1=\"16\" x2=\"16\" y1=\"18\" y2=\"22\"/>",
  "route": "<circle cx=\"6\" cy=\"19\" r=\"3\"/><path d=\"M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15\"/><circle cx=\"18\" cy=\"5\" r=\"3\"/>",
  "list-filter": "<path d=\"M3 6h18\"/><path d=\"M7 12h10\"/><path d=\"M10 18h4\"/>",
  "activity": "<path d=\"M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2\"/>",
  "radio": "<path d=\"M4.9 19.1C1 15.2 1 8.8 4.9 4.9\"/><path d=\"M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5\"/><circle cx=\"12\" cy=\"12\" r=\"2\"/><path d=\"M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5\"/><path d=\"M19.1 4.9C23 8.8 23 15.1 19.1 19\"/>",
  "chart-no-axes-combined": "<path d=\"M12 16v5\"/><path d=\"M16 14v7\"/><path d=\"M20 10v11\"/><path d=\"m22 3-8.646 8.646a.5.5 0 0 1-.708 0L9.354 8.354a.5.5 0 0 0-.707 0L2 15\"/><path d=\"M4 18v3\"/><path d=\"M8 14v7\"/>",
  "chart-line": "<path d=\"M3 3v16a2 2 0 0 0 2 2h16\"/><path d=\"m19 9-5 5-4-4-3 3\"/>",
  "file-text": "<path d=\"M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z\"/><path d=\"M14 2v4a2 2 0 0 0 2 2h4\"/><path d=\"M10 9H8\"/><path d=\"M16 13H8\"/><path d=\"M16 17H8\"/>",
  "circle-help": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3\"/><path d=\"M12 17h.01\"/>",
  "circle-plus": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M8 12h8\"/><path d=\"M12 8v8\"/>",
  "square": "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\"/>",
  "square-stack": "<path d=\"M4 10c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h4c1.1 0 2 .9 2 2\"/><path d=\"M10 16c-1.1 0-2-.9-2-2v-4c0-1.1.9-2 2-2h4c1.1 0 2 .9 2 2\"/><rect width=\"8\" height=\"8\" x=\"14\" y=\"14\" rx=\"2\"/>",
  "ellipsis": "<circle cx=\"12\" cy=\"12\" r=\"1\"/><circle cx=\"19\" cy=\"12\" r=\"1\"/><circle cx=\"5\" cy=\"12\" r=\"1\"/>",
  "minus": "<path d=\"M5 12h14\"/>",
  "x": "<path d=\"M18 6 6 18\"/><path d=\"m6 6 12 12\"/>",
  "search": "<circle cx=\"11\" cy=\"11\" r=\"8\"/><path d=\"m21 21-4.3-4.3\"/>",
  "star": "<path d=\"M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z\"/>",
  "refresh-cw": "<path d=\"M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8\"/><path d=\"M21 3v5h-5\"/><path d=\"M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16\"/><path d=\"M8 16H3v5\"/>",
  "zap": "<path d=\"M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z\"/>",
  "network": "<rect x=\"16\" y=\"16\" width=\"6\" height=\"6\" rx=\"1\"/><rect x=\"2\" y=\"16\" width=\"6\" height=\"6\" rx=\"1\"/><rect x=\"9\" y=\"2\" width=\"6\" height=\"6\" rx=\"1\"/><path d=\"M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3\"/><path d=\"M12 12V8\"/>",
  "menu": "<line x1=\"4\" x2=\"20\" y1=\"12\" y2=\"12\"/><line x1=\"4\" x2=\"20\" y1=\"6\" y2=\"6\"/><line x1=\"4\" x2=\"20\" y1=\"18\" y2=\"18\"/>",
  "shuffle": "<path d=\"m18 14 4 4-4 4\"/><path d=\"m18 2 4 4-4 4\"/><path d=\"M2 18h1.973a4 4 0 0 0 3.3-1.7l5.454-8.6a4 4 0 0 1 3.3-1.7H22\"/><path d=\"M2 6h1.972a4 4 0 0 1 3.6 2.2\"/><path d=\"M22 18h-6.041a4 4 0 0 1-3.3-1.8l-.359-.45\"/>",
  "shield": "<path d=\"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z\"/>",
  "shield-check": "<path d=\"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z\"/><path d=\"m9 12 2 2 4-4\"/>",
  "clock-3": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><polyline points=\"12 6 12 12 16.5 12\"/>",
  "map-pin": "<path d=\"M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0\"/><circle cx=\"12\" cy=\"10\" r=\"3\"/>",
  "book-open": "<path d=\"M12 7v14\"/><path d=\"M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z\"/>",
  "circle-user-round": "<path d=\"M18 20a6 6 0 0 0-12 0\"/><circle cx=\"12\" cy=\"10\" r=\"4\"/><circle cx=\"12\" cy=\"12\" r=\"10\"/>",
  "log-out": "<path d=\"M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4\"/><polyline points=\"16 17 21 12 16 7\"/><line x1=\"21\" x2=\"9\" y1=\"12\" y2=\"12\"/>",
  "gauge": "<path d=\"m12 14 4-4\"/><path d=\"M3.34 19a10 10 0 1 1 17.32 0\"/>",
  "circle-stop": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><rect x=\"9\" y=\"9\" width=\"6\" height=\"6\" rx=\"1\"/>",
  "wifi": "<path d=\"M12 20h.01\"/><path d=\"M2 8.82a15 15 0 0 1 20 0\"/><path d=\"M5 12.859a10 10 0 0 1 14 0\"/><path d=\"M8.5 16.429a5 5 0 0 1 7 0\"/>",
  "signal": "<path d=\"M2 20h.01\"/><path d=\"M7 20v-4\"/><path d=\"M12 20v-8\"/><path d=\"M17 20V8\"/><path d=\"M22 4v16\"/>",
  "bell": "<path d=\"M10.268 21a2 2 0 0 0 3.464 0\"/><path d=\"M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326\"/>",
  "circle-dot": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><circle cx=\"12\" cy=\"12\" r=\"1\"/>",
  "circle-check": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"m9 12 2 2 4-4\"/>",
  "plus": "<path d=\"M5 12h14\"/><path d=\"M12 5v14\"/>",
  "link": "<path d=\"M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71\"/><path d=\"M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71\"/>",
  "rotate-cw": "<path d=\"M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8\"/><path d=\"M21 3v5h-5\"/>",
  "maximize-2": "<polyline points=\"15 3 21 3 21 9\"/><polyline points=\"9 21 3 21 3 15\"/><line x1=\"21\" x2=\"14\" y1=\"3\" y2=\"10\"/><line x1=\"3\" x2=\"10\" y1=\"21\" y2=\"14\"/>",
  "minimize-2": "<polyline points=\"4 14 10 14 10 20\"/><polyline points=\"20 10 14 10 14 4\"/><line x1=\"14\" x2=\"21\" y1=\"10\" y2=\"3\"/><line x1=\"3\" x2=\"10\" y1=\"21\" y2=\"14\"/>",
  "laptop": "<path d=\"M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16\"/>",
  "audio-lines": "<path d=\"M2 10v3\"/><path d=\"M6 6v11\"/><path d=\"M10 3v18\"/><path d=\"M14 8v7\"/><path d=\"M18 5v13\"/><path d=\"M22 10v3\"/>",
  "command": "<path d=\"M15 6v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3\"/>",
  "orbit": "<circle cx=\"12\" cy=\"12\" r=\"3\"/><circle cx=\"19\" cy=\"5\" r=\"2\"/><circle cx=\"5\" cy=\"19\" r=\"2\"/><path d=\"M10.4 21.9a10 10 0 0 0 9.941-15.416\"/><path d=\"M13.5 2.1a10 10 0 0 0-9.841 15.416\"/>",
  "compass": "<path d=\"m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z\"/><circle cx=\"12\" cy=\"12\" r=\"10\"/>",
  "layers": "<path d=\"M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z\"/><path d=\"M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12\"/><path d=\"M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17\"/>",
  "chart-spline": "<path d=\"M3 3v16a2 2 0 0 0 2 2h16\"/><path d=\"M7 16c.5-2 1.5-7 4-7 2 0 2 3 4 3 2.5 0 4.5-5 5-7\"/>",
  "radar": "<path d=\"M19.07 4.93A10 10 0 0 0 6.99 3.34\"/><path d=\"M4 6h.01\"/><path d=\"M2.29 9.62A10 10 0 1 0 21.31 8.35\"/><path d=\"M16.24 7.76A6 6 0 1 0 8.23 16.67\"/><path d=\"M12 18h.01\"/><path d=\"M17.99 11.66A6 6 0 0 1 15.77 16.67\"/><circle cx=\"12\" cy=\"12\" r=\"2\"/><path d=\"m13.41 10.59 5.66-5.66\"/>",
  "tags": "<path d=\"m15 5 6.3 6.3a2.4 2.4 0 0 1 0 3.4L17 19\"/><path d=\"M9.586 5.586A2 2 0 0 0 8.172 5H3a1 1 0 0 0-1 1v5.172a2 2 0 0 0 .586 1.414L8.29 18.29a2.426 2.426 0 0 0 3.42 0l3.58-3.58a2.426 2.426 0 0 0 0-3.42z\"/><circle cx=\"6.5\" cy=\"9.5\" r=\".5\" fill=\"currentColor\"/>",
  "funnel": "<path d=\"M10 20a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341L21.74 4.67A1 1 0 0 0 21 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14z\"/>",
  "circle-power": "<path d=\"M12 7v4\"/><path d=\"M7.998 9.003a5 5 0 1 0 8-.005\"/><circle cx=\"12\" cy=\"12\" r=\"10\"/>",
  "home": "<path d=\"M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8\"/><path d=\"M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z\"/>",
  "sliders": "<line x1=\"21\" x2=\"14\" y1=\"4\" y2=\"4\"/><line x1=\"10\" x2=\"3\" y1=\"4\" y2=\"4\"/><line x1=\"21\" x2=\"12\" y1=\"12\" y2=\"12\"/><line x1=\"8\" x2=\"3\" y1=\"12\" y2=\"12\"/><line x1=\"21\" x2=\"16\" y1=\"20\" y2=\"20\"/><line x1=\"12\" x2=\"3\" y1=\"20\" y2=\"20\"/><line x1=\"14\" x2=\"14\" y1=\"2\" y2=\"6\"/><line x1=\"8\" x2=\"8\" y1=\"10\" y2=\"14\"/><line x1=\"16\" x2=\"16\" y1=\"18\" y2=\"22\"/>",
  "palette": "<circle cx=\"13.5\" cy=\"6.5\" r=\".5\" fill=\"currentColor\"/><circle cx=\"17.5\" cy=\"10.5\" r=\".5\" fill=\"currentColor\"/><circle cx=\"8.5\" cy=\"7.5\" r=\".5\" fill=\"currentColor\"/><circle cx=\"6.5\" cy=\"12.5\" r=\".5\" fill=\"currentColor\"/><path d=\"M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z\"/>",
  "circle": "<circle cx=\"12\" cy=\"12\" r=\"10\"/>",
  "chevron-left": "<path d=\"m15 18-6-6 6-6\"/>",
  "external-link": "<path d=\"M15 3h6v6\"/><path d=\"M10 14 21 3\"/><path d=\"M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6\"/>",
  "terminal": "<polyline points=\"4 17 10 11 4 5\"/><line x1=\"12\" x2=\"20\" y1=\"19\" y2=\"19\"/>",
  "download": "<path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\"/><polyline points=\"7 10 12 15 17 10\"/><line x1=\"12\" x2=\"12\" y1=\"15\" y2=\"3\"/>",
  "upload": "<path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\"/><polyline points=\"17 8 12 3 7 8\"/><line x1=\"12\" x2=\"12\" y1=\"3\" y2=\"15\"/>",
  "trash-2": "<path d=\"M3 6h18\"/><path d=\"M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6\"/><path d=\"M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2\"/><line x1=\"10\" x2=\"10\" y1=\"11\" y2=\"17\"/><line x1=\"14\" x2=\"14\" y1=\"11\" y2=\"17\"/>",
  "edit-3": "<path d=\"M12 20h9\"/><path d=\"M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z\"/>",
  "play": "<polygon points=\"6 3 20 12 6 21 6 3\"/>",
  "pause": "<rect x=\"14\" y=\"4\" width=\"4\" height=\"16\" rx=\"1\"/><rect x=\"6\" y=\"4\" width=\"4\" height=\"16\" rx=\"1\"/>",
  "arrow-right": "<path d=\"M5 12h14\"/><path d=\"m12 5 7 7-7 7\"/>",
  "info": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M12 16v-4\"/><path d=\"M12 8h.01\"/>",
  "folder": "<path d=\"M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z\"/>",
  "cpu": "<rect width=\"16\" height=\"16\" x=\"4\" y=\"4\" rx=\"2\"/><rect width=\"6\" height=\"6\" x=\"9\" y=\"9\" rx=\"1\"/><path d=\"M15 2v2\"/><path d=\"M15 20v2\"/><path d=\"M2 15h2\"/><path d=\"M2 9h2\"/><path d=\"M20 15h2\"/><path d=\"M20 9h2\"/><path d=\"M9 2v2\"/><path d=\"M9 20v2\"/>",
  "hard-drive": "<line x1=\"22\" x2=\"2\" y1=\"12\" y2=\"12\"/><path d=\"M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z\"/><line x1=\"6\" x2=\"6.01\" y1=\"16\" y2=\"16\"/><line x1=\"10\" x2=\"10.01\" y1=\"16\" y2=\"16\"/>",
  "clock": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><polyline points=\"12 6 12 12 16 14\"/>",
  "list": "<path d=\"M3 12h.01\"/><path d=\"M3 18h.01\"/><path d=\"M3 6h.01\"/><path d=\"M8 12h13\"/><path d=\"M8 18h13\"/><path d=\"M8 6h13\"/>",
  "key": "<path d=\"m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4\"/><path d=\"m21 2-9.6 9.6\"/><circle cx=\"7.5\" cy=\"15.5\" r=\"5.5\"/>",
  "eye": "<path d=\"M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/>",
  "eye-off": "<path d=\"M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49\"/><path d=\"M14.084 14.158a3 3 0 0 1-4.242-4.242\"/><path d=\"M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143\"/><path d=\"m2 2 20 20\"/>",
  "copy": "<rect width=\"14\" height=\"14\" x=\"8\" y=\"8\" rx=\"2\" ry=\"2\"/><path d=\"M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2\"/>",
  "rotate-ccw": "<path d=\"M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8\"/><path d=\"M3 3v5h5\"/>",
  "dns": "<rect width=\"20\" height=\"8\" x=\"2\" y=\"2\" rx=\"2\" ry=\"2\"/><rect width=\"20\" height=\"8\" x=\"2\" y=\"14\" rx=\"2\" ry=\"2\"/><line x1=\"6\" x2=\"6.01\" y1=\"6\" y2=\"6\"/><line x1=\"6\" x2=\"6.01\" y1=\"18\" y2=\"18\"/>",
  "radio-tower": "<path d=\"M4.9 16.1C1 12.2 1 5.8 4.9 1.9\"/><path d=\"M7.8 4.7a6.14 6.14 0 0 0-.8 7.5\"/><circle cx=\"12\" cy=\"9\" r=\"2\"/><path d=\"M16.2 4.8c2 2 2.65 5.16 1.61 7.89\"/><path d=\"M19.1 1.9a9.96 9.96 0 0 1 0 14.45\"/><path d=\"M9.5 18h5\"/><path d=\"m8 22 4-11 4 11\"/>",
  "bot": "<path d=\"M12 8V4H8\"/><rect width=\"16\" height=\"12\" x=\"4\" y=\"8\" rx=\"2\"/><path d=\"M2 14h2\"/><path d=\"M20 14h2\"/><path d=\"M15 13v2\"/><path d=\"M9 13v2\"/>",
  "globe-2": "<path d=\"M21.54 15H17a2 2 0 0 0-2 2v4.54\"/><path d=\"M7 3.34V5a3 3 0 0 0 3 3 2 2 0 0 1 2 2c0 1.1.9 2 2 2a2 2 0 0 0 2-2c0-1.1.9-2 2-2h3.17\"/><path d=\"M11 21.95V18a2 2 0 0 0-2-2 2 2 0 0 1-2-2v-1a2 2 0 0 0-2-2H2.05\"/><circle cx=\"12\" cy=\"12\" r=\"10\"/>",
  "grid-2x2": "<path d=\"M12 3v18\"/><path d=\"M3 12h18\"/><rect x=\"3\" y=\"3\" width=\"18\" height=\"18\" rx=\"2\"/>",
  "link-2": "<path d=\"M9 17H7A5 5 0 0 1 7 7h2\"/><path d=\"M15 7h2a5 5 0 1 1 0 10h-2\"/><line x1=\"8\" x2=\"16\" y1=\"12\" y2=\"12\"/>",
  "circle-alert": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><line x1=\"12\" x2=\"12\" y1=\"8\" y2=\"12\"/><line x1=\"12\" x2=\"12.01\" y1=\"16\" y2=\"16\"/>",
  "brain": "<path d=\"m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z\"/>",
  "users": "<path d=\"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2\"/><circle cx=\"9\" cy=\"7\" r=\"4\"/><path d=\"M22 21v-2a4 4 0 0 0-3-3.87\"/><path d=\"M16 3.13a4 4 0 0 1 0 7.75\"/>",
  "gamepad-2": "<line x1=\"6\" x2=\"10\" y1=\"12\" y2=\"12\"/><line x1=\"8\" x2=\"8\" y1=\"10\" y2=\"14\"/><line x1=\"15\" x2=\"15.01\" y1=\"13\" y2=\"13\"/><line x1=\"18\" x2=\"18.01\" y1=\"11\" y2=\"11\"/><rect width=\"20\" height=\"12\" x=\"2\" y=\"6\" rx=\"2\"/>",
  "layout-grid": "<rect width=\"7\" height=\"7\" x=\"3\" y=\"3\" rx=\"1\"/><rect width=\"7\" height=\"7\" x=\"14\" y=\"3\" rx=\"1\"/><rect width=\"7\" height=\"7\" x=\"14\" y=\"14\" rx=\"1\"/><rect width=\"7\" height=\"7\" x=\"3\" y=\"14\" rx=\"1\"/>",
  "apple": "<path d=\"M12 20.94c1.5 0 2.75 1.06 4 1.06 3 0 6-8 6-12.22A4.91 4.91 0 0 0 17 5c-2.22 0-4 1.44-5 2-1-.56-2.78-2-5-2a4.9 4.9 0 0 0-5 4.78C2 14 5 22 8 22c1.25 0 2.5-1.06 4-1.06Z\"/><path d=\"M10 2c1 .5 2 2 2 5\"/>",
}

export const ICON_NAMES: readonly string[] = Object.freeze(Object.keys(ICON_PATHS))


/* ------------------------------------------------------------------ */
/* Flags — expanded from the `flagShapes` array in ../app.js.           */
/* ------------------------------------------------------------------ */

export const FLAG_CODES: readonly FlagCode[] = Object.freeze(['JP', 'SG', 'HK', 'US', 'KR', 'DE', 'GB', 'AU'])

const FLAG_SHAPES: Readonly<Record<FlagCode, string>> = {
  JP: "<rect width=\"30\" height=\"20\" fill=\"white\"/><circle cx=\"15\" cy=\"10\" r=\"5.8\" fill=\"#cf173c\"/>",
  SG: "<rect width=\"30\" height=\"10\" fill=\"#ea2037\"/><circle cx=\"6\" cy=\"5\" r=\"3.8\" fill=\"white\"/><circle cx=\"7.3\" cy=\"5\" r=\"3.3\" fill=\"#ea2037\"/><circle fill=\"white\" r=\".65\" cx=\"9\" cy=\"2.9\"/><circle fill=\"white\" r=\".65\" cx=\"10.996804867063586\" cy=\"4.349792092580249\"/><circle fill=\"white\" r=\".65\" cx=\"10.23651268013237\" cy=\"6.697361597265552\"/><circle fill=\"white\" r=\".65\" cx=\"7.768900201742943\" cy=\"6.701291652460399\"/><circle fill=\"white\" r=\".65\" cx=\"7.00113415448706\" cy=\"4.356155817264892\"/>",
  HK: "<rect width=\"30\" height=\"20\" fill=\"#e5303d\"/><path transform=\"rotate(0 15 10)\" fill=\"white\" d=\"M15 10Q10 7 15 3C14 5 19 6 15 10\"/><path transform=\"rotate(72 15 10)\" fill=\"white\" d=\"M15 10Q10 7 15 3C14 5 19 6 15 10\"/><path transform=\"rotate(144 15 10)\" fill=\"white\" d=\"M15 10Q10 7 15 3C14 5 19 6 15 10\"/><path transform=\"rotate(216 15 10)\" fill=\"white\" d=\"M15 10Q10 7 15 3C14 5 19 6 15 10\"/><path transform=\"rotate(288 15 10)\" fill=\"white\" d=\"M15 10Q10 7 15 3C14 5 19 6 15 10\"/>",
  US: "<path d=\"M0 1h30M0 4h30M0 7h30M0 10h30M0 13h30M0 16h30M0 19h30\" stroke=\"#cd2946\" stroke-width=\"1.6\"/><rect width=\"13\" height=\"11\" fill=\"#304780\"/><path d=\"M1 2h12M1 5h12M1 8h12\" stroke=\"#fff\" stroke-dasharray=\"1 2\"/>",
  KR: "<circle cx=\"15\" cy=\"10\" r=\"5.3\" fill=\"#d82440\"/><path d=\"M9.7 10q3-3 5.3 0t5.3 0a5.3 5.3 0 0 1-10.6 0\" fill=\"#16529f\"/><path stroke=\"#17151c\" stroke-width=\"2\" d=\"M4 6l4-4m14 0 4 4M4 14l4 4m14 0 4-4\"/>",
  DE: "<rect width=\"30\" height=\"20\" fill=\"#fcbd29\"/><rect width=\"30\" height=\"13.4\" fill=\"#e02839\"/><rect width=\"30\" height=\"6.7\" fill=\"#242731\"/>",
  GB: "<rect width=\"30\" height=\"20\" fill=\"#192f7b\"/><path stroke=\"white\" stroke-width=\"3\" d=\"M0 0l30 20M30 0L0 20\"/><path stroke=\"white\" stroke-width=\"6\" d=\"M15 0v20M0 10h30\"/><path stroke=\"#db1738\" stroke-width=\"3\" d=\"M15 0v20M0 10h30\"/>",
  AU: "<rect width=\"30\" height=\"20\" fill=\"#192f7b\"/><path stroke=\"white\" stroke-width=\"2\" d=\"M0 0l14 9M14 0L0 9\"/><path stroke=\"#db1738\" stroke-width=\"2\" d=\"M7 0v9M0 4h14\"/><circle cx=\"23\" cy=\"10\" r=\"1.5\" fill=\"white\"/><circle cx=\"8\" cy=\"14\" r=\"1.6\" fill=\"white\"/>",
}


/** Harmless fallback for unknown icon names (never throws). */
const ICON_FALLBACK = '<circle cx="12" cy="12" r="9"/>'

export interface IconProps {
  /** Icon key from `ICON_NAMES`; unknown names render a plain circle. */
  name: string
  size?: number
  className?: string
  strokeWidth?: number
}

/**
 * Inline Lucide icon. The paths are static constants ported from `icons.js`
 * (Lucide ISC) and from the extra Lucide-style entries above, so injecting them
 * with `dangerouslySetInnerHTML` cannot receive user input.
 * Defaults to the concept's `.icon` class; a supplied `className` is appended.
 */
export function Icon({ name, size = 19, className, strokeWidth = 1.8 }: IconProps) {
  const markup = ICON_PATHS[name] ?? ICON_FALLBACK
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={withBaseClass('icon', className)}
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  )
}

/* ------------------------------------------------------------------ */
/* Flags — 30×20 SVG, eight airports from `flagShapes` + globe fallback */
/* ------------------------------------------------------------------ */

export type FlagCode = 'JP' | 'SG' | 'HK' | 'US' | 'KR' | 'DE' | 'GB' | 'AU'

export interface FlagProps {
  /** One of `FLAG_CODES` (case-insensitive); anything else renders a globe fallback. */
  code: FlagCode | (string & {})
  className?: string
}

/** White backing + the exact `flagShapes` markup (US / SG / KR rely on a white field). */
const FLAG_BACKING = '<rect width="30" height="20" fill="#ffffff"/>'

/** Neutral globe used for unknown / unsupported region codes. */
const FLAG_FALLBACK =
  '<rect width="30" height="20" rx="3" fill="#eef2f9"/>' +
  '<g fill="none" stroke="#7787a3" stroke-width="1.2" transform="translate(15 10)">' +
  '<circle r="6"/><ellipse rx="2.6" ry="6"/><path d="M-6 0h12"/></g>'

/**
 * 30×20 SVG flag matching the concept's `flagShapes`; unknown codes render a
 * small globe instead. Defaults to the concept's `.flag` class (28px wide, white
 * background, rounded corners via `skins.css`).
 */
export function Flag({ code, className }: FlagProps) {
  const key = String(code ?? '').toUpperCase()
  const shape = (FLAG_SHAPES as Readonly<Record<string, string | undefined>>)[key]
  const markup = shape ? FLAG_BACKING + shape : FLAG_FALLBACK
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 30 20"
      aria-hidden="true"
      className={withBaseClass('flag', className)}
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  )
}


/* Schematic continent outlines from ../art.js (artwork skin b). */
/* ------------------------------------------------------------------ */
/* 晴川 · autumn / winter forest (seasons.js `forest` + `createSeasons`) */
/* ------------------------------------------------------------------ */

const FOREST_W = 1280
const FOREST_H = 440

type ArtPoint = [number, number]

interface Snowflake {
  l: number
  x: number
  y: number
  r: number
  speed: number
}

interface ForestController {
  target: number
  refresh: () => void
}

export interface ForestSceneProps {
  /** `true` = connected snow scene, `false` = disconnected autumn scene. */
  winter: boolean
  className?: string
}

/**
 * 晴川 landscape. Renders the autumn and winter photographs
 * plus the concept's snow-drift stage: two stacked static layers (autumn + snow)
 * cross-faded with a soft top-to-bottom mask while snowflakes fall over the
 * scene. Toggling `winter` runs the same 2.0 s / 1.65 s transition as the
 * original `createSeasons()`. Fills the nearest positioned ancestor.
 */
export function ForestScene({ winter, className }: ForestSceneProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const autumnRef = useRef<HTMLImageElement>(null)
  const snowRef = useRef<HTMLImageElement>(null)
  const airRef = useRef<HTMLCanvasElement>(null)
  const controllerRef = useRef<ForestController | null>(null)
  const winterRef = useRef(winter)
  winterRef.current = winter

  useEffect(() => {
    const rootMaybe = rootRef.current
    const autumnMaybe = autumnRef.current
    const snowMaybe = snowRef.current
    const airMaybe = airRef.current
    if (!rootMaybe || !autumnMaybe || !snowMaybe || !airMaybe) return
    const root: HTMLDivElement = rootMaybe
      const snow: HTMLImageElement = snowMaybe
    const air: HTMLCanvasElement = airMaybe

    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    let cover = winterRef.current ? 1 : 0
    let target = winterRef.current ? 1 : 0
    let last = -1
    let time = 0
    let prev = 0
    let raf = 0
    let resizeTimer: number | null = null
    let sizeKey = ''
    let particles: Snowflake[] | null = null
    let disposed = false

    const isStill = (): boolean => media.matches || root.classList.contains('still')

    function applyCover(force = false): void {
      const k = cover * cover * (3 - 2 * cover)
      if (force || k !== last) {
        // Warm highlights dim first. Snow gathers in the canopy then along the banks.
        const edge = k * 230 - 65
        const mask = k === 1 || k === 0
          ? 'none'
          : `linear-gradient(to bottom, #000 ${edge - 65}%, rgba(0,0,0,${k}) ${edge + 65}%)`
        snow.style.setProperty('mask-image', mask)
        snow.style.setProperty('-webkit-mask-image', mask)
        snow.style.opacity = String(Math.min(1, k * 1.7))
        root.dataset.cover = cover.toFixed(4)
        last = k
      }
      air.style.opacity = isStill() ? '0' : String(Math.min(1, cover * 3.2))
    }

    function airContext(): CanvasRenderingContext2D | null {
      const g = air.getContext('2d')
      if (!g) return null
      g.setTransform(air.width / FOREST_W, 0, 0, air.height / FOREST_H, 0, 0)
      return g
    }

    // Fine, middle and near snow layers,
    // seeded locally so the pattern is stable across resizes and remounts.
    function ensureParticles(): Snowflake[] {
      if (particles) return particles
      let s = 0x9e3779b9
      const rnd = (): number => {
        s = (s + 0x6d2b79f5) | 0
        let t = Math.imul(s ^ (s >>> 15), 1 | s)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
      }
      particles = Array.from({ length: 146 }, (_, i) => {
        const l = i < 90 ? 0 : i < 136 ? 1 : 2
        return {
          l,
          x: rnd() * 927,
          y: rnd() * 490,
          r: (0.5 + rnd() * 0.7) * [1.2, 2.2, 4][l],
          speed: (0.78 + rnd() * 0.55) * [23, 45, 71][l],
        }
      })
      return particles
    }

    function snowfall(t: number): void {
      const g = airContext()
      if (!g) return
      g.clearRect(0, 0, FOREST_W, FOREST_H)
      for (const f of ensureParticles()) {
        const x = 366 + ((f.x + t * f.speed * 0.25) % 927) + Math.sin(t * 0.85 + f.y) * 14
        const y = ((f.y + t * f.speed) % 490) - 32
        g.globalAlpha = (0.49 + f.l * 0.19) * Math.min(1, Math.max(0, (x - 378) / 215), Math.max(0, (436 - y) / 80))
        if (f.l === 2) {
          const glow = g.createRadialGradient(x, y, 0, x, y, f.r * 1.9)
          glow.addColorStop(0, 'white')
          glow.addColorStop(0.28, '#fffffff0')
          glow.addColorStop(1, '#ffffff00')
          g.fillStyle = glow
          g.fillRect(x - f.r * 2, y - f.r * 2, f.r * 4, f.r * 4)
        } else {
          g.fillStyle = '#fff'
          g.beginPath()
          g.arc(x, y, f.r, 0, 6.29)
          g.fill()
        }
      }
      g.globalAlpha = 1
    }

    function repaintStatic(): void {
      const g = airContext()
      if (g) g.clearRect(0, 0, FOREST_W, FOREST_H)
    }

    function resize(initial = false): void {
      if (disposed) return
      const rect = root.getBoundingClientRect()
      if (rect.width < 1 || rect.height < 1) return
      // The snow uses normalized coordinates. Keep the same supersampled layer
      // for both rail widths; only window/DPR/height changes may resize it.
      const { width, height } = backingSize(window.innerWidth, rect.height)
      const key = `${width}x${height}`
      if (!initial && key === sizeKey) return
      sizeKey = key
      air.width = width
      air.height = height
      repaintStatic()
      last = -1
      applyCover(true)
    }

    function stop(): void {
      if (raf) {
        cancelAnimationFrame(raf)
        raf = 0
      }
      prev = 0
    }

    function tick(now: number): void {
      raf = 0
      if (disposed) return
      if (isStill()) {
        cover = target
        applyCover()
        prev = 0
        return
      }
      const dt = prev ? Math.min(0.1, Math.max(0, (now - prev) / 1000)) : 0
      prev = now
      time += dt
      // 2.0 s gathering snow, 1.65 s melting back to autumn (as in seasons.js).
      cover = target ? Math.min(1, cover + dt / 2) : Math.max(0, cover - dt / 1.65)
      applyCover()
      if (cover > 0) snowfall(time)
      if (cover > 0 || target) raf = requestAnimationFrame(tick)
      else prev = 0
    }

    function arm(): void {
      if (raf || disposed || document.hidden) return
      if (!target && cover === 0) return
      prev = 0
      raf = requestAnimationFrame(tick)
    }

    function refresh(): void {
      if (disposed) return
      if (isStill()) {
        stop()
        cover = target
        applyCover(true)
        const g = airContext()
        if (g) g.clearRect(0, 0, FOREST_W, FOREST_H)
        return
      }
      if (!raf) arm()
      if (!target && !raf) air.style.opacity = '0'
    }

    function scheduleResize(): void {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer)
      resizeTimer = window.setTimeout(() => {
        resizeTimer = null
        resize()
      }, 60)
    }

    const controller: ForestController = {
      get target() {
        return target
      },
      set target(value: number) {
        target = value ? 1 : 0
      },
      refresh,
    }
    controllerRef.current = controller

    resize(true)
    refresh()

    const observer = new ResizeObserver(scheduleResize)
    observer.observe(root)
    window.addEventListener('resize', scheduleResize)
    const onMotionChange = (): void => refresh()
    media.addEventListener('change', onMotionChange)
    const classObserver = new MutationObserver(() => refresh())
    classObserver.observe(root, { attributes: true, attributeFilter: ['class'] })
    const onVisibility = (): void => {
      if (document.hidden) stop()
      else refresh()
    }
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      disposed = true
      stop()
      if (resizeTimer !== null) window.clearTimeout(resizeTimer)
      resizeTimer = null
      observer.disconnect()
      classObserver.disconnect()
      window.removeEventListener('resize', scheduleResize)
      media.removeEventListener('change', onMotionChange)
      document.removeEventListener('visibilitychange', onVisibility)
      if (controllerRef.current === controller) controllerRef.current = null
    }
  }, [])

  useEffect(() => {
    const controller = controllerRef.current
    if (!controller) return
    controller.target = winter ? 1 : 0
    controller.refresh()
  }, [winter])

  return (
    <div ref={rootRef} className={className} aria-hidden="true" data-forest-scene="" style={SCENE_FILL_STYLE}>
      <img ref={autumnRef} alt="" draggable={false} src="./scenes/maple.png" />
      <img ref={snowRef} alt="" draggable={false} src="./scenes/snow.png" className="pb-snow-photo" />
      <canvas ref={airRef} style={SCENE_CANVAS_STYLE} />
    </div>
  )
}


/* ------------------------------------------------------------------ */
/* 星航 · night globe + route (art.js `illustrate(canvas,'b',center)`   */
/* and app.js `globe()`)                                                */
/* ------------------------------------------------------------------ */

function camera(a?: GlobeDestination, b?: GlobeDestination) {
  const focus = a ?? b
  if (!a || !b) return {lon:focus?.lon ?? 105, lat:focus?.lat ?? 20, roll:0}
  const rad=GLOBE_DEG
  const xyz=({lon,lat}:GlobeDestination)=>[Math.cos(lat*rad)*Math.cos(lon*rad),Math.cos(lat*rad)*Math.sin(lon*rad),Math.sin(lat*rad)]
  const p=xyz(a), q=xyz(b)
  const [x,y,z]=p.map((v,i)=>v+q[i])
  const opposite=Math.hypot(x,y,z)<1e-7
  const lon=opposite?a.lon+90:Math.atan2(y,x)/rad
  const lat=opposite?0:Math.atan2(z,Math.hypot(x,y))/rad
  const [tx,ty]=projectGlobe(a.lon,a.lat,lon,lat)
  // Keep steep intercontinental routes out from behind the bottom controls.
  const roll=Math.abs(ty-GLOBE_Y)>131 ? -Math.atan2(ty-GLOBE_Y,tx-GLOBE_X)+(tx<GLOBE_X?Math.PI:0) : 0
  return {lon,lat,roll}
}

/* -------------------------- overlay (SVG) -------------------------- */

/** Four static dashed "other traffic" arcs + dots from app.js `globe()`. */
const ARC_HEIGHT = 69
const ARC_PERIOD = 2800

/** Quadratic route path: M origin Q control destination (same shape as app.js). */
function arcPath(from: ArtPoint, to: ArtPoint, height: number): string {
  const cx = (to[0] + from[0]) / 2
  const cy = Math.min(to[1], from[1]) - height
  return `M${from[0]} ${from[1]} Q${cx} ${cy} ${to[0]} ${to[1]}`
}

function quadPoint(p0: ArtPoint, p1: ArtPoint, p2: ArtPoint, t: number): ArtPoint {
  const u = 1 - t
  return [
    u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
    u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1],
  ]
}

/**
 * Arc-length parameterisation for the quadratic route. The concept's SMIL
 * `<animateMotion>` defaults to `calcMode="paced"` (constant speed along the
 * curve), so the travelling light is mapped through measured chord lengths.
 */
function makeArcSampler(
  p0: ArtPoint,
  p1: ArtPoint,
  p2: ArtPoint,
): (progress: number) => ArtPoint {
  const STEPS = 96
  const params: number[] = [0]
  const lengths: number[] = [0]
  let prev = quadPoint(p0, p1, p2, 0)
  let total = 0
  for (let i = 1; i <= STEPS; i++) {
    const t = i / STEPS
    const cur = quadPoint(p0, p1, p2, t)
    total += Math.hypot(cur[0] - prev[0], cur[1] - prev[1])
    params.push(t)
    lengths.push(total)
    prev = cur
  }
  return (progress: number): ArtPoint => {
    const target = Math.min(1, Math.max(0, progress)) * total
    let lo = 0
    let hi = STEPS
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (lengths[mid] < target) lo = mid + 1
      else hi = mid
    }
    if (lo === 0) return quadPoint(p0, p1, p2, 0)
    const l0 = lengths[lo - 1]
    const l1 = lengths[lo]
    const local = l1 > l0 ? (target - l0) / (l1 - l0) : 0
    return quadPoint(p0, p1, p2, params[lo - 1] + (params[lo] - params[lo - 1]) * local)
  }
}

/** City captions used when the caller does not pass `label` (covers the concept's airports). */
function GlobeMarker({
  x,
  y,
  tone,
  variant,
  text,
  dx,
  dy,
}: {
  x: number
  y: number
  tone: string
  variant: 'origin' | 'destination'
  text: string
  dx: number
  dy: number
}) {
  return (
    <g className={variant} transform={`translate(${x} ${y})`} fill={tone}>
      <circle r={16} opacity={0.16} />
      <circle r={9} opacity={0.34} />
      <circle r={5} stroke="#fff" strokeWidth={1.7} />
      {text ? (
        <text
          textAnchor={dx < 0 ? 'end' : 'start'}
          x={dx}
          y={dy}
          fill="#fff"
          fontSize={16}
          fontWeight={600}
          stroke="#21365d"
          strokeWidth={4}
          strokeLinejoin="round"
          paintOrder="stroke"
        >
          {text}
        </text>
      ) : null}
    </g>
  )
}

const GLOBE_SVG_STYLE: CSSProperties = {
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
  display: 'block',
  zIndex: 1,
  pointerEvents: 'none',
}

export interface GlobeDestination {
  /** Longitude in degrees, [-180, 180]. */
  lon: number
  /** Latitude in degrees, [-90, 90]. */
  lat: number
}

type Location = GlobeDestination & {city:string}
export interface GlobeSceneProps {
  origin?: Location
  destination?: Location
  className?: string
}

// One immutable plane for the last projection. Do not retain detached views.
let globeFrame: { key: string; bitmap: ImageData } | null = null

export function GlobeScene({origin,destination,className}:GlobeSceneProps) {
  const { t } = useI18n('overview')
  const rootRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const dotRef = useRef<SVGGElement>(null)

  const {lon,lat,roll}=camera(origin,destination)
  // Both layers share a fixed design plane and a centered contain fit. A rail
  // toggle or window resize only changes the CSS box, never the stippled map.
  useEffect(()=>{
    const canvas=canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const key = [lon,lat,roll].join(':')
    ctx.clearRect(0,0,canvas.width,canvas.height)
    if (globeFrame?.key === key) {
      ctx.putImageData(globeFrame.bitmap,0,0)
      canvas.dataset.render = 'cached'
      return
    }
    canvas.dataset.render = 'pending'
    let disposed = false
    let worker: Worker | undefined
    const fallback = () => {
      worker?.terminate()
      if (disposed) return
      paintGlobe(canvas,lon,lat,roll)
      canvas.dataset.render = 'fallback'
    }
    try {
      worker = new GlobeWorker()
      worker.onmessage = ({data: bitmap}: MessageEvent<ImageData>) => {
        worker?.terminate()
        if (disposed) return
        globeFrame = {key,bitmap}
        ctx.putImageData(bitmap,0,0)
        canvas.dataset.render = 'painted'
      }
      worker.onerror = fallback
      worker.onmessageerror = fallback
      worker.postMessage([lon,lat,roll])
    } catch { fallback() }
    return () => { disposed = true; worker?.terminate() }
  },[lon,lat,roll])
  const project=(p?:Location)=>p?projectGlobe(p.lon,p.lat,lon,lat,roll):[GLOBE_X,GLOBE_Y]
  const [ox,oy]=project(origin),[tx,ty]=project(destination)
  const pair=!!origin && !!destination
  const near=pair && Math.hypot(tx-ox,ty-oy)<22
  const route=pair && !near
  const control:ArtPoint=[(tx+ox)/2,Math.min(ty,oy)-ARC_HEIGHT]
  const arc=arcPath([ox,oy],[tx,ty],ARC_HEIGHT)
  // Travelling light along the route; paused for reduced motion / `.still`.
  useEffect(() => {
    const dot = dotRef.current
    const root = rootRef.current
    if (!dot || !root) return
    const sampler = makeArcSampler([ox, oy], control, [tx, ty])
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    let raf = 0
    let start = 0
    let disposed = false

    const still = (): boolean => media.matches || root.classList.contains('still')
    const place = (progress: number): void => {
      const [x, y] = sampler(progress)
      dot.setAttribute('transform', `translate(${x.toFixed(2)} ${y.toFixed(2)})`)
    }
    const stop = (): void => {
      if (raf) {
        cancelAnimationFrame(raf)
        raf = 0
      }
    }
    const frame = (now: number): void => {
      raf = 0
      if (disposed) return
      if (still()) {
        dot.style.display = 'none'
        return
      }
      if (!start) start = now
      place(((now - start) % ARC_PERIOD) / ARC_PERIOD)
      raf = requestAnimationFrame(frame)
    }
    const restart = (): void => {
      stop()
      if (disposed) return
      if (still()) {
        dot.style.display = 'none'
        place(0)
        return
      }
      dot.style.display = ''
      start = 0
      place(0)
      raf = requestAnimationFrame(frame)
    }
    restart()
    const onMotionChange = (): void => restart()
    media.addEventListener('change', onMotionChange)
    const classObserver = new MutationObserver(() => restart())
    classObserver.observe(root, { attributes: true, attributeFilter: ['class'] })
    return () => {
      disposed = true
      stop()
      media.removeEventListener('change', onMotionChange)
      classObserver.disconnect()
    }
  }, [ox, oy, tx, ty, route])

  const originDx=ox<=tx || ox>728 ? -20 : 20
  const destDx=tx<ox?-20:20
  const shorten=(name:string)=>Array.from(name).length>9?Array.from(name).slice(0,8).join('')+'…':name
  const caption=(origin?.city ?? t('本机未定位'))+' → '+(destination?.city ?? t('节点位置未知'))
  return (
    <div ref={rootRef} className={className} data-globe-scene="" style={SCENE_FILL_STYLE}>
      <svg viewBox={`0 0 ${GLOBE_W} ${GLOBE_H}`} aria-hidden="true" style={SCENE_CANVAS_STYLE}>
        <defs>
          <radialGradient id="pb-globe-loading" cx="38%" cy="35%" r="68%">
            <stop stopColor="#34447e"/><stop offset=".88" stopColor="#152866"/><stop offset="1" stopColor="#506dc1"/>
          </radialGradient>
        </defs>
        <circle cx={GLOBE_X} cy={GLOBE_Y} r={GLOBE_R} fill="url(#pb-globe-loading)" stroke="#758bdf" strokeWidth="2"/>
      </svg>
      <canvas ref={canvasRef} width={GLOBE_W*2} height={GLOBE_H*2} aria-hidden="true" style={{ ...SCENE_CANVAS_STYLE, objectFit: 'contain', zIndex: 0 }} />
      <svg
        className="paths"
        viewBox={`0 0 ${GLOBE_W} ${GLOBE_H}`}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={caption}
        style={GLOBE_SVG_STYLE}
      >
        <title>{caption}</title>
        {route && <>
        <path
          d={arc}
          stroke="#75fff4"
          strokeWidth={3}
          fill="none"
          style={{ filter: 'drop-shadow(0 0 7px #41edff)' }}
        />
        <g ref={dotRef} transform={`translate(${ox} ${oy})`}>
          <circle r={4} fill="#fff" style={{ filter: 'drop-shadow(0 0 6px #9ffcff)' }} />
        </g>
        </>}
        {origin && <GlobeMarker x={ox} y={oy} tone="#5addd5" variant="origin" text={shorten(origin.city)+(near?' · '+t('同区域'):'')} dx={originDx} dy={ox>728?-24:6} />}
        {destination && !near && <GlobeMarker x={tx} y={ty} tone="#bba2ff" variant="destination" text={shorten(destination.city)} dx={destDx} dy={5} />}
      </svg>
    </div>
  )
}
