// src/loop/loop.test.js
// 闭环内循环测试：三输入 urge + 醒来选事 + 歇 + 欲望。

import test from 'node:test'
import assert from 'node:assert/strict'
import { createLoop } from './loop.js'

test('闭环：urge 由三输入合成（restless/promised/desire）', () => {
  let t = 0
  const loop = createLoop({ now: () => t, random: () => 0.99 })  // 永不命中，只看 urge
  assert.equal(loop.urge(), 0, '三输入都 0 时 urge=0')

  loop.setRestless(0.5)
  assert.ok(loop.urge() > 0, 'restless 让 urge 上升')

  loop.setPromised(true)
  assert.ok(loop.urge() > 0.5, 'promised 让 urge 更高')

  loop.want('想喝奶茶', { strength: 0.8 })
  assert.ok(loop.urge() > 0.8, '欲望让 urge 更高')
})

test('闭环：urge 超阈值 + 概率命中 → 醒来选事', () => {
  let t = 0
  const loop = createLoop({ now: () => t, random: () => 0 })  // 一定命中
  loop.setPromised(true)
  const r = loop.tick()
  assert.equal(r.state, 'awake')
  assert.equal(r.reason, 'urge')
  assert.ok(r.action, '醒来应有事做')
  assert.equal(r.action.type, 'promised', '优先做答应过的事')
})

test('闭环：rest 能自定唤醒，到时自动醒来', () => {
  let t = 0
  const loop = createLoop({ now: () => t, random: () => 0.99 })
  loop.rest(30)
  assert.equal(loop.tick().state, 'resting')
  t = 30 * 60e3
  const r = loop.tick()
  assert.equal(r.state, 'awake')
  assert.equal(r.reason, 'wake-up')
})

test('闭环：欲望——刚生出来的两天里求不得越想越想；得到了退下去（×sated），不会归零', () => {
  let t = 0
  const loop = createLoop({ now: () => t, random: () => 0.99 })
  const d = loop.want('想见你', { amount: 0.5 })
  const born = loop.desire.snapshot().find((x) => x.id === d.id).strength
  t = 24 * 3600e3                       // 一天：还在“求不得”窗口（longDays=2）
  loop.desire.tick()
  const grew = loop.desire.snapshot().find((x) => x.id === d.id).strength
  assert.ok(grew > born, `求不得：越想越想（${born} → ${grew}）`)
  const r = loop.desire.satisfy(d.id)
  assert.ok(r && r.unexpected === 1, '头一回得到最意外（unexpected=1）')
  const after = loop.desire.snapshot().find((x) => x.id === d.id).strength
  assert.ok(Math.abs(after - grew * 0.2) < 0.002, `得到后退到 ×0.2，实际 ${after}`)
  assert.ok(after > 0, '欲壑难填：不会归零')
})

test('闭环：多巴胺高（wanting>1）欲望生得更猛、被再触动长得更多', () => {
  function make(wanting) {
    const loop = createLoop({ now: () => 0, random: () => 0.99 })
    const d = loop.want('想见你', { amount: 0.5, wanting })
    const born = loop.desire.snapshot().find((x) => x.id === d.id).strength
    loop.want('想见你', { amount: 0.5, wanting })   // 又被触动一次（取）
    const deeper = loop.desire.snapshot().find((x) => x.id === d.id).strength
    return { born, deeper }
  }
  const normal = make(1)
  const boosted = make(1.5)
  assert.ok(boosted.born > normal.born, `生出时：${normal.born} vs ${boosted.born}`)
  assert.ok(boosted.deeper > normal.deeper, `再触动：${normal.deeper} vs ${boosted.deeper}`)
})
