'use strict'

/**
 * RulesetService 单测（node:test）：全部走本机回环 HTTP，不访问外网、不依赖真实 sing-box。
 * 运行：node --test electron/rulesets.test.cjs
 *
 * 说明：默认 URL 模板真实域名（jsDelivr / gh-proxy / raw GitHub）通过注入 fetchImpl 校验；
 * 其他用例通过构造选项 `sourceTemplates` 把三类镜像指向本地 mock server，以验证顺序与回退。
 * `coreBin` 校验用临时伪造的 Node 脚本代替真实 core。
 */

const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { RulesetService, RulesetError } = require('./rulesets.cjs')

const DAY = 24 * 60 * 60 * 1000
const T0 = new Date('2026-01-01T00:00:00.000Z')
const T0_ISO = T0.toISOString()
const LOCAL_NOTE = '本地内置规则，不参与在线更新'
const LOCAL_FILE_NOTE = '本地规则，不参与在线更新'

// ───────────────────────────── helpers ─────────────────────────────

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** 足够大的合法 SRS 假文件（仅 magic 校验用；单测不调用真实 core）。 */
function srs(tag, pad = 96) {
  return Buffer.concat([
    Buffer.from('SRS\x01', 'latin1'),
    Buffer.from(`tag=${tag};pad=${'x'.repeat(pad)}`, 'utf8'),
  ])
}

/** 43B 小文件：实测上游 geosite-groq.srs 就是这个量级；用来验证下限 16B 不误杀真实小文件。 */
function groqSrs() {
  const buf = Buffer.alloc(43)
  Buffer.from('SRS\x01', 'latin1').copy(buf, 0)
  buf.fill(0x67, 4)
  return buf
}

async function waitUntil(predicate, timeoutMs = 5000, intervalMs = 10) {
  const started = Date.now()
  for (;;) {
    if (await predicate()) return
    if (Date.now() - started > timeoutMs) throw new Error('waitUntil 超时')
    await sleep(intervalMs)
  }
}

async function expectRulesetError(promise, status, messagePart) {
  await assert.rejects(promise, (err) => {
    assert.ok(err instanceof RulesetError, `应抛出 RulesetError，实际为 ${err && (err.name || err)}`)
    assert.equal(err.status, status)
    if (messagePart instanceof RegExp) assert.match(err.message, messagePart)
    else if (messagePart !== undefined) assert.equal(err.message, messagePart)
    return true
  })
}

function readState(fixture) {
  return JSON.parse(fs.readFileSync(fixture.stateFile, 'utf8'))
}

function tmpLeftovers(dir) {
  try {
    return fs.readdirSync(dir).filter((name) => name.startsWith('.tmp-') || name.startsWith('.rulesets-'))
  } catch {
    return []
  }
}

function makeFixture(t, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pbox-rulesets-test-'))
  const bundledDir = path.join(root, 'bundled')
  const runtimeDir = path.join(root, 'runtime')
  const stateFile = path.join(root, 'state', 'rulesets.json')
  fs.mkdirSync(bundledDir, { recursive: true })
  for (const [tag, buf] of Object.entries(options.bundled || {})) {
    fs.writeFileSync(path.join(bundledDir, `${tag}.srs`), buf)
  }
  if (options.runtime) {
    fs.mkdirSync(runtimeDir, { recursive: true })
    for (const [tag, buf] of Object.entries(options.runtime)) {
      fs.writeFileSync(path.join(runtimeDir, `${tag}.srs`), buf)
    }
  }
  if (options.state !== undefined) {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true })
    fs.writeFileSync(stateFile, typeof options.state === 'string' ? options.state : JSON.stringify(options.state))
  }
  const fixture = { root, bundledDir, runtimeDir, stateFile, services: [] }
  // 先于 server.close / 后续 after 钩子执行：dispose 掉本 fixture 的 service，再删临时目录。
  t.after(async () => {
    for (const svc of fixture.services) {
      try {
        svc.dispose()
      } catch {
        /* ignore */
      }
    }
    await sleep(0)
    fs.rmSync(root, { recursive: true, force: true })
  })
  return fixture
}

function openService(fixture, options = {}) {
  const svc = new RulesetService({
    bundledDir: fixture.bundledDir,
    runtimeDir: fixture.runtimeDir,
    stateFile: fixture.stateFile,
    ...options,
  })
  fixture.services.push(svc)
  return svc
}

function localTemplates(base) {
  return {
    jsdelivr: `${base}/jsdelivr/{tag}.srs`,
    ghproxy: `${base}/ghproxy/{tag}.srs`,
    github: `${base}/github/{tag}.srs`,
  }
}

function sendBody(res, status, body, headers = {}) {
  if (!res || res.destroyed || res.writableEnded) return
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body))
  res.writeHead(status, { 'Content-Type': 'application/octet-stream', 'Content-Length': buf.length, ...headers })
  res.end(buf)
}

function mockServer(t, handler) {
  const requests = []
  let active = 0
  let maxActive = 0
  const server = http.createServer((req, res) => {
    let pathname = req.url || '/'
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname)
    } catch {
      /* ignore */
    }
    requests.push({ path: pathname, at: Date.now() })
    active += 1
    if (active > maxActive) maxActive = active
    let settled = false
    const settle = () => {
      if (!settled) {
        settled = true
        active -= 1
      }
    }
    res.once('finish', settle)
    res.once('close', settle)
    req.on('error', () => {})
    res.on('error', () => {})
    Promise.resolve()
      .then(() => handler(req, res, pathname))
      .catch(() => {
        try {
          res.destroy()
        } catch {
          /* ignore */
        }
      })
  })
  const ready = new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  t.after(async () => {
    try {
      server.closeAllConnections?.()
    } catch {
      /* ignore */
    }
    await new Promise((resolve) => server.close(() => resolve()))
  })
  return ready.then(() => ({
    base: `http://127.0.0.1:${server.address().port}`,
    requests,
    server,
    get maxActive() {
      return maxActive
    },
    get active() {
      return active
    },
  }))
}

// ───────────────────────────── init / catalog ─────────────────────────────

test('init：复制缺失内置规则、不覆盖已更新文件；files 排序/字段/不可更新标记完整', async (t) => {
  const bundled = {
    'geosite-alpha': srs('geosite-alpha'),
    'geosite-beta': srs('geosite-beta'),
    'geosite-bt': srs('geosite-bt'),
    'geoip-cn': srs('geoip-cn'),
    'geoip-private': srs('geoip-private'),
  }
  const updatedBeta = Buffer.concat([Buffer.from('SRS\x01', 'latin1'), Buffer.from(`updated-beta:${'y'.repeat(120)}`)])
  const fixture = makeFixture(t, {
    bundled,
    runtime: {
      'geosite-beta': updatedBeta,
      'geosite-runtime-only': srs('geosite-runtime-only'),
      'my-local': srs('my-local'),
    },
  })
  const svc = openService(fixture, { now: () => T0 })
  const status = await svc.init()

  // runtime：缺失的内置文件已复制；已存在的 geosite-beta 不被覆盖；runtime 独有文件保留。
  assert.deepEqual(fs.readdirSync(fixture.runtimeDir).sort(), [
    'geoip-cn.srs',
    'geoip-private.srs',
    'geosite-alpha.srs',
    'geosite-beta.srs',
    'geosite-bt.srs',
    'geosite-runtime-only.srs',
    'my-local.srs',
  ])
  assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-beta.srs')).equals(updatedBeta))
  assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-alpha.srs')).equals(bundled['geosite-alpha']))

  // files：geosite → geoip → local，组内 tag 字典序。
  assert.deepEqual(
    status.files.map((f) => f.tag),
    ['geosite-alpha', 'geosite-beta', 'geosite-bt', 'geosite-runtime-only', 'geoip-cn', 'geoip-private', 'my-local'],
  )
  assert.equal(status.total, 7)
  assert.equal(status.updatable, 4)

  const byTag = Object.fromEntries(status.files.map((f) => [f.tag, f]))
  for (const f of status.files) {
    assert.equal(f.file, `${f.tag}.srs`)
    assert.ok(typeof f.size === 'number' && f.size > 0)
    assert.ok(typeof f.updatedAt === 'string' && Number.isFinite(Date.parse(f.updatedAt)))
    assert.ok(f.source === 'bundled' || f.source === 'downloaded')
    assert.equal(f.updatable, f.category !== 'local' && !['geoip-private', 'geosite-bt'].includes(f.tag))
  }
  assert.equal(byTag['geosite-alpha'].category, 'geosite')
  assert.equal(byTag['geosite-alpha'].updatable, true)
  assert.equal(byTag['geosite-alpha'].source, 'bundled')
  assert.equal(byTag['geosite-alpha'].size, bundled['geosite-alpha'].length)
  assert.equal(byTag['geosite-alpha'].bundledSize, bundled['geosite-alpha'].length)
  assert.equal(byTag['geosite-alpha'].note, undefined)
  assert.equal(
    byTag['geosite-alpha'].updatedAt,
    new Date(fs.statSync(path.join(fixture.runtimeDir, 'geosite-alpha.srs')).mtimeMs).toISOString(),
  )

  assert.equal(byTag['geosite-beta'].source, 'downloaded')
  assert.equal(byTag['geosite-beta'].size, updatedBeta.length)
  assert.equal(byTag['geosite-beta'].bundledSize, bundled['geosite-beta'].length)

  assert.equal(byTag['geosite-bt'].updatable, false)
  assert.equal(byTag['geosite-bt'].note, LOCAL_NOTE)
  assert.equal(byTag['geosite-bt'].source, 'bundled')
  assert.equal(byTag['geoip-private'].category, 'geoip')
  assert.equal(byTag['geoip-private'].updatable, false)
  assert.equal(byTag['geoip-private'].note, LOCAL_NOTE)

  // 仅 runtime 存在、bundled 缺失的 geosite 也算可更新并列入 files。
  assert.equal(byTag['geosite-runtime-only'].category, 'geosite')
  assert.equal(byTag['geosite-runtime-only'].updatable, true)
  assert.equal(byTag['geosite-runtime-only'].source, 'downloaded')
  assert.equal('bundledSize' in byTag['geosite-runtime-only'], false)

  assert.equal(byTag['my-local'].category, 'local')
  assert.equal(byTag['my-local'].updatable, false)
  assert.equal(byTag['my-local'].source, 'downloaded')
  assert.equal(byTag['my-local'].note, LOCAL_FILE_NOTE)
  assert.equal('bundledSize' in byTag['my-local'], false)

  // 默认设置 / 锚点 / 周期。
  assert.deepEqual(status.settings, { autoUpdateDays: 1, source: 'auto', geositeBaseUrl: '', geoipBaseUrl: '' })
  assert.equal(status.updating, false)
  assert.equal(status.job, null)
  assert.equal(status.lastUpdate, null)
  assert.equal(status.lastResult, null)
  assert.equal(status.scheduleAnchor, T0_ISO)
  assert.equal(status.nextUpdateAt, new Date(T0.getTime() + DAY).toISOString())

  // state 原子写 0600；anchor 已持久化。
  const state = readState(fixture)
  assert.equal(state.scheduleAnchor, T0_ISO)
  if (process.platform !== 'win32') assert.equal(fs.statSync(fixture.stateFile).mode & 0o777, 0o600) // Windows chmod 语义不同
  assert.deepEqual(tmpLeftovers(path.dirname(fixture.stateFile)), [])

  // 重复 init 幂等：不覆盖 runtime、状态不变。
  const again = await svc.init()
  assert.equal(again.total, 7)
  assert.equal(again.scheduleAnchor, T0_ISO)
  assert.deepEqual(again.settings, status.settings)
  assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-beta.srs')).equals(updatedBeta))
  assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-alpha.srs')).equals(bundled['geosite-alpha']))
})

