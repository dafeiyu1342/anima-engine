// src/memory/memory.js
// 记忆模块 —— 结构同灵枢（节点分层/CCG/验证基底），但存储为 sqlite。
//
// 提供：add / read / get / update / silence（沉寂≠删除）/ reactivate
// 能被单实例大脑的舞台直接调用（不依赖灵枢插件运行时）。

import { LAYERS, LAYER_TIER, SCHEMA_SQL } from './schema.js'
import { randomUUID } from 'node:crypto'

export function createMemory(db) {
  db.exec(SCHEMA_SQL)

  const insert = db.prepare(`
    INSERT INTO nodes (id, layer, content, created_at, updated_at, importance,
      verification_basis, verification_state, protected, sensitivity, session,
      tags, condition_space, non_applicable_conditions, access_count, last_access, silenced)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  const updateStmt = db.prepare(`
    UPDATE nodes SET content=?, updated_at=?, importance=?, verification_basis=?,
      verification_state=?, protected=?, sensitivity=?, tags=?, condition_space=?,
      non_applicable_conditions=?
    WHERE id=?
  `)

  function add({ id, layer = 'contextual', content, importance = 0.5,
    verificationBasis = null, verificationState = 'unverified', protectedFlag = false,
    sensitivity = 'internal', session = null, tags = [], conditionSpace = {},
    nonApplicable = [], createdAt = Date.now(), silent = false }) {

    if (!LAYERS.includes(layer)) {
      throw new Error(`未知记忆层：${layer}`)
    }
    const nid = id || `${layer}_${randomUUID().slice(0, 8)}`
    const now = Date.now()
    insert.run(
      nid, layer, content, createdAt, now, importance,
      verificationBasis, verificationState, protectedFlag ? 1 : 0, sensitivity, session,
      JSON.stringify(tags), JSON.stringify(conditionSpace), JSON.stringify(nonApplicable),
      0, 0, silent ? 1 : 0
    )
    return { id: nid, layer, content }
  }

  function get(id) {
    const row = db.prepare('SELECT * FROM nodes WHERE id = ?').get(id)
    if (!row) return null
    return hydrate(row)
  }

  function update(id, patch) {
    const cur = get(id)
    if (!cur) return null
    const next = { ...cur, ...patch }
    updateStmt.run(
      next.content, Date.now(), next.importance, next.verificationBasis,
      next.verificationState, next.protected ? 1 : 0, next.sensitivity,
      JSON.stringify(next.tags), JSON.stringify(next.conditionSpace),
      JSON.stringify(next.nonApplicable), id
    )
    return get(id)
  }

  function list({ layer = null, limit = 100 } = {}) {
    const rows = layer
      ? db.prepare('SELECT * FROM nodes WHERE layer = ? AND silenced = 0 ORDER BY created_at DESC LIMIT ?').all(layer, limit)
      : db.prepare('SELECT * FROM nodes WHERE silenced = 0 ORDER BY created_at DESC LIMIT ?').all(limit)
    return rows.map(hydrate)
  }

  // 沉寂：可及性降到 0 但深度保留（对应「沉寂≠删除」）
  function silence(id) {
    return db.prepare('UPDATE nodes SET silenced = 1 WHERE id = ?').run(id).changes > 0
  }

  // 复燃：被共现激活，恢复可见
  function reactivate(id) {
    return db.prepare('UPDATE nodes SET silenced = 0 WHERE id = ?').run(id).changes > 0
  }

  function touch(id) {
    db.prepare('UPDATE nodes SET access_count = access_count + 1, last_access = ? WHERE id = ?')
      .run(Date.now(), id)
  }

  // 全库遍历（不含沉寂）：向量建库、整理这类「覆盖整个记忆」的操作用。
  // 注意：这和「召回」不是一回事——召回要限制 top N，建库要覆盖全库。
  function all() {
    return db.prepare('SELECT * FROM nodes WHERE silenced = 0 ORDER BY created_at DESC').all().map(hydrate)
  }

  function count({ layer = null } = {}) {
    const row = layer
      ? db.prepare('SELECT COUNT(*) c FROM nodes WHERE layer = ?').get(layer)
      : db.prepare('SELECT COUNT(*) c FROM nodes').get()
    return row.c
  }

  return { add, get, update, list, all, silence, reactivate, touch, count }
}

function hydrate(row) {
  return {
    ...row,
    protected: !!row.protected,
    silenced: !!row.silenced,
    tags: safeParse(row.tags, []),
    conditionSpace: safeParse(row.condition_space, {}),
    nonApplicable: safeParse(row.non_applicable_conditions, []),
    verificationBasis: row.verification_basis ?? null,
    verificationState: row.verification_state ?? 'unverified',
    importance: Number(row.importance) || 0,
    createdAt: Number(row.created_at) || 0,
  }
}

function safeParse(s, fallback) {
  try { return JSON.parse(s) } catch { return fallback }
}
