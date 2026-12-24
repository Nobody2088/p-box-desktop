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

test('ISO flags use the original name first, with separate server-IP metadata and local SVGs', async () => {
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
    const nodes = [
      { id: '1', name: 'US', countryCode: countryForIp('94.200.0.1') },
      { id: '2', name: '🇦🇪 美国 01 • 2x / [A] ', countryCode: 'US' },
      { id: '3', name: 'Edge-007', countryCode: 'AE' },
      { id: '4', name: '美国 05', countryCode: 'US' },
      { id: '5', name: 'Japan Tokyo 03', countryCode: 'US' },
      { id: '6', name: 'unknown' },
      { id: '7', name: 'US (2)', displayName: 'US', countryCode: 'AE' },
      { id: '8', name: 'US (3)', displayName: '🇦🇪 特殊名称 01 | 2x', countryCode: 'US' },
    ]
    for (const lang of ['zh', 'en']) {
      const labels = buildNodeLabels(nodes, lang)
      for (const node of nodes) assert.equal(labels[node.id].label, node.displayName ?? node.name)
      assert.equal(labels['7'].label, labels['1'].label)
      assert.equal(labels['8'].code, 'AE')
      assert.equal(nodes[6].name, 'US (2)') // distinct selector tag must survive
      assert.equal(labels['1'].code, 'US')
      assert.equal(labels['1'].source, 'name')
      assert.equal(labels['1'].conflict, true)
      assert.match(labels['1'].detail, lang === 'zh' ? /美国.*服务器 IP.*阿联酋/ : /United States.*Server IP.*United Arab Emirates/)
      assert.equal(labels['2'].source, 'flag')
      assert.equal(labels['2'].code, 'AE')
      assert.equal(labels['3'].source, 'ip')
      assert.equal(labels['3'].code, 'AE')
      assert.equal(labels['4'].conflict, false)
      assert.equal(labels['6'].code, 'UNKNOWN')
      for (const id of ['1', '2', '3', '4', '6']) assert.equal(nodeDestination(labels[id]), undefined)
      assert.equal(nodeDestination(labels['5']).city, lang === 'zh' ? '东京' : 'Tokyo')
    }
    for (const name of ['AE-01', '阿联酋', 'Dubai', '🇦🇪 UAE', 'United Arab Emirates']) assert.equal(detectRegion(name), 'AE')
    for (const name of ['are you in', 'join us today', 'user', 'status', 'VLESS WS', 'CF-Test']) assert.equal(detectRegion(name), null)
    assert.equal(detectRegion('CF-SG-VLESS'), 'SG')
    assert.equal(detectRegion('中国香港'), 'HK')
    assert.equal(detectRegion('印度尼西亚'), 'ID')
    const html = code => renderToStaticMarkup(React.createElement(RegionFlag, { code }))
    const countries = require('flag-icons/country.json').filter(item => item.iso)
    assert.equal(countries.length, 249)
    const zh = new Intl.DisplayNames('zh-CN', { type: 'region' })
    for (const { code, name } of countries) {
      const expected = code.toUpperCase()
      assert.ok(html(expected).includes('/' + code + '.svg'), code)
      assert.equal(detectRegion(name), expected)
      assert.equal(detectRegion(zh.of(expected)), expected)
      assert.equal(detectRegion(expected), expected)
    }
    assert.match(html('UNKNOWN'), /region-flag-generic/)
  } finally { await server.close() }
})