test('init：state 缺失/损坏/字段非法时容错回退默认设置并重建', async (t) => {
  // 缺失 state + 不存在的 state 目录：init 后写入默认 anchor。
  const missing = makeFixture(t, { bundled: { 'geosite-alpha': srs('geosite-alpha') } })
  const svcMissing = openService(missing, { now: () => T0 })
  const s1 = await svcMissing.init()
  assert.deepEqual(s1.settings, { autoUpdateDays: 1, source: 'auto', geositeBaseUrl: '', geoipBaseUrl: '' })
  assert.equal(s1.scheduleAnchor, T0_ISO)
  assert.equal(readState(missing).scheduleAnchor, T0_ISO)

  // 完全损坏的 JSON：不崩、回退默认。
  const broken = makeFixture(t, {
    bundled: { 'geosite-alpha': srs('geosite-alpha') },
    state: '{ this is not json !!!',
  })
  const logs = []
  const svcBroken = openService(broken, { now: () => T0, log: (msg) => logs.push(msg) })
  const s2 = await svcBroken.init()
  assert.deepEqual(s2.settings, { autoUpdateDays: 1, source: 'auto', geositeBaseUrl: '', geoipBaseUrl: '' })
  assert.equal(s2.lastUpdate, null)
  assert.equal(s2.lastResult, null)
  assert.equal(s2.scheduleAnchor, T0_ISO)
  assert.ok(logs.some((msg) => msg.includes('状态文件')))
  assert.equal(readState(broken).scheduleAnchor, T0_ISO) // 已重建为合法 JSON

  // 字段类型非法：settings / lastUpdate / lastResult / updatedTags / anchor 全部被规范化。
  const malformed = makeFixture(t, {
    bundled: { 'geosite-alpha': srs('geosite-alpha') },
    state: {
      settings: { autoUpdateDays: 9, source: 'bogus', geositeBaseUrl: 'ftp://bad', geoipBaseUrl: 123 },
      lastUpdate: 'not-a-date',
      lastResult: { kind: 'all', at: 'nope', failed: 'x' },
      scheduleAnchor: 'not-a-date',
      updatedTags: { 'geosite-alpha': 'bad-date', '../evil': T0_ISO },
      updatedAt: ['x'],
    },
  })
  const svcBad = openService(malformed, { now: () => T0 })
  const s3 = await svcBad.init()
  assert.deepEqual(s3.settings, { autoUpdateDays: 1, source: 'auto', geositeBaseUrl: '', geoipBaseUrl: '' })
  assert.equal(s3.lastUpdate, null)
  assert.equal(s3.lastResult, null)
  assert.equal(s3.scheduleAnchor, T0_ISO)
  assert.equal(s3.files.find((f) => f.tag === 'geosite-alpha').source, 'bundled')
  const rebuilt = readState(malformed)
  assert.deepEqual(rebuilt.updatedTags, {})
  assert.equal(rebuilt.lastUpdate, null)
})

// ───────────────────────────── settings ─────────────────────────────

test('saveSettings：非法周期/来源/地址/custom 缺 base 均 400，且不改内存与磁盘', async (t) => {
  const fixture = makeFixture(t, { bundled: { 'geosite-alpha': srs('geosite-alpha') } })
  const svc = openService(fixture, { now: () => T0 })
  await svc.init()
  const before = svc.getStatus()
  const beforeRaw = fs.readFileSync(fixture.stateFile, 'utf8')

  for (const value of [4, 8, -1, 2.5, 6, '3', null, true]) {
    await expectRulesetError(svc.saveSettings({ autoUpdateDays: value }), 400, '自动更新周期无效')
  }
  for (const value of ['cdn', 'raw', '', null, 1]) {
    await expectRulesetError(svc.saveSettings({ source: value }), 400, '更新源无效')
  }
  for (const key of ['geositeBaseUrl', 'geoipBaseUrl']) {
    for (const value of ['ftp://example.com/rule-set', 'javascript:alert(1)', 'not-a-url', 'https://exa mple.com/r', 123, {}, []]) {
      await expectRulesetError(svc.saveSettings({ [key]: value }), 400, /规则集地址无效/)
    }
    const tooLong = `https://example.com/${'a'.repeat(500)}`
    await expectRulesetError(svc.saveSettings({ [key]: tooLong }), 400, /规则集地址过长/)
  }
  await expectRulesetError(svc.saveSettings({ source: 'custom' }), 400, '自定义更新源至少需要填写一个规则集地址')
  await expectRulesetError(
    svc.saveSettings({ source: 'custom', geositeBaseUrl: '', geoipBaseUrl: '' }),
    400,
    '自定义更新源至少需要填写一个规则集地址',
  )
  for (const bad of [null, [], 'x', 1]) {
    await expectRulesetError(svc.saveSettings(bad), 400, '规则集设置参数无效')
  }

  // 所有失败都不能改动内存状态或 state 文件。
  assert.deepEqual(svc.getStatus().settings, before.settings)
  assert.equal(svc.getStatus().updating, false)
  assert.equal(fs.readFileSync(fixture.stateFile, 'utf8'), beforeRaw)

  // 边界：恰好 500 字符的 http(s) URL 允许；空串允许（清空）；custom 至少一个 base 即可保存。
  const maxLenBase = `https://example.com/${'a'.repeat(500 - 'https://example.com/'.length)}`
  assert.equal(maxLenBase.length, 500)
  let status = await svc.saveSettings({ geositeBaseUrl: maxLenBase })
  assert.equal(status.settings.geositeBaseUrl, maxLenBase)
  status = await svc.saveSettings({ geositeBaseUrl: '   ', source: 'custom', geoipBaseUrl: 'https://example.com/geoip/' })
  assert.equal(status.settings.geositeBaseUrl, '')
  assert.equal(status.settings.source, 'custom')
  assert.equal(status.settings.geoipBaseUrl, 'https://example.com/geoip/')
  assert.equal(readState(fixture).settings.source, 'custom')
})

test('settings 持久化 0600，保留 lastUpdate/lastResult/updatedTags；关闭自动更新时 nextUpdateAt 为 null', async (t) => {
  const bundledAlpha = srs('geosite-alpha')
  const lastUpdate = T0_ISO
  const state = {
    version: 1,
    settings: { autoUpdateDays: 1, source: 'github', geositeBaseUrl: '', geoipBaseUrl: '' },
    lastUpdate,
    lastResult: {
      kind: 'all',
      at: lastUpdate,
      success: 0,
      total: 1,
      failed: [{ tag: 'geosite-alpha', error: '下载超时' }],
    },
    scheduleAnchor: '2025-12-30T00:00:00.000Z',
    updatedTags: { 'geosite-alpha': lastUpdate },
    updatedAt: { 'geosite-alpha': lastUpdate },
  }
  const fixture = makeFixture(t, {
    bundled: { 'geosite-alpha': bundledAlpha, 'geosite-beta': srs('geosite-beta') },
    runtime: { 'geosite-alpha': Buffer.from(bundledAlpha) }, // 与 bundled 同大小；靠 updatedTags 判定 downloaded
    state,
  })
  const svc = openService(fixture, { now: () => T0 })
  const s0 = await svc.init()
  assert.deepEqual(s0.settings, { autoUpdateDays: 1, source: 'github', geositeBaseUrl: '', geoipBaseUrl: '' })
  assert.equal(s0.lastUpdate, lastUpdate)
  assert.equal(s0.lastResult.success, 0)
  assert.equal(s0.lastResult.failed[0].error, '下载超时')
  assert.equal(s0.scheduleAnchor, '2025-12-30T00:00:00.000Z')
  assert.equal(s0.nextUpdateAt, new Date(T0.getTime() + DAY).toISOString())
  assert.equal(s0.files.find((f) => f.tag === 'geosite-alpha').source, 'downloaded')
  assert.equal(s0.files.find((f) => f.tag === 'geosite-beta').source, 'bundled')

  // 关闭自动更新：nextUpdateAt=null；不丢 lastUpdate/lastResult/updatedTags。
  let s1 = await svc.saveSettings({ autoUpdateDays: 0, source: 'jsdelivr' })
  assert.deepEqual(s1.settings, { autoUpdateDays: 0, source: 'jsdelivr', geositeBaseUrl: '', geoipBaseUrl: '' })
  assert.equal(s1.nextUpdateAt, null)
  assert.equal(s1.lastUpdate, lastUpdate)
  assert.equal(s1.lastResult.success, 0)
  assert.equal(s1.lastResult.total, 1)
  assert.equal(s1.lastResult.failed[0].tag, 'geosite-alpha')
  assert.equal(s1.scheduleAnchor, '2025-12-30T00:00:00.000Z')
  assert.equal(s1.files.find((f) => f.tag === 'geosite-alpha').source, 'downloaded')

  let saved = readState(fixture)
  assert.equal(saved.settings.autoUpdateDays, 0)
  assert.equal(saved.settings.source, 'jsdelivr')
  assert.equal(saved.lastUpdate, lastUpdate)
  assert.deepEqual(saved.lastResult.failed, [{ tag: 'geosite-alpha', error: '下载超时' }])
  assert.equal(saved.updatedTags['geosite-alpha'], lastUpdate)
  assert.equal(saved.updatedAt['geosite-alpha'], lastUpdate)
  assert.equal(saved.scheduleAnchor, '2025-12-30T00:00:00.000Z')
  if (process.platform !== 'win32') assert.equal(fs.statSync(fixture.stateFile).mode & 0o777, 0o600) // Windows chmod 语义不同
  assert.deepEqual(fs.readdirSync(path.dirname(fixture.stateFile)), ['rulesets.json'])

  // 已有 lastUpdate：改周期继续从 lastUpdate 推算，anchor 不变；URL 做 trim。
  const s2 = await svc.saveSettings({ autoUpdateDays: 2, geositeBaseUrl: '  https://example.com/rule-set/  ' })
  assert.equal(s2.settings.autoUpdateDays, 2)
  assert.equal(s2.settings.geositeBaseUrl, 'https://example.com/rule-set/')
  assert.equal(s2.settings.source, 'jsdelivr')
  assert.equal(s2.lastUpdate, lastUpdate)
  assert.equal(s2.scheduleAnchor, '2025-12-30T00:00:00.000Z')
  assert.equal(s2.nextUpdateAt, new Date(T0.getTime() + 2 * DAY).toISOString())
  saved = readState(fixture)
  assert.equal(saved.settings.autoUpdateDays, 2)
  assert.equal(saved.lastUpdate, lastUpdate)
})

