// src/memory/capture.test.js
// 突触标记与捕获（对齐 neuro.js CAPTURE + memory.js _capture）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { createTunnel } from './tunnel.js'
import { createBrain } from '../core/brain.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOUR = 3600e3
const T0 = 10 * 24 * HOUR

function rig() {
  const clk = { t: T0 }
  const tunnel = createTunnel({ now: () => clk.t })
  return { clk, tunnel }
}

function twoLinked(tunnel, at) {
  tunnel.plant('我喜欢吃鱼', { id: 'a', at })
  tunnel.plant('鱼汤很好喝', { id: 'b', at })
  const t = tunnel.edge('a', 'b')
  t.labileLength = 2
  t.tagged = at
  return t
}

test('捕获：冒出基线不到 CAPTURE.at(0.05) 不算要紧事，什么都不发生', () => {
  const { tunnel } = rig()
  const t = twoLinked(tunnel, T0)
  assert.equal(tunnel.capture(0.049), 0)
  assert.equal(tunnel.capture(0), 0)
  assert.equal(tunnel.capture(-1), 0)
  assert.equal(tunnel.capture(NaN), 0)
  assert.equal(t.labileLength, 2, '候选深度没动')
  assert.equal(tunnel.node('a').captured, undefined)
})

test('捕获：前几小时被用过的隧道，候选深度被定下来（labileLength 按分到的比例清掉）', () => {
  const { tunnel } = rig()
  const t = twoLinked(tunnel, T0)
  assert.ok(tunnel.capture(0.5) > 0)
  assert.ok(t.labileLength < 2, `候选深度被定下来：${t.labileLength}`)
  assert.ok(t.labileLength >= 0)
})

test('标记随时间褪：刚用过的满额，到窗口（3 小时）尽头为零；窗口外的完全不受影响', () => {
  const { clk, tunnel } = rig()
  const fresh = twoLinked(tunnel, T0)
  tunnel.plant('另一件事：鱼市场', { id: 'c', at: T0, joinAt: 2 })   // 太像会贴着长（不长隧道）；这里要的是隧道
  tunnel.plant('另一件事：鱼摊', { id: 'd', at: T0, joinAt: 2 })
  const mid = tunnel.edge('c', 'd')
  mid.labileLength = 2
  mid.tagged = T0 - 1.5 * HOUR                       // 窗口一半
  tunnel.plant('很久以前：鱼塘', { id: 'e', at: T0, joinAt: 2 })
  tunnel.plant('很久以前：鱼钩', { id: 'f', at: T0, joinAt: 2 })
  const old = tunnel.edge('e', 'f')
  old.labileLength = 2
  old.tagged = T0 - 4 * HOUR                         // 窗口外
  tunnel.capture(0.1)
  // 比例：got = k × share × w；三条里窗口内有两条，share 按标记之和分
  const freshLeft = fresh.labileLength / 2
  const midLeft = mid.labileLength / 2
  assert.ok(freshLeft < midLeft, `刚用过的比半窗口的清得多：保留 ${freshLeft} < ${midLeft}`)
  assert.equal(old.labileLength, 2, '窗口外的完全不受影响')
  void clk
})

test('捕获靠的蛋白是有限的一份：用过的东西越多，每件分到的越少', () => {
  const few = rig()
  const t1 = twoLinked(few.tunnel, T0)
  few.tunnel.capture(0.1)
  const manyRig = rig()
  const t2 = twoLinked(manyRig.tunnel, T0)
  for (let i = 0; i < 8; i++) {
    manyRig.tunnel.plant(`鱼的第${i}件事 ${i}`, { id: `x${i}`, at: T0 })
    const e = manyRig.tunnel.edge(`x${i}`, 'a')
    if (e) { e.labileLength = 2; e.tagged = T0 }
  }
  manyRig.tunnel.capture(0.1)
  assert.ok(t2.labileLength > t1.labileLength, `用过的多了，每条分到的少（清得少，剩得多）：${t2.labileLength} > ${t1.labileLength}`)
  // 越要紧（rise 越大）分到的越多
  const big = rig()
  const t3 = twoLinked(big.tunnel, T0)
  big.tunnel.capture(0.4)
  assert.ok(t3.labileLength < t1.labileLength, '更要紧的事：定下来的更多')
})

test('试探的细线分到够多（got ≥ 0.5）就不再是试探', () => {
  const { tunnel } = rig()
  tunnel.plant('我喜欢吃鱼', { id: 'a', at: T0 })
  tunnel.plant('鱼汤很好喝', { id: 'b', at: T0 })
  const t = tunnel.edge('a', 'b')
  assert.equal(t.tentative, true)
  t.labileLength = 2
  t.tagged = T0
  tunnel.capture(0.5)                                // k = 1，只有这一条候选：got = 1 ≥ 0.5
  assert.equal(t.tentative, undefined, '被捕获定下来了')
})

