// src/memory/memory.test.js
// S2 测试：记忆模块（结构同灵枢）能跑通。

import test from 'node:test'
import assert from 'node:assert/strict'
import { openStore } from '../core/store.js'
import { createMemory } from './memory.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function fresh() {
  const root = mkdtempSync(join(tmpdir(), 'lianxi-mem-'))
  const db = openStore(root)
  const mem = createMemory(db)
  return { root, db, mem }
}

test('S2：能写入并读取记忆（分层）', () => {
  const { mem } = fresh()
  const r = mem.add({ layer: 'knowledge', content: '这是一条知识', importance: 0.7 })
  const got = mem.get(r.id)
  assert.equal(got.layer, 'knowledge')
  assert.equal(got.content, '这是一条知识')
  assert.equal(got.importance, 0.7)
})

test('S2：未知层应拒绝（对齐灵枢分层白名单）', () => {
  const { mem } = fresh()
  assert.throws(() => mem.add({ layer: 'not_a_layer', content: 'x' }), /未知记忆层/)
})

test('S2：沉寂≠删除，复燃可恢复', () => {
  const { mem } = fresh()
  const r = mem.add({ layer: 'contextual', content: '会沉寂的记忆' })
  assert.equal(mem.silence(r.id), true, '沉寂成功')
  assert.equal(mem.list({ layer: 'contextual' }).length, 0, '沉寂后 list 不可见')
  assert.ok(mem.get(r.id), '沉寂后 get 仍可读到（深度保留）')
  assert.equal(mem.reactivate(r.id), true, '复燃成功')
  assert.equal(mem.list({ layer: 'contextual' }).length, 1, '复燃后 list 可见')
})

test('S2：计数正确', () => {
  const { mem } = fresh()
  mem.add({ layer: 'knowledge', content: 'a' })
  mem.add({ layer: 'contextual', content: 'b' })
  mem.add({ layer: 'contextual', content: 'c' })
  assert.equal(mem.count(), 3)
  assert.equal(mem.count({ layer: 'contextual' }), 2)
})