test('scheduleAnchor/nextUpdateAt：无 lastUpdate 时改周期或从 0 打开重设锚点；有 lastUpdate 时按其推算', async (t) => {
  // A. 无 lastUpdate。
  const fixtureA = makeFixture(t, { bundled: { 'geosite-alpha': srs('geosite-alpha') } })
  let clock = new Date(T0)
  const svcA = openService(fixtureA, { now: () => clock })
  let st = await svcA.init()
  assert.equal(st.scheduleAnchor, T0_ISO)
  assert.equal(st.nextUpdateAt, new Date(T0.getTime() + DAY).toISOString())

  clock = new Date(T0.getTime() + 5 * 3600 * 1000)
  st = await svcA.saveSettings({ autoUpdateDays: 3 })
  assert.equal(st.scheduleAnchor, clock.toISOString())
  assert.equal(st.nextUpdateAt, new Date(clock.getTime() + 3 * DAY).toISOString())

  clock = new Date(T0.getTime() + 9 * 3600 * 1000)
  st = await svcA.saveSettings({ autoUpdateDays: 0 })
  assert.equal(st.nextUpdateAt, null)
  assert.equal(st.scheduleAnchor, clock.toISOString())

  st = await svcA.saveSettings({ autoUpdateDays: 3 }) // 0 → 3，无 lastUpdate：从现在起算
  assert.equal(st.scheduleAnchor, clock.toISOString())
  assert.equal(st.nextUpdateAt, new Date(clock.getTime() + 3 * DAY).toISOString())

  clock = new Date(T0.getTime() + 10 * 3600 * 1000)
  st = await svcA.saveSettings({ autoUpdateDays: 3 }) // 周期没变：锚点不动
  assert.equal(st.scheduleAnchor, new Date(T0.getTime() + 9 * 3600 * 1000).toISOString())

  // B. 有 lastUpdate：anchor 保留，next 始终 = lastUpdate + days。
  const L = new Date(T0.getTime() - 10 * 3600 * 1000)
  const A = new Date(T0.getTime() - 3 * DAY)
  const fixtureB = makeFixture(t, {
    bundled: { 'geosite-alpha': srs('geosite-alpha') },
    state: {
      settings: { autoUpdateDays: 3, source: 'auto', geositeBaseUrl: '', geoipBaseUrl: '' },
      lastUpdate: L.toISOString(),
      scheduleAnchor: A.toISOString(),
    },
  })
  clock = new Date(T0)
  const svcB = openService(fixtureB, { now: () => clock })
  st = await svcB.init()
  assert.equal(st.scheduleAnchor, A.toISOString())
  assert.equal(st.lastUpdate, L.toISOString())
  assert.equal(st.nextUpdateAt, new Date(L.getTime() + 3 * DAY).toISOString())

  clock = new Date(T0.getTime() + 3600 * 1000)
  st = await svcB.saveSettings({ autoUpdateDays: 7 })
  assert.equal(st.scheduleAnchor, A.toISOString())
  assert.equal(st.lastUpdate, L.toISOString())
  assert.equal(st.nextUpdateAt, new Date(L.getTime() + 7 * DAY).toISOString())

  st = await svcB.saveSettings({ autoUpdateDays: 1 })
  assert.equal(st.scheduleAnchor, A.toISOString())
  assert.equal(st.nextUpdateAt, new Date(L.getTime() + DAY).toISOString())
  assert.equal(readState(fixtureB).scheduleAnchor, A.toISOString())
  assert.equal(readState(fixtureB).settings.autoUpdateDays, 1)
})

// ───────────────────────────── scheduling ─────────────────────────────

test('checkAutoUpdate：未到期不启动、到期启动、关闭/更新中返回 reason；nextUpdateAt 计算正确', async (t) => {
  const fixture = makeFixture(t, { bundled: { 'geosite-alpha': srs('geosite-alpha'), 'geosite-beta': srs('geosite-beta') } })
  const server = await mockServer(t, async (req, res, p) => {
    const m = /^\/jsdelivr\/([^/]+)\.srs$/.exec(p)
    if (!m) return sendBody(res, 404, 'missing')
    await sleep(30)
    sendBody(res, 200, srs(m[1]))
  })
  let clock = new Date(T0)
  let onUpdatedCalls = 0
  const svc = openService(fixture, {
    now: () => clock,
    checkIntervalMs: 10 * 60 * 1000, // 本测试只看显式调用，定时器不参与
    sourceTemplates: localTemplates(server.base),
    onUpdated: async () => {
      onUpdatedCalls += 1
    },
  })
  const initial = await svc.init()
  const next1 = new Date(T0.getTime() + DAY).toISOString()
  assert.equal(initial.nextUpdateAt, next1)

  // 未到期。
  let r = await svc.checkAutoUpdate()
  assert.equal(r.started, false)
  assert.equal(r.nextUpdateAt, next1)
  assert.equal(server.requests.length, 0)
  assert.equal(svc.getStatus().updating, false)

  // 关闭自动更新：即使时间已到也不启动。
  await svc.saveSettings({ autoUpdateDays: 0 })
  clock = new Date(T0.getTime() + 2 * DAY)
  r = await svc.checkAutoUpdate()
  assert.equal(r.started, false)
  assert.equal(r.reason, 'disabled')
  assert.equal(r.nextUpdateAt, null)
  assert.equal(server.requests.length, 0)

  // 重新打开（无 lastUpdate）：锚点=当前时间，未到期。
  await svc.saveSettings({ autoUpdateDays: 1 })
  assert.equal(svc.getStatus().scheduleAnchor, clock.toISOString())
  assert.equal(svc.getStatus().nextUpdateAt, new Date(clock.getTime() + DAY).toISOString())
  r = await svc.checkAutoUpdate()
  assert.equal(r.started, false)

  // 到期：启动 updateAll（不等待完整更新），更新中再次检查返回 updating。
  clock = new Date(T0.getTime() + 3 * DAY)
  r = await svc.checkAutoUpdate()
  assert.equal(r.started, true)
  assert.equal(svc.getStatus().updating, true)
  const r2 = await svc.checkAutoUpdate()
  assert.equal(r2.started, false)
  assert.equal(r2.reason, 'updating')

  await svc._waitForIdle()
  let st = svc.getStatus()
  assert.equal(st.updating, false)
  assert.equal(st.lastUpdate, clock.toISOString())
  assert.equal(st.lastResult.kind, 'all')
  assert.equal(st.lastResult.success, 2)
  assert.equal(onUpdatedCalls, 1)
  assert.equal(st.nextUpdateAt, new Date(clock.getTime() + DAY).toISOString())

  // 刚更新完未到期。
  r = await svc.checkAutoUpdate()
  assert.equal(r.started, false)
  assert.equal(r.nextUpdateAt, new Date(clock.getTime() + DAY).toISOString())
  assert.equal(onUpdatedCalls, 1)

  // 再过一个周期 → 再次到期。
  clock = new Date(clock.getTime() + DAY)
  r = await svc.checkAutoUpdate()
  assert.equal(r.started, true)
  await svc._waitForIdle()
  assert.equal(onUpdatedCalls, 2)
  assert.equal(svc.getStatus().lastUpdate, clock.toISOString())
})

test('定时器：每 checkIntervalMs 检查，到期自动更新；unref；dispose 后不再触发', async (t) => {
  const fixture = makeFixture(t, { bundled: { 'geosite-alpha': srs('geosite-alpha'), 'geosite-beta': srs('geosite-beta') } })
  const server = await mockServer(t, async (req, res, p) => {
    const m = /^\/jsdelivr\/([^/]+)\.srs$/.exec(p)
    if (!m) return sendBody(res, 404, 'missing')
    await sleep(10)
    sendBody(res, 200, srs(m[1]))
  })
  let clock = new Date(T0)
  const onUpdatedCalls = []
  const svc = openService(fixture, {
    now: () => clock,
    checkIntervalMs: 30,
    sourceTemplates: localTemplates(server.base),
    onUpdated: async (info) => {
      onUpdatedCalls.push(info)
    },
  })
  await svc.init()
  assert.equal(svc._timer && svc._timer.hasRef(), false, '定时器必须 unref，不能阻止进程退出')

  // 未到期：多个 tick 也不应触发。
  await sleep(100)
  assert.equal(server.requests.length, 0)
  assert.equal(onUpdatedCalls.length, 0)
  assert.equal(svc.getStatus().updating, false)

  // 时钟推进到到期 → 定时器自然触发。
  clock = new Date(T0.getTime() + DAY)
  await waitUntil(() => onUpdatedCalls.length >= 1, 3000)
  let st = svc.getStatus()
  assert.equal(st.updating, false)
  assert.equal(st.lastUpdate, clock.toISOString())
  assert.equal(st.lastResult.success, 2)
  assert.equal(st.job.kind, 'all')
  assert.equal(server.requests.length, 2)

  // 再过一个周期 → 第二次触发。
  clock = new Date(T0.getTime() + 2 * DAY)
  await waitUntil(() => onUpdatedCalls.length >= 2, 3000)
  assert.equal(server.requests.length, 4)
  assert.equal(svc.getStatus().lastUpdate, clock.toISOString())

  // dispose 后：清 timer，不再检查/更新/回调。
  svc.dispose()
  assert.equal(svc._timer, null)
  clock = new Date(T0.getTime() + 10 * DAY)
  await sleep(150)
  assert.equal(onUpdatedCalls.length, 2)
  assert.equal(server.requests.length, 4)
  assert.equal(svc.getStatus().updating, false)
})

test('dispose 中断：下载中关闭不回调 onUpdated、不写状态；关闭后方法 503', async (t) => {
  const fixture = makeFixture(t, { bundled: { 'geosite-alpha': srs('geosite-alpha'), 'geosite-beta': srs('geosite-beta') } })
  const server = await mockServer(t, async (req, res, p) => {
    const m = /^\/jsdelivr\/([^/]+)\.srs$/.exec(p)
    if (!m) return sendBody(res, 404, 'missing')
    await sleep(80)
    sendBody(res, 200, srs(m[1]))
  })
  const onUpdatedCalls = []
  const svc = openService(fixture, {
    now: () => T0,
    sourceTemplates: localTemplates(server.base),
    onUpdated: async (info) => {
      onUpdatedCalls.push(info)
    },
  })
  await svc.init()
  const started = await svc.updateAll()
  assert.equal(started.updating, true)
  svc.dispose()
  const after = await svc._waitForIdle()
  assert.equal(after.updating, false)
  await sleep(60)
  assert.equal(onUpdatedCalls.length, 0)
  assert.equal(after.lastUpdate, null)
  assert.equal(after.lastResult, null)
  const saved = readState(fixture)
  assert.equal(saved.lastUpdate, null)
  assert.equal(saved.lastResult, null)
  assert.deepEqual(saved.updatedTags, {})

  await expectRulesetError(svc.updateAll(), 503, '规则集服务已关闭')
  await expectRulesetError(svc.updateOne('geosite-alpha'), 503, '规则集服务已关闭')
  await expectRulesetError(svc.saveSettings({ autoUpdateDays: 3 }), 503, '规则集服务已关闭')
  const check = await svc.checkAutoUpdate()
  assert.equal(check.started, false)
  assert.equal(check.reason, 'disposed')
})

