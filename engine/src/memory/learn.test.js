// src/memory/learn.test.js
// 记忆学习层测试：retain / recall / reflect。

import test from 'node:test'
import assert from 'node:assert/strict'
import { openStore } from '../core/store.js'
import { createMemory } from './memory.js'
import { createAudit } from '../governance/audit.js'
import { createLearn } from './learn.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function fresh() {
  const root = mkdtempSync(join(tmpdir(), 'anima-learn-'))
  const db = openStore(root)
  const memory = createMemory(db)
  const audit = createAudit(db, 's')
  const learn = createLearn({ memory, audit, now: () => 0 })
  return { root, memory, audit, learn }
}

test('learn.retain：只记「值得记的」，寒暄不记', () => {
  const { memory, learn } = fresh()
  assert.ok(learn.retain('我胃不好，别给我点辣的'), '偏好应记')
  assert.equal(learn.retain('嗯嗯'), null, '寒暄不记')
  assert.equal(learn.retain('哈哈'), null, '语气词不记')
  assert.equal(memory.count(), 1, '只记了1条值得记的')
})

test('learn.recall：字面 + 关键词召回', async () => {
  const { learn } = fresh()
  learn.retain('我胃不好，别给我点辣的')
  learn.retain('我喜欢吃鱼')
  const hits = await learn.recall('胃')
  assert.equal(hits.length, 1, '应召回含"胃"的那条')
  assert.match(hits[0].content, /胃/)
  const hits2 = await learn.recall('鱼')
  assert.match(hits2[0].content, /鱼/)
})

test('learn.reflect：碎片升华成心智模型，过治理闸', () => {
  const { memory, audit, learn } = fresh()
  learn.retain('我胃不好')
  learn.retain('我讨厌香菜')
  learn.retain('我喜欢吃鱼')
  const r = learn.reflect()
  assert.ok(r.reflected > 0, '应有碎片被反思')
  assert.ok(r.node, '应产出心智模型节点')
  assert.ok(audit.verify().count > 0, 'reflect 写入应过审计')
  // 碎片被标记消化 + 沉寂
  const jots = memory.list({ layer: 'contextual' })
  assert.equal(jots.length, 0, 'jot 碎片应已沉寂（消化）')
})
