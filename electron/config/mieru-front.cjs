'use strict'

// Fronts are a local subscription preference. Never accept a provider's
// detour, store a tag as an identity, or change the default selector.
const { runtimeOutbound, nodeDedupeKey } = require('./nodes.cjs')
const snapshot = Symbol('Mieru front at probe start')
function resolve(state) {
  const fronts = new Map()
  const nodes = new Map((state.nodes || []).map(n => [n.id, n]))
  for (const s of state.subscriptions || []) {
    if (!s.mieruFrontId) continue
    const n = nodes.get(s.mieruFrontId)
    if (!n || n.enabled === false || n.type !== 'vless' || n.subscriptionId !== s.id || n.config?.detour)
      throw Error('Mieru 前置节点失效，请先调整订阅前置')
    fronts.set(s.id, n)
  }
  return fronts
}

function frontFor(fronts, node) {
  if (node.type !== 'mieru') return
  const front = fronts.get(node.subscriptionId)
  if (front && node.config?.detour) throw Error('Mieru 节点已有前置链，不能重复配置')
  return front
}

function testNode(fronts, node) {
  const copy = structuredClone(node)
  const front = frontFor(fronts, node)
  if (node.type === 'mieru') copy[snapshot] = front ? structuredClone(front) : null
  return copy
}

function unchanged(fronts, node, target) {
  if (!(snapshot in node)) return true
  const before = node[snapshot], after = frontFor(fronts, target)
  return !before ? !after : before.id === after?.id && nodeDedupeKey(before) === nodeDedupeKey(after)
}

function testOutbounds(nodes) {
  const extra = new Map()
  const targets = nodes.map((node, i) => {
    const outbound = { ...runtimeOutbound(node), tag: 'out-' + i }
    const front = node[snapshot]
    if (front) {
      if (!extra.has(front.id)) extra.set(front.id, { ...runtimeOutbound(front), tag: 'front-' + i })
      outbound.detour = extra.get(front.id).tag
    }
    return outbound
  })
  return targets.concat([...extra.values()])
}
module.exports = {resolve, frontFor, testNode, testOutbounds, unchanged}
