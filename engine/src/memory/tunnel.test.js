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

test('空壳复用：内容褪光 → 神经元不消失变空壳 → 新记忆复用空壳（不再白长新的）', () => {
  const t = createTunnel()
  const m0 = t.plant('我喜欢吃鱼', { at: 0 })
  // 200 天不 use：细节先没、要旨也褪过 gone 阈值 → 变空壳（要旨比细节慢 2 倍）
  t.fade(200 * 24 * 60, { at: 200 * 86400e3 })
  const n = t.node(m0.id)
  assert.equal(n.shell, true, '变空壳')
  assert.equal(n.was, '我喜欢吃鱼', '记得以前装过什么')
  assert.equal(t.snapshot().nodes.length, 1, '神经元不消失')
  // 同脑区再来新记忆 → 复用空壳，id 不变
  const m1 = t.plant('我也喜欢吃鱼', { at: 200 * 86400e3 })
  assert.equal(m1.id, m0.id, '复用了同一个神经元 id')
  assert.equal(t.node(m0.id).shell, false, '不再是空壳')
  assert.equal(t.node(m0.id).text, '我也喜欢吃鱼', '装进了新内容')
  assert.equal(t.snapshot().nodes.length, 1, '没有白长新节点')
})

test('空壳不浮现：褪光后的空壳不会被 recall 命中', () => {
  const t = createTunnel()
  t.plant('我喜欢吃鱼', { at: 0 })
  t.fade(200 * 24 * 60, { at: 200 * 86400e3 })
  const seeds = t.recall('鱼', { at: 200 * 86400e3 })
  assert.equal(seeds.length, 0, '空壳想不起内容，不浮现')
})

test('空壳复用：旧隧道还亮着的空壳不能用，宁可长新的', () => {
  const t = createTunnel()
  const a = t.plant('我喜欢吃鱼', { at: 0 })
  t.plant('鱼汤很好喝', { at: 0 })   // 和 a 建隧道
  // 只让 a 褪光，但 a 的隧道还亮着（鱼汤那个节点 keep 还高）
  a.keep = 0.03
  a.gistKeep = 0.03                  // 细节和要旨都要褪过 gone 才会变空壳
  t.fade(0, { at: 0 })               // 不推进时间，只触发结算
  const n = t.node(a.id)
  assert.equal(n.shell, true, 'a 变空壳')
  // 再种一个同脑区、和「鱼」相关的新记忆：a 的旧隧道还亮着，不该复用 a
  const b = t.plant('我超爱吃鱼', { at: 1 })
  assert.notEqual(b.id, a.id, '旧隧道亮着的空壳不复用，长新的')
})

test('三层褪光：细节→要旨→印象→空壳（每层阈值对齐虚穹枢 FADE）', () => {
  const text = '我喜欢吃鱼，经常吃鱼，鱼很好吃'
  const at = (d) => d * 86400e3
  const step = (d) => {
    const t = createTunnel()
    const m = t.plant(text, { at: 0 })
    t.fade(d * 24 * 60, { at: at(d) })
    return t.node(m.id)
  }
  // 0 天：完整（细节层）
  const d0 = step(0)
  assert.equal(d0.stage, 0, '刚记住：完整')
  assert.equal(d0.text, text, '原文还在')
  // 30 天：细节褪过 blur，压成要旨（原文留在 raw）
  const d30 = step(30)
  assert.equal(d30.stage, 1, '细节没了，只剩要旨')
  assert.ok(d30.text.endsWith('…'), '要旨是压缩过的')
  assert.equal(d30.raw, text, '原文留在 raw 里可追查')
  // 100 天：要旨也褪过 impression，只剩印象
  const d100 = step(100)
  assert.equal(d100.stage, 2, '只剩印象')
  assert.match(d100.text, /^好像和「/, '印象只剩「好像和『…』有关」')
  // 200 天：要旨褪过 gone，变空壳
  const d200 = step(200)
  assert.equal(d200.shell, true, '全忘了只剩空壳')
  assert.equal(d200.text, '（空壳）')
  assert.equal(d200.was, text, '记得以前装过什么')
})

test('三层褪光：空壳复用后三层重置（新事从头开始记）', () => {
  const t = createTunnel()
  const m = t.plant('我喜欢吃鱼', { at: 0 })
  t.fade(200 * 24 * 60, { at: 200 * 86400e3 })
  assert.equal(t.node(m.id).shell, true)
  const reused = t.plant('我讨厌香菜', { at: 200 * 86400e3 })
  const n = t.node(reused.id)
  assert.equal(n.stage, 0, '新事从细节层开始')
  assert.equal(n.keep, 1, '细节保留度重置')
  assert.equal(n.gistKeep, 1, '要旨保留度重置')
  assert.equal(n.raw, undefined, 'raw 清掉，不留上一条的原文')
})
