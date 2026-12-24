'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { StandaloneEngine } = require('./engine.cjs')
const { normalizeNode, parseShareLink, parseSubscriptionBody } = require('./config/nodes.cjs')
const { shareNode } = require('./config/node-share.cjs')

const uuid = '12345678-1234-1234-1234-123456789abc'
const example = 'vless://' + uuid + '@[::1]:12345?security=reality&sni=test.invalid&pbk=key&sid=1234&fp=chrome&flow=xtls-rprx-vision#Sample'

test('rebuild all supported URL families from config with no source URL', () => {
  for (const link of [
    example + '%20%23%2B',
    'vless://' + uuid + '@[::1]:12345?security=tls&type=xhttp&mode=auto&extra=%7B%22noSSEHeader%22%3Atrue%7D#AE',
    'vmess://' + uuid + '@test.invalid:8443?type=grpc&serviceName=svc&security=tls#Test',
    'trojan://p%40ss%23word@test.invalid:443?type=ws&host=a.invalid&ed=1024&path=%2Fws#Test',
    'ss://' + Buffer.from('aes-256-gcm:p:a@ss').toString('base64url') + '@test.invalid:8443?plugin=obfs-local%3Bobfs%3Dhttp#Test',
    'hy2://secret@test.invalid:9001?mport=9001-9005&obfs=salamander&obfs-password=p%23ass&up=1#Test',
    'tuic://' + uuid + ':s%40cret@[::1]:443?congestion_control=bbr&zero_rtt_handshake=1#Test',
    'anytls://test@test.invalid:1443?sni=foo.invalid#Test',
    'http-proxy://test:p%40ss@127.0.0.1:8080#Test',
    'https-proxy://test:p%40ss@127.0.0.1:8080?sni=test.invalid#Test',
    'socks5://user:p%40ss@127.0.0.1:1080#Test',
  ]) {
    const node = normalizeNode(parseShareLink(link))
    const url = shareNode(node)
    assert.ok(url, node.type)
    const parsed = normalizeNode(parseShareLink(url))
    assert.equal(parsed.name, node.name)
    assert.deepEqual(parsed.config, node.config)
  }
  const node = normalizeNode(parseShareLink(example))
  node.config.tls.certificate_public_key_sha256 = ['unsupported']
  node.shareUrl = example
  assert.equal(shareNode(node), null)
})

function setup(t) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbox-editor-'))
  const engine = new StandaloneEngine({ userDataDir, appRoot: path.resolve(__dirname, '..') })
  engine._writeRuntimeConfig = async () => {}
  t.after(async () => {
    engine.apiServer?.closeAllConnections()
    engine.apiServer?.close()
    await engine.health.stop()
    fs.rmSync(userDataDir, { recursive: true, force: true })
  })
  return engine
}

test('private API, rename + edit, stale edit rejection, restart, copy, delete', async t => {
  const engine = setup(t)
  await engine.startApiServer()
  const { node } = await engine.addNode({ link: example })
  assert.equal(node.config, undefined)
  assert.equal(node.shareUrl, undefined)
  const api = async (route, method = 'POST', body, auth = true) => {
    const res = await fetch(engine.apiBase + '/api/desktop/nodes/' + node.id + route, {
      headers: auth ? { Authorization: 'Bearer ' + engine.token } : {}, method, body: JSON.stringify(body),
    })
    assert.equal(res.headers.get('cache-control'), 'no-store')
    const value = await res.json()
    return value.data ?? value
  }
  assert.equal((await api('/details', 'POST', undefined, false)).code, 401)
  assert.equal((await api('/share', 'POST', undefined, false)).code, 401)
  assert.equal((await api('/share')).link, example)
  const details = await api('/details')
  details.config.server_port = 8443
  details.name = '新名称 + #'
  const result = await api('', 'PATCH', details)
  assert.equal(result.nodes[0].serverPort, 8443)
  assert.equal(engine.settings.selectedNode, details.name)
  assert.equal((await api('', 'PATCH', details)).code, 400)
  engine._normalizeState(JSON.parse(fs.readFileSync(engine.stateFile)))
  assert.deepEqual((await api('/details')).config, details.config)
  const { link } = await api('/share')
  assert.notEqual(link, example)
  const parsed = parseShareLink(link)
  assert.deepEqual(parsed.config, details.config)
  assert.equal(parsed.name, details.name)
  const invalid = await api('/details')
  invalid.config.server_port = 0
  assert.equal((await api('', 'PATCH', invalid)).code, 400)
  assert.equal((await api('/share')).link, link)
  assert.equal((await api('', 'DELETE')).nodes.length, 0)
  assert.equal((await api('/share')).code, 404)
})

