'use strict'

/**
 * 站点连通目录（自定义分组 / 站点 / logo）测试：
 *   1. SiteCatalog 单元测试（内置 24 站点 + 3 分组、CRUD、级联、校验、持久化/恢复、原子写/0600）。
 *   2. NetworkTools 动态目录（getMeta / siteCheck 使用自定义站点，本机回环，不联网）。
 *   3. StandaloneEngine HTTP API 集成（临时 profile、不联网、重启持久化、错误码）。
 *   4. public/site-logos 官方 logo 资源完整性。
 *
 * 运行：node --test electron/site-catalog.test.cjs（npm run test:sites）
 */

const { test, describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')

const { SiteCatalog, SiteCatalogError, BUILTIN_GROUPS, BUILTIN_SITES } = require('./site-catalog.cjs')
const { NetworkTools, ToolError } = require('./network-tools.cjs')
const { StandaloneEngine } = require('./engine.cjs')

const ROOT = path.resolve(__dirname, '..')
const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_B64}`

// ---------------------------------------------------------------------------
// 测试辅助
// ---------------------------------------------------------------------------

function tempDir(t, prefix = 'pbox-site-catalog-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  t.after(() => {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  })
  return dir
}

function makeCatalog(t, opts = {}) {
  const dir = tempDir(t)
  const file = opts.file !== undefined ? opts.file : path.join(dir, 'desktop-data', 'tool-sites.json')
  return {
    dir,
    file,
    catalog: new SiteCatalog({ file }),
    reopen: () => new SiteCatalog({ file }),
  }
}

async function expectCatalogError(promiseOrFn, status, pattern) {
  const promise = typeof promiseOrFn === 'function' ? promiseOrFn() : promiseOrFn
  await assert.rejects(promise, (err) => {
    assert.equal(err.status, status, `期望 ${status}，实际 ${err.status}：${err.message}`)
    if (pattern) assert.match(err.message, pattern)
    assert.match(err.message, /[\u4e00-\u9fff]/, '错误信息应为中文')
    return true
  })
}

function fileMode(file) {
  return fs.statSync(file).mode & 0o777
}

function readSaved(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function tmpFilesIn(dir) {
  try {
    return fs.readdirSync(dir).filter((name) => name.endsWith('.tmp'))
  } catch {
    return []
  }
}

async function unusedPort() {
  const server = net.createServer()
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const port = server.address().port
  await new Promise((resolve) => server.close(resolve))
  return port
}

async function startLoopback(t) {
  const sockets = new Set()
  const server = net.createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.end()
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const close = async () => {
    for (const socket of sockets) {
      try {
        socket.destroy()
      } catch {
        /* ignore */
      }
    }
    await new Promise((resolve) => server.close(resolve))
  }
  if (t && typeof t.after === 'function') t.after(close)
  return { port: server.address().port, close }
}

// ===========================================================================
// 1. SiteCatalog 单元测试
// ===========================================================================

test('SiteCatalog: 默认目录为 24 个带官方 logo 标识的内置站点（10/5/9）+ 3 个内置分组，且返回副本', async (t) => {
  const { file, catalog } = makeCatalog(t)
  assert.equal(await catalog.init(), catalog)

  const snapshot = catalog.getCatalog()
  assert.deepEqual(
    snapshot.groups.map((g) => g.id),
    ['international', 'ai', 'china'],
  )
  assert.deepEqual(snapshot.groups, BUILTIN_GROUPS)
  assert.deepEqual(snapshot.groups[0], {
    id: 'international',
    label: '国际站点',
    hint: '常用海外服务与网站',
    icon: 'globe-2',
    custom: false,
  })
  assert.deepEqual(snapshot.groups[1], {
    id: 'ai',
    label: 'AI 服务',
    hint: 'AI 接口与对话服务',
    icon: 'brain',
    custom: false,
  })
  assert.deepEqual(snapshot.groups[2], {
    id: 'china',
    label: '国内站点',
    hint: '国内常用站点与云服务',
    icon: 'home',
    custom: false,
  })

  assert.equal(snapshot.sites.length, 24)
  const counts = {}
  for (const site of snapshot.sites) counts[site.category] = (counts[site.category] || 0) + 1
  assert.deepEqual(counts, { international: 10, ai: 5, china: 9 })
  for (const site of snapshot.sites) {
    assert.equal(site.port, 443)
    assert.equal(site.logo, `builtin:${site.id}`)
    assert.equal(site.custom, false)
  }
  assert.deepEqual(snapshot.sites[0], {
    id: 'google',
    name: 'Google',
    domain: 'www.google.com',
    port: 443,
    category: 'international',
    logo: 'builtin:google',
    custom: false,
  })
  assert.deepEqual(
    snapshot.sites.map((s) => s.id),
    [
      'google',
      'youtube',
      'github',
      'twitter',
      'facebook',
      'instagram',
      'telegram',
      'discord',
      'netflix',
      'spotify',
      'chatgpt',
      'claude',
      'gemini',
      'perplexity',
      'coze',
      'baidu',
      'taobao',
      'jd',
      'bilibili',
      'weibo',
      'zhihu',
      'douyin',
      'qq',
      'wechat',
    ],
  )

  // 返回副本：修改快照不影响后续读取。
  snapshot.groups[0].label = 'Changed'
  snapshot.sites[0].logo = 'builtin:youtube'
  snapshot.sites[0].name = 'Changed'
  const fresh = catalog.getCatalog()
  assert.equal(fresh.groups[0].label, '国际站点')
  assert.equal(fresh.sites[0].logo, 'builtin:google')
  assert.equal(fresh.sites[0].name, 'Google')
  assert.equal(catalog.listSites().length, 24)
  assert.equal(catalog.listGroups().length, 3)

  // 只读操作不落盘。
  assert.equal(fs.existsSync(file), false)
})

test('SiteCatalog: 创建分组（校验、trim、默认图标、唯一 id、0600 原子写、仅持久化自定义项、重启恢复）', async (t) => {
  const { dir, file, catalog, reopen } = makeCatalog(t)

  const res = await catalog.createGroup({ name: '  学习办公  ', hint: '  收藏的学习站点  ', icon: 'book-open' })
  assert.equal(res.groups.length, 4)
  assert.equal(res.sites.length, 24)
  const created = res.groups[3]
  assert.match(created.id, /^sg-[a-z0-9]+$/)
  assert.deepEqual(created, {
    id: created.id,
    label: '学习办公',
    hint: '收藏的学习站点',
    icon: 'book-open',
    custom: true,
  })
  assert.ok(!('site' in res))
  assert.ok(!('removedSites' in res))
  assert.ok(res.sites.every((site) => site.custom === false))

  // 落盘：0600、仅自定义项、无 tmp 残留、updatedAt 为 ISO 时间。
  assert.equal(fs.existsSync(file), true)
  assert.equal(fileMode(file), 0o600)
  assert.deepEqual(tmpFilesIn(path.dirname(file)), [])
  const saved = readSaved(file)
  assert.equal(saved.version, 1)
  assert.ok(!Number.isNaN(Date.parse(saved.updatedAt)))
  assert.deepEqual(saved.groups, [created])
  assert.deepEqual(saved.sites, [])

  // 重启恢复。
  const reloaded = reopen().getCatalog()
  assert.equal(reloaded.groups.length, 4)
  assert.deepEqual(reloaded.groups[3], created)
  assert.equal(reloaded.sites.length, 24)
  assert.deepEqual(reloaded.groups.slice(0, 3), BUILTIN_GROUPS)

  // 默认 hint / icon / custom。
  const plain = await catalog.createGroup({ name: '默认图标组' })
  assert.deepEqual(plain.groups[4], {
    id: plain.groups[4].id,
    label: '默认图标组',
    hint: '',
    icon: 'globe-2',
    custom: true,
  })

  // 名称/说明/图标校验。
  await expectCatalogError(() => catalog.createGroup({}), 400, /分组名称/)
  await expectCatalogError(() => catalog.createGroup({ name: '   ' }), 400, /分组名称/)
  await expectCatalogError(() => catalog.createGroup({ name: 42 }), 400, /分组名称/)
  await expectCatalogError(() => catalog.createGroup({ name: 'a'.repeat(25) }), 400, /24/)
  await expectCatalogError(() => catalog.createGroup({ name: '含\n换行' }), 400, /控制字符/)
  await expectCatalogError(() => catalog.createGroup({ name: '说明过长', hint: 'x'.repeat(61) }), 400, /60/)
  await expectCatalogError(() => catalog.createGroup({ name: '说明类型', hint: 123 }), 400, /说明/)
  await expectCatalogError(() => catalog.createGroup({ name: '坏图标', icon: 'heart' }), 400, /图标无效/)
  await expectCatalogError(() => catalog.createGroup(null), 400, /请求参数/)
  await expectCatalogError(() => catalog.createGroup([]), 400, /请求参数/)

  // 24 字符合法。
  const longName = '一'.repeat(24)
  const ok = await catalog.createGroup({ name: longName, hint: 'h'.repeat(60) })
  assert.equal(ok.groups.at(-1).label, longName)

  // 重名：与自定义、与内置（大小写不敏感）均 409。
  await expectCatalogError(() => catalog.createGroup({ name: '学习办公' }), 409, /已存在/)
  await expectCatalogError(() => catalog.createGroup({ name: ' 国际站点 ' }), 409, /已存在/)
  await catalog.createGroup({ name: 'Study' })
  await expectCatalogError(() => catalog.createGroup({ name: 'study' }), 409, /已存在/)
})

test('SiteCatalog: 更新分组（部分更新、清空说明、重名校验、内置只读 409、不存在 404）', async (t) => {
  const { file, catalog, reopen } = makeCatalog(t)
  const created = (await catalog.createGroup({ name: '待修改', hint: '旧说明', icon: 'folder' })).groups.at(-1)

  const renamed = await catalog.updateGroup(created.id, { name: '已修改', hint: '新说明', icon: 'star' })
  const updated = renamed.groups.find((g) => g.id === created.id)
  assert.deepEqual(updated, {
    id: created.id,
    label: '已修改',
    hint: '新说明',
    icon: 'star',
    custom: true,
  })
  assert.equal(renamed.groups.length, 4)
  assert.equal(renamed.sites.length, 24)

  // 只更新说明：其他字段保留；空字符串清空说明。
  const hintOnly = await catalog.updateGroup(created.id, { hint: '只改说明' })
  assert.equal(hintOnly.groups.find((g) => g.id === created.id).label, '已修改')
  assert.equal(hintOnly.groups.find((g) => g.id === created.id).icon, 'star')
  assert.equal(hintOnly.groups.find((g) => g.id === created.id).hint, '只改说明')
  const cleared = await catalog.updateGroup(created.id, { hint: '' })
  assert.equal(cleared.groups.find((g) => g.id === created.id).hint, '')

  // 落盘 + 重启恢复。
  assert.equal(reopen().getCatalog().groups.find((g) => g.id === created.id).label, '已修改')
  assert.equal(readSaved(file).groups[0].label, '已修改')

  // 空补丁 / 非法字段。
  await expectCatalogError(() => catalog.updateGroup(created.id, {}), 400, /请提供/)
  await expectCatalogError(() => catalog.updateGroup(created.id, null), 400, /请求参数/)
  await expectCatalogError(() => catalog.updateGroup(created.id, { name: '  ' }), 400, /分组名称/)
  await expectCatalogError(() => catalog.updateGroup(created.id, { name: 'b'.repeat(25) }), 400, /24/)
  await expectCatalogError(() => catalog.updateGroup(created.id, { hint: 'x'.repeat(61) }), 400, /60/)
  await expectCatalogError(() => catalog.updateGroup(created.id, { icon: 'no-such-icon' }), 400, /图标无效/)

  // 重名：与内置组、其他自定义组。
  await catalog.createGroup({ name: '另一个组' })
  await expectCatalogError(() => catalog.updateGroup(created.id, { name: '国际站点' }), 409, /已存在/)
  await expectCatalogError(() => catalog.updateGroup(created.id, { name: '另一个组' }), 409, /已存在/)
  // 改成自己的名字不算重名。
  const same = await catalog.updateGroup(created.id, { name: '已修改' })
  assert.equal(same.groups.find((g) => g.id === created.id).label, '已修改')

  // 内置分组不可修改 / 不存在。
  for (const builtinId of ['international', 'ai', 'china']) {
    await expectCatalogError(() => catalog.updateGroup(builtinId, { name: 'Hack' }), 409, /内置分组不可修改/)
    await expectCatalogError(() => catalog.updateGroup(builtinId, {}), 409, /内置分组不可修改/)
  }
  await expectCatalogError(() => catalog.updateGroup('sg-missing', { name: 'x' }), 404, /分组不存在/)
  // 内置内容保持原样。
  assert.deepEqual(catalog.getCatalog().groups.slice(0, 3), BUILTIN_GROUPS)
})

test('SiteCatalog: 创建站点（域名规范化、端口、分组、名称、logo 校验与持久化）', async (t) => {
  const { file, catalog, reopen } = makeCatalog(t)

  // 基本创建 + 默认值。
  const res = await catalog.createSite({
    name: '  Example AI  ',
    domain: 'https://Example.COM:9443/chat?x=1#top',
    groupId: 'ai',
    logo: 'builtin:claude',
  })
  assert.equal(res.sites.length, 25)
  assert.equal(res.groups.length, 3)
  const site = res.site
  assert.match(site.id, /^site-[a-z0-9]+$/)
  assert.deepEqual(site, {
    id: site.id,
    name: 'Example AI',
    domain: 'example.com',
    port: 443,
    category: 'ai',
    logo: 'builtin:claude',
    custom: true,
  })
  assert.deepEqual(res.sites.at(-1), site)
  assert.equal(res.sites[0].id, 'google')
  assert.equal(res.removedSites, undefined)

  // 0600 + 仅自定义项 + 无 tmp 残留。
  assert.equal(fileMode(file), 0o600)
  assert.deepEqual(tmpFilesIn(path.dirname(file)), [])
  const saved = readSaved(file)
  assert.equal(saved.groups.length, 0)
  assert.deepEqual(saved.sites, [site])

  // 重启恢复。
  const reopened = reopen().getCatalog()
  assert.equal(reopened.sites.length, 25)
  assert.deepEqual(reopened.sites.at(-1), site)

  // 域名规范化表。
  const domainCases = [
    ['https://Example.COM:9443/chat?x=1#top', 'example.com'],
    ['www.example.org:8080/path', 'www.example.org'],
    ['//sub.example.net/a', 'sub.example.net'],
    ['LOCALHOST', 'localhost'],
    ['127.0.0.1', '127.0.0.1'],
    ['http://[::1]:8080/x', '::1'],
    ['例子.测试', 'xn--fsqu00a.xn--0zwm56d'],
    ['Example.COM.', 'example.com'],
    ['  https://mail.example.com/inbox  ', 'mail.example.com'],
  ]
  for (let i = 0; i < domainCases.length; i += 1) {
    const [input, expected] = domainCases[i]
    const created = await catalog.createSite({ name: `域名 ${i}`, domain: input, groupId: 'ai' })
    assert.equal(created.site.domain, expected, `domain ${input}`)
    assert.equal(created.site.port, 443)
    assert.equal(created.site.logo, '', '未传 logo 时为空，前端显示 monogram')
  }
  // 同一域名允许出现在不同分组/重复站点（不做重复限制）。
  const dupDomainA = await catalog.createSite({ name: '同域甲', domain: 'shared.example.com', groupId: 'international' })
  const dupDomainB = await catalog.createSite({ name: '同域乙', domain: 'https://shared.example.com/', groupId: 'china' })
  assert.equal(dupDomainA.site.domain, 'shared.example.com')
  assert.equal(dupDomainB.site.domain, 'shared.example.com')

  // 非法域名。
  const badDomains = [
    ['', /域名/],
    ['   ', /域名/],
    [null, /域名/],
    [123, /域名/],
    ['ftp://example.com', /http/],
    ['http://', /域名/],
    ['exa mple.com', /空格|域名/],
    ['999.1.1.1', /域名/],
    ['123.456', /域名|IPv4/],
    ['http://user:pass@example.com', /用户名|密码/],
    ['exa_mple.com', /域名/],
    ['-bad.example.com', /域名/],
    ['bad-.example.com', /域名/],
    [`${'a'.repeat(64)}.com`, /域名/],
    [`http://${`${'a'.repeat(60)}.`.repeat(5)}com`, /域名/],
    ['example.com:99999', /域名/],
    [`${'a'.repeat(2049)}.com`, /域名过长/],
  ]
  for (let i = 0; i < badDomains.length; i += 1) {
    const [input, pattern] = badDomains[i]
    await expectCatalogError(() => catalog.createSite({ name: `坏域名 ${i}`, domain: input, groupId: 'ai' }), 400, pattern)
  }

  // 端口：合法值（数字/数字字符串）与非法值。
  for (const port of [1, 80, 8443, 65535, '9443']) {
    const created = await catalog.createSite({ name: `端口 ${port}`, domain: 'port.example.com', port, groupId: 'ai' })
    assert.equal(created.site.port, Number(port))
  }
  for (const port of [0, 65536, -1, 80.5, '80abc', 'abc', true, {}]) {
    await expectCatalogError(
      () => catalog.createSite({ name: `坏端口 ${String(port)}`, domain: 'port.example.com', port, groupId: 'ai' }),
      400,
      /端口/,
    )
  }

  // 分组：内置 / 自定义；不存在 / 缺失 → 400。
  const customGroup = (await catalog.createGroup({ name: '站点分组', icon: 'star' })).groups.at(-1)
  const inCustom = await catalog.createSite({ name: '自定义组站点', domain: 'custom.example.com', groupId: customGroup.id })
  assert.equal(inCustom.site.category, customGroup.id)
  await expectCatalogError(
    () => catalog.createSite({ name: '无分组', domain: 'x.example.com' }),
    400,
    /分组/,
  )
  await expectCatalogError(
    () => catalog.createSite({ name: '坏分组', domain: 'x.example.com', groupId: 'sg-nope' }),
    400,
    /分组不存在/,
  )
  await expectCatalogError(
    () => catalog.createSite({ name: '数字分组', domain: 'x.example.com', groupId: 123 }),
    400,
    /分组/,
  )

  // 名称：1–30 字符；空 / 超长 / 重名（内置与自定义、大小写不敏感）。
  await expectCatalogError(() => catalog.createSite({ name: '', domain: 'n.example.com', groupId: 'ai' }), 400, /站点名称/)
  await expectCatalogError(() => catalog.createSite({ name: '   ', domain: 'n.example.com', groupId: 'ai' }), 400, /站点名称/)
  await expectCatalogError(
    () => catalog.createSite({ name: 'a'.repeat(31), domain: 'n.example.com', groupId: 'ai' }),
    400,
    /30/,
  )
  await expectCatalogError(
    () => catalog.createSite({ name: '含\t制表符', domain: 'n.example.com', groupId: 'ai' }),
    400,
    /控制字符/,
  )
  const maxName = '站'.repeat(30)
  assert.equal((await catalog.createSite({ name: maxName, domain: 'max.example.com', groupId: 'ai' })).site.name, maxName)
  await expectCatalogError(
    () => catalog.createSite({ name: 'Google', domain: 'g.example.com', groupId: 'ai' }),
    409,
    /站点名称已存在/,
  )
  await expectCatalogError(
    () => catalog.createSite({ name: 'google', domain: 'g.example.com', groupId: 'ai' }),
    409,
    /站点名称已存在/,
  )
  await expectCatalogError(
    () => catalog.createSite({ name: 'Example AI', domain: 'g.example.com', groupId: 'ai' }),
    409,
    /站点名称已存在/,
  )

  // Logo 合法值。
  const logoCases = [
    '',
    'builtin:google',
    'builtin:wechat',
    TINY_PNG_DATA_URL,
    'data:image/jpeg;base64,AAAA',
    'data:image/webp;base64,AAAA',
  ]
  for (let i = 0; i < logoCases.length; i += 1) {
    const created = await catalog.createSite({
      name: `Logo 合法 ${i}`,
      domain: `logo-${i}.example.com`,
      groupId: 'ai',
      logo: logoCases[i],
    })
    assert.equal(created.site.logo, logoCases[i])
  }
  // 恰好 300_000 字符可接受；300_001 拒绝。
  const prefix = 'data:image/png;base64,'
  const maxLogo = prefix + 'A'.repeat(300_000 - prefix.length)
  assert.equal(maxLogo.length, 300_000)
  const maxCreated = await catalog.createSite({ name: '最大 Logo', domain: 'max-logo.example.com', groupId: 'ai', logo: maxLogo })
  assert.equal(maxCreated.site.logo.length, 300_000)
  const tooBig = prefix + 'A'.repeat(300_001 - prefix.length)
  await expectCatalogError(
    () => catalog.createSite({ name: '超大 Logo', domain: 'big-logo.example.com', groupId: 'ai', logo: tooBig }),
    400,
    /300000/,
  )

  // Logo 非法值。
  const badLogos = [
    ['builtin:nope', /内置 Logo/],
    ['builtin:', /内置 Logo/],
    ['data:image/svg+xml;base64,PHN2Zz4=', /Logo/],
    ['data:image/gif;base64,AAAA', /Logo/],
    ['data:image/png;base64,', /Logo/],
    ['data:image/png;base64,@@@@', /Logo/],
    ['http://example.com/logo.png', /Logo/],
    ['javascript:alert(1)', /Logo/],
    [123, /Logo/],
  ]
  for (let i = 0; i < badLogos.length; i += 1) {
    const [logo, pattern] = badLogos[i]
    await expectCatalogError(
      () => catalog.createSite({ name: `Logo 非法 ${i}`, domain: `bad-logo-${i}.example.com`, groupId: 'ai', logo }),
      400,
      pattern,
    )
  }

  // 请求体非对象。
  await expectCatalogError(() => catalog.createSite(null), 400, /请求参数/)
  await expectCatalogError(() => catalog.createSite([]), 400, /请求参数/)

  // 落盘与重启后包含最新数据。
  const finalCatalog = reopen().getCatalog()
  assert.equal(finalCatalog.sites.length, catalog.getCatalog().sites.length)
  assert.equal(finalCatalog.sites.at(-1).logo.length, 300_000)
})