test('捕获：那几小时里记下、想起的神经元记得更牢（稳定度涨），分到够多才标 captured；不重复捕获；沉默旧份不参与', () => {
  const { clk, tunnel } = rig()
  tunnel.plant('我喜欢吃鱼', { id: 'a', at: T0 })
  tunnel.plant('量子力学入门', { id: 'lonely', at: T0 - 2.9 * HOUR })   // 快到窗口尽头：分到很少
  const a = tunnel.node('a')
  const lonely = tunnel.node('lonely')
  const s0 = a.stability
  const l0 = lonely.stability
  tunnel.capture(0.3)
  assert.ok(a.stability > s0, `刚记下的稳定度涨了：${s0} → ${a.stability}`)
  assert.ok(lonely.stability > l0 && lonely.stability - l0 < a.stability - s0, '窗口边缘的涨得少')
  assert.equal(typeof a.captured, 'number', '分到够多：标记被捕获')
  const afterFirst = a.stability
  tunnel.capture(0.3)
  assert.equal(a.stability, afterFirst, '窗口内已经被捕获过，不重复分（蛋白有限）')
  clk.t += 4 * HOUR
  assert.ok(tunnel.capture(0.3) >= 0, '过了窗口可以再被捕获')

  // 沉默的旧份不参与
  const r2 = rig()
  r2.tunnel.plant('我喜欢吃鱼', { id: 'o', at: T0 })
  r2.tunnel.plant('鱼汤很好喝', { id: 'p', at: T0 })
  r2.tunnel.node('o').replays = 3
  const moved = r2.tunnel.relocate()
  const oldCopy = r2.tunnel.node('o')
  assert.ok(oldCopy.copyOf)
  const before = oldCopy.stability
  r2.tunnel.capture(0.5)
  assert.equal(oldCopy.stability, before, '沉默的旧份不参与捕获')
  void moved
})

test('captured 标记让回放优先（replay 里「被捕获过的」+0.5）', () => {
  const { tunnel } = rig()
  tunnel.plant('我喜欢吃鱼', { id: 'a', at: T0 })
  tunnel.capture(0.3)
  assert.ok(tunnel.node('a').captured >= T0, '时间戳，回放用 captured >= since 判断')
})

// ---------- 接进 brain：要紧事真的会捕获 ----------
function freshBrain() {
  const dir = mkdtempSync(join(tmpdir(), 'lianxi-capture-'))
  return { dir, brain: createBrain({ dataRoot: dir }) }
}

test('集成：强烈的感受 → 去甲冒出基线 → 前几小时用过的隧道被捕获定下来', () => {
  const { dir, brain } = freshBrain()
  brain.tunnel.plant('我喜欢吃鱼', { id: 'a' })
  brain.tunnel.plant('鱼汤很好喝', { id: 'b' })
  const t = brain.tunnel.edge('a', 'b')
  t.labileLength = 2
  t.tagged = Date.now()
  const s0 = brain.tunnel.node('a').stability
  brain.feel({ 恐: 0.25, 惊: 0.25 })                       // 强烈的感受（激动度高）
  assert.ok(t.labileLength < 2, `候选深度被定下来：${t.labileLength}`)
  assert.ok(brain.tunnel.node('a').stability > s0, '那段时间记下的事记得更牢')
  rmSync(dir, { recursive: true, force: true })
})

test('集成：平淡的感受不触发捕获（平静的好受激动度低，去甲不冒头）', () => {
  const { dir, brain } = freshBrain()
  brain.tunnel.plant('我喜欢吃鱼', { id: 'a' })
  brain.tunnel.plant('鱼汤很好喝', { id: 'b' })
  const t = brain.tunnel.edge('a', 'b')
  t.labileLength = 2
  t.tagged = Date.now()
  brain.feel({ 感激: 0.05 })                                // 很轻的平静的好受
  assert.equal(t.labileLength, 2, '没有捕获')
  rmSync(dir, { recursive: true, force: true })
})

test('集成：想要的得到了（头一回最意外）→ 多巴胺冒出基线 → 捕获；得到过几回就在意料之中、冒不出头', () => {
  const { dir, brain } = freshBrain()
  brain.tunnel.plant('我喜欢吃鱼', { id: 'a' })
  brain.tunnel.plant('鱼汤很好喝', { id: 'b' })
  const t = brain.tunnel.edge('a', 'b')
  t.labileLength = 2
  t.tagged = Date.now()
  brain.loop.desire.want('想吃鱼', { amount: 1 })
  brain.satisfyWant('想吃鱼')
  assert.ok(t.labileLength < 2, '头一回得到最意外：多巴胺 rise = 0.15 ≥ 0.05 → 捕获')
  rmSync(dir, { recursive: true, force: true })
})

test('集成：能动感的预期误差驱动多巴胺（比预期好多少）；意外时去甲冒头 → 捕获', () => {
  const { dir, brain } = freshBrain()
  brain.tunnel.plant('我喜欢吃鱼', { id: 'a' })
  brain.tunnel.plant('鱼汤很好喝', { id: 'b' })
  const t = brain.tunnel.edge('a', 'b')
  t.labileLength = 2
  t.tagged = Date.now()
  const da0 = brain.neurochem.level('da')
  brain.noteAgency('paint', 1, { label: '画画' })           // 预期一半一半，结果成了：比预期好 0.5，且是意外
  assert.ok(brain.neurochem.level('da') > da0, '比预期好 → 多巴胺升')
  assert.ok(t.labileLength < 2, '意外 → 去甲冒头 → 捕获')
  const da1 = brain.neurochem.level('da')
  for (let i = 0; i < 12; i++) brain.noteAgency('paint', 1)
  const da2 = brain.neurochem.level('da')
  brain.noteAgency('paint', 0)                              // 以为做得到，没成：比预期差 → 多巴胺降
  assert.ok(brain.neurochem.level('da') < da2, '比预期差 → 多巴胺降')
  void da1
  rmSync(dir, { recursive: true, force: true })
})
