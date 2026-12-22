'use strict';

/**
 * Tiny loopback-only static file server for the built renderer (dist/).
 *
 * Why not file://?  The renderer has to talk to the PBox engine on another
 * loopback port with cookies + CORS + WebSockets.  A real http://127.0.0.1
 * origin behaves like the web console does in a browser and gives the
 * renderer a stable origin for localStorage (preferred port 17890).
 *
 * Security notes:
 *  - binds 127.0.0.1 only, never 0.0.0.0;
 *  - GET/HEAD only;
 *  - resolves every request below `root` and rejects path traversal;
 *  - no directory listing, no dot-file exposure;
 *  - only used when packaged (`app.isPackaged`); development uses Vite.
 */

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

const DEFAULT_PREFERRED_PORT = 17890;
const PORT_FALLBACK_SPAN = 9; // 17890..17899, then ephemeral

function contentTypeFor(filePath) {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

/**
 * Resolve a URL pathname to an absolute file path inside root.
 * Returns null for anything suspicious or outside root.
 */
function resolveInsideRoot(root, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return null;

  const normalized = path.posix.normalize(decoded);
  if (!normalized.startsWith('/')) return null;

  const rel = normalized.replace(/^\/+/, '');
  const abs = path.resolve(root, rel);
  if (abs !== root && !abs.startsWith(root + path.sep)) return null;
  return abs;
}

function createStaticServer(options = {}) {
  const {
    root,
    preferredPort = DEFAULT_PREFERRED_PORT,
    fallbackSpan = PORT_FALLBACK_SPAN,
    log = () => {},
  } = options;

  if (!root) throw new Error('createStaticServer: root is required');
  const rootResolved = path.resolve(root);
  let server = null;
  let boundPort = null;

  async function handle(req, res) {
    let url;
    try {
      url = new URL(req.url || '/', 'http://127.0.0.1');
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    const method = req.method || 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    const baseHeaders = {
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'same-origin',
    };

    let filePath = resolveInsideRoot(rootResolved, url.pathname);
    if (!filePath) {
      res.writeHead(403, { ...baseHeaders, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    let stat = null;
    try {
      stat = await fs.promises.stat(filePath);
      if (stat.isDirectory()) {
        filePath = path.join(filePath, 'index.html');
        stat = await fs.promises.stat(filePath);
      }
    } catch {
      stat = null;
    }

    if (!stat || !stat.isFile()) {
      // SPA fallback for extension-less routes (e.g. /settings); real assets
      // must 404 so a missing chunk never comes back as index.html.
      const looksLikeAsset = path.posix.extname(url.pathname) !== '';
      const wantsHtml = String(req.headers.accept || '').includes('text/html');
      if (!looksLikeAsset && wantsHtml) {
        const indexPath = path.join(rootResolved, 'index.html');
        try {
          const indexStat = await fs.promises.stat(indexPath);
          if (indexStat.isFile()) {
            filePath = indexPath;
            stat = indexStat;
          }
        } catch {
          stat = null;
        }
      }
    }

    if (!stat || !stat.isFile()) {
      res.writeHead(404, {
        ...baseHeaders,
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(method === 'HEAD' ? undefined : 'Not Found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const isHtml = ext === '.html' || ext === '.htm';
    const isHashedAsset = url.pathname.startsWith('/assets/');
    const cacheControl = isHtml
      ? 'no-store'
      : isHashedAsset
        ? 'public, max-age=31536000, immutable'
        : 'no-cache';

    const headers = {
      ...baseHeaders,
      'Content-Type': contentTypeFor(filePath),
      'Content-Length': String(stat.size),
      'Cache-Control': cacheControl,
    };

    res.writeHead(200, headers);
    if (method === 'HEAD' || stat.size === 0) {
      res.end();
      return;
    }

    try {
      await pipeline(fs.createReadStream(filePath), res);
    } catch {
      // Client aborted or stream failed after headers were sent; nothing safe
      // left to do for this response.
      try {
        res.destroy();
      } catch {
        /* ignore */
      }
    }
  }

  function listenOn(port) {
    return new Promise((resolve, reject) => {
      const s = http.createServer((req, res) => {
        handle(req, res).catch((err) => {
          log('warn', `static server request failed: ${err && err.message ? err.message : err}`);
          try {
            if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Internal Server Error');
          } catch {
            /* ignore */
          }
        });
      });
      s.keepAliveTimeout = 5000;
      s.headersTimeout = 10000;
      s.requestTimeout = 30000;
      const onError = (err) => {
        s.removeListener('listening', onListening);
        try {
          s.close();
        } catch {
          /* ignore */
        }
        reject(err);
      };
      const onListening = () => {
        s.removeListener('error', onError);
        const addr = s.address();
        resolve({ server: s, port: addr && typeof addr === 'object' ? addr.port : port });
      };
      s.once('error', onError);
      s.once('listening', onListening);
      s.listen(port, '127.0.0.1');
    });
  }

  async function start() {
    const candidates = [];
    for (let i = 0; i <= fallbackSpan; i += 1) candidates.push(preferredPort + i);
    candidates.push(0); // last resort: ephemeral port

    let lastError = null;
    for (const candidate of candidates) {
      try {
        const result = await listenOn(candidate);
        server = result.server;
        boundPort = result.port;
        if (boundPort !== preferredPort) {
          log(
            'warn',
            `renderer static server: preferred port ${preferredPort} unavailable, bound to 127.0.0.1:${boundPort} instead (localStorage prefs are per-origin, so they will differ from the preferred origin)`,
          );
        } else {
          log('info', `renderer static server listening on http://127.0.0.1:${boundPort} (root: ${rootResolved})`);
        }
        return boundPort;
      } catch (err) {
        lastError = err;
        if (err && (err.code === 'EADDRINUSE' || err.code === 'EACCES')) continue;
        throw err;
      }
    }
    throw lastError || new Error('unable to bind renderer static server');
  }

  async function close() {
    const s = server;
    server = null;
    boundPort = null;
    if (!s) return;
    await new Promise((resolve) => {
      try {
        s.close(() => resolve());
        // Do not let keep-alive sockets hold shutdown hostage.
        if (typeof s.closeAllConnections === 'function') s.closeAllConnections();
      } catch {
        resolve();
      }
      const timer = setTimeout(resolve, 1500);
      if (typeof timer.unref === 'function') timer.unref();
    });
  }

  return {
    start,
    close,
    get port() {
      return boundPort;
    },
    get origin() {
      return boundPort ? `http://127.0.0.1:${boundPort}` : null;
    },
  };
}

module.exports = { createStaticServer, DEFAULT_PREFERRED_PORT };
