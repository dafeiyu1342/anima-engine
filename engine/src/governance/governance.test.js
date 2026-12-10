// src/governance/governance.test.js
// S4 测试：治理模块（审计链 + 审核队列 + 写闸）能跑通。

import test from 'node:test'
import assert from 'node:assert/strict'
import { openStore } from '../core/store.js'
import { createMemory } from '../memory/memory.js'
import { createAudit } from './audit.js'
import { createReview } from './review.js'
import { checkWrite, gateWrite } from './write-gate.js'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function fresh() {
  const root = mkdtempSync(join(tmpdir(), 'lianxi-gov-'))
  const db = openStore(root)
  const mem = createMemory(db)
  const audit = createAudit(db, 'test-secret')
  const review = createReview(db, audit)
  return { root, db, mem, audit, review }
}

test('S4：审计链可追加且可验签', () => {
  const { audit } = fresh()
  audit.record('write', { nodeId: 'n1', payload: { x: 1 } })
  audit.record('write', { nodeId: 'n2', payload: { x: 2 } })
  const v = audit.verify()
  assert.equal(v.ok, true, '审计链应可验签')
  assert.equal(v.count, 2)
})

test('S4：审计链被篡改可检出', () => {
  const { db, audit } = fresh()
  audit.record('write', { nodeId: 'n1', payload: { x: 1 } })
  // 篡改第一条记录的 payload
  db.prepare("UPDATE audit_log SET payload = '{\"x\":999}' WHERE id = 1").run()
  const v = audit.verify()
  assert.equal(v.ok, false, '篡改应被检出')
})

test('S4：审核队列能 propose/decide，裁决走审计', () => {
  const { review, audit } = fresh()
  const pid = review.propose({ nodeId: 'n1', kind: 'mutation', content: '改写' })
  assert.equal(review.count(), 1)
  const r = review.decide(pid, 'accept')
  assert.equal(r.decision, 'accept')
  assert.ok(r.recordHash, '裁决应留审计 hash')
  assert.equal(review.count(), 0)
})

test('S4：写闸分层——知识层 enforce 缺复核应拒', () => {
  const v = checkWrite('knowledge', [], 'enforce')
  assert.equal(v.allow, false)
  assert.ok(v.missing.includes('reflect'))
})

test('S4：写闸分层——情景层直接放行', () => {
  const v = checkWrite('contextual', [], 'enforce')
  assert.equal(v.allow, true)
})

test('S4：写闸分层——self层 enforce 缺 human 应 deferHuman（不是永久拒绝）', () => {
  const v = checkWrite('self', ['reflect', 'verify'], 'enforce')
  assert.equal(v.allow, false)
  assert.equal(v.deferHuman, true, '缺 human 应标记待人工裁决，而非永久拒绝')
  assert.match(v.reason, /人工裁决/)
})

test('S4：gateWrite 整合（写闸 + 记忆 + 审计）', () => {
  const { mem, audit } = fresh()
  const r = gateWrite(mem, audit, 'contextual', '一条情景记录')
  assert.ok(r.id)
  assert.equal(audit.verify().count, 1)
})
