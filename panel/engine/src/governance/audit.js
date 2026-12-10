// src/governance/audit.js
// 审计链 —— HMAC 链（对齐灵枢 audit）。
//
// 每次变更追加一条审计记录：prev_hash + payload → HMAC 签名，
// 形成不可篡改的链。record_hash 可验签。

import { createHmac, randomUUID } from 'node:crypto'

const ZERO = '0'.repeat(64)

function safeParse(text) {
  try { return JSON.parse(text) } catch { return {} }
}

export function createAudit(db, secret) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      op TEXT NOT NULL,
      node_id TEXT,
      prev_hash TEXT,
      record_hash TEXT,
      payload TEXT NOT NULL
    );
  `)

  const insert = db.prepare(`
    INSERT INTO audit_log (ts, op, node_id, prev_hash, record_hash, payload)
    VALUES (?, ?, ?, ?, ?, ?)
  `)
  const last = db.prepare('SELECT record_hash FROM audit_log ORDER BY id DESC LIMIT 1')

  function sign(prevHash, payload) {
    return createHmac('sha256', secret).update(prevHash + payload).digest('hex')
  }

  function record(op, { nodeId = null, payload = {} } = {}) {
    const prev = last.get()?.record_hash ?? ZERO
    const body = JSON.stringify(payload)
    const hash = sign(prev, body)
    insert.run(Date.now(), op, nodeId, prev, hash, body)
    return { recordHash: hash, prevHash: prev }
  }

  function verify() {
    // 全链验签：每条 record_hash 应等于 HMAC(prev_hash + payload)
    // 注意：这是 O(n) 全量重算，仅在需要验签时调用，不做高频 status 用
    const rows = db.prepare('SELECT * FROM audit_log ORDER BY id ASC').all()
    if (rows.length === 0) return { ok: true, count: 0, compacted: null }
    let prev = ZERO
    let compacted = null
    const first = rows[0]
    if (first.prev_hash !== ZERO) {
      // 链头不是创世：前面被压缩过。必须有一条**已签名**的检查点记录（audit_compact），
      // 声明压缩到哪一条、那一条的哈希是什么，且正好接得上链头。
      // 没有这条记录 = 有人悄悄截掉了前缀，不能放过。
      const marker = rows.find((r) => r.op === 'audit_compact' && safeParse(r.payload).throughHash === first.prev_hash)
      if (!marker) return { ok: false, brokenAt: first.id, count: rows.length, reason: 'truncated_without_checkpoint' }
      prev = first.prev_hash
      compacted = safeParse(marker.payload)
    }
    for (const r of rows) {
      const expect = sign(prev, r.payload)
      if (expect !== r.record_hash) {
        return { ok: false, brokenAt: r.id, count: rows.length }
      }
      prev = r.record_hash
    }
    return { ok: true, count: rows.length, compacted }
  }

  /**
   * 压缩旧记录（日志清理）：把 beforeTs 之前的前缀删掉，但**链不能断**，也不能让「悄悄截断」无从发现。
   * 做法：先在链尾追加一条已签名的检查点 audit_compact（写明压缩到哪一条、那一条的哈希），
   * 再删前缀；verify() 看到链头不是创世，就要求找到匹配的检查点。
   * 最近 keepMin 条永远保留。检查点和删除在同一个事务里：要么都成要么都不成。
   */
  function compact({ beforeTs, keepMin = 500 } = {}) {
    const total = count()
    if (!Number.isFinite(beforeTs) || total <= keepMin) return { pruned: 0 }
    // 最近 keepMin 条不动：可压缩的 id 上界 = 倒数第 keepMin+1 条
    const ceiling = db.prepare('SELECT id FROM audit_log ORDER BY id DESC LIMIT 1 OFFSET ?').get(keepMin)
    if (!ceiling) return { pruned: 0 }
    const boundary = db.prepare('SELECT id, record_hash FROM audit_log WHERE ts < ? AND id <= ? ORDER BY id DESC LIMIT 1').get(beforeTs, ceiling.id)
    if (!boundary) return { pruned: 0 }
    const n = db.prepare('SELECT COUNT(*) c FROM audit_log WHERE id <= ?').get(boundary.id).c
    db.exec('BEGIN')
    try {
      record('audit_compact', { payload: { count: n, throughId: boundary.id, throughHash: boundary.record_hash, at: Date.now() } })
      db.prepare('DELETE FROM audit_log WHERE id <= ?').run(boundary.id)
      db.exec('COMMIT')
    } catch (cause) {
      db.exec('ROLLBACK')
      throw cause
    }
    return { pruned: n, throughId: boundary.id }
  }

  // O(1) 计数：status 高频用这个，不做全链验签
  function count() {
    return db.prepare('SELECT COUNT(*) c FROM audit_log').get().c
  }

  function lastHash() {
    return last.get()?.record_hash ?? null
  }

  return { record, verify, compact, count, lastHash }
}