test('local subscription edits survive provider refresh and restart without contaminating other records', async t => {
  const engine = setup(t)
  const upstream = parseSubscriptionBody(example, { retainShareUrl: true }).nodes
  engine._fetchSubscription = async () => ({ list: upstream, skipped: 0 })
  const { nodes: [node] } = await engine.addSubscription({ name: 'demo', url: 'https://example.invalid/sub' })
  assert.equal(engine.nodeDetails(node.id, true).link, example)
  const draft = engine.nodeDetails(node.id)
  draft.config.server = 'new.invalid'
  draft.config.custom_option = { preserve: true }
  await engine.updateNode(node.id, draft)
  engine._normalizeState(JSON.parse(fs.readFileSync(engine.stateFile)))
  await engine.refreshSubscription(node.subscriptionId)
  assert.deepEqual(engine.nodeDetails(node.id).config, draft.config)
  assert.equal(engine.state.nodes.length, 1)
  assert.throws(() => engine.nodeDetails(node.id, true), /无损/)
  upstream[0] = parseShareLink(example.replace('[::1]', 'other.invalid'))
  await engine.refreshSubscription(node.subscriptionId)
  assert.equal(engine.state.nodes.length, 2)
  assert.deepEqual(engine.nodeDetails(node.id).config, draft.config)
  await engine.deleteNode(node.id)
  assert.equal(engine.state.nodes.length, 1)
})

test('identical display names keep unique selector tags and exact URL names after editing or refreshing', async t => {
  const engine = setup(t)
  const { node: first } = await engine.addNode({ link: example })
  const duplicate = example.replace('12345?', '23456?')
  engine._fetchSubscription = async () => ({ list: parseSubscriptionBody(duplicate, { retainShareUrl: true }).nodes, skipped: 0 })
  const { nodes: [, second] } = await engine.addSubscription({ name: 'demo', url: 'https://example.invalid/sub' })
  assert.notEqual(first.name, second.name)
  assert.equal(second.displayName, first.name)
  engine.settings.selectedNode = second.name
  await engine.refreshSubscription(second.subscriptionId)
  assert.equal(engine.nodeDetails(second.id, true).link, duplicate)
  const draft = engine.nodeDetails(second.id)
  assert.equal(draft.name, first.name)
  draft.config.server_port = 34567
  await engine.updateNode(second.id, draft)
  engine._normalizeState(JSON.parse(fs.readFileSync(engine.stateFile)))
  await engine.refreshSubscription(second.subscriptionId)
  assert.equal(engine.settings.selectedNode, second.name)
  assert.equal(engine._selectedNode().id, second.id)
  const exported = parseShareLink(engine.nodeDetails(second.id, true).link)
  assert.equal(exported.name, first.name)
  assert.equal(exported.serverPort, 34567)
  assert.equal(engine.nodeDetails(first.id, true).link, example)
})

test('manual TLS defaults have an equivalent URL for each form protocol', async t => {
  const engine = setup(t)
  for (const [type, credentials] of Object.entries({
    vless: { uuid }, vmess: { uuid }, trojan: { password: 'secret' },
    hysteria2: { password: 'secret' }, tuic: { uuid, password: 'secret' },
  })) {
    const { node } = await engine.addNode({
      type, name: type, server: 'demo.invalid', serverPort: 443,
      config: { ...credentials, tls_enabled: true, tls_insecure: false },
    })
    const exported = parseShareLink(engine.nodeDetails(node.id, true).link)
    assert.equal(exported.type, type)
    assert.equal(exported.config.tls.server_name, 'demo.invalid')
    assert.equal(!!exported.config.tls.insecure, false)
  }
})
