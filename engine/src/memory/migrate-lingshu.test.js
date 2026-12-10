// src/memory/migrate-lingshu.test.js
// 迁移测试：用临时构造的灵枢结构验证迁移语义。

import test from 'node:test'
import assert from 'node:assert/strict'
import { migrateLingshu } from './migrate-lingshu.js'
import { mkdirSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function makeSource() {
  const root = mkdtempSync(join(tmpdir(), 'lingshu-src-'))
  mkdirSync(join(root, 'knowledge'), { recursive: true })
  mkdirSync(join(root, 'self'), { recursive: true })
  mkdirSync(join(root, 'contextual'), { recursive: true })

  // 正常节点
  writeFileSync(join(root, 'knowledge', 'a.md'), `---
id: "n1"
layer: "knowledge"
importance: 0.7
created_at: 1700000000.0
tags: ["a"]
---
这是一条知识`)

  // 时间缺失节点（应跳过）
  writeFileSync(join(root, 'knowledge', 'b.md'), `---
id: "n2"
layer: "knowledge"
importance: 0.5
---
没有时间`)

  // 含凭据节点（应脱敏跳过）
  writeFileSync(join(root, 'contextual', 'c.md'), `---
id: "n3"
layer: "contextual"
importance: 0.5
created_at: 1700000001.0
---
这里有密钥 sk-TEST-ONLY-NOT-REAL-KEY-0000000000000000`)

  // self 层正常节点
  writeFileSync(join(root, 'self', 'd.md'), `---
id: "doc_lianxi"
layer: "self"
importance: 0.7
created_at: 1700000002.0
tags: ["self"]
---
自我文档`)

  return root
}

test('迁移：正常节点迁入、时间缺失跳过、凭据脱敏跳过', () => {
  const src = makeSource()
  const target = mkdtempSync(join(tmpdir(), 'lingshu-target-'))
  const r = migrateLingshu({ sourceRoot: src, targetRoot: target, log: () => {} })

  assert.equal(r.migrated, 2, `应迁入2个正常节点，实际 ${r.migrated}`)
  assert.equal(r.skippedUnknownTime, 1, '时间缺失应跳过1个')
  assert.equal(r.skippedCred, 1, '凭据应脱敏跳过1个')

  // 层归属：读真实 layer
  const selfNodes = r.memory.list({ layer: 'self' })
  assert.equal(selfNodes.length, 1, 'self 层应有1个')
  assert.equal(selfNodes[0].id, 'doc_lianxi')

  rmSync(src, { recursive: true, force: true })
  rmSync(target, { recursive: true, force: true })
})

test('迁移：幂等——重复跑不重复迁', () => {
  const src = makeSource()
  const target = mkdtempSync(join(tmpdir(), 'lingshu-target-'))
  const r1 = migrateLingshu({ sourceRoot: src, targetRoot: target, log: () => {} })
  const r2 = migrateLingshu({ sourceRoot: src, targetRoot: target, log: () => {} })
  assert.equal(r2.migrated, 0, '第二次应无新增（水位去重）')
  assert.equal(r2.skippedAlready, 2, '应跳过已迁的2个')
  rmSync(src, { recursive: true, force: true })
  rmSync(target, { recursive: true, force: true })
})
