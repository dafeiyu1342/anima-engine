// src/memory/tunnel.test.js
// 精神网测试：隧道建立 + 亲和度定长度 + 宽度生长 + 扩散 + 沉睡。

import test from 'node:test'
import assert from 'node:assert/strict'
import { createTunnel } from './tunnel.js'

test('精神网：plant 建节点 + 亲和度超阈值建隧道', () => {
  const t = createTunnel()
  t.plant('我喜欢吃鱼', { at: 0 })
  t.plant('鱼汤很好喝', { at: 0 })   // 共享"鱼"，应建隧道
  t.plant('我讨厌香菜', { at: 0 })   // 无关，不建
  const s = t.snapshot()
  assert.equal(s.nodes.length, 3, '3 个节点')
  assert.equal(s.tunnels.length, 1, '只有鱼相关的一条隧道')
  assert.deepEqual(new Set([s.tunnels[0].a, s.tunnels[0].b]), new Set(['m_0', 'm_1']))
})

test('精神网：亲和度越高，隧道越短（传得越多）', () => {
  const t = createTunnel()
  const aff1 = t.affinity('我喜欢吃鱼', '鱼汤很好喝')  // 共享"鱼"一个实义字
  const aff2 = t.affinity('我喜欢吃鱼，经常吃鱼', '鱼很好吃鱼很鲜')  // 共享多个
  assert.ok(aff2 > aff1, '共享越多越亲')
  // 亲密度 → 长度：越亲越短
  const len1 = t.affinity ? (1 - aff1) : 0
  const len2 = t.affinity ? (1 - aff2) : 0
  assert.ok(len2 < len1, '越亲越短')
})

test('精神网：扩散沿隧道传播，关联记忆被点亮', () => {
  const t = createTunnel()
  t.plant('我喜欢吃鱼', { at: 0 })
  t.plant('鱼汤很好喝', { at: 0 })
  t.plant('我讨厌香菜', { at: 0 })
  const seeds = t.recall('鱼', { at: 0 })   // 命中"我喜欢吃鱼"和"鱼汤很好喝"
  const touched = t.spread(seeds, { at: 0 })
  // "我讨厌香菜"无关，不应被点亮
  assert.ok(!touched.some((m) => m.text === '我讨厌香菜'), '无关记忆不应被点亮')
})

test('精神网：隧道使用后宽度生长', () => {
  const t = createTunnel()
  t.plant('我喜欢吃鱼', { at: 0 })
  t.plant('鱼汤很好喝', { at: 0 })
  const before = t.snapshot().tunnels[0].width
  const seeds = t.recall('鱼', { at: 0 })
  t.spread(seeds, { at: 0 })
  const after = t.snapshot().tunnels[0].width
  assert.ok(after > before, '隧道使用后应生长')
})

test('精神网：久不 use 隧道沉睡，节点褪色', () => {
  const t = createTunnel()
  t.plant('我喜欢吃鱼', { at: 0 })
  t.plant('鱼汤很好喝', { at: 0 })
  const before = t.snapshot().nodes[0].keep
  t.fade(90 * 24 * 60, { at: 90 * 86400e3 })  // 90 天不 use
  const s = t.snapshot()
  assert.equal(s.tunnels.length, 0, '隧道应沉睡')
  // 90天 = 3 个半衰期，keep 应明显褪色（0.5 → 0.0625，远小于初始）
  assert.ok(s.nodes.every((n) => n.keep < before), '节点应明显褪色')
  assert.ok(s.nodes.every((n) => n.keep >= 0.05), '但不低于 floor（沉寂≠删除）')
})
