// src/memory/cause.test.js
// 因果学习测试：蒸馏式提边 + 防僵化五条（预激活≠执行/边衰减/反例削弱/归因校验/value 可更新）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { openStore } from '../core/store.js'
import { createAudit } from '../governance/audit.js'
import { createReview } from '../governance/review.js'
import { createCause } from './cause.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function fresh({ mode = 'warn' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'lianxi-cause-'))
  const db = openStore(root)
  const audit = createAudit(db, 's')
  const review = createReview(db, audit)
  const cause = createCause({ db, audit, review, config: { writeGate: mode }, now: () => 0 })
  return { root, db, audit, cause }
}

test('cause：retain 只落证据，当场不动因果边', () => {
  const { cause } = fresh()
  const r = cause.retain({ cause: '炉子', effect: '烫', value: -0.8 })
  assert.ok(r && r.id, '证据应落')
  assert.equal(cause.edges().length, 0, '单次经历不允许长边')
  assert.equal(cause.snapshot().evidence, 1)
})

test('cause：单次同向经历不够提边（防一次经历焊死）', () => {
  const { cause } = fresh()
  cause.retain({ cause: '炉子', effect: '烫', value: -0.8 })
  const r = cause.reflect()
  assert.equal(r.proposed, 0, '1 条证据不应提边')
  assert.equal(cause.edges().length, 0)
})

test('cause：多次同向印证才提边（炉子烫伤→下次知道会烫）', () => {
  const { cause } = fresh()
  cause.retain({ cause: '炉子', effect: '烫', value: -0.8 })
  cause.retain({ cause: '炉子', effect: '烫', value: -0.7 })
  const r = cause.reflect()
  assert.equal(r.proposed, 1, '2 条同向证据应提出 1 条边')
  const edges = cause.edges()
  assert.equal(edges.length, 1)
  assert.equal(edges[0].cause, '炉子')
  assert.equal(edges[0].effect, '烫')
  assert.ok(edges[0].value < 0, '坏结果 → 负边（归咎）')
})

test('cause：反例削弱步长大于印证步长（非对称，防焊死）', () => {
  const { cause } = fresh()
  // 先两条坏 → 提边
  cause.retain({ cause: '炉子', effect: '烫', value: -0.8 })
  cause.retain({ cause: '炉子', effect: '烫', value: -0.7 })
  cause.reflect()
  const before = cause.edges()[0].value
  assert.ok(before < 0)
  // 再来两条反例（这次不烫）
  cause.retain({ cause: '炉子', effect: '烫', value: 0.6 })
  cause.retain({ cause: '炉子', effect: '烫', value: 0.5 })
  cause.reflect()
  const after = cause.edges()[0].value
  assert.ok(after > before, '反例应把负边往回拉')
  assert.ok(Math.abs(after) < Math.abs(before), '反例削弱步长(0.15)大于印证步长(0.05)，置信度应向零收敛')
})

test('cause：边随时间衰减，褪到阈值沉睡（虚穹枢缺的，这里补）', () => {
  const { cause } = fresh()
  cause.retain({ cause: '炉子', effect: '烫', value: -0.8 })
  cause.retain({ cause: '炉子', effect: '烫', value: -0.7 })
  cause.reflect()
  assert.equal(cause.edges().length, 1)
  const r = cause.fade(30 * 4)   // 4 个半衰期
  assert.ok(r.dormant >= 1, '久不印证应沉睡')
  assert.equal(cause.edges().length, 0, '沉睡边不参与预激活')
})

test('cause：preactivate 只出躯体标记，不执行行为', () => {
  const { cause } = fresh()
  cause.retain({ cause: '炉子', effect: '烫', value: -0.8 })
  cause.retain({ cause: '炉子', effect: '烫', value: -0.7 })
  cause.reflect()
  const { markers } = cause.preactivate('炉子')
  assert.equal(markers.length, 1)
  assert.equal(markers[0].feel, '忧', '负面边 → 忧的躯体标记')
  assert.match(markers[0].marker, /心里一沉/)
  // 只有文案和情绪提示，没有任何执行/命令字段
  assert.ok(!('action' in markers[0]) && !('do' in markers[0]), '预激活不含行为指令')
})

test('cause：teach(delta) 只在线修正已有边；没有边不许长边', () => {
  const { cause } = fresh()
  const noEdge = cause.teach('炉子', '烫', -0.5)
  assert.equal(noEdge.taught, false, '没有边时 teach 不许动')
  cause.retain({ cause: '炉子', effect: '烫', value: -0.8 })
  cause.retain({ cause: '炉子', effect: '烫', value: -0.7 })
  cause.reflect()
  const before = cause.edges()[0].value
  const t = cause.teach('炉子', '烫', -0.5)
  assert.equal(t.taught, true)
  assert.ok(cause.edges()[0].value < before, 'delta 负 → 边更负')
})

test('cause：user 和 self 的证据绝不合并（来源区分）', () => {
  const { cause } = fresh()
  cause.retain({ cause: '炉子', effect: '烫', value: -0.8, origin: 'user' })
  cause.retain({ cause: '炉子', effect: '烫', value: -0.8, origin: 'self' })
  const r = cause.reflect()
  assert.equal(r.proposed, 0, '来源不同不算同向印证，不合并提边')
})

test('cause：fromText 提取起因与价值线索', () => {
  const { cause } = fresh()
  const r = cause.fromText('炉子烫伤我了', { value: -0.8 })
  assert.ok(r, '应能提取')
  assert.equal(r.cause, '炉子')
  assert.equal(r.effect, '烫')
  assert.equal(r.value, -0.8)
})
