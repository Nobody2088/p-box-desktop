'use strict';

/**
 * PBox desktop main-process logger.
 *
 * Writes human-readable lines to <userData>/logs/main.log, keeps a small
 * in-memory ring buffer for diagnostics, and optionally mirrors to stdout
 * while running in development.
 */

const fs = require('node:fs');
const path = require('node:path');

function formatArg(arg) {
  if (arg instanceof Error) return arg.stack || arg.message || String(arg);
  if (typeof arg === 'string') return arg;
  if (arg === undefined) return 'undefined';
  try {
    return JSON.stringify(arg);
  } catch {
    return String(arg);
  }
}

function createLogger(options = {}) {
  const {
    file = null,
    ringSize = 300,
    mirrorToConsole = false,
    maxBytes = 2 * 1024 * 1024,
  } = options;

  const ring = [];
  let stream = null;
  let closed = false;

  function ensureStream() {
    if (stream || closed || !file) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      try {
        const st = fs.statSync(file);
        if (st.size > maxBytes) {
          try {
            fs.rmSync(`${file}.1`, { force: true });
          } catch {
            /* ignore */
          }
          fs.renameSync(file, `${file}.1`);
        }
      } catch {
        /* file does not exist yet */
      }
      stream = fs.createWriteStream(file, { flags: 'a', mode: 0o600 });
      stream.on('error', () => {
        // Never let a logging failure take down the desktop shell.
        stream = null;
      });
    } catch {
      stream = null;
    }
  }

  function write(level, args) {
    const line = `[${new Date().toISOString()}] [${level}] ${args.map(formatArg).join(' ')}`;
    ring.push(line);
    if (ring.length > ringSize) ring.splice(0, ring.length - ringSize);
    ensureStream();
    if (stream) {
      try {
        stream.write(`${line}\n`);
      } catch {
        /* ignore */
      }
    }
    if (mirrorToConsole) {
      const target = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
      target(line);
    }
  }

  return {
    file: file || null,
    info: (...args) => write('info', args),
    warn: (...args) => write('warn', args),
    error: (...args) => write('error', args),
    tail: (n = 80) => ring.slice(-Math.max(1, n)),
    close() {
      closed = true;
      if (stream) {
        try {
          stream.end();
        } catch {
          /* ignore */
        }
        stream = null;
      }
    },
  };
}

module.exports = { createLogger };