// ───────────────────────────── sources / URL shapes ─────────────────────────────

test('默认模板 URL 形态与 auto 回退顺序：jsdelivr → ghproxy → github（fetchImpl 注入，不联网）', async (t) => {
  const fixture = makeFixture(t, { bundled: { 'geosite-alpha': srs('geosite-alpha'), 'geoip-cn': srs('geoip-cn') } })
  const calls = []
  let handler = (url) => new Response(srs('geosite-alpha'), { status: 200 })
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    return handler(url)
  }
  const svc = openService(fixture, { now: () => T0, fetchImpl })
  await svc.init()

  // auto：主镜像 500 → 次镜像 502 → raw GitHub 成功。
  handler = (url) => {
    if (url.includes('cdn.jsdelivr.net')) return new Response('mirror down', { status: 500 })
    if (url.includes('gh-proxy.com')) return new Response('mirror down', { status: 502 })
    return new Response(srs('geosite-alpha'), { status: 200 })
  }
  await svc.updateOne('geosite-alpha')
  await svc._waitForIdle()
  assert.deepEqual(
    calls.map((c) => c.url),
    [
      'https://cdn.jsdelivr.net/gh/SagerNet/sing-geosite@rule-set/geosite-alpha.srs',
      'https://gh-proxy.com/https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-alpha.srs',
      'https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-alpha.srs',
    ],
  )
  assert.ok(calls[0].init && calls[0].init.signal && typeof calls[0].init.signal.aborted === 'boolean')
  assert.match(calls[0].init.headers['User-Agent'], /PBox/)
  assert.equal(svc.getStatus().lastResult.success, 1)

  // 单源：jsdelivr / ghproxy / github 各只有一个 URL。
  handler = (url) => new Response(srs(/([^/]+)\.srs$/.exec(url)[1]), { status: 200 })
  const expectSingle = async (source, tag, expectedUrl) => {
    await svc.saveSettings({ source })
    calls.length = 0
    await svc.updateOne(tag)
    await svc._waitForIdle()
    assert.deepEqual(calls.map((c) => c.url), [expectedUrl], `source=${source} tag=${tag}`)
    assert.equal(svc.getStatus().lastResult.success, 1)
  }
  await expectSingle('jsdelivr', 'geosite-alpha', 'https://cdn.jsdelivr.net/gh/SagerNet/sing-geosite@rule-set/geosite-alpha.srs')
  await expectSingle('ghproxy', 'geosite-alpha', 'https://gh-proxy.com/https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-alpha.srs')
  await expectSingle('github', 'geosite-alpha', 'https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-alpha.srs')
  await expectSingle('jsdelivr', 'geoip-cn', 'https://cdn.jsdelivr.net/gh/SagerNet/sing-geoip@rule-set/geoip-cn.srs')

  // auto 的 geoip 也按 jsdelivr → ghproxy → github 顺序与对应 repo。
  handler = (url) => {
    if (url.includes('cdn.jsdelivr.net')) return new Response('mirror down', { status: 503 })
    if (url.includes('gh-proxy.com')) return new Response('mirror down', { status: 503 })
    return new Response(srs('geoip-cn'), { status: 200 })
  }
  await svc.saveSettings({ source: 'auto' })
  calls.length = 0
  await svc.updateOne('geoip-cn')
  await svc._waitForIdle()
  assert.deepEqual(
    calls.map((c) => c.url),
    [
      'https://cdn.jsdelivr.net/gh/SagerNet/sing-geoip@rule-set/geoip-cn.srs',
      'https://gh-proxy.com/https://raw.githubusercontent.com/SagerNet/sing-geoip/rule-set/geoip-cn.srs',
      'https://raw.githubusercontent.com/SagerNet/sing-geoip/rule-set/geoip-cn.srs',
    ],
  )
  assert.equal(svc.getStatus().lastResult.success, 1)
})

test('custom 源：目录拼接、<tag> 占位、空 base 回退 raw GitHub、且绝不回落内置镜像', async (t) => {
  const fixture = makeFixture(t, { bundled: { 'geosite-alpha': srs('geosite-alpha'), 'geoip-cn': srs('geoip-cn') } })
  const server = await mockServer(t, (req, res, p) => {
    if (p.startsWith('/mirror/')) {
      const tag = /([^/]+)\.srs$/.exec(p)[1]
      return sendBody(res, 200, srs(tag, 150))
    }
    if (p === '/github/geosite-alpha.srs') return sendBody(res, 200, srs('geosite-alpha', 150))
    if (p === '/custom/geoip/geoip-cn.srs') return sendBody(res, 200, srs('geoip-cn', 200))
    if (p === '/custom/placeholder/geosite-alpha.srs') return sendBody(res, 200, srs('geosite-alpha', 200))
    return sendBody(res, 404, 'not found')
  })
  const svc = openService(fixture, { now: () => T0, sourceTemplates: localTemplates(server.base) })
  await svc.init()

  // 1) geosite custom base 指向 404 的目录：只请求它，绝不回退 jsdelivr/ghproxy/github。
  let st = await svc.saveSettings({
    source: 'custom',
    geositeBaseUrl: `${server.base}/custom/geosite/`,
    geoipBaseUrl: `${server.base}/custom/geoip`,
  })
  assert.equal(st.settings.source, 'custom')
  assert.equal(st.settings.geositeBaseUrl, `${server.base}/custom/geosite/`)
  server.requests.length = 0
  await svc.updateOne('geosite-alpha')
  await svc._waitForIdle()
  assert.deepEqual(server.requests.map((r) => r.path), ['/custom/geosite/geosite-alpha.srs'])
  st = svc.getStatus()
  assert.equal(st.lastResult.success, 0)
  assert.deepEqual(st.lastResult.failed, [{ tag: 'geosite-alpha', error: '下载失败：HTTP 404' }])

  // 2) geoip 自定义 base：末尾斜杠去掉后拼 <tag>.srs。
  server.requests.length = 0
  await svc.updateOne('geoip-cn')
  await svc._waitForIdle()
  assert.deepEqual(server.requests.map((r) => r.path), ['/custom/geoip/geoip-cn.srs'])
  assert.equal(svc.getStatus().lastResult.success, 1)
  assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, 'geoip-cn.srs')).equals(srs('geoip-cn', 200)))

  // 3) <tag> 占位符：完整前缀形式。
  await svc.saveSettings({ geositeBaseUrl: `${server.base}/custom/placeholder/<tag>.srs` })
  server.requests.length = 0
  await svc.updateOne('geosite-alpha')
  await svc._waitForIdle()
  assert.deepEqual(server.requests.map((r) => r.path), ['/custom/placeholder/geosite-alpha.srs'])
  assert.equal(svc.getStatus().lastResult.success, 1)
  assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-alpha.srs')).equals(srs('geosite-alpha', 200)))

  // 4) geosite base 为空、geoip base 非空：geosite 回退 raw GitHub（模板里的 github 项），不尝试 jsdelivr/ghproxy。
  await svc.saveSettings({ geositeBaseUrl: '', geoipBaseUrl: `${server.base}/custom/geoip` })
  server.requests.length = 0
  await svc.updateOne('geosite-alpha')
  await svc._waitForIdle()
  assert.deepEqual(server.requests.map((r) => r.path), ['/github/geosite-alpha.srs'])
  assert.equal(svc.getStatus().lastResult.success, 1)
  server.requests.length = 0
  await svc.updateOne('geoip-cn')
  await svc._waitForIdle()
  assert.deepEqual(server.requests.map((r) => r.path), ['/custom/geoip/geoip-cn.srs'])
  assert.equal(svc.getStatus().lastResult.success, 1)
})

// ───────────────────────────── updateAll ─────────────────────────────

