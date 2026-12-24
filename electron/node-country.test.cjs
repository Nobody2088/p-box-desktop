'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { countryForIp, createCountryResolver } = require('./node-country.cjs')

test.before(() => {
  if (![4, 6].every(n => fs.existsSync(path.join(__dirname, 'countries-v' + n + '.bin')))) {
    execFileSync(process.execPath, [path.resolve(__dirname, '../scripts/build-countries.mjs')])
  }
})

test('local country index handles both IP families, including UAE and US', () => {
  for (const ip of ['94.200.0.1', '2.50.0.1', '2a00:f28::1', '[2a00:f28::1]']) assert.equal(countryForIp(ip), 'AE')
  for (const ip of ['8.8.8.8', '::ffff:8.8.8.8', '2001:4860:4860::8888']) assert.equal(countryForIp(ip), 'US')
  for (const ip of ['::', '::1', 'fdfe::1', '2001:db8::1', '192.168.1.1', '127.0.0.1', '203.0.113.1', 'example.org']) {
    assert.equal(countryForIp(ip), null)
  }
  // A single-address allocation nested inside a wider range in the locked snapshot.
  assert.deepEqual([14, 15, 16].map(last => countryForIp('2.58.197.' + last)), ['DE', 'BE', 'DE'])
})

test('system name lookup only for domains, deduplicated and cached with expiry and failure fallback', async () => {
  let count = 0, time = 0
  const resolver = createCountryResolver(async domain => {
    count++
    if (domain === 'empty.example.org') throw Error('not found')
    return [{ address: '::1' }, { address: '2a00:f28::1' }]
  }, () => time)
  assert.equal(await resolver.country('8.8.8.8'), 'US')
  assert.equal(await resolver.country('192.168.1.1'), null)
  assert.equal(count, 0)
  const resolve = () => resolver.country('test.example.org')
  assert.deepEqual(await Promise.all([resolve(), resolve()]), ['AE', 'AE'])
  assert.equal(await resolve(), 'AE')
  assert.equal(count, 1)
  time += 30 * 60_000 + 1
  assert.equal(await resolve(), 'AE')
  assert.equal(count, 2)
  assert.equal(await resolver.country('empty.example.org'), null)
  assert.equal(await resolver.country('empty.example.org'), null)
  assert.equal(count, 3)
})

test('all ISO flags are local SVGs and IP country takes priority over the label', async () => {
  const { createServer } = await import('vite')
  const React = require('react')
  const { renderToStaticMarkup } = require('react-dom/server')
  const server = await createServer({
    root: path.resolve(__dirname, '..'),
    server: { watch: null, hmr: false, middlewareMode: true },
    optimizeDeps: { noDiscovery: true },
  })
  try {
    const { buildNodeLabels, nodeDestination, detectRegion } = await server.ssrLoadModule('/src/lib/regions.ts')
    const { RegionFlag } = await server.ssrLoadModule('/src/components/RegionFlag.tsx')
    const labels = buildNodeLabels([{ id: '1', name: 'US', countryCode: countryForIp('94.200.0.1') }], 'en')
    assert.equal(labels['1'].code, 'AE')
    assert.match(labels['1'].label, /United Arab Emirates/)
    assert.equal(nodeDestination(labels['1']), undefined)
    for (const name of ['AE-01', '阿联酋', 'Dubai', '🇦🇪 UAE']) assert.equal(detectRegion(name), 'AE')
    const html = code => renderToStaticMarkup(React.createElement(RegionFlag, { code }))
    const countries = require('flag-icons/country.json').filter(item => item.iso)
    assert.equal(countries.length, 249)
    for (const { code } of countries) assert.ok(html(code.toUpperCase()).includes('/' + code + '.svg'), code)
    assert.match(html('UNKNOWN'), /region-flag-generic/)
  } finally { await server.close() }
})