test('SiteCatalog: 更新站点（部分更新、移动分组、清空 logo、重名/内置/不存在/非法值）', async (t) => {
  const { file, catalog, reopen } = makeCatalog(t)
  const groupA = (await catalog.createGroup({ name: '分组甲' })).groups.at(-1)
  const groupB = (await catalog.createGroup({ name: '分组乙', icon: 'star' })).groups.at(-1)
  const created = (
    await catalog.createSite({ name: '原始站点', domain: 'https://Old.Example.com/path', port: 8443, groupId: groupA.id, logo: 'builtin:qq' })
  ).site
  const other = (await catalog.createSite({ name: '其他站点', domain: 'other.example.com', groupId: 'ai' })).site

  // 部分更新：只改名称，其余保留。
  let res = await catalog.updateSite(created.id, { name: '改名站点' })
  assert.deepEqual(res.site, { ...created, name: '改名站点' })
  assert.equal(res.sites.find((s) => s.id === created.id).name, '改名站点')

  // 改域名（规范化）+ 端口。
  res = await catalog.updateSite(created.id, { domain: 'HTTPS://New.Example.com:9443/x', port: 9443 })
  assert.equal(res.site.domain, 'new.example.com')
  assert.equal(res.site.port, 9443)

  // 移动分组 + 换 logo + 清空 logo。
  res = await catalog.updateSite(created.id, { groupId: groupB.id, logo: TINY_PNG_DATA_URL })
  assert.equal(res.site.category, groupB.id)
  assert.equal(res.site.logo, TINY_PNG_DATA_URL)
  res = await catalog.updateSite(created.id, { logo: '' })
  assert.equal(res.site.logo, '')
  res = await catalog.updateSite(created.id, { logo: 'builtin:gemini' })
  assert.equal(res.site.logo, 'builtin:gemini')

  // 持久化 + 重启恢复。
  assert.equal(fileMode(file), 0o600)
  const savedSite = readSaved(file).sites.find((s) => s.id === created.id)
  assert.deepEqual(savedSite, res.site)
  const reopened = reopen().getCatalog().sites.find((s) => s.id === created.id)
  assert.deepEqual(reopened, res.site)

  // 空补丁 / 仅未知字段。
  await expectCatalogError(() => catalog.updateSite(created.id, {}), 400, /请提供/)
  await expectCatalogError(() => catalog.updateSite(created.id, null), 400, /请求参数/)
  await expectCatalogError(() => catalog.updateSite(created.id, { foo: 'bar' }), 400, /请提供/)

  // 字段校验。
  await expectCatalogError(() => catalog.updateSite(created.id, { name: '  ' }), 400, /站点名称/)
  await expectCatalogError(() => catalog.updateSite(created.id, { name: 'n'.repeat(31) }), 400, /30/)
  await expectCatalogError(() => catalog.updateSite(created.id, { domain: 'ftp://x.example.com' }), 400, /http/)
  await expectCatalogError(() => catalog.updateSite(created.id, { domain: '' }), 400, /域名/)
  await expectCatalogError(() => catalog.updateSite(created.id, { port: 70000 }), 400, /端口/)
  await expectCatalogError(() => catalog.updateSite(created.id, { port: 0 }), 400, /端口/)
  await expectCatalogError(() => catalog.updateSite(created.id, { groupId: 'sg-nope' }), 400, /分组不存在/)
  await expectCatalogError(() => catalog.updateSite(created.id, { logo: 'builtin:nope' }), 400, /内置 Logo/)
  await expectCatalogError(() => catalog.updateSite(created.id, { logo: 'data:image/gif;base64,AAAA' }), 400, /Logo/)
  await expectCatalogError(() => catalog.updateSite(created.id, { name: 123 }), 400, /站点名称/)
  await expectCatalogError(() => catalog.updateSite(created.id, { logo: 123 }), 400, /Logo/)

  // 重名：与内置站点、其他自定义站点；改回自己名字允许。
  await expectCatalogError(() => catalog.updateSite(created.id, { name: 'Google' }), 409, /已存在/)
  await expectCatalogError(() => catalog.updateSite(created.id, { name: '其他站点' }), 409, /已存在/)
  assert.equal((await catalog.updateSite(created.id, { name: '改名站点' })).site.name, '改名站点')

  // 内置站点只读 / 不存在。
  for (const builtinId of ['google', 'wechat']) {
    await expectCatalogError(() => catalog.updateSite(builtinId, { name: 'Hack' }), 409, /内置站点不可修改/)
    await expectCatalogError(() => catalog.updateSite(builtinId, {}), 409, /内置站点不可修改/)
  }
  await expectCatalogError(() => catalog.updateSite('site-missing', { name: 'x' }), 404, /站点不存在/)
  assert.deepEqual(catalog.getCatalog().sites.slice(0, 24), BUILTIN_SITES)

  // 未受影响的其他站点仍在。
  assert.ok(catalog.getCatalog().sites.some((s) => s.id === other.id))
})

