'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { isIP } = require('node:net')
const { lookup } = require('node:dns').promises
const { domainToASCII } = require('node:url')

// The same binary tables are shipped in app.asar for full and application-only updates.
const tables = new Map()
function countryForIp(host) {
  const ip = String(host || '').replace(/^\[(.*)\]$/, '$1')
  const family = isIP(ip)
  if (!family || ip.includes('%')) return null
  let bytes
  if (family === 4) {
    bytes = Buffer.from(ip.split('.').map(Number))
    const [a, b, c] = bytes
    if (a === 0 || a === 10 || a === 127 || a >= 224 ||
        (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b < 32) || (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) ||
        (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
        (a === 203 && b === 0 && c === 113)) return null
  } else {
    // URL canonicalisation also converts a dotted IPv4 suffix into hex groups.
    const normalized = new URL('http://[' + ip + ']/').hostname.slice(1, -1)
    const [left, right] = normalized.split('::')
    const full = [left, right].map(part => (part || '').split(':').filter(Boolean).map(x => x.padStart(4, '0')).join(''))
    bytes = Buffer.from(full[0].padEnd(32 - full[1].length, '0') + full[1], 'hex')
    if (bytes.readBigUInt64BE() === 0n && bytes.readUInt32BE(8) === 65535) return countryForIp([...bytes.subarray(12)].join('.'))
    if ((bytes[0] & 0xe0) !== 0x20 || [0x20010db8, 0x20010002].includes(bytes.readUInt32BE())) return null
  }
  if (!tables.has(family)) {
    const file = path.join(__dirname, 'countries-v' + family + '.bin')
    // Unbuilt development checkouts can still display flags inferred from names.
    if (!fs.existsSync(file)) return null
    tables.set(family, fs.readFileSync(file))
  }
  const data = tables.get(family)
  const width = bytes.length, stride = width * 2 + 2
  // Narrower assignments can have the same start as a parent range. The
  // snapshot orders these last and resumes the parent with a new row.
  let low = 0, high = data.length / stride
  while (low < high) {
    const mid = Math.floor((low + high) / 2), offset = mid * stride
    if (bytes.compare(data, offset, offset + width) < 0) high = mid
    else low = mid + 1
  }
  const offset = (low - 1) * stride
  if (low === 0 || bytes.compare(data, offset + width, offset + 2 * width) > 0) return null
  const code = data.toString('ascii', offset + 2 * width, offset + stride)
  return code === 'AN' ? null : code // retired Netherlands Antilles code
}

// Only resolve actual node hosts, never a lookup target supplied by the renderer.
// Deduplicate in-flight queries and bound both concurrency and cache size.
function createCountryResolver(resolve = lookup, now = Date.now) {
  const cache = new Map(), pending = new Map()
  function cached(host) {
    const entry = cache.get(host)
    if (entry && entry.until > now()) return entry.code
    return undefined
  }
  async function country(host) {
    if (!host || isIP(host) || host.startsWith('[')) return countryForIp(host)
    const hit = cached(host)
    if (hit !== undefined) return hit
    if (pending.has(host)) return pending.get(host)
    const domain = domainToASCII(host)
    if (pending.size >= 64 || domain.length > 253 || !domain.includes('.') ||
        !/^[a-z0-9.-]+$/i.test(domain) || /(?:^|\.)(?:local|localhost|invalid|test)\.?$/i.test(domain)) return null
    const job = (async () => {
      let timer
      let code = null
      try {
        const answers = await Promise.race([
          resolve(domain, { all: true, verbatim: true }),
          new Promise(resolve => { timer = setTimeout(() => resolve([]), 3000) }),
        ])
        for (const { address } of answers) {
          code = countryForIp(address)
          if (code) break
        }
      } catch {
        // An unresolved host keeps the name-based fallback.
      } finally {
        clearTimeout(timer)
      }
      if (cache.size >= 4096) cache.delete(cache.keys().next().value)
      cache.set(host, { code, until: now() + (code ? 30 * 60_000 : 60_000) })
      return code
    })()
    pending.set(host, job)
    try { return await job } finally { pending.delete(host) }
  }
  return { country, cached }
}

module.exports = { countryForIp, createCountryResolver }