test('updateAll 成功：并发 4、进度推进、文件替换、updatedTags、onUpdated 一次、状态原子落盘', async (t) => {
  const bundled = {
    'geosite-alpha': srs('geosite-alpha'),
    'geosite-beta': srs('geosite-beta'),
    'geosite-delta': srs('geosite-delta'),
    'geosite-gamma': srs('geosite-gamma'),
    'geosite-groq': groqSrs(),
    'geosite-bt': srs('geosite-bt'),
    'geoip-cn': srs('geoip-cn'),
    'geoip-private': srs('geoip-private'),
  }
  const payloads = {
    'geosite-alpha': srs('geosite-alpha', 150),
    'geosite-beta': srs('geosite-beta', 150),
    'geosite-delta': srs('geosite-delta', 150),
    'geosite-gamma': srs('geosite-gamma', 150),
    'geosite-groq': Buffer.concat([Buffer.from('SRS\x01', 'latin1'), Buffer.from('g'.repeat(39))]), // 43B
    'geoip-cn': srs('geoip-cn', 200),
  }
  // 并发 4：前 4 个同时开始（alpha 60 / beta 120 / delta 240 / gamma 180），依次推进。
  const delays = {
    'geosite-alpha': 60,
    'geosite-beta': 120,
    'geosite-delta': 240,
    'geosite-gamma': 180,
    'geosite-groq': 30,
    'geoip-cn': 90,
  }
  const fixture = makeFixture(t, { bundled })
  const server = await mockServer(t, async (req, res, p) => {
    const m = /^\/jsdelivr\/([^/]+)\.srs$/.exec(p)
    if (!m || !payloads[m[1]]) return sendBody(res, 404, 'missing')
    await sleep(delays[m[1]])
    sendBody(res, 200, payloads[m[1]])
  })
  const onUpdatedCalls = []
  let stateAtCallback = null
  let updatingAtCallback = null
  const svc = openService(fixture, {
    now: () => T0,
    sourceTemplates: localTemplates(server.base),
    onUpdated: async (info) => {
      // 回调时状态应已落盘、updating 已撤下。
      stateAtCallback = readState(fixture)
      updatingAtCallback = svc.getStatus().updating
      onUpdatedCalls.push(info)
    },
  })
  const initial = await svc.init()
  assert.equal(initial.total, 8)
  assert.equal(initial.updatable, 6)

  const started = await svc.updateAll()
  assert.equal(started.updating, true)
  assert.equal(started.job.kind, 'all')
  assert.equal(started.job.done, 0)
  assert.equal(started.job.total, 6)
  assert.equal(started.job.startedAt, T0_ISO)
  assert.equal(typeof started.job.currentTag, 'string')
  assert.equal(started.job.finishedAt, undefined)

  // 轮询进度（UI 依赖 done/total/currentTag 实时变化）。
  const seenDone = new Set()
  const seenCurrent = new Set()
  let snapshots = 0
  for (;;) {
    const snap = svc.getStatus()
    if (snap.job) {
      seenDone.add(snap.job.done)
      if (snap.job.currentTag) seenCurrent.add(snap.job.currentTag)
      assert.equal(snap.job.total, 6)
    }
    if (!snap.updating) break
    snapshots += 1
    if (snapshots > 600) throw new Error('updateAll 轮询超时')
    await sleep(6)
  }
  await svc._waitForIdle()

  assert.ok(seenDone.has(6), `最终 done=6 应可见：${[...seenDone]}`)
  assert.ok([...seenDone].some((d) => d > 0 && d < 6), `应观察到中间进度：${[...seenDone]}`)
  assert.ok(seenCurrent.size >= 2, `应观察到 currentTag 变化：${[...seenCurrent]}`)
  // 并发上限 4（6 个文件、每个 30ms+，初始 4 个会同时在途）。
  assert.equal(server.maxActive, 4)
  assert.equal(server.requests.length, 6)

  const final = svc.getStatus()
  assert.equal(final.updating, false)
  assert.equal(final.job.kind, 'all')
  assert.equal(final.job.done, 6)
  assert.equal(final.job.total, 6)
  assert.equal(final.job.finishedAt, T0_ISO)
  assert.equal(final.job.startedAt, T0_ISO)
  assert.equal(final.lastUpdate, T0_ISO)
  assert.deepEqual(final.lastResult, { kind: 'all', at: T0_ISO, success: 6, total: 6, failed: [] })
  assert.equal(final.nextUpdateAt, new Date(T0.getTime() + DAY).toISOString())

  // 不可更新项从未被请求；updatable 之外不计失败。
  const requestedTags = server.requests.map((r) => /^\/jsdelivr\/([^/]+)\.srs$/.exec(r.path)[1])
  assert.deepEqual(
    [...requestedTags].sort(),
    ['geoip-cn', 'geosite-alpha', 'geosite-beta', 'geosite-delta', 'geosite-gamma', 'geosite-groq'],
  )
  assert.ok(server.requests.every((r) => r.path.startsWith('/jsdelivr/')))

  // 文件字节替换（含 43B 小文件 geosite-groq）；不可更新项保持 bundled 字节。
  for (const tag of Object.keys(payloads)) {
    assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, `${tag}.srs`)).equals(payloads[tag]), `${tag} 字节应已替换`)
  }
  assert.equal(fs.statSync(path.join(fixture.runtimeDir, 'geosite-groq.srs')).size, 43)
  assert.ok(
    fs.readFileSync(path.join(fixture.runtimeDir, 'geoip-private.srs')).equals(bundled['geoip-private']),
    '本地专用项不应被改动',
  )
  assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-bt.srs')).equals(bundled['geosite-bt']))
  assert.deepEqual(tmpLeftovers(fixture.runtimeDir), [])

  // files 视图：更新过的 source=downloaded（含与 bundled 同尺寸的 geosite-groq），others bundled。
  const byTag = Object.fromEntries(final.files.map((f) => [f.tag, f]))
  for (const tag of Object.keys(payloads)) assert.equal(byTag[tag].source, 'downloaded', `${tag} source`)
  assert.equal(byTag['geosite-groq'].size, 43)
  assert.equal(byTag['geosite-groq'].bundledSize, 43)
  assert.equal(byTag['geosite-groq'].updatable, true)
  assert.equal(byTag['geosite-bt'].source, 'bundled')
  assert.equal(byTag['geoip-private'].source, 'bundled')
  assert.equal(byTag['geosite-bt'].note, LOCAL_NOTE)

  // onUpdated 只调用一次；info 字段完整；回调时状态已持久化。
  assert.equal(onUpdatedCalls.length, 1)
  const info = onUpdatedCalls[0]
  assert.equal(info.kind, 'all')
  assert.equal(info.success, 6)
  assert.equal(info.total, 6)
  assert.equal(info.at, T0_ISO)
  assert.deepEqual(info.failed, [])
  assert.deepEqual(info.updated, [
    'geosite-alpha',
    'geosite-beta',
    'geosite-delta',
    'geosite-gamma',
    'geosite-groq',
    'geoip-cn',
  ])
  assert.equal(stateAtCallback.lastUpdate, T0_ISO)
  assert.equal(updatingAtCallback, false)

  // state：lastUpdate/lastResult/updatedTags/updatedAt/settings/anchor；0600 原子写、无残留 tmp。
  const saved = readState(fixture)
  assert.equal(saved.lastUpdate, T0_ISO)
  assert.deepEqual(saved.lastResult, { kind: 'all', at: T0_ISO, success: 6, total: 6, failed: [] })
  assert.deepEqual(saved.settings, { autoUpdateDays: 1, source: 'auto', geositeBaseUrl: '', geoipBaseUrl: '' })
  assert.equal(saved.scheduleAnchor, T0_ISO)
  assert.deepEqual(Object.keys(saved.updatedTags).sort(), Object.keys(payloads).sort())
  for (const tag of Object.keys(payloads)) {
    assert.equal(saved.updatedTags[tag], T0_ISO)
    assert.equal(saved.updatedAt[tag], T0_ISO)
  }
  if (process.platform !== 'win32') assert.equal(fs.statSync(fixture.stateFile).mode & 0o777, 0o600) // Windows chmod 语义不同
  assert.deepEqual(fs.readdirSync(path.dirname(fixture.stateFile)), ['rulesets.json'])
})

test('updateAll 部分失败：主镜像失败回退、无效内容回退、全部失败保留旧文件、不请求本地专用项', async (t) => {
  const bundled = {
    'geosite-alpha': srs('geosite-alpha'),
    'geosite-beta': srs('geosite-beta'),
    'geosite-bt': srs('geosite-bt'),
    'geoip-cn': srs('geoip-cn'),
    'geoip-private': srs('geoip-private'),
  }
  const payloadAlpha = srs('geosite-alpha', 180)
  const payloadCn = srs('geoip-cn', 210)
  const fixture = makeFixture(t, { bundled })
  const server = await mockServer(t, (req, res, p) => {
    switch (p) {
      case '/jsdelivr/geosite-alpha.srs':
        return sendBody(res, 500, 'server error')
      case '/ghproxy/geosite-alpha.srs':
        return sendBody(res, 200, payloadAlpha)
      case '/github/geosite-alpha.srs':
        return sendBody(res, 200, srs('geosite-alpha', 999)) // 不应被请求
      case '/jsdelivr/geosite-beta.srs':
        return sendBody(res, 404, 'not found')
      case '/ghproxy/geosite-beta.srs':
        return sendBody(res, 502, 'bad gateway')
      case '/github/geosite-beta.srs':
        return sendBody(res, 404, 'not found')
      case '/jsdelivr/geoip-cn.srs':
        return sendBody(res, 200, `<html>${'not srs '.repeat(20)}</html>`) // 200 但非 SRS
      case '/ghproxy/geoip-cn.srs':
        return sendBody(res, 200, payloadCn)
      case '/github/geoip-cn.srs':
        return sendBody(res, 200, srs('geoip-cn', 999)) // 不应被请求
      default:
        return sendBody(res, 404, 'unexpected')
    }
  })
  const onUpdatedCalls = []
  const svc = openService(fixture, {
    now: () => T0,
    sourceTemplates: localTemplates(server.base),
    onUpdated: async (info) => {
      onUpdatedCalls.push(info)
    },
  })
  await svc.init()
  const oldBeta = fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-beta.srs'))

  const started = await svc.updateAll()
  assert.equal(started.updating, true)
  assert.equal(started.job.total, 3) // alpha / beta / geoip-cn；private 与 bt 不计
  await svc._waitForIdle()
  const final = svc.getStatus()

  assert.equal(final.updating, false)
  assert.equal(final.job.done, 3)
  assert.equal(final.job.total, 3)
  assert.equal(final.lastUpdate, T0_ISO)
  assert.deepEqual(final.lastResult, {
    kind: 'all',
    at: T0_ISO,
    success: 2,
    total: 3,
    failed: [{ tag: 'geosite-beta', error: '下载失败：HTTP 404' }],
  })

  // 按 tag 看镜像尝试顺序（并发下全局顺序不固定，逐步过滤）。
  const pathsFor = (tag) => server.requests.map((r) => r.path).filter((p) => p.includes(`/${tag}.srs`))
  assert.deepEqual(pathsFor('geosite-alpha'), ['/jsdelivr/geosite-alpha.srs', '/ghproxy/geosite-alpha.srs'])
  assert.deepEqual(pathsFor('geosite-beta'), [
    '/jsdelivr/geosite-beta.srs',
    '/ghproxy/geosite-beta.srs',
    '/github/geosite-beta.srs',
  ])
  // 200 但非 SRS：换下一个镜像成功。
  assert.deepEqual(pathsFor('geoip-cn'), ['/jsdelivr/geoip-cn.srs', '/ghproxy/geoip-cn.srs'])
  assert.ok(!server.requests.some((r) => r.path.includes('geoip-private') || r.path.includes('geosite-bt')))

  // 失败的 beta 保留旧文件；成功项替换。
  assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-beta.srs')).equals(oldBeta))
  assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-alpha.srs')).equals(payloadAlpha))
  assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, 'geoip-cn.srs')).equals(payloadCn))
  assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-bt.srs')).equals(bundled['geosite-bt']))
  assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, 'geoip-private.srs')).equals(bundled['geoip-private']))
  assert.deepEqual(tmpLeftovers(fixture.runtimeDir), [])

  // onUpdated 仍调用一次，含失败信息；updated 只含成功项（按 catalog 顺序）。
  assert.equal(onUpdatedCalls.length, 1)
  assert.equal(onUpdatedCalls[0].kind, 'all')
  assert.equal(onUpdatedCalls[0].success, 2)
  assert.equal(onUpdatedCalls[0].total, 3)
  assert.deepEqual(onUpdatedCalls[0].failed, [{ tag: 'geosite-beta', error: '下载失败：HTTP 404' }])
  assert.deepEqual(onUpdatedCalls[0].updated, ['geosite-alpha', 'geoip-cn'])

  const saved = readState(fixture)
  assert.equal(saved.lastUpdate, T0_ISO)
  assert.equal(saved.updatedTags['geosite-alpha'], T0_ISO)
  assert.equal(saved.updatedTags['geoip-cn'], T0_ISO)
  assert.equal(saved.updatedTags['geosite-beta'], undefined)
  assert.deepEqual(saved.lastResult.failed, [{ tag: 'geosite-beta', error: '下载失败：HTTP 404' }])
  assert.equal(final.files.find((f) => f.tag === 'geosite-beta').source, 'bundled')
  assert.equal(final.files.find((f) => f.tag === 'geosite-alpha').source, 'downloaded')
})

// ───────────────────────────── validation / limits ─────────────────────────────

