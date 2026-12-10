// src/core/veto-sleep.test.js
// 睡眠否决（规格 v1.3 G6 第三时机 + §3.4 铁律①②）。
//
// 验收：V18（否决不影响 tick）+ 铁律②（熬过头是生命维持，不能否决）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBrain } from './brain.js'

const HOUR = 3600e3

function fresh() {
  const dir = mkdtempSync(join(tmpdir(), 'lianxi-veto-sleep-'))
  const brain = createBrain({ dataRoot: dir })
  return { dir, brain, done: () => rmSync(dir, { recursive: true, force: true }) }
}

/** 把身体调进「困到快撑不住、但还没熬过头」的窗口：pressure ∈ [1.5, 1.6)。 */
function intoSleepWindow(brain) {
  for (let h = 20; h <= 34; h += 0.25) {
    brain.clock.loadState({ ...brain.clock.snapshot(), awakeMs: h * HOUR })
    const p = brain.clock.pressure()
    if (p >= 1.52 && p < 1.58) return p
  }
  throw new Error('找不到「困但没熬过头」的窗口')
}

test('G6：困了但没熬过头，脑可以否决睡觉（不睡）', () => {
  const { brain, done } = fresh()
  try {
    intoSleepWindow(brain)
    const r = brain.maybeSleep({ vetoSleep: () => true })
    assert.ok(r && r.vetoed === true, `应被否决：${JSON.stringify(r)}`)
    assert.equal(r.reason, 'sleep-vetoed')
    assert.equal(brain.clock.snapshot().asleep, false, '没睡')
  } finally { done() }
})

test('铁律②：熬过头是生命维持，不能再否决——照样睡', async () => {
  const { brain, done } = fresh()
  try {
    // 熬过头：pressure ≥ overTired(1.6)
    brain.clock.loadState({ ...brain.clock.snapshot(), awakeMs: 30 * HOUR })
    assert.ok(brain.clock.pressure() >= 1.6, `pressure=${brain.clock.pressure()}`)
    const r = brain.maybeSleep({ vetoSleep: () => true })
    assert.ok(r && typeof r.then === 'function', '熬过头 → 放行去睡（返回 sleepCycle 的 promise）')
    await r
  } finally { done() }
})

test('铁律①：意志力耗尽，否决失效——照样睡', async () => {
  const { brain, done } = fresh()
  try {
    brain.willpower.loadState({ limit: 0 })   // 0 = 没有否决配额
    intoSleepWindow(brain)
    const r = brain.maybeSleep({ vetoSleep: () => true })
    assert.ok(r && typeof r.then === 'function', '意志力耗尽 → 放行去睡')
    await r
  } finally { done() }
})

test('V18：否决睡眠不影响 tick 的生命维持纯计算', async () => {
  const { brain, done } = fresh()
  try {
    intoSleepWindow(brain)
    const before = brain.clock.snapshot()
    const vetoed = brain.maybeSleep({ vetoSleep: () => true })
    assert.ok(vetoed && vetoed.vetoed, '被否决没睡')
    // 否决后，tickAll 照样跑：情绪/神经化学/身体时钟随真实时间演化
    const r = await brain.tickAll({ at: Date.now() + 60e3 })
    assert.ok(r === null || r === undefined, 'tickAll 正常返回，不被否决影响')
    const after = brain.clock.snapshot()
    assert.ok(after.livedMs >= before.livedMs, '身体时钟照常走了')
  } finally { done() }
})

test('不传 vetoSleep：困了照常睡，不消耗意志力', async () => {
  const { brain, done } = fresh()
  try {
    intoSleepWindow(brain)
    const r = brain.maybeSleep()
    assert.ok(r && typeof r.then === 'function', '不否决 → 直接睡')
    await r
    assert.equal(brain.willpower.remaining(), 3, '不否决就不耗意志力')
  } finally { done() }
})
