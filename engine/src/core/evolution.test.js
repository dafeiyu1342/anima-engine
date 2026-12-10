// src/core/evolution.test.js
// 持续进化测试：默认关、需拍板、禁改治理层、必须走审批。

import test from 'node:test'
import assert from 'node:assert/strict'
import { openStore } from './store.js'
import { createAudit } from '../governance/audit.js'
import { createReview } from '../governance/review.js'
import { createEvolution } from './evolution.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function fresh(enabled) {
  const root = mkdtempSync(join(tmpdir(), 'lianxi-evo-'))
  const db = openStore(root)
  const audit = createAudit(db, 's')
  const review = createReview(db, audit)
  const evo = createEvolution({ config: { selfEvolutionEnabled: enabled }, review, audit })
  return { root, db, audit, review, evo }
}

test('持续进化：默认关，未拍板时拒绝', () => {
  const { evo } = fresh(false)
  assert.equal(evo.isEnabled(), false)
  assert.throws(() => evo.proposeEvolution({ target: 'skills/x', description: 'x' }), /未启用/)
})

test('持续进化：禁止改治理层（免疫系统）', () => {
  const { evo } = fresh(true)
  const r = evo.proposeEvolution({ target: 'governance/review', description: '改裁决' })
  assert.equal(r.allowed, false)
  assert.match(r.reason, /禁止自改/)
})

test('持续进化：允许改技能层，但必须走审批（不自批自改）', () => {
  const { evo, review } = fresh(true)
  const r = evo.proposeEvolution({ target: 'skills/new', description: '新技能' })
  assert.equal(r.allowed, true)
  assert.ok(r.pid, '应出审批单')
  assert.equal(review.count(), 1, '应进审核队列待裁决')
  // 未裁决前不得执行（pending）
  assert.equal(r.pending, true)
})

test('持续进化：改自我核心/情绪天性被禁止', () => {
  const { evo } = fresh(true)
  const r = evo.proposeEvolution({ target: 'emotion/emotion', description: '改天性' })
  assert.equal(r.allowed, false)
  assert.match(r.reason, /禁止自改/)
})