test('下载内容校验：空/过小/非 SRS/坏 magic 均拒绝并保留旧文件，错误为精简中文', async (t) => {
  const bundled = {
    'geosite-alpha': srs('geosite-alpha'),
    'geosite-beta': srs('geosite-beta'),
    'geosite-gamma': srs('geosite-gamma'),
    'geosite-delta': srs('geosite-delta'),
  }
  const fixture = makeFixture(t, { bundled })
  let mode = 'empty'
  const server = await mockServer(t, (req, res, p) => {
    if (p === `/case/${mode}/geosite-alpha.srs` && mode === 'empty') {
      res.writeHead(200, { 'Content-Length': 0 })
      return res.end()
    }
    if (p === `/case/${mode}/geosite-beta.srs` && mode === 'small') {
      return sendBody(res, 200, Buffer.concat([Buffer.from('SRS\x01', 'latin1'), Buffer.from('short')])) // 9B < 16B
    }
    if (p === `/case/${mode}/geosite-gamma.srs` && mode === 'html') {
      return sendBody(res, 200, `<html>${'not an srs file '.repeat(8)}</html>`)
    }
    if (p === `/case/${mode}/geosite-delta.srs` && mode === 'badmagic') {
      return sendBody(res, 200, Buffer.concat([Buffer.from('SRX\x01', 'latin1'), Buffer.alloc(100, 0x41)]))
    }
    return sendBody(res, 404, 'unexpected')
  })
  const svc = openService(fixture, {
    now: () => T0,
    sourceTemplates: { github: (tag) => `${server.base}/case/${mode}/${tag}.srs` },
  })
  await svc.init()
  await svc.saveSettings({ source: 'github' })

  const cases = [
    ['geosite-alpha', 'empty', '下载内容为空'],
    ['geosite-beta', 'small', '下载内容不是有效的 SRS 规则集'],
    ['geosite-gamma', 'html', '下载内容不是有效的 SRS 规则集'],
    ['geosite-delta', 'badmagic', '下载内容不是有效的 SRS 规则集'],
  ]
  for (const [tag, nextMode, expectedError] of cases) {
    mode = nextMode
    const before = fs.readFileSync(path.join(fixture.runtimeDir, `${tag}.srs`))
    server.requests.length = 0
    const started = await svc.updateOne(tag)
    assert.equal(started.updating, true)
    await svc._waitForIdle()
    const st = svc.getStatus()
    assert.equal(st.updating, false)
    assert.equal(st.lastUpdate, T0_ISO)
    assert.equal(st.lastResult.kind, 'one')
    assert.equal(st.lastResult.success, 0)
    assert.equal(st.lastResult.total, 1)
    assert.deepEqual(st.lastResult.failed, [{ tag, error: expectedError }])
    assert.deepEqual(server.requests.map((r) => r.path), [`/case/${nextMode}/${tag}.srs`])
    assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, `${tag}.srs`)).equals(before), `${tag} 旧文件不应被覆盖`)
    assert.deepEqual(tmpLeftovers(fixture.runtimeDir), [])
  }
  const saved = readState(fixture)
  assert.deepEqual(saved.updatedTags, {})
  assert.equal(saved.lastResult.success, 0)
  assert.equal(saved.lastResult.failed[0].tag, 'geosite-delta')
})

test('超过大小上限：maxBytes 覆盖 + Content-Length 与流式两种路径都拒绝且不覆盖旧文件', async (t) => {
  const bundled = { 'geosite-alpha': srs('geosite-alpha'), 'geosite-beta': srs('geosite-beta') }
  const fixture = makeFixture(t, { bundled })
  let mode = 'cl'
  const server = await mockServer(t, (req, res, p) => {
    if (p === '/cl/geosite-alpha.srs') {
      return sendBody(res, 200, srs('geosite-alpha', 400)) // Content-Length 约 450B > 128B
    }
    if (p === '/chunked/geosite-beta.srs') {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Transfer-Encoding': 'chunked' })
      res.write(Buffer.from('SRS\x01', 'latin1'))
      for (let i = 0; i < 4; i += 1) res.write(Buffer.alloc(60, 0x62))
      return res.end()
    }
    return sendBody(res, 404, 'unexpected')
  })
  const svc = openService(fixture, {
    now: () => T0,
    maxBytes: 128,
    sourceTemplates: { github: (tag) => `${server.base}/${mode}/${tag}.srs` },
  })
  await svc.init()
  await svc.saveSettings({ source: 'github' })

  for (const [tag, nextMode] of [
    ['geosite-alpha', 'cl'],
    ['geosite-beta', 'chunked'],
  ]) {
    mode = nextMode
    const before = fs.readFileSync(path.join(fixture.runtimeDir, `${tag}.srs`))
    server.requests.length = 0
    await svc.updateOne(tag)
    await svc._waitForIdle()
    const st = svc.getStatus()
    assert.deepEqual(st.lastResult.failed, [{ tag, error: '下载内容过大，超过大小上限' }])
    assert.equal(st.lastResult.success, 0)
    assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, `${tag}.srs`)).equals(before))
    assert.deepEqual(tmpLeftovers(fixture.runtimeDir), [])
    assert.equal(server.requests.length, 1)
  }
  assert.deepEqual(readState(fixture).updatedTags, {})
})

test('HTTP 失败/超时/重定向：404 报状态码、超时中文报错、302 跟随，旧文件保留', async (t) => {
  const bundled = {
    'geosite-alpha': srs('geosite-alpha'),
    'geosite-beta': srs('geosite-beta'),
    'geosite-gamma': srs('geosite-gamma'),
  }
  const fixture = makeFixture(t, { bundled })
  let mode = 'notfound'
  const server = await mockServer(t, (req, res, p) => {
    if (p === '/notfound/geosite-alpha.srs') return sendBody(res, 404, 'not found')
    if (p === '/redirect/geosite-beta.srs') {
      res.writeHead(302, { Location: '/valid/geosite-beta.srs' })
      return res.end()
    }
    if (p === '/valid/geosite-beta.srs') return sendBody(res, 200, srs('geosite-beta', 180))
    if (p === '/hang/geosite-gamma.srs') return undefined // 永不响应 → 触发下载超时
    return sendBody(res, 404, 'unexpected')
  })
  const svc = openService(fixture, {
    now: () => T0,
    timeoutMs: 150,
    sourceTemplates: { github: (tag) => `${server.base}/${mode}/${tag}.srs` },
  })
  await svc.init()
  await svc.saveSettings({ source: 'github' })

  // 404。
  mode = 'notfound'
  let before = fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-alpha.srs'))
  server.requests.length = 0
  await svc.updateOne('geosite-alpha')
  await svc._waitForIdle()
  let st = svc.getStatus()
  assert.deepEqual(st.lastResult.failed, [{ tag: 'geosite-alpha', error: '下载失败：HTTP 404' }])
  assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-alpha.srs')).equals(before))
  assert.deepEqual(server.requests.map((r) => r.path), ['/notfound/geosite-alpha.srs'])

  // 302 重定向：fetch 默认 follow，最终 200 成功。
  mode = 'redirect'
  server.requests.length = 0
  await svc.updateOne('geosite-beta')
  await svc._waitForIdle()
  st = svc.getStatus()
  assert.equal(st.lastResult.success, 1)
  assert.deepEqual(st.lastResult.failed, [])
  assert.deepEqual(server.requests.map((r) => r.path), ['/redirect/geosite-beta.srs', '/valid/geosite-beta.srs'])
  assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-beta.srs')).equals(srs('geosite-beta', 180)))

  // 超时：默认 12s，这里用 150ms 注入验证。
  mode = 'hang'
  before = fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-gamma.srs'))
  server.requests.length = 0
  const startedAt = Date.now()
  await svc.updateOne('geosite-gamma')
  await svc._waitForIdle()
  const elapsed = Date.now() - startedAt
  st = svc.getStatus()
  assert.deepEqual(st.lastResult.failed, [{ tag: 'geosite-gamma', error: '下载超时' }])
  assert.equal(st.lastResult.success, 0)
  assert.ok(elapsed >= 100, `超时应至少等待约 150ms，实际 ${elapsed}ms`)
  assert.ok(elapsed < 3000, `超时不应拖太久，实际 ${elapsed}ms`)
  assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-gamma.srs')).equals(before))
  assert.deepEqual(server.requests.map((r) => r.path), ['/hang/geosite-gamma.srs'])
  assert.deepEqual(tmpLeftovers(fixture.runtimeDir), [])

  const saved = readState(fixture)
  assert.equal(saved.updatedTags['geosite-beta'], T0_ISO)
  assert.equal(saved.updatedTags['geosite-alpha'], undefined)
  assert.equal(saved.updatedTags['geosite-gamma'], undefined)
})

// ───────────────────────────── updateOne ─────────────────────────────

test('updateOne 成功：job/tag/进度、lastResult 单文件、updatedTags、onUpdated、nextUpdateAt', async (t) => {
  const bundled = { 'geosite-alpha': srs('geosite-alpha'), 'geosite-beta': srs('geosite-beta') }
  const payload = srs('geosite-alpha', 160)
  const fixture = makeFixture(t, { bundled })
  const server = await mockServer(t, async (req, res, p) => {
    if (p !== '/jsdelivr/geosite-alpha.srs') return sendBody(res, 404, 'unexpected')
    await sleep(30)
    sendBody(res, 200, payload)
  })
  const onUpdatedCalls = []
  const svc = openService(fixture, {
    now: () => T0,
    sourceTemplates: localTemplates(server.base),
    onUpdated: async (info) => {
      onUpdatedCalls.push(info)
    },
  })
  await svc.init()
  const betaBefore = fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-beta.srs'))

  const started = await svc.updateOne('geosite-alpha')
  assert.equal(started.updating, true)
  assert.equal(started.lastUpdate, null)
  assert.equal(started.lastResult, null)
  assert.equal(started.job.kind, 'one')
  assert.equal(started.job.tag, 'geosite-alpha')
  assert.equal(started.job.currentTag, 'geosite-alpha')
  assert.equal(started.job.done, 0)
  assert.equal(started.job.total, 1)
  assert.equal(started.job.startedAt, T0_ISO)

  await svc._waitForIdle()
  const final = svc.getStatus()
  assert.equal(final.updating, false)
  assert.equal(final.job.kind, 'one')
  assert.equal(final.job.tag, 'geosite-alpha')
  assert.equal(final.job.done, 1)
  assert.equal(final.job.total, 1)
  assert.equal(final.job.finishedAt, T0_ISO)
  assert.equal(final.lastUpdate, T0_ISO)
  assert.deepEqual(final.lastResult, { kind: 'one', at: T0_ISO, success: 1, total: 1, failed: [] })
  assert.equal(final.nextUpdateAt, new Date(T0.getTime() + DAY).toISOString())
  assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-alpha.srs')).equals(payload))
  assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-beta.srs')).equals(betaBefore))
  assert.deepEqual(server.requests.map((r) => r.path), ['/jsdelivr/geosite-alpha.srs'])

  assert.equal(onUpdatedCalls.length, 1)
  assert.deepEqual(onUpdatedCalls[0], {
    kind: 'one',
    tag: 'geosite-alpha',
    success: 1,
    failed: [],
    updated: ['geosite-alpha'],
    total: 1,
    at: T0_ISO,
  })
  const saved = readState(fixture)
  assert.equal(saved.lastUpdate, T0_ISO)
  assert.equal(saved.lastResult.kind, 'one')
  assert.equal(saved.updatedTags['geosite-alpha'], T0_ISO)
  assert.equal(saved.updatedTags['geosite-beta'], undefined)
  const byTag = Object.fromEntries(final.files.map((f) => [f.tag, f]))
  assert.equal(byTag['geosite-alpha'].source, 'downloaded')
  assert.equal(byTag['geosite-beta'].source, 'bundled')
  assert.deepEqual(tmpLeftovers(fixture.runtimeDir), [])
})

