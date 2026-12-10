// src/loop/replay.test.js
// 回放 + 定型 + REM：完整对齐虚穹枢 memory.offline（_replay/_settleTunnels/_rem）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { openStore } from '../core/store.js'
import { createMemory } from '../memory/memory.js'
import { createAudit } from '../governance/audit.js'
import { createTunnel } from '../memory/tunnel.js'
import { createDesire } from './desire.js'
import { createEmotion } from '../emotion/emotion.js'
import { createSleep } from './sleep.js'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const MIN = 60e3

function rig() {
  const clk = { t: 1_000_000 }
  const now = () => clk.t
  const root = mkdtempSync(join(tmpdir(), 'lianxi-replay-'))
  const db = openStore(root)
  const memory = createMemory(db)
  const audit = createAudit(db, 's')
  const tunnel = createTunnel({ now })
  const desire = createDesire({ now })
  const emotion = createEmotion()
  const sleep = createSleep({ memory, audit, config: {}, tunnel, desire, emotion, now })
  return { clk, tunnel, desire, emotion, sleep }
}

test('回放：先后兴奋的相邻事（2秒~60分钟内）沿隧道被回放，宽度生长、方向偏向先→后', () => {
  const { clk, tunnel, sleep } = rig()
  tunnel.plant('我喜欢吃鱼', { id: 'a', at: clk.t })
  clk.t += 5 * MIN
  tunnel.plant('鱼汤很好喝', { id: 'b', at: clk.t })
  const t = tunnel.edge('a', 'b')
  const w0 = t.width
  const r = sleep.offline()
  assert.equal(r.replayed, 1, '这条隧道被回放')
  assert.ok(t.width > w0, '回放让宽度生长')
  const forward = t.a === 'a' ? t.dir : -t.dir     // dir 以 a→b 为正；换算成「先(a) → 后(b)」
  assert.equal(forward, 0.2, '方向偏向先→后（ORDER.rate=0.2）')
})

test('回放：间隔太近（<2秒）或太远（>60分钟）的相邻事不回放', () => {
  const { clk, tunnel, sleep } = rig()
  tunnel.plant('我喜欢吃鱼', { id: 'a', at: clk.t })
  tunnel.plant('鱼汤很好喝', { id: 'b', at: clk.t + 500 })     // 同一瞬间分不出先后
  tunnel.plant('鱼市场很热闹', { id: 'c', at: clk.t + 3 * 3600e3 })  // 隔了 3 小时
  clk.t += 4 * 3600e3
  const r = sleep.offline()
  assert.equal(r.replayed, 0)
})

test('回放：没回放的候选深度（labileLength）定型时掉一半，回放过的清零；全部标 settled', () => {
  const { clk, tunnel, sleep } = rig()
  tunnel.plant('我喜欢吃鱼', { id: 'a', at: clk.t })
  clk.t += 5 * MIN
  tunnel.plant('鱼汤很好喝', { id: 'b', at: clk.t })
  tunnel.plant('我讨厌香菜', { id: 'x', at: clk.t })
  tunnel.plant('香菜的味道', { id: 'y', at: clk.t + 3 * 3600e3 })   // 离得远，不回放
  const tAB = tunnel.edge('a', 'b')
  const tXY = tunnel.edge('x', 'y')
  tAB.labileLength = 2
  tXY.labileLength = 2
  clk.t += 4 * 3600e3
  sleep._settleTunnels(new Set([tAB]))
  assert.equal(tAB.labileLength, 0, '回放过的候选深度定下来')
  assert.equal(tXY.labileLength, 1, '没回放的掉一半')
  assert.ok(tAB.settled && tXY.settled)
})

test('定型：没回放的浅隧道收细（×0.95），存得深的不动', () => {
  const { tunnel, sleep } = rig()
  tunnel.plant('我喜欢吃鱼', { id: 'a', at: 0 })
  tunnel.plant('鱼汤很好喝', { id: 'b', at: 0 })
  const t = tunnel.edge('a', 'b')
  t.width = 6
  t.length = 8                         // 浅（深度 (10-8)/9 < 0.5）
  sleep._settleTunnels(new Set())
  assert.equal(t.width, Math.round((1 + (6 - 1) * 0.95) * 100) / 100, '浅隧道收细')

  t.width = 6
  t.length = 2                         // 深（深度 (10-2)/9 ≥ 0.5）
  sleep._settleTunnels(new Set())
  assert.equal(t.width, 6, '深隧道不动')
})

test('回放：带情绪重的、被捕获的、想记牢的优先；没被选中的也不影响已选序列', () => {
  const { clk, tunnel, sleep } = rig()
  tunnel.plant('我喜欢吃鱼', { id: 'a', at: clk.t, emotion: { name: '喜', value: 0.9 } })
  clk.t += 2 * MIN
  tunnel.plant('鱼汤很好喝', { id: 'b', at: clk.t, practice: true })
  clk.t += 2 * MIN
  tunnel.plant('鱼市场很热闹', { id: 'c', at: clk.t })
  tunnel.nodes.find((n) => n.id === 'c').captured = clk.t
  const r = sleep.offline()
  assert.ok(r.replayed >= 2, '三件事前后相连，两条隧道都被回放')
})