test('SiteCatalog: 删除分组级联自定义站点；删除站点；内置项 409；不存在 404；持久化', async (t) => {
  const { file, catalog, reopen } = makeCatalog(t)
  const groupA = (await catalog.createGroup({ name: '级联分组 A' })).groups.at(-1)
  const groupB = (await catalog.createGroup({ name: '保留分组 B' })).groups.at(-1)
  const a1 = (await catalog.createSite({ name: 'A1', domain: 'a1.example.com', groupId: groupA.id })).site
  const a2 = (await catalog.createSite({ name: 'A2', domain: 'a2.example.com', groupId: groupA.id })).site
  const b1 = (await catalog.createSite({ name: 'B1', domain: 'b1.example.com', groupId: groupB.id })).site
  const ai1 = (await catalog.createSite({ name: 'AI 保留', domain: 'ai-keep.example.com', groupId: 'ai' })).site

  const deleted = await catalog.deleteGroup(groupA.id)
  assert.equal(deleted.removedSites, 2)
  assert.equal(deleted.groups.length, 4)
  assert.deepEqual(
    deleted.groups.map((g) => g.id),
    ['international', 'ai', 'china', groupB.id],
  )
  assert.equal(deleted.sites.length, 24 + 2)
  for (const gone of [a1.id, a2.id]) assert.ok(!deleted.sites.some((s) => s.id === gone))
  assert.ok(deleted.sites.some((s) => s.id === b1.id))
  assert.ok(deleted.sites.some((s) => s.id === ai1.id))

  // 落盘 + 重启：被级联删除的站点不再出现。
  const saved = readSaved(file)
  assert.ok(!saved.groups.some((g) => g.id === groupA.id))
  assert.ok(!saved.sites.some((s) => s.id === a1.id || s.id === a2.id))
  const reopened = reopen().getCatalog()
  assert.deepEqual(reopened.sites, deleted.sites)
  assert.deepEqual(reopened.groups, deleted.groups)

  // 内置组不可删除 / 不存在。
  for (const builtinId of ['international', 'ai', 'china']) {
    await expectCatalogError(() => catalog.deleteGroup(builtinId), 409, /内置分组不可删除/)
  }
  await expectCatalogError(() => catalog.deleteGroup(groupA.id), 404, /分组不存在/)
  await expectCatalogError(() => catalog.deleteGroup('sg-nope'), 404, /分组不存在/)

  // 删除站点。
  const removedSite = await catalog.deleteSite(ai1.id)
  assert.equal(removedSite.removedSites, 1)
  assert.ok(!removedSite.sites.some((s) => s.id === ai1.id))
  assert.equal(removedSite.sites.length, 24 + 1)
  assert.ok(!readSaved(file).sites.some((s) => s.id === ai1.id))

  for (const builtinId of ['google', 'baidu', 'wechat']) {
    await expectCatalogError(() => catalog.deleteSite(builtinId), 409, /内置站点不可删除/)
  }
  await expectCatalogError(() => catalog.deleteSite(ai1.id), 404, /站点不存在/)
  await expectCatalogError(() => catalog.deleteSite('site-nope'), 404, /站点不存在/)

  // 删除保留分组 B → 级联 B1。
  const deletedB = await catalog.deleteGroup(groupB.id)
  assert.equal(deletedB.removedSites, 1)
  assert.equal(deletedB.groups.length, 3)
  assert.equal(deletedB.sites.length, 24)
  assert.deepEqual(deletedB.groups, BUILTIN_GROUPS)
  assert.deepEqual(deletedB.sites, BUILTIN_SITES)
})