test('updateOne 校验：未知 tag/路径穿越 404，本地专用/本地文件 400；失败记录 lastResult 并保留旧文件', async (t) => {
  const fixture = makeFixture(t, {
    bundled: {
      'geosite-alpha': srs('geosite-alpha'),
      'geosite-bt': srs('geosite-bt'),
      'geoip-private': srs('geoip-private'),
    },
    runtime: { 'my-local': srs('my-local') },
  })
  const server = await mockServer(t, (req, res, p) => {
    if (p === '/github/geosite-alpha.srs') return sendBody(res, 404, 'not found')
    return sendBody(res, 404, 'unexpected')
  })
  const onUpdatedCalls = []
  const svc = openService(fixture, {
    now: () => T0,
    sourceTemplates: localTemplates(server.base),
    onUpdated: async (info) => {
      onUpdatedCalls.push(info)
    },
  })
  await svc.init()
  await svc.saveSettings({ source: 'github' })
  const runtimeBefore = fs.readdirSync(fixture.runtimeDir).sort()

  for (const bad of ['no-such-tag', '', null, 123, 'geosite-alpha.srs', '../rulesets', '../../etc/passwd', 'geosite-alpha/../../x']) {
    await expectRulesetError(svc.updateOne(bad), 404, '规则集不存在')
  }
  await expectRulesetError(svc.updateOne('geoip-private'), 400, '该规则集为本地内置规则，不参与在线更新')
  await expectRulesetError(svc.updateOne('geosite-bt'), 400, '该规则集为本地内置规则，不参与在线更新')
  await expectRulesetError(svc.updateOne('my-local'), 400, '该规则集为本地内置规则，不参与在线更新')

  // 校验失败不发起请求、不离开空闲、不产生文件。
  assert.equal(server.requests.length, 0)
  assert.equal(svc.getStatus().updating, false)
  assert.equal(svc.getStatus().job, null)
  assert.equal(svc.getStatus().lastUpdate, null)
  assert.deepEqual(fs.readdirSync(fixture.runtimeDir).sort(), runtimeBefore)
  assert.equal(fs.readdirSync(fixture.root).some((name) => name.includes('evil') || name.includes('passwd')), false)

  // 单文件更新失败：lastUpdate 仍更新（尝试时间），updatedTags 不写，旧字节保留。
  const alphaBefore = fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-alpha.srs'))
  const started = await svc.updateOne('geosite-alpha')
  assert.equal(started.updating, true)
  assert.equal(started.job.tag, 'geosite-alpha')
  await svc._waitForIdle()
  const final = svc.getStatus()
  assert.equal(final.updating, false)
  assert.equal(final.job.done, 1)
  assert.equal(final.lastUpdate, T0_ISO)
  assert.deepEqual(final.lastResult, {
    kind: 'one',
    at: T0_ISO,
    success: 0,
    total: 1,
    failed: [{ tag: 'geosite-alpha', error: '下载失败：HTTP 404' }],
  })
  assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-alpha.srs')).equals(alphaBefore))
  assert.deepEqual(server.requests.map((r) => r.path), ['/github/geosite-alpha.srs'])
  assert.equal(onUpdatedCalls.length, 1)
  assert.equal(onUpdatedCalls[0].kind, 'one')
  assert.equal(onUpdatedCalls[0].tag, 'geosite-alpha')
  assert.equal(onUpdatedCalls[0].success, 0)
  assert.deepEqual(onUpdatedCalls[0].failed, [{ tag: 'geosite-alpha', error: '下载失败：HTTP 404' }])
  assert.deepEqual(onUpdatedCalls[0].updated, [])
  const saved = readState(fixture)
  assert.deepEqual(saved.updatedTags, {})
  assert.equal(saved.lastResult.success, 0)
  assert.deepEqual(saved.lastResult.failed, [{ tag: 'geosite-alpha', error: '下载失败：HTTP 404' }])
  assert.deepEqual(tmpLeftovers(fixture.runtimeDir), [])
})

// ───────────────────────────── concurrency / persistence / dispose ─────────────────────────────

test('并发保护：更新中 updateAll/updateOne 409、checkAutoUpdate 返回 updating；完成后可再次更新', async (t) => {
  const fixture = makeFixture(t, { bundled: { 'geosite-alpha': srs('geosite-alpha'), 'geosite-beta': srs('geosite-beta') } })
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  let arrivedResolve
  const firstArrived = new Promise((resolve) => {
    arrivedResolve = resolve
  })
  let arrived = 0
  t.after(() => {
    try {
      release()
    } catch {
      /* ignore */
    }
  })
  const server = await mockServer(t, async (req, res, p) => {
    const m = /^\/jsdelivr\/([^/]+)\.srs$/.exec(p)
    if (!m) return sendBody(res, 404, 'unexpected')
    arrived += 1
    if (arrived === 1) arrivedResolve()
    await gate
    sendBody(res, 200, srs(m[1], 150))
  })
  const svc = openService(fixture, {
    now: () => T0,
    sourceTemplates: localTemplates(server.base),
    onUpdated: async () => {},
  })
  await svc.init()

  const started = await svc.updateOne('geosite-alpha')
  assert.equal(started.updating, true)
  await Promise.race([firstArrived, sleep(2000).then(() => { throw new Error('请求未到达 mock server') })])

  await expectRulesetError(svc.updateAll(), 409, '规则集正在更新中，请稍候')
  await expectRulesetError(svc.updateOne('geosite-beta'), 409, '规则集正在更新中，请稍候')
  const check = await svc.checkAutoUpdate()
  assert.equal(check.started, false)
  assert.equal(check.reason, 'updating')
  const during = svc.getStatus()
  assert.equal(during.updating, true)
  assert.equal(during.job.kind, 'one')
  assert.equal(during.job.tag, 'geosite-alpha')
  assert.equal(server.requests.length, 1)

  release()
  await svc._waitForIdle()
  let st = svc.getStatus()
  assert.equal(st.updating, false)
  assert.equal(st.lastResult.success, 1)
  assert.equal(st.lastResult.total, 1)

  // 空闲后可以继续更新（beta）。
  const second = await svc.updateOne('geosite-beta')
  assert.equal(second.updating, true)
  assert.equal(second.job.kind, 'one')
  assert.equal(second.job.tag, 'geosite-beta')
  await svc._waitForIdle()
  st = svc.getStatus()
  assert.equal(st.updating, false)
  assert.equal(st.lastResult.kind, 'one')
  assert.equal(st.lastResult.success, 1)
  assert.equal(st.job.tag, 'geosite-beta')
  assert.equal(st.lastUpdate, T0_ISO)
  assert.deepEqual(server.requests.map((r) => r.path), [
    '/jsdelivr/geosite-alpha.srs',
    '/jsdelivr/geosite-beta.srs',
  ])
})

test('跨实例持久化：重建 service 读同一 state，lastUpdate/settings/updatedTags/lastResult 保留且不覆盖已更新文件', async (t) => {
  const bundled = {
    'geosite-alpha': srs('geosite-alpha'),
    'geosite-beta': srs('geosite-beta'),
    'geoip-private': srs('geoip-private'),
  }
  // 故意让新内容与 bundled 同尺寸：只能靠持久化的 updatedTags 判定 source=downloaded。
  const sameSizePayload = srs('geosite-alpha')
  assert.equal(sameSizePayload.length, bundled['geosite-alpha'].length)
  const fixture = makeFixture(t, { bundled })
  const server = await mockServer(t, (req, res, p) => {
    if (p === '/jsdelivr/geosite-alpha.srs') return sendBody(res, 200, sameSizePayload)
    return sendBody(res, 404, 'unexpected')
  })

  const svcA = openService(fixture, { now: () => T0, sourceTemplates: localTemplates(server.base) })
  await svcA.init()
  await svcA.saveSettings({ autoUpdateDays: 3, source: 'jsdelivr' })
  await svcA.updateOne('geosite-alpha')
  await svcA._waitForIdle()
  const stateA = readState(fixture)
  assert.equal(stateA.lastUpdate, T0_ISO)
  assert.equal(stateA.updatedTags['geosite-alpha'], T0_ISO)
  svcA.dispose()

  // 新实例：新的 now（过期前），onUpdated 不应在 init 时被调用。
  const later = new Date(T0.getTime() + 5 * 3600 * 1000)
  let onUpdatedCalls = 0
  const svcB = openService(fixture, {
    now: () => later,
    sourceTemplates: localTemplates(server.base),
    onUpdated: async () => {
      onUpdatedCalls += 1
    },
  })
  const st = await svcB.init()
  assert.deepEqual(st.settings, { autoUpdateDays: 3, source: 'jsdelivr', geositeBaseUrl: '', geoipBaseUrl: '' })
  assert.equal(st.lastUpdate, T0_ISO)
  assert.equal(st.scheduleAnchor, T0_ISO)
  assert.deepEqual(st.lastResult, { kind: 'one', at: T0_ISO, success: 1, total: 1, failed: [] })
  assert.equal(st.nextUpdateAt, new Date(T0.getTime() + 3 * DAY).toISOString())
  assert.equal(onUpdatedCalls, 0)

  const byTag = Object.fromEntries(st.files.map((f) => [f.tag, f]))
  assert.equal(byTag['geosite-alpha'].source, 'downloaded', '同尺寸但 updatedTags 保留 → downloaded')
  assert.equal(byTag['geosite-alpha'].size, bundled['geosite-alpha'].length)
  assert.equal(byTag['geosite-beta'].source, 'bundled')
  assert.equal(byTag['geoip-private'].source, 'bundled')
  assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-alpha.srs')).equals(sameSizePayload))
  assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-beta.srs')).equals(bundled['geosite-beta']))
  assert.deepEqual(readState(fixture).updatedTags, { 'geosite-alpha': T0_ISO })

  // 未到期：check 不启动。
  const check = await svcB.checkAutoUpdate()
  assert.equal(check.started, false)
  assert.equal(check.nextUpdateAt, new Date(T0.getTime() + 3 * DAY).toISOString())
  assert.equal(server.requests.length, 1)
})

// ───────────────────────────── coreBin validation (fake core, no real binary) ─────────────────────────────

function writeFakeCore(fixture, body) {
  const corePath = path.join(fixture.root, 'fake-core.cjs')
  const script = [
    `#!${process.platform === 'win32' ? process.execPath : '/usr/bin/env node'}`,
    "'use strict'",
    "const fs = require('node:fs')",
    'const args = process.argv.slice(2)',
    body,
    '',
  ].join('\n')
  fs.writeFileSync(corePath, script, { mode: 0o755 })
  try {
    fs.chmodSync(corePath, 0o755)
  } catch {
    /* ignore */
  }
  return corePath
}

