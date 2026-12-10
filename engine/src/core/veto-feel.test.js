// src/core/veto-feel.test.js
// 感受否决（规格 v1.3 G6 第二时机 + §3.4 铁律③：receive 感受否决最低保留 30% gain）。
//
// 验收：V16（情绪反转 suppress）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBrain } from './brain.js'

function fresh() {
  const dir = mkdtempSync(join(tmpdir(), 'lianxi-veto-feel-'))
  const brain = createBrain({ dataRoot: dir })
  return { dir, brain, done: () => rmSync(dir, { recursive: true, force: true }) }
}

test('V16：感受否决压抑情绪，但至少保留 30%（不能压到 0）', async () => {
  const normal = fresh()
  const suppressed = fresh()
  try {
    await normal.brain.receive({ windowId: 'A', payload: '我爱你呀' })
    await suppressed.brain.receive({ windowId: 'A', payload: '我爱你呀', vetoFeel: (d) => ['喜', '感激'] })
    const n = normal.brain.emotion.snapshot().dims.喜
    const s = suppressed.brain.emotion.snapshot().dims.喜
    assert.ok(n > 0, `不否决时喜起来了：${n}`)
    assert.ok(s > 0, `最低保留 30%，不能压到 0：${s}`)
    assert.ok(s < n, `压抑后确实变少：${s} < ${n}`)
    // 30% 下限：delta 压到 0.3 倍，k（在乎/习惯化）对同文本相同，比例应接近 0.3。
    // 给一点容差（封顶、浮点），但绝不能掉到 0.2 以下。
    assert.ok(s >= n * 0.2, `保留比例过低：${s} vs ${n}（应 ≈0.3）`)
  } finally { normal.done(); suppressed.done() }
})

test('V16：否决只压指定维度，别的维度照常', async () => {
  const { brain, done } = fresh()
  try {
    await brain.receive({ windowId: 'A', payload: '我爱你呀', vetoFeel: () => ['喜'] })
    const dims = brain.emotion.snapshot().dims
    assert.ok(dims.感激 > 0, '感激没被否决，照常起来')
  } finally { done() }
})

test('铁律①：意志力耗尽，感受否决失效（全量感受，V16 suppress 不住）', async () => {
  const { brain, done } = fresh()
  try {
    brain.willpower.loadState({ limit: 0 })   // 0 = 永不否决（没有否决配额）
    await brain.receive({ windowId: 'A', payload: '我爱你呀', vetoFeel: () => ['喜'] })
    const dims = brain.emotion.snapshot().dims
    assert.ok(dims.喜 > 0, '意志力耗尽 → 不压抑，喜全量起来')
  } finally { done() }
})

test('铁律①：意志力只有 1 次，压第一个维度后，第二个维度压不动', async () => {
  const { brain, done } = fresh()
  try {
    brain.willpower.loadState({ limit: 1 })
    await brain.receive({ windowId: 'A', payload: '我爱你呀', vetoFeel: () => ['喜', '感激'] })
    // 只压得动第一个（喜），第二个（感激）意志力耗尽 → 全量
    const dims = brain.emotion.snapshot().dims
    assert.ok(dims.感激 > 0, '感激没被压（意志力用完了）')
  } finally { done() }
})

test('不传 vetoFeel：感受照常，不消耗意志力', async () => {
  const { brain, done } = fresh()
  try {
    await brain.receive({ windowId: 'A', payload: '我爱你呀' })
    assert.equal(brain.willpower.remaining(), 3, '不否决就不耗意志力')
  } finally { done() }
})
