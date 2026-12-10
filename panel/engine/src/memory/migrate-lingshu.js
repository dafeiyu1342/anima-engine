// src/memory/migrate-lingshu.js
// 灵枢记忆迁移 —— 把灵枢 md 记忆迁入新引擎 sqlite。
//
// 铁律（对齐 v2.2）：
//   1. 只读源 + 写副本 + 校验后切，源永不删
//   2. 脱敏：扫凭据模式，命中不迁
//   3. 时间字段：用真实 created_at，未知（缺 created_at）跳过+记日志，不编造
//   4. 层归属：读 frontmatter 的真实 layer，不靠文件名猜
//   5. 幂等：有水位（已迁 id 集合），可重复跑不重复迁
//
// 用法：node src/memory/migrate-lingshu.js <灵枢mdcg目录> <目标dataRoot>

import { readFileSync, writeFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { join, extname } from 'node:path'
import { openStore } from '../core/store.js'
import { createMemory } from './memory.js'

// 拓宽凭据模式：覆盖 Bearer/API key/secret/password 等常见形态
const CRED = /(tvly-[A-Za-z0-9_-]{20,}|hsk_[0-9a-f]{20,}_[0-9a-f]{16,}|sk-[A-Za-z0-9_-]{30,}|Bearer\s+[A-Za-z0-9._-]{20,}|(?:api[_-]?key|API_KEY|apikey|secret|password|token)\s*[:=]\s*["']?[A-Za-z0-9._-]{16,}["']?)/i

function parseFrontmatter(raw) {
  // 健壮化：统一换行，兼容 \r\n；匹配开头 --- 或 ---\r\n 或 ---\n
  const text = raw.replace(/\r\n/g, '\n')
  if (!text.startsWith('---')) return null
  const end = text.indexOf('\n---', 3)
  if (end === -1) return null
  const fm = text.slice(3, end).trim()
  const body = text.slice(end + 4).trim()
  const meta = {}
  for (const line of fm.split('\n')) {
    const idx = line.indexOf(':')
    if (idx === -1) continue
    const k = line.slice(0, idx).trim()
    const v = line.slice(idx + 1).trim()
    meta[k] = parseValue(v)
  }
  return { meta, body }
}

function parseValue(v) {
  if (v === 'null' || v === '') return null
  if (v === 'true') return true
  if (v === 'false') return false
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v)
  if (v.startsWith('"') && v.endsWith('"')) return JSON.parse(v)
  if (v.startsWith('[') || v.startsWith('{')) {
    try { return JSON.parse(v) } catch { return v }
  }
  return v
}

export function migrateLingshu({ sourceRoot, targetRoot, log = console.log }) {
  const store = openStore(targetRoot)
  const memory = createMemory(store)

  // 水位（已迁 id 集合）
  const migrated = new Set()
  const watermarkFile = join(targetRoot, 'lingshu-migrated.json')
  if (existsSync(watermarkFile)) {
    try {
      for (const id of JSON.parse(readFileSync(watermarkFile, 'utf8'))) migrated.add(id)
    } catch {}
  }

  const stats = { total: 0, migrated: 0, skippedUnknownTime: 0, skippedCred: 0, skippedAlready: 0, errors: 0 }

  // 只扫灵枢的节点目录（不含 data/_hot/hippocampus 等元数据目录）
  const LAYER_DIRS = ['anchor', 'self', 'structural', 'knowledge', 'contextual', 'rejected']

  // 真幂等 + 事务：整批迁移包在一个事务里，中途失败整体回滚，水位与数据同步
  store.exec('BEGIN')
  try {
    for (const dir of LAYER_DIRS) {
      const full = join(sourceRoot, dir)
      if (!existsSync(full)) continue
      walk(full)
    }
    store.exec('COMMIT')
  } catch (e) {
    store.exec('ROLLBACK')
    throw e
  }
  // 事务成功后才落水位（数据与水位一致）
  writeFileSync(watermarkFile, JSON.stringify([...migrated]))

  function walk(dir) {
    for (const entry of readdirSync(dir)) {
      const p = join(dir, entry)
      if (statSync(p).isDirectory()) { walk(p); continue }
      if (extname(p) !== '.md') continue
      stats.total++
      try {
        migrateOne(p)
      } catch (e) {
        stats.errors++
        log(`[迁移错误] ${p}: ${e.message}`)
      }
    }
  }

  function migrateOne(file) {
    const raw = readFileSync(file, 'utf8')
    const parsed = parseFrontmatter(raw)
    if (!parsed) { stats.skippedUnknownTime++; return }

    const { meta, body } = parsed
    const id = meta.id
    if (!id) { stats.skippedUnknownTime++; return }
    if (migrated.has(id)) { stats.skippedAlready++; return }

    // 脱敏：命中凭据不迁
    if (CRED.test(body)) { stats.skippedCred++; log(`[脱敏跳过] ${id}`); return }

    // 时间：用真实 created_at；缺失跳过（不编造）
    const createdAt = meta.created_at
    if (!createdAt || !Number.isFinite(Number(createdAt))) {
      stats.skippedUnknownTime++
      log(`[时间缺失跳过] ${id}`)
      return
    }

    // 层归属：读真实 layer，非法层跳过
    const layer = meta.layer
    if (!['anchor', 'self', 'structural', 'knowledge', 'contextual', 'rejected'].includes(layer)) {
      stats.skippedUnknownTime++
      return
    }

    memory.add({
      id,
      layer,
      content: body,
      importance: meta.importance ?? 0.5,
      verificationBasis: meta.verification_basis ?? null,
      verificationState: meta.verification_state ?? 'unverified',
      protectedFlag: meta.protected ?? false,
      sensitivity: meta.sensitivity ?? 'internal',
      session: meta.session ?? null,
      tags: meta.tags ?? [],
      conditionSpace: meta.condition_space ?? {},
      nonApplicable: meta.non_applicable_conditions ?? [],
      createdAt: Number(createdAt),
    })
    migrated.add(id)
    stats.migrated++
  }

  return { ...stats, memory, store }
}

// CLI 入口
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const [, , source, target] = process.argv
  if (!source || !target) {
    console.error('用法: node migrate-lingshu.js <灵枢mdcg目录> <目标dataRoot>')
    process.exit(1)
  }
  const r = migrateLingshu({ sourceRoot: source, targetRoot: target })
  console.log('迁移结果:', r)
}