test('coreBin 校验：decompile 成功（函数形式）放行并清理临时输出；参数形如 rule-set decompile <tmp> -o <json>', { skip: process.platform === 'win32' }, async (t) => {
  const fixture = makeFixture(t, { bundled: { 'geosite-alpha': srs('geosite-alpha') } })
  const logFile = path.join(fixture.root, 'core-args.log')
  const corePath = writeFakeCore(
    fixture,
    [
      `fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify(args) + '\\n')`,
      "const oi = args.indexOf('-o')",
      "if (oi >= 0 && args[oi + 1]) fs.writeFileSync(args[oi + 1], '{\"version\":1,\"rules\":[]}')",
      'process.exit(0)',
    ].join('\n'),
  )
  const server = await mockServer(t, (req, res, p) => {
    if (p === '/github/geosite-alpha.srs') return sendBody(res, 200, srs('geosite-alpha', 200))
    return sendBody(res, 404, 'unexpected')
  })
  const svc = openService(fixture, {
    now: () => T0,
    coreBin: () => corePath, // 函数形式
    sourceTemplates: localTemplates(server.base),
  })
  await svc.init()
  await svc.saveSettings({ source: 'github' }) // 单候选：校验失败即该文件失败，不再换镜像
  await svc.updateOne('geosite-alpha')
  await svc._waitForIdle()

  const st = svc.getStatus()
  assert.equal(st.lastResult.success, 1)
  assert.deepEqual(st.lastResult.failed, [])
  assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-alpha.srs')).equals(srs('geosite-alpha', 200)))

  const lines = fs.readFileSync(logFile, 'utf8').trim().split('\n')
  assert.equal(lines.length, 1)
  const args = JSON.parse(lines[0])
  assert.equal(args.length, 5)
  assert.equal(args[0], 'rule-set')
  assert.equal(args[1], 'decompile')
  assert.ok(args[2].startsWith(`${fixture.runtimeDir}${path.sep}.tmp-geosite-alpha-`), `应校验 runtime 临时文件：${args[2]}`)
  assert.equal(args[3], '-o')
  assert.ok(args[4].startsWith(os.tmpdir()), `decompile 输出应在 os.tmpdir：${args[4]}`)
  assert.equal(fs.existsSync(args[4]), false, '校验输出 json 应被删除')
  assert.equal(fs.existsSync(args[2]), false, '已 rename，临时输入文件不应残留')
  assert.deepEqual(fs.readdirSync(fixture.runtimeDir), ['geosite-alpha.srs'])
})

test('coreBin 校验失败/组件不存在：fail-closed 拒绝并保留旧文件、清理临时文件', { skip: process.platform === 'win32' }, async (t) => {
  const bundled = srs('geosite-alpha')
  const fixture = makeFixture(t, { bundled: { 'geosite-alpha': bundled } })
  const logFile = path.join(fixture.root, 'core-args.log')
  const failingCore = writeFakeCore(
    fixture,
    [
      `fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify(args) + '\\n')`,
      "process.stderr.write('decompile failed: invalid rule set\\n')",
      'process.exit(2)',
    ].join('\n'),
  )
  const server = await mockServer(t, (req, res, p) => {
    if (p === '/github/geosite-alpha.srs') return sendBody(res, 200, srs('geosite-alpha', 200))
    return sendBody(res, 404, 'unexpected')
  })
  const logs = []
  const onUpdatedCalls = []
  const svc = openService(fixture, {
    now: () => T0,
    coreBin: failingCore, // 字符串形式
    log: (msg) => logs.push(msg),
    sourceTemplates: localTemplates(server.base),
    onUpdated: async (info) => {
      onUpdatedCalls.push(info)
    },
  })
  await svc.init()
  await svc.updateOne('geosite-alpha')
  await svc._waitForIdle()
  let st = svc.getStatus()
  assert.equal(st.updating, false)
  assert.deepEqual(st.lastResult, {
    kind: 'one',
    at: T0_ISO,
    success: 0,
    total: 1,
    failed: [{ tag: 'geosite-alpha', error: '下载内容未通过 sing-box 校验' }],
  })
  assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-alpha.srs')).equals(bundled), '校验失败必须保留旧文件')
  assert.deepEqual(tmpLeftovers(fixture.runtimeDir), [])
  assert.deepEqual(fs.readdirSync(fixture.runtimeDir), ['geosite-alpha.srs'])
  assert.equal(onUpdatedCalls.length, 1)
  assert.equal(onUpdatedCalls[0].success, 0)
  assert.equal(onUpdatedCalls[0].failed[0].error, '下载内容未通过 sing-box 校验')
  assert.ok(logs.some((m) => m.includes('sing-box 校验失败')))
  assert.equal(fs.readFileSync(logFile, 'utf8').trim().split('\n').length, 1)
  assert.deepEqual(readState(fixture).updatedTags, {})

  // coreBin 路径不存在 → fail-closed，不静默跳过校验。
  const svcMissing = openService(fixture, {
    now: () => T0,
    coreBin: path.join(fixture.root, 'no-such-sing-box'),
    log: (msg) => logs.push(msg),
    sourceTemplates: localTemplates(server.base),
  })
  await svcMissing.init()
  await svcMissing.updateOne('geosite-alpha')
  await svcMissing._waitForIdle()
  st = svcMissing.getStatus()
  assert.deepEqual(st.lastResult.failed, [{ tag: 'geosite-alpha', error: '规则集校验组件不可用' }])
  assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-alpha.srs')).equals(bundled))
  assert.deepEqual(tmpLeftovers(fixture.runtimeDir), [])
})

test('coreBin 校验超时：decompile 内部 12s 默认，这里 120ms 注入，超时拒绝并清理', { skip: process.platform === 'win32' }, async (t) => {
  const bundled = srs('geosite-alpha')
  const fixture = makeFixture(t, { bundled: { 'geosite-alpha': bundled } })
  const slowCore = writeFakeCore(fixture, 'setTimeout(() => {}, 10000)')
  const server = await mockServer(t, (req, res, p) => {
    if (p === '/github/geosite-alpha.srs') return sendBody(res, 200, srs('geosite-alpha', 200))
    return sendBody(res, 404, 'unexpected')
  })
  const logs = []
  const svc = openService(fixture, {
    now: () => T0,
    coreBin: slowCore,
    decompileTimeoutMs: 120,
    log: (msg) => logs.push(msg),
    sourceTemplates: localTemplates(server.base),
  })
  await svc.init()
  await svc.saveSettings({ source: 'github' }) // 单候选，避免失败后尝试其它镜像掩盖校验错误
  const startedAt = Date.now()
  await svc.updateOne('geosite-alpha')
  await svc._waitForIdle()
  const elapsed = Date.now() - startedAt
  const st = svc.getStatus()
  assert.equal(st.updating, false)
  assert.equal(st.lastResult.success, 0)
  assert.deepEqual(st.lastResult.failed, [{ tag: 'geosite-alpha', error: '规则集校验超时' }])
  assert.ok(elapsed >= 90, `应等待 decompile 超时，实际 ${elapsed}ms`)
  assert.ok(elapsed < 3000, `超时后应尽快拒绝，实际 ${elapsed}ms`)
  assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-alpha.srs')).equals(bundled))
  assert.deepEqual(tmpLeftovers(fixture.runtimeDir), [])
  assert.ok(logs.some((m) => m.includes('sing-box 校验失败')))
})

// ───────────────────────────── misc robustness ─────────────────────────────

test('onUpdated 抛错只 log 不破坏状态：更新仍完成，状态已持久化', async (t) => {
  const fixture = makeFixture(t, { bundled: { 'geosite-alpha': srs('geosite-alpha') } })
  const server = await mockServer(t, (req, res, p) => {
    if (p === '/jsdelivr/geosite-alpha.srs') return sendBody(res, 200, srs('geosite-alpha', 180))
    return sendBody(res, 404, 'unexpected')
  })
  const logs = []
  let calls = 0
  const svc = openService(fixture, {
    now: () => T0,
    log: (msg) => logs.push(msg),
    sourceTemplates: localTemplates(server.base),
    onUpdated: async () => {
      calls += 1
      throw new Error('callback boom')
    },
  })
  await svc.init()
  await svc.updateAll()
  await svc._waitForIdle()
  const st = svc.getStatus()
  assert.equal(st.updating, false)
  assert.equal(calls, 1)
  assert.equal(st.lastUpdate, T0_ISO)
  assert.deepEqual(st.lastResult, { kind: 'all', at: T0_ISO, success: 1, total: 1, failed: [] })
  assert.ok(fs.readFileSync(path.join(fixture.runtimeDir, 'geosite-alpha.srs')).equals(srs('geosite-alpha', 180)))
  assert.equal(readState(fixture).lastUpdate, T0_ISO)
  assert.ok(logs.some((m) => m.includes('规则集更新回调异常')), `log 应记录回调异常：${JSON.stringify(logs)}`)
})

test('init 前调用方法报 503；构造缺必填目录抛错；日志回调抛错不影响更新', async (t) => {
  const fixture = makeFixture(t, { bundled: { 'geosite-alpha': srs('geosite-alpha') } })
  const svc = openService(fixture, { now: () => T0 })
  await expectRulesetError(svc.saveSettings({ autoUpdateDays: 1 }), 503, '规则集服务尚未初始化')
  await expectRulesetError(svc.updateAll(), 503, '规则集服务尚未初始化')
  await expectRulesetError(svc.updateOne('geosite-alpha'), 503, '规则集服务尚未初始化')
  await expectRulesetError(svc.checkAutoUpdate(), 503, '规则集服务尚未初始化')
  assert.equal(svc.getStatus().updating, false)

  assert.throws(
    () => new RulesetService({ runtimeDir: fixture.runtimeDir, stateFile: fixture.stateFile }),
    (err) => err instanceof RulesetError && err.status === 500 && /bundledDir/.test(err.message),
  )
  assert.throws(
    () => new RulesetService({ bundledDir: fixture.bundledDir, runtimeDir: fixture.runtimeDir }),
    (err) => err instanceof RulesetError && err.status === 500 && /stateFile/.test(err.message),
  )

  // log 抛错不应影响更新。
  const server = await mockServer(t, (req, res, p) => {
    if (p === '/jsdelivr/geosite-alpha.srs') return sendBody(res, 200, srs('geosite-alpha', 200))
    return sendBody(res, 404, 'unexpected')
  })
  const svc2 = openService(fixture, {
    now: () => T0,
    log: () => {
      throw new Error('log boom')
    },
    sourceTemplates: localTemplates(server.base),
  })
  await svc2.init()
  await svc2.updateOne('geosite-alpha')
  await svc2._waitForIdle()
  assert.equal(svc2.getStatus().lastResult.success, 1)
  assert.equal(svc2.getStatus().updating, false)
})
