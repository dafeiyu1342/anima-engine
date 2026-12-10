// src/core/willpower.js
// 意志力（规格 v1.3 §3.4 铁律①）：否决权的每日配额。
//
// 否决（speakIntent 发出前 / receive 感受后 / sleepCycle 前）都要消耗意志力；
// 一天最多否 N 次（默认 3），用完就放行——「意志力每日上限 N 次用完放行」。
// 落库（meta 表），跨天重置，重启不清零（和 llm 预算同一个口径）。

import { dayKey } from './day.js'

export function createWillpower({ limit = 3, store = null, now = Date.now, timezone = null } = {}) {
  let day = dayKey(now(), timezone)
  let used = readStored(day)

  function metaKey(d) {
    return `willpower:${d}`
  }

  function readStored(d) {
    if (!store) return 0
    try {
      const row = store.prepare('SELECT value FROM meta WHERE key = ?').get(metaKey(d))
      const v = Number(row?.value)
      return Number.isFinite(v) && v > 0 ? v : 0
    } catch {
      return 0
    }
  }

  function roll() {
    const today = dayKey(now(), timezone)
    if (today !== day) {
      day = today
      used = readStored(today)   // 新的一天从头算，旧的一天留在库里不删
    }
  }

  function remaining() {
    roll()
    return Math.max(0, limit - used)
  }

  /**
   * 消耗 1 点意志力（表示「这次否决生效了」）。
   * @returns {{ ok: boolean, remaining: number, unlimited?: boolean }}
   *   ok=false 表示耗尽（或用 0 表示不限）——调用方据此放行，不再否决。
   */
  function spend() {
    roll()
    if (limit === 0) return { ok: false, remaining: 0 }   // 0 = 永不否决：没有否决配额，直接放行
    if (used >= limit) return { ok: false, remaining: 0 }
    used += 1
    if (store) {
      try {
        store.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
          .run(metaKey(day), String(used))
      } catch { /* 落不了库不阻断否决，但也不能假装落成功 */ }
    }
    return { ok: true, remaining: Math.max(0, limit - used) }
  }

  function snapshot() {
    roll()
    return { day, limit, used, remaining: remaining() }
  }

  function loadState(s) {
    if (s && Number.isFinite(Number(s.used))) used = Number(s.used)
    if (s && Number.isFinite(Number(s.limit))) limit = Number(s.limit)
    return snapshot()
  }

  return { spend, remaining, snapshot, loadState }
}