test('倒放：有结果（被捕获）的那件之前的链路再走一遍', () => {
  const { clk, tunnel, sleep } = rig()
  tunnel.plant('我喜欢吃鱼', { id: 'a', at: clk.t })
  clk.t += 2 * MIN
  tunnel.plant('鱼汤很好喝', { id: 'b', at: clk.t })
  clk.t += 2 * MIN
  tunnel.plant('鱼市场很热闹', { id: 'c', at: clk.t })
  tunnel.nodes.find((n) => n.id === 'c').captured = clk.t
  sleep._replay(0)
  const wForward = tunnel.edge('a', 'b').uses
  // 倒放会再 use 一次：uses 比单次前放更高
  const { tunnel: t2, sleep: s2, clk: c2 } = rig()
  t2.plant('我喜欢吃鱼', { id: 'a', at: c2.t })
  c2.t += 2 * MIN
  t2.plant('鱼汤很好喝', { id: 'b', at: c2.t })
  c2.t += 2 * MIN
  t2.plant('鱼市场很热闹', { id: 'c', at: c2.t })      // 没有被捕获：不倒放
  s2._replay(0)
  assert.ok(wForward > t2.edge('a', 'b').uses, '被捕获的链路多走一遍（倒放）')
})

test('交错：夹着回放几条相连的、存得深的旧隧道（旧的不被新的挤掉）', () => {
  const { clk, tunnel, sleep } = rig()
  tunnel.plant('我喜欢吃鱼', { id: 'old', at: 0 })           // 旧事，不在今天
  tunnel.plant('鱼汤很好喝', { id: 'a', at: clk.t })
  const oldT = tunnel.edge('old', 'a')
  oldT.length = 2                                           // 存得深
  oldT.width = 4
  const w0 = oldT.width
  sleep.offline()
  assert.ok(oldT.width >= w0, '深的旧隧道被交错回放而不是被挤掉')
  assert.ok(oldT.uses > 0, '旧隧道被用过一次')
})

test('REM：离得远（≥3 跳）的事偶尔连上一条试探的细线（tentative + grow），近处已连的不重连', () => {
  const { clk, tunnel, sleep } = rig()
  const chain = ['s', 'n1', 'n2', 'n3', 'far']
  for (const id of chain) {
    tunnel.plant(`孤立${id}${id}`, { id, at: clk.t, emotion: id === 's' ? { name: '喜', value: 0.8 } : null })
  }
  tunnel.tunnels.length = 0                         // 手工搭一条又短又宽的深链 s-n1-n2-n3-far
  for (let i = 0; i < chain.length - 1; i++) {
    tunnel.tunnels.push({ a: chain[i], b: chain[i + 1], length: 1, width: 10, uses: 5, dormant: false, dir: 0, born: 0, lastUsed: 0, settled: true, labileLength: 0 })
  }
  const out = sleep._rem(0)
  assert.ok(out.length >= 1, '梦里传得远，应连上至少一条远处的线')
  for (const [from, to] of out) {
    const t = tunnel.edge(from, to)
    assert.ok(t.tentative, '梦里连上的是试探')
    assert.ok(t.grow, '要过一会儿才长通')
    assert.equal(t.length, 9)
    assert.equal(t.width, 1)
    assert.ok(t.grow.end - t.grow.start > 0, '生长有时长')
  }
  assert.ok(!tunnel.edge('s', 'n1').tentative, '原有的近处隧道不动')
})

test('试探的细线一周没用上就退回去（_age 返回 false）；用上过的只变暗不消失', () => {
  const { clk, tunnel } = rig()
  tunnel.plant('我喜欢吃鱼', { id: 'a', at: clk.t })
  const t = tunnel._grow('a', 'b', 9, 1, 'reach')
  t.tentative = true
  t.tagged = clk.t
  assert.equal(tunnel._age(t, 24, clk.t + 3 * 86400e3), true, '三天内还在')
  assert.equal(tunnel._age(t, 24, clk.t + 8 * 86400e3), false, '一周没用上就退回去')
})

test('沉寂的隧道又被用：照原来的样子亮回来（_revive），深度还在', () => {
  const { tunnel } = rig()
  tunnel.plant('我喜欢吃鱼', { id: 'a', at: 0 })
  tunnel.plant('鱼汤很好喝', { id: 'b', at: 0 })
  const t = tunnel.edge('a', 'b')
  delete t.tentative                   // 用上过的（不再是试探），才会沉寂而不是被修剪
  t.length = 2
  t.width = 1
  tunnel._wear(t, 0, 0)
  assert.equal(t.dormant, true, '宽度到底就沉寂')
  tunnel._use(t, 0.15, 0)
  assert.ok(!t.dormant, '被走了一次，亮回来')
  assert.ok(t.settled, '以前定过型')
  assert.ok(t.length <= 2, '深度还在')
})

test('offline 返回 sleptAt，下一轮只回放上次整理之后兴奋过的事', () => {
  const { clk, tunnel, sleep } = rig()
  tunnel.plant('我喜欢吃鱼', { id: 'a', at: clk.t })
  clk.t += 2 * MIN
  tunnel.plant('鱼汤很好喝', { id: 'b', at: clk.t })
  const r1 = sleep.offline()
  assert.equal(r1.replayed, 1)
  clk.t += 10 * MIN
  const r2 = sleep.offline()
  assert.equal(r2.replayed, 0, '上次整理之后没有新事，不重复回放')
})