test('SiteCatalog: reset 清空全部自定义分组/站点并保留内置目录；二次 reset 幂等', async (t) => {
  const { file, catalog, reopen } = makeCatalog(t)
  const g1 = (await catalog.createGroup({ name: '重置组 1' })).groups.at(-1)
  const g2 = (await catalog.createGroup({ name: '重置组 2' })).groups.at(-1)
  await catalog.createSite({ name: '重置站点 1', domain: 'r1.example.com', groupId: g1.id })
  await catalog.createSite({ name: '重置站点 2', domain: 'r2.example.com', groupId: g2.id })
  await catalog.createSite({ name: '重置站点 3', domain: 'r3.example.com', groupId: 'ai', logo: 'builtin:qq' })

  const res = await catalog.reset()
  assert.equal(res.removedSites, 3)
  assert.deepEqual(res.groups, BUILTIN_GROUPS)
  assert.deepEqual(res.sites, BUILTIN_SITES)
  assert.equal(fileMode(file), 0o600)
  const saved = readSaved(file)
  assert.deepEqual(saved.groups, [])
  assert.deepEqual(saved.sites, [])

  // 重启后仍为默认目录；再次 reset 幂等。
  const reopened = reopen().getCatalog()
  assert.deepEqual(reopened.groups, BUILTIN_GROUPS)
  assert.deepEqual(reopened.sites, BUILTIN_SITES)
  const again = await reopen().reset()
  assert.equal(again.removedSites, 0)
  assert.deepEqual(again.sites, BUILTIN_SITES)
})

test('SiteCatalog: 缺失/损坏/畸形目录文件回退为空自定义并继续，清洗非法条目，下一次写入自愈', async (t) => {
  // 缺失文件。
  const dir = tempDir(t)
  const file = path.join(dir, 'data', 'tool-sites.json')
  const missing = new SiteCatalog({ file })
  assert.equal(missing.getCatalog().sites.length, 24)
  assert.equal(missing.getCatalog().groups.length, 3)
  assert.equal(fs.existsSync(file), false)

  // 损坏 JSON。
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, '{ this is not json', { mode: 0o600 })
  const corrupt = new SiteCatalog({ file })
  assert.deepEqual(corrupt.getCatalog(), { groups: BUILTIN_GROUPS, sites: BUILTIN_SITES })
  // 损坏后仍可创建并覆盖为合法文件。
  const created = await corrupt.createGroup({ name: '损坏后创建' })
  assert.equal(created.groups.length, 4)
  assert.equal(readSaved(file).groups.length, 1)
  assert.equal(new SiteCatalog({ file }).getCatalog().groups.length, 4)

  // 非对象 / 错误形状。
  for (const body of ['[]', 'null', '"text"', '123', '{"groups":"x","sites":{}}', '{"groups":[null,1,"x"],"sites":[null,2]}']) {
    fs.writeFileSync(file, body, { mode: 0o600 })
    const recovered = new SiteCatalog({ file }).getCatalog()
    assert.deepEqual(recovered.groups, BUILTIN_GROUPS, `groups for ${body}`)
    assert.deepEqual(recovered.sites, BUILTIN_SITES, `sites for ${body}`)
  }

  // 混合合法/非法条目：仅保留合法自定义条目。
  const mixed = {
    version: 1,
    groups: [
      { id: 'sg-ok123', label: '合法组', hint: 'ok', icon: 'star', custom: true },
      { id: 'sg-dup', label: '合法组', hint: '重名', icon: 'star', custom: true },
      { id: 'ai', label: '冒充内置', hint: '', icon: 'star' },
      { id: 'bad-id', label: '坏 ID', hint: '', icon: 'star' },
      { id: 'sg-long', label: '超'.repeat(25), hint: '', icon: 'star' },
      { id: 'sg-noicon', label: '坏图标组', hint: '', icon: 'not-real' },
      { id: 'sg-nolabel', hint: '', icon: 'star' },
    ],
    sites: [
      { id: 'site-ok1', name: '合法站点', domain: 'https://Ok.Example.com/path', port: 8443, category: 'sg-ok123', logo: 'builtin:qq', custom: true },
      { id: 'site-badgroup', name: '缺失分组', domain: 'x.example.com', port: 443, category: 'sg-missing', logo: '' },
      { id: 'site-baddomain', name: '坏域名', domain: 'ftp://x.example.com', port: 443, category: 'sg-ok123', logo: '' },
      { id: 'site-badport', name: '坏端口', domain: 'p.example.com', port: 70000, category: 'sg-ok123', logo: '' },
      { id: 'site-badlogo', name: '坏 Logo 保留', domain: 'logo.example.com', port: 443, category: 'sg-ok123', logo: 'data:image/svg+xml;base64,AAAA' },
      { id: 'google', name: '冒充内置', domain: 'google.com', port: 443, category: 'sg-ok123', logo: 'builtin:google' },
      { id: 'bad-id', name: '坏 ID 站点', domain: 'id.example.com', port: 443, category: 'sg-ok123', logo: '' },
      { id: 'site-dupname', name: '合法站点', domain: 'dup.example.com', port: 443, category: 'sg-ok123', logo: '' },
      { id: 'site-builtinname', name: 'Google', domain: 'g.example.com', port: 443, category: 'sg-ok123', logo: '' },
      { id: 'site-noname', domain: 'n.example.com', port: 443, category: 'sg-ok123', logo: '' },
      { id: 'site-nocat', name: '无分组', domain: 'c.example.com', port: 443, logo: '' },
    ],
  }
  fs.writeFileSync(file, JSON.stringify(mixed), { mode: 0o600 })
  const sanitized = new SiteCatalog({ file }).getCatalog()
  assert.deepEqual(
    sanitized.groups.map((g) => g.id),
    ['international', 'ai', 'china', 'sg-ok123', 'sg-noicon'],
  )
  assert.equal(sanitized.groups.find((g) => g.id === 'sg-ok123').label, '合法组')
  assert.equal(sanitized.groups.find((g) => g.id === 'sg-noicon').icon, 'globe-2')
  assert.deepEqual(
    sanitized.sites.slice(24).map((s) => s.id),
    ['site-ok1', 'site-badlogo'],
  )
  const okSite = sanitized.sites.find((s) => s.id === 'site-ok1')
  assert.equal(okSite.domain, 'ok.example.com')
  assert.equal(okSite.port, 8443)
  assert.equal(okSite.category, 'sg-ok123')
  assert.equal(okSite.custom, true)
  assert.equal(sanitized.sites.find((s) => s.id === 'site-badlogo').logo, '')
  assert.equal(sanitized.sites.length, 26)
  // 内置项未被文件中的同名/同 id 项覆盖。
  assert.equal(sanitized.sites[0].id, 'google')
  assert.equal(sanitized.sites[0].name, 'Google')
  assert.equal(sanitized.sites[0].custom, false)

  // 路径是目录（读取报错）也不抛出，回退默认。
  const dirAsFile = path.join(dir, 'is-a-directory')
  fs.mkdirSync(dirAsFile, { recursive: true })
  const unreadable = new SiteCatalog({ file: dirAsFile })
  assert.deepEqual(unreadable.getCatalog(), { groups: BUILTIN_GROUPS, sites: BUILTIN_SITES })
})

test('SiteCatalog: 并发写串行执行，不丢数据、不重复 id、临时文件清理干净', async (t) => {
  const { file, catalog, reopen } = makeCatalog(t)

  const groupResults = await Promise.all(
    Array.from({ length: 5 }, (_, i) => catalog.createGroup({ name: `并发组 ${i}`, icon: 'star' })),
  )
  // 每次响应是当时已提交的完整目录（随队列依次增长 4→8），最终应有 8 个分组。
  assert.ok(groupResults.every((res, i) => res.groups.length === 4 + i))
  assert.equal(groupResults.at(-1).groups.length, 8)
  const groupIds = catalog.getCatalog().groups.filter((g) => g.custom).map((g) => g.id)
  assert.equal(groupIds.length, 5)
  assert.equal(new Set(groupIds).size, 5)
  const customGroupId = groupIds[0]

  const siteResults = await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      catalog.createSite({ name: `并发站点 ${i}`, domain: `concurrent-${i}.example.com`, groupId: i % 2 ? 'ai' : customGroupId }),
    ),
  )
  assert.ok(siteResults.every((res, i) => res.sites.length === 25 + i))
  assert.equal(siteResults.at(-1).sites.length, 32)
  assert.equal(siteResults.length, 8)
  assert.equal(new Set(siteResults.map((r) => r.site.id)).size, 8)

  const finalCatalog = catalog.getCatalog()
  assert.equal(finalCatalog.groups.length, 8)
  assert.equal(finalCatalog.sites.length, 32)
  const saved = readSaved(file)
  assert.equal(saved.groups.length, 5)
  assert.equal(saved.sites.length, 8)
  assert.equal(new Set(saved.sites.map((s) => s.id)).size, 8)
  assert.equal(reopen().getCatalog().sites.length, 32)
  assert.deepEqual(tmpFilesIn(path.dirname(file)), [])
  assert.equal(fileMode(file), 0o600)
})

