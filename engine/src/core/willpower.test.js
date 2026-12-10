// src/core/willpower.test.js
// 意志力（规格 v1.3 §3.4 铁律①）：否决权每日配额，用完放行。

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWillpower } from './willpower.js'
import { openStore } from './store.js'

test('意志力：默认每日 3 次，用完放行（spend 第 4 次 ok=false）', () => {
  const w = createWillpower({ limit: 3 })
  assert.equal(w.remaining(), 3)
  assert.deepEqual(w.spend(), { ok: true, remaining: 2 })
  assert.deepEqual(w.spend(), { ok: true, remaining: 1 })
  assert.deepEqual(w.spend(), { ok: true, remaining: 0 })
  assert.equal(w.spend().ok, false, '第 4 次耗尽 → 放行')
  assert.equal(w.remaining(), 0)
})

test('意志力：落库不清零——重启（新实例）接着用当天额度', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lianxi-wp-'))
  const store = openStore(dir)
  try {
    const a = createWillpower({ limit: 3, store })
    a.spend()
    a.spend()
    const b = createWillpower({ limit: 3, store })   // 模拟重启
    assert.equal(b.remaining(), 1, '重启后接着用，还剩 1 次否决')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('意志力：跨天重置，旧的一天留在库里不删', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lianxi-wp-'))
  const store = openStore(dir)
  try {
    const t = { now: new Date('2026-12-09T04:00:00Z').getTime() }
    const w = createWillpower({ limit: 2, store, now: () => t.now })
    w.spend()
    w.spend()
    assert.equal(w.remaining(), 0)
    t.now = new Date('2026-12-10T04:00:00Z').getTime()   // 过一天
    assert.equal(w.remaining(), 2, '新的一天重新开始')
    w.spend()                                            // 新的一天用掉 1 次，才会写新 key
    const rows = store.prepare("SELECT key FROM meta WHERE key LIKE 'willpower:%'").all()
    assert.equal(rows.length, 2, '两天各自的 key 都在库里（不删历史）')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('意志力：limit=0 = 永不否决（spend 永远放行）', () => {
  const w = createWillpower({ limit: 0 })
  assert.equal(w.spend().ok, false, '没有否决配额 → 直接放行')
  assert.equal(w.remaining(), 0)
})

test('意志力：snapshot / loadState 往返', () => {
  const w = createWillpower({ limit: 3 })
  w.spend()
  const snap = w.snapshot()
  assert.equal(snap.used, 1)
  const w2 = createWillpower({ limit: 3 })
  w2.loadState(snap)
  assert.equal(w2.remaining(), 2)
})