test('SiteCatalog: 落盘失败时内存状态不提交（模拟目录不可写）', async (t) => {
  const dir = tempDir(t)
  const file = path.join(dir, 'blocked', 'tool-sites.json')
  // 让 blocked 成为一个普通文件，mkdir 失败 → 写入抛 500 中文错误，内存保持默认。
  fs.writeFileSync(path.join(dir, 'blocked'), 'not a directory')
  const catalog = new SiteCatalog({ file })
  await assert.rejects(
    () => catalog.createGroup({ name: '无法保存' }),
    (err) => {
      assert.equal(err.status, 500)
      assert.match(err.message, /保存站点配置失败/)
      return true
    },
  )
  assert.deepEqual(catalog.getCatalog(), { groups: BUILTIN_GROUPS, sites: BUILTIN_SITES })
})

test('SiteCatalog: 构造参数别名（字符串路径/filePath/dataDir）、API 别名方法、裸 IPv6 更新与重载', async (t) => {
  const dir = tempDir(t)
  const dataDir = path.join(dir, 'desktop-data')
  const filePath = path.join(dataDir, 'tool-sites.json')

  const byString = new SiteCatalog(filePath)
  assert.equal(byString.file, filePath)
  const groups = await byString.createSiteGroup({ name: '别名组', icon: 'server' })
  assert.equal(groups.groups.length, 4)
  assert.equal(groups.groups.at(-1).custom, true)

  const created = await byString.createSite({ name: 'IPv6 站点', domain: '[::1]', port: 8080, groupId: 'ai' })
  assert.equal(created.site.domain, '::1')
  // 已规范化的裸 IPv6 可直接回传更新（UI 回填/重启后再保存）。
  const renamed = await byString.updateSite(created.site.id, { name: 'IPv6 站点 2', domain: '::1' })
  assert.equal(renamed.site.domain, '::1')
  assert.equal(renamed.site.name, 'IPv6 站点 2')
  assert.equal(renamed.site.port, 8080)

  // 重启后 IPv6 站点仍可加载（不会被文件清洗丢弃）。
  const reloaded = new SiteCatalog({ filePath }).getCatalog()
  assert.equal(reloaded.sites.find((s) => s.id === created.site.id).domain, '::1')
  assert.equal(reloaded.groups.at(-1).label, '别名组')

  // dataDir 别名指向 <dataDir>/tool-sites.json。
  const byDataDir = new SiteCatalog({ dataDir })
  assert.equal(byDataDir.file, filePath)
  assert.equal(byDataDir.getCatalog().sites.length, 25)

  // NetworkTools 也接受字符串路径（siteCatalog 字符串或 siteCatalogFile）。
  const toolsFromString = new NetworkTools({ siteCatalog: filePath })
  assert.equal(toolsFromString.getMeta().sites.length, 25)
  assert.equal(toolsFromString.getMeta().sites.at(-1).domain, '::1')
  assert.equal(toolsFromString.getMeta().site_groups.at(-1).label, '别名组')

  // resetSites 别名。
  const reset = await byDataDir.resetSites()
  assert.equal(reset.removedSites, 1)
  assert.equal(reset.sites.length, 24)
  assert.deepEqual(reset.groups, BUILTIN_GROUPS)
  assert.equal(new SiteCatalog({ dataDir }).getCatalog().groups.length, 3)
})

// ===========================================================================
// 2. NetworkTools 动态站点目录（本机回环，不联网）
// ===========================================================================

test('NetworkTools: getMeta/siteCheck 动态合并 SiteCatalog，自定义站点可单检并可被删除/改端口', async (t) => {
  const loopback = await startLoopback(t)
  const closedPort = await unusedPort()
  const dir = tempDir(t)
  const file = path.join(dir, 'desktop-data', 'tool-sites.json')
  const catalog = new SiteCatalog({ file })
  const tools = new NetworkTools({ siteCatalog: catalog })

  // 初始：24 内置站点 + 3 内置分组，带 logo。
  let meta = tools.getMeta()
  assert.equal(meta.sites.length, 24)
  assert.equal(meta.site_groups.length, 3)
  assert.equal(meta.sites[0].logo, 'builtin:google')
  assert.equal(meta.site_groups[0].id, 'international')
  assert.equal(meta.site_groups[0].icon, 'globe-2')

  // 新建自定义分组 + 站点（回环开放端口 / 回环关闭端口）。
  const group = (await catalog.createGroup({ name: '本机服务', icon: 'server' })).groups.at(-1)
  const openSite = (
    await catalog.createSite({
      name: '回环开放端口',
      domain: `http://127.0.0.1:${loopback.port}/health`,
      port: loopback.port,
      groupId: group.id,
      logo: 'builtin:qq',
    })
  ).site
  const closedSite = (
    await catalog.createSite({ name: '回环关闭端口', domain: '127.0.0.1', port: closedPort, groupId: group.id })
  ).site

  // getMeta 立即包含自定义分组/站点。
  meta = tools.getMeta()
  assert.equal(meta.sites.length, 26)
  assert.equal(meta.site_groups.length, 4)
  assert.deepEqual(meta.site_groups.at(-1), group)
  assert.deepEqual(meta.sites.at(-2), openSite)
  assert.deepEqual(meta.sites.at(-1), closedSite)
  assert.equal(meta.sites.find((s) => s.id === openSite.id).logo, 'builtin:qq')
  // 仍为副本。
  meta.sites.at(-1).name = 'Changed'
  meta.site_groups.at(-1).label = 'Changed'
  assert.equal(tools.getMeta().sites.at(-1).name, '回环关闭端口')
  assert.equal(tools.getMeta().site_groups.at(-1).label, '本机服务')

  // 自定义站点 TCP 单检：开放端口成功、关闭端口错误（不访问外网）。
  const openResult = await tools.siteCheck({ checkType: 'tcp', siteId: openSite.id, timeout: 2 })
  assert.equal(openResult.check_type, 'tcp')
  assert.equal(openResult.results.length, 1)
  assert.equal(openResult.results[0].site_id, openSite.id)
  assert.equal(openResult.results[0].status, 'success')
  assert.equal(typeof openResult.results[0].latency, 'number')
  assert.ok(openResult.results[0].latency >= 0)

  const closedResult = await tools.siteCheck({ checkType: 'tcp', siteId: closedSite.id, timeout: 1 })
  assert.equal(closedResult.results.length, 1)
  assert.equal(closedResult.results[0].site_id, closedSite.id)
  assert.equal(closedResult.results[0].status, 'error')
  assert.equal(closedResult.results[0].latency, -1)
  assert.equal(typeof closedResult.results[0].error, 'string')
  assert.ok(closedResult.results[0].error.length > 0)

  // 更新站点端口后 siteCheck 立即使用新配置（从关闭端口改为开放端口）。
  const moved = await catalog.updateSite(closedSite.id, { port: loopback.port })
  assert.equal(moved.site.port, loopback.port)
  const afterMove = await tools.siteCheck({ checkType: 'tcp', siteId: closedSite.id, timeout: 2 })
  assert.equal(afterMove.results[0].status, 'success')

  // 删除站点后 siteCheck 返回中文 400（不再存在）。
  await catalog.deleteSite(openSite.id)
  await assert.rejects(
    () => tools.siteCheck({ checkType: 'tcp', siteId: openSite.id }),
    (err) => {
      assert.ok(err instanceof ToolError)
      assert.equal(err.status, 400)
      assert.match(err.message, /站点不存在/)
      return true
    },
  )

  // 通过 siteCatalogFile 构造的 NetworkTools 也能读取磁盘上的自定义目录。
  const fileTools = new NetworkTools({ siteCatalogFile: file })
  const fileMeta = fileTools.getMeta()
  assert.equal(fileMeta.sites.length, 25)
  assert.ok(fileMeta.sites.some((s) => s.id === closedSite.id && s.port === loopback.port))
  assert.equal(fileMeta.site_groups.at(-1).id, group.id)
})

test('NetworkTools: 旧行为兼容（显式 sites 覆盖、默认构造仍返回 24 内置站点带 logo）', async (t) => {
  const loopback = await startLoopback(t)
  const customSites = [{ id: 'loop', name: 'Loop', domain: '127.0.0.1', port: loopback.port, category: 'international' }]
  const tools = new NetworkTools({ sites: customSites })
  const meta = tools.getMeta()
  assert.deepEqual(meta.sites, customSites)
  assert.equal(meta.site_groups.length, 3)
  assert.equal(meta.site_groups[0].id, 'international')

  const result = await tools.siteCheck({ checkType: 'tcp', timeout: 2 })
  assert.equal(result.results.length, 1)
  assert.equal(result.results[0].site_id, 'loop')
  assert.equal(result.results[0].status, 'success')

  // 默认构造（无文件）：24 内置站点，全部带官方 logo 标识。
  const defaults = new NetworkTools()
  assert.equal(defaults.getMeta().sites.length, 24)
  assert.ok(defaults.getMeta().sites.every((site) => site.logo === `builtin:${site.id}`))
  assert.equal(defaults.getMeta().site_groups.length, 3)
})

// ===========================================================================
// 3. StandaloneEngine HTTP API 集成（临时 profile，不联网）
// ===========================================================================

describe('StandaloneEngine site-catalog HTTP API', () => {
  let profile
  let engine
  let baseUrl
  let loopback
  let closedPort
  const ctx = {}

  async function bootEngine() {
    engine = new StandaloneEngine({
      appRoot: ROOT,
      resourcesDir: path.join(ROOT, 'resources'),
      userDataDir: profile,
      version: 'sites-test',
      isDev: true,
    })
    await engine.init()
    baseUrl = engine.apiBase
  }

  async function apiCall(method, urlPath, body) {
    const res = await fetch(baseUrl + urlPath, {
      method,
      headers: {
        Authorization: `Bearer ${engine.token}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    const text = await res.text()
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      json = null
    }
    if (!res.ok) {
      const message = (json && (json.error || json.message)) || `HTTP ${res.status}`
      const err = new Error(message)
      err.status = res.status
      err.body = json
      throw err
    }
    return json && typeof json === 'object' && 'data' in json ? json.data : json
  }

  async function expectApiError(method, urlPath, body, status, pattern) {
    await assert.rejects(
      () => apiCall(method, urlPath, body),
      (err) => {
        assert.equal(err.status, status, `期望 HTTP ${status}，实际 ${err.status}：${err.message}`)
        if (pattern) assert.match(err.message, pattern)
        assert.ok(err.body && typeof err.body === 'object', '错误响应应为 JSON 对象')
        assert.equal(err.body.code, status)
        assert.equal(err.body.error, err.body.message, 'error 与 message 应一致')
        assert.equal(err.body.message, err.message)
        assert.match(err.body.message, /[\u4e00-\u9fff]/, '错误信息应为中文')
        return true
      },
    )
  }

  function catalogFile() {
    return path.join(profile, 'desktop-data', 'tool-sites.json')
  }

  before(async () => {
    profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pbox-sites-test-'))
    fs.mkdirSync(path.join(profile, 'desktop-data'), { recursive: true })
    loopback = await startLoopback(null)
    closedPort = await unusedPort()
    await bootEngine()
  })

  after(async () => {
    try {
      await engine?.shutdown()
    } catch {
      /* ignore */
    }
    try {
      await loopback?.close()
    } catch {
      /* ignore */
    }
    try {
      fs.rmSync(profile, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  })

  it('GET /api/desktop/tools/meta：24 内置站点（官方 logo 标识）+ 3 内置分组', async () => {
    const meta = await apiCall('GET', '/api/desktop/tools/meta')
    assert.equal(meta.sites.length, 24)
    assert.equal(meta.site_groups.length, 3)
    assert.deepEqual(
      meta.site_groups.map((g) => g.id),
      ['international', 'ai', 'china'],
    )
    assert.ok(meta.site_groups.every((g) => g.custom === false && typeof g.label === 'string' && typeof g.icon === 'string' && typeof g.hint === 'string'))
    const counts = {}
    for (const site of meta.sites) {
      counts[site.category] = (counts[site.category] || 0) + 1
      assert.equal(site.logo, `builtin:${site.id}`)
      assert.equal(site.custom, false)
    }
    assert.deepEqual(counts, { international: 10, ai: 5, china: 9 })
    assert.deepEqual(meta.ping_types, ['icmp', 'tcp', 'http'])
    assert.equal(meta.common_ports.length, 27)
    assert.equal(meta.default_ping_host, 'www.baidu.com')
    assert.equal(typeof meta.default_speed_url, 'string')
    assert.equal(fs.existsSync(catalogFile()), false, '只读 meta 不应创建目录文件')
  })

  it('POST /api/desktop/tools/site-groups：创建自定义分组、落盘 0600、meta 动态反映', async () => {
    const res = await apiCall('POST', '/api/desktop/tools/site-groups', {
      name: ' 学习办公 ',
      hint: ' 收藏的学习站点 ',
      icon: 'book-open',
    })
    assert.equal(res.groups.length, 4)
    assert.equal(res.sites.length, 24)
    assert.ok(!('site' in res))
    assert.ok(!('removedSites' in res))
    const created = res.groups.at(-1)
    assert.match(created.id, /^sg-[a-z0-9]+$/)
    assert.deepEqual(created, {
      id: created.id,
      label: '学习办公',
      hint: '收藏的学习站点',
      icon: 'book-open',
      custom: true,
    })
    ctx.groupId = created.id

    // 保存到 tool-sites.json，0600，仅自定义项；无 tmp 残留。
    const file = catalogFile()
    assert.equal(fs.existsSync(file), true)
    assert.equal(fileMode(file), 0o600)
    assert.deepEqual(tmpFilesIn(path.dirname(file)), [])
    const saved = readSaved(file)
    assert.equal(saved.groups.length, 1)
    assert.deepEqual(saved.groups[0], created)
    assert.equal(saved.sites.length, 0)

    const meta = await apiCall('GET', '/api/desktop/tools/meta')
    assert.equal(meta.site_groups.length, 4)
    assert.deepEqual(meta.site_groups.at(-1), created)
    assert.equal(meta.sites.length, 24)
  })

  it('POST /api/desktop/tools/sites：创建自定义站点（域名规范化/默认端口/内置与自定义 logo/data URL/重复域名允许）', async () => {
    const file = `http://127.0.0.1:${loopback.port}/health?from=test#hash`
    const res1 = await apiCall('POST', '/api/desktop/tools/sites', {
      name: '本地回环',
      domain: file,
      port: loopback.port,
      groupId: ctx.groupId,
      logo: 'builtin:qq',
    })
    assert.match(res1.site.id, /^site-[a-z0-9]+$/)
    assert.deepEqual(res1.site, {
      id: res1.site.id,
      name: '本地回环',
      domain: '127.0.0.1',
      port: loopback.port,
      category: ctx.groupId,
      logo: 'builtin:qq',
      custom: true,
    })
    assert.equal(res1.groups.length, 4)
    assert.equal(res1.sites.length, 25)
    assert.deepEqual(res1.sites.at(-1), res1.site)
    assert.equal(res1.sites[0].id, 'google')
    ctx.site1Id = res1.site.id

    // 第二个站点：内置分组 + data URL logo + 粘贴 URL 规范化 + 默认端口 443。
    const res2 = await apiCall('POST', '/api/desktop/tools/sites', {
      name: '示例 AI',
      domain: 'HTTPS://Example.COM:9443/chat?x=1',
      groupId: 'ai',
      logo: TINY_PNG_DATA_URL,
    })
    assert.equal(res2.site.domain, 'example.com')
    assert.equal(res2.site.port, 443)
    assert.equal(res2.site.category, 'ai')
    assert.equal(res2.site.logo, TINY_PNG_DATA_URL)
    assert.equal(res2.site.custom, true)
    assert.equal(res2.sites.length, 26)
    ctx.site2Id = res2.site.id

    // 同一域名允许出现在另一个分组（不强制去重）。
    const res3 = await apiCall('POST', '/api/desktop/tools/sites', {
      name: '同域站点',
      domain: '127.0.0.1',
      port: loopback.port,
      groupId: 'ai',
    })
    assert.equal(res3.site.domain, '127.0.0.1')
    assert.equal(res3.site.logo, '')
    assert.equal(res3.site.category, 'ai')
    assert.equal(res3.sites.length, 27)
    ctx.site3Id = res3.site.id

    // 第四个站点：指向关闭端口，用于验证 siteCheck 错误结果。
    const res4 = await apiCall('POST', '/api/desktop/tools/sites', {
      name: '关闭端口站点',
      domain: '127.0.0.1',
      port: closedPort,
      groupId: 'ai',
    })
    assert.equal(res4.site.port, closedPort)
    assert.equal(res4.sites.length, 28)
    ctx.site4Id = res4.site.id

    // getMeta 动态包含自定义站点（分组正确、logo 正确、内置保持在前）。
    const meta = await apiCall('GET', '/api/desktop/tools/meta')
    assert.equal(meta.sites.length, 28)
    assert.deepEqual(meta.sites.slice(0, 24), BUILTIN_SITES)
    assert.equal(meta.sites.find((s) => s.id === ctx.site1Id).logo, 'builtin:qq')
    assert.equal(meta.sites.find((s) => s.id === ctx.site2Id).logo, TINY_PNG_DATA_URL)
    assert.equal(meta.sites.find((s) => s.id === ctx.site1Id).category, ctx.groupId)
    assert.equal(meta.site_groups.at(-1).id, ctx.groupId)

    // 已落盘（仅自定义）。
    const saved = readSaved(catalogFile())
    assert.equal(saved.sites.length, 4)
    assert.deepEqual(saved.sites.map((s) => s.id), [ctx.site1Id, ctx.site2Id, ctx.site3Id, ctx.site4Id])
    assert.equal(fileMode(catalogFile()), 0o600)
  })

  it('PATCH /api/desktop/tools/sites|site-groups：部分更新、移动分组、清空 logo、持久化生效', async () => {
    // 更新站点：改名称/端口/Logo/分组。
    const siteRes = await apiCall('PATCH', `/api/desktop/tools/sites/${ctx.site2Id}`, {
      name: '示例 AI 已更新',
      domain: 'https://New.Example.com:9443/chat',
      port: 8443,
      groupId: ctx.groupId,
      logo: '',
    })
    assert.deepEqual(
      { ...siteRes.site },
      {
        id: ctx.site2Id,
        name: '示例 AI 已更新',
        domain: 'new.example.com',
        port: 8443,
        category: ctx.groupId,
        logo: '',
        custom: true,
      },
    )
    assert.equal(siteRes.sites.length, 28)
    assert.equal(siteRes.groups.length, 4)

    // 只改 logo。
    const logoRes = await apiCall('PATCH', `/api/desktop/tools/sites/${ctx.site2Id}`, { logo: 'builtin:gemini' })
    assert.equal(logoRes.site.logo, 'builtin:gemini')
    assert.equal(logoRes.site.name, '示例 AI 已更新')
    assert.equal(logoRes.site.port, 8443)

    // 更新分组：说明/图标/名称。
    const groupRes = await apiCall('PATCH', `/api/desktop/tools/site-groups/${ctx.groupId}`, {
      hint: '更新后的分组说明',
      icon: 'star',
    })
    const updatedGroup = groupRes.groups.find((g) => g.id === ctx.groupId)
    assert.deepEqual(updatedGroup, {
      id: ctx.groupId,
      label: '学习办公',
      hint: '更新后的分组说明',
      icon: 'star',
      custom: true,
    })
    assert.equal(groupRes.sites.length, 28)

    const renamed = await apiCall('PATCH', `/api/desktop/tools/site-groups/${ctx.groupId}`, { name: '学习与办公' })
    assert.equal(renamed.groups.find((g) => g.id === ctx.groupId).label, '学习与办公')
    assert.equal(renamed.groups.find((g) => g.id === ctx.groupId).icon, 'star')

    // 磁盘与 meta 同步。
    const saved = readSaved(catalogFile())
    assert.equal(saved.sites.find((s) => s.id === ctx.site2Id).port, 8443)
    assert.equal(saved.sites.find((s) => s.id === ctx.site2Id).logo, 'builtin:gemini')
    assert.equal(saved.groups.find((g) => g.id === ctx.groupId).label, '学习与办公')
    const meta = await apiCall('GET', '/api/desktop/tools/meta')
    assert.equal(meta.site_groups.find((g) => g.id === ctx.groupId).label, '学习与办公')
    assert.equal(meta.sites.find((s) => s.id === ctx.site2Id).name, '示例 AI 已更新')
    assert.equal(meta.sites.find((s) => s.id === ctx.site2Id).category, ctx.groupId)
  })

  it('POST /api/desktop/tools/sitecheck：自定义站点可单检（回环成功/关闭端口错误/删除后不存在）', async () => {
    const ok = await apiCall('POST', '/api/desktop/tools/sitecheck', {
      checkType: 'tcp',
      siteId: ctx.site1Id,
      timeout: 2,
    })
    assert.equal(ok.check_type, 'tcp')
    assert.equal(ok.results.length, 1)
    assert.equal(ok.results[0].site_id, ctx.site1Id)
    assert.equal(ok.results[0].status, 'success')
    assert.equal(typeof ok.results[0].latency, 'number')
    assert.ok(ok.results[0].latency >= 0)

    const failed = await apiCall('POST', '/api/desktop/tools/sitecheck', {
      checkType: 'tcp',
      siteId: ctx.site4Id,
      timeout: 1,
    })
    assert.equal(failed.results.length, 1)
    assert.equal(failed.results[0].site_id, ctx.site4Id)
    assert.equal(failed.results[0].status, 'error')
    assert.equal(failed.results[0].latency, -1)
    assert.equal(typeof failed.results[0].error, 'string')

    // 删除自定义站点 4 后，单检返回 400 中文“站点不存在”（动态目录）。
    const deleted = await apiCall('DELETE', `/api/desktop/tools/sites/${ctx.site4Id}`)
    assert.equal(deleted.removedSites, 1)
    assert.equal(deleted.sites.length, 27)
    assert.ok(!deleted.sites.some((s) => s.id === ctx.site4Id))
    await expectApiError('POST', '/api/desktop/tools/sitecheck', { checkType: 'tcp', siteId: ctx.site4Id }, 400, /站点不存在/)
    assert.equal(readSaved(catalogFile()).sites.length, 3)
  })

  it('校验错误：中文 400/404/409、{code,message,error} 一致、内置只读、重名与非法输入', async () => {
    // ---- 分组 ----
    await expectApiError('POST', '/api/desktop/tools/site-groups', {}, 400, /分组名称/)
    await expectApiError('POST', '/api/desktop/tools/site-groups', { name: 'x'.repeat(25) }, 400, /24/)
    await expectApiError('POST', '/api/desktop/tools/site-groups', { name: '坏图标组', icon: 'heart' }, 400, /分组图标/)
    await expectApiError('POST', '/api/desktop/tools/site-groups', { name: '国际站点' }, 409, /已存在/)
    await expectApiError('POST', '/api/desktop/tools/site-groups', { name: '学习与办公' }, 409, /已存在/)
    await expectApiError('PATCH', '/api/desktop/tools/site-groups/ai', { name: 'Hack' }, 409, /内置分组不可修改/)
    await expectApiError('PATCH', '/api/desktop/tools/site-groups/china', { hint: 'x' }, 409, /内置分组不可修改/)
    await expectApiError('DELETE', '/api/desktop/tools/site-groups/international', undefined, 409, /内置分组不可删除/)
    await expectApiError('PATCH', `/api/desktop/tools/site-groups/${ctx.groupId}`, {}, 400, /请提供/)
    await expectApiError('PATCH', `/api/desktop/tools/site-groups/${ctx.groupId}`, { name: '国际站点' }, 409, /已存在/)
    await expectApiError('PATCH', `/api/desktop/tools/site-groups/${ctx.groupId}`, { icon: 'nope' }, 400, /分组图标/)
    await expectApiError('PATCH', '/api/desktop/tools/site-groups/sg-missing', { name: 'x' }, 404, /分组不存在/)
    await expectApiError('DELETE', '/api/desktop/tools/site-groups/sg-missing', undefined, 404, /分组不存在/)

    // ---- 站点 ----
    await expectApiError('PATCH', '/api/desktop/tools/sites/google', { name: 'Hack' }, 409, /内置站点不可修改/)
    await expectApiError('DELETE', '/api/desktop/tools/sites/baidu', undefined, 409, /内置站点不可删除/)
    await expectApiError('PATCH', '/api/desktop/tools/sites/site-missing', { name: 'x' }, 404, /站点不存在/)
    await expectApiError('DELETE', '/api/desktop/tools/sites/site-missing', undefined, 404, /站点不存在/)
    await expectApiError('PATCH', `/api/desktop/tools/sites/${ctx.site1Id}`, {}, 400, /请提供/)
    await expectApiError('PATCH', `/api/desktop/tools/sites/${ctx.site1Id}`, { name: 'Google' }, 409, /已存在/)
    await expectApiError('PATCH', `/api/desktop/tools/sites/${ctx.site1Id}`, { port: 70000 }, 400, /端口/)
    await expectApiError('PATCH', `/api/desktop/tools/sites/${ctx.site1Id}`, { logo: 'builtin:nope' }, 400, /内置 Logo/)
    await expectApiError('POST', '/api/desktop/tools/sites', { name: '缺域名', groupId: 'ai' }, 400, /域名/)
    await expectApiError('POST', '/api/desktop/tools/sites', { name: '空域名', domain: '   ', groupId: 'ai' }, 400, /域名/)
    await expectApiError('POST', '/api/desktop/tools/sites', { name: '坏协议', domain: 'ftp://example.com', groupId: 'ai' }, 400, /http/)
    await expectApiError('POST', '/api/desktop/tools/sites', { name: '坏 IP', domain: '999.1.1.1', groupId: 'ai' }, 400, /域名/)
    await expectApiError('POST', '/api/desktop/tools/sites', { name: '坏端口', domain: 'example.com', port: 70000, groupId: 'ai' }, 400, /端口/)
    await expectApiError('POST', '/api/desktop/tools/sites', { name: '端口零', domain: 'example.com', port: 0, groupId: 'ai' }, 400, /端口/)
    await expectApiError('POST', '/api/desktop/tools/sites', { name: '缺分组', domain: 'example.com' }, 400, /分组/)
    await expectApiError('POST', '/api/desktop/tools/sites', { name: '坏分组', domain: 'example.com', groupId: 'sg-nope' }, 400, /分组不存在/)
    await expectApiError('POST', '/api/desktop/tools/sites', { name: 'x'.repeat(31), domain: 'example.com', groupId: 'ai' }, 400, /30/)
    await expectApiError('POST', '/api/desktop/tools/sites', { name: '百度', domain: 'example.com', groupId: 'ai' }, 409, /站点名称已存在/)
    await expectApiError('POST', '/api/desktop/tools/sites', { name: '本地回环', domain: 'example.com', groupId: 'ai' }, 409, /站点名称已存在/)
    await expectApiError(
      'POST',
      '/api/desktop/tools/sites',
      { name: '坏 Logo', domain: 'example.com', groupId: 'ai', logo: 'data:image/svg+xml;base64,PHN2Zz4=' },
      400,
      /Logo/,
    )
    await expectApiError(
      'POST',
      '/api/desktop/tools/sites',
      { name: '大 Logo', domain: 'example.com', groupId: 'ai', logo: `data:image/png;base64,${'A'.repeat(300001)}` },
      400,
      /300000/,
    )

    // 错误请求不应改动目录状态。
    const meta = await apiCall('GET', '/api/desktop/tools/meta')
    assert.equal(meta.sites.length, 27)
    assert.equal(meta.site_groups.length, 4)
    assert.equal(meta.sites.find((s) => s.id === 'google').name, 'Google')
    assert.equal(meta.sites.find((s) => s.id === 'baidu').name, '百度')
  })

  it('DELETE 自定义分组级联删除其内站点并返回 removedSites；自定义站点删除；自定义分组更新后重启保留', async () => {
    const tempGroup = (await apiCall('POST', '/api/desktop/tools/site-groups', { name: '临时级联组', icon: 'folder' })).groups.at(-1)
    assert.match(tempGroup.id, /^sg-[a-z0-9]+$/)
    const g1 = (await apiCall('POST', '/api/desktop/tools/sites', { name: '临时站点 1', domain: 'tmp1.example.com', groupId: tempGroup.id })).site
    const g2 = (await apiCall('POST', '/api/desktop/tools/sites', { name: '临时站点 2', domain: 'tmp2.example.com', groupId: tempGroup.id })).site
    assert.equal((await apiCall('GET', '/api/desktop/tools/meta')).sites.length, 29)
    assert.equal((await apiCall('GET', '/api/desktop/tools/meta')).site_groups.length, 5)

    const deleted = await apiCall('DELETE', `/api/desktop/tools/site-groups/${tempGroup.id}`)
    assert.equal(deleted.removedSites, 2)
    assert.equal(deleted.groups.length, 4)
    assert.equal(deleted.sites.length, 27)
    assert.ok(!deleted.groups.some((g) => g.id === tempGroup.id))
    assert.ok(!deleted.sites.some((s) => s.id === g1.id || s.id === g2.id))
    assert.ok(deleted.sites.some((s) => s.id === ctx.site1Id))
    assert.deepEqual(
      deleted.sites.slice(0, 24),
      BUILTIN_SITES,
    )

    // 删除自定义站点 3（不影响其他）。
    const removed = await apiCall('DELETE', `/api/desktop/tools/sites/${ctx.site3Id}`)
    assert.equal(removed.removedSites, 1)
    assert.equal(removed.sites.length, 26)
    assert.ok(!removed.sites.some((s) => s.id === ctx.site3Id))
    assert.ok(removed.sites.some((s) => s.id === ctx.site1Id))
    assert.ok(removed.sites.some((s) => s.id === ctx.site2Id))

    // 此时自定义：1 组（学习与办公：site1 本地回环、site2 示例 AI 已更新）。
    const saved = readSaved(catalogFile())
    assert.equal(saved.groups.length, 1)
    assert.equal(saved.sites.length, 2)
    assert.equal(fileMode(catalogFile()), 0o600)
  })

  it('重启持久化：关闭并重新启动引擎后自定义目录/站点仍生效，siteCheck 可继续检测自定义站点', async () => {
    await engine.shutdown()

    // 磁盘已保存自定义数据。
    const saved = readSaved(catalogFile())
    assert.equal(saved.groups.length, 1)
    assert.equal(saved.sites.length, 2)
    assert.equal(fileMode(catalogFile()), 0o600)

    await bootEngine()
    const meta = await apiCall('GET', '/api/desktop/tools/meta')
    assert.equal(meta.site_groups.length, 4)
    assert.deepEqual(meta.site_groups[3], {
      id: ctx.groupId,
      label: '学习与办公',
      hint: '更新后的分组说明',
      icon: 'star',
      custom: true,
    })
    assert.equal(meta.sites.length, 26)
    assert.deepEqual(meta.sites.slice(0, 24), BUILTIN_SITES)
    const s1 = meta.sites.find((s) => s.id === ctx.site1Id)
    assert.equal(s1.name, '本地回环')
    assert.equal(s1.domain, '127.0.0.1')
    assert.equal(s1.port, loopback.port)
    assert.equal(s1.category, ctx.groupId)
    assert.equal(s1.logo, 'builtin:qq')
    assert.equal(s1.custom, true)
    const s2 = meta.sites.find((s) => s.id === ctx.site2Id)
    assert.equal(s2.name, '示例 AI 已更新')
    assert.equal(s2.domain, 'new.example.com')
    assert.equal(s2.port, 8443)
    assert.equal(s2.logo, 'builtin:gemini')
    assert.equal(s2.category, ctx.groupId)

    // 重启后自定义站点仍可检测（本机回环成功；8443 的示例站点不在此处检测）。
    const check = await apiCall('POST', '/api/desktop/tools/sitecheck', {
      checkType: 'tcp',
      siteId: ctx.site1Id,
      timeout: 2,
    })
    assert.equal(check.results[0].site_id, ctx.site1Id)
    assert.equal(check.results[0].status, 'success')
  })

  it('POST /api/desktop/tools/sites/reset：清空自定义并恢复默认 24 站点/3 分组；响应 removedSites；幂等', async () => {
    const res = await apiCall('POST', '/api/desktop/tools/sites/reset')
    assert.equal(res.removedSites, 2)
    assert.equal(res.groups.length, 3)
    assert.equal(res.sites.length, 24)
    assert.deepEqual(res.groups, BUILTIN_GROUPS)
    assert.deepEqual(res.sites, BUILTIN_SITES)
    assert.ok(!('site' in res))
    const saved = readSaved(catalogFile())
    assert.deepEqual(saved.groups, [])
    assert.deepEqual(saved.sites, [])
    assert.equal(fileMode(catalogFile()), 0o600)

    const meta = await apiCall('GET', '/api/desktop/tools/meta')
    assert.equal(meta.sites.length, 24)
    assert.equal(meta.site_groups.length, 3)
    // 旧自定义站点不再可检测。
    await expectApiError('POST', '/api/desktop/tools/sitecheck', { checkType: 'tcp', siteId: ctx.site1Id }, 400, /站点不存在/)

    const again = await apiCall('POST', '/api/desktop/tools/sites/reset')
    assert.equal(again.removedSites, 0)
    assert.deepEqual(again.sites, BUILTIN_SITES)
    assert.deepEqual(again.groups, BUILTIN_GROUPS)
  })

  it('损坏的 tool-sites.json：引擎启动不崩溃、meta 回退默认、写入后自愈；再次 reset 幂等', async () => {
    await engine.shutdown()
    fs.writeFileSync(catalogFile(), '{ broken json !!!', { mode: 0o600 })
    await bootEngine()
    const meta = await apiCall('GET', '/api/desktop/tools/meta')
    assert.equal(meta.sites.length, 24)
    assert.equal(meta.site_groups.length, 3)
    assert.deepEqual(meta.sites, BUILTIN_SITES)

    // 损坏后创建 → 覆盖为合法目录文件。
    const created = await apiCall('POST', '/api/desktop/tools/site-groups', { name: '损坏后恢复组', icon: 'shield-check' })
    assert.equal(created.groups.length, 4)
    assert.equal(created.groups.at(-1).label, '损坏后恢复组')
    const saved = readSaved(catalogFile())
    assert.equal(saved.version, 1)
    assert.equal(saved.groups.length, 1)
    assert.equal(fileMode(catalogFile()), 0o600)

    const reset = await apiCall('POST', '/api/desktop/tools/sites/reset')
    assert.equal(reset.removedSites, 0)
    assert.equal(reset.groups.length, 3)
    assert.equal(reset.sites.length, 24)
    const savedAfterReset = readSaved(catalogFile())
    assert.deepEqual(savedAfterReset.groups, [])
    assert.deepEqual(savedAfterReset.sites, [])
  })
})

// ===========================================================================
// 4. public/site-logos 官方 Logo 资源
// ===========================================================================

test('public/site-logos：24 个内置站点均有 128×128 PNG 官方 logo、README 与联系表，总大小 < 800KB', () => {
  const logoDir = path.join(ROOT, 'public', 'site-logos')
  const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  let total = 0
  for (const site of BUILTIN_SITES) {
    const file = path.join(logoDir, `${site.id}.png`)
    assert.ok(fs.existsSync(file), `缺少 logo 文件：${site.id}.png`)
    const buf = fs.readFileSync(file)
    assert.ok(buf.subarray(0, 8).equals(pngSignature), `${site.id}.png 应为 PNG`)
    // PNG IHDR：宽高（大端）位于字节 16..24。
    assert.equal(buf.readUInt32BE(16), 128, `${site.id}.png 宽应为 128`)
    assert.equal(buf.readUInt32BE(20), 128, `${site.id}.png 高应为 128`)
    assert.ok(buf.length > 1000 && buf.length < 60_000, `${site.id}.png 大小异常：${buf.length}`)
    total += buf.length
  }
  assert.ok(total < 800 * 1024, `24 个 logo 总大小应 < 800KB，实际 ${total}`)
  assert.equal(fs.existsSync(path.join(logoDir, 'README.md')), true, '缺少 public/site-logos/README.md')
  assert.equal(fs.existsSync(path.join(logoDir, 'contact-sheet.png')), true, '缺少联系表 contact-sheet.png')
  const dirTotal = fs
    .readdirSync(logoDir)
    .reduce((sum, name) => sum + fs.statSync(path.join(logoDir, name)).size, 0)
  assert.ok(dirTotal < 800 * 1024, `public/site-logos 目录总大小应 < 800KB（含联系表/README），实际 ${dirTotal}`)
  const readme = fs.readFileSync(path.join(logoDir, 'README.md'), 'utf8')
  for (const site of BUILTIN_SITES) {
    assert.ok(readme.includes(`\`${site.id}\``), `README 应列出 ${site.id} 的来源`)
  }
  assert.match(readme, /商标|trademark/i)
  assert.match(readme, /2026-12-22/)
  // 目录中只应包含 24 个站点 logo + 联系表 + README。
  const extraPngs = fs
    .readdirSync(logoDir)
    .filter((name) => name.endsWith('.png') && name !== 'contact-sheet.png')
    .filter((name) => !BUILTIN_SITES.some((site) => `${site.id}.png` === name))
  assert.deepEqual(extraPngs, [], '不应存在多余/错配的 logo 文件')
})

test('renderer uses bundled official files for all built-ins and retains custom logo choices', () => {
  const { transformSync } = require('esbuild')
  const source = fs.readFileSync(path.join(ROOT, 'src/components/networktools/siteLogos.ts'), 'utf8')
  const { code } = transformSync(source, { loader: 'ts', format: 'cjs' })
  const mod = { exports: {} }
  require('node:vm').runInNewContext(code, { module: mod, require: () => ({}) })
  const { BUILTIN_LOGOS, resolveSiteLogo } = mod.exports
  assert.deepEqual(Array.from(BUILTIN_LOGOS, item => item.key), BUILTIN_SITES.map(site => site.id))
  for (const site of BUILTIN_SITES) {
    const expected = './site-logos/' + site.id + '.png'
    for (const entry of [site, { id: site.id }, { id: site.id, logo: '' }]) {
      assert.equal(resolveSiteLogo(entry), expected)
      assert.equal(new URL(resolveSiteLogo(entry), 'file:///P-BOX/resources/app.asar/dist/index.html').pathname,
        '/P-BOX/resources/app.asar/dist/site-logos/' + site.id + '.png')
    }
  }
  const custom = { id: 'custom-1', custom: true }
  assert.equal(resolveSiteLogo({ ...custom, logo: TINY_PNG_DATA_URL }), TINY_PNG_DATA_URL)
  assert.equal(resolveSiteLogo({ ...custom, logo: 'builtin:claude' }), './site-logos/claude.png')
  assert.equal(resolveSiteLogo({ ...custom, logo: '' }), null)
  assert.equal(resolveSiteLogo({ ...custom, logo: 'https://example.invalid/logo' }), null)
})
