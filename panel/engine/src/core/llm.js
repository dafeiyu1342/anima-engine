// src/core/llm.js
// LLM 接入层 —— 主对话/反思/整理的可注入适配器。
//
// 默认是「哑巴」实现（不真调云端 API，返回占位），注入真实 provider 后才真正调用。
//
// 预算（规格 v1.3 Q2）：**三个互相独立的闸**，各自计数、各自封顶：
//   daily      日常对话 / 反思 / 整理
//   sleep      睡眠整理（夜里那几次贵调用）
//   assistant  小助手（外置执行体，200/天，0 = 不限）
// 规则：
//   - **fail-closed**：闸满了就不调 provider，直接返回 ok:false。上层必须尊重这个结果，
//     不许「忽略失败继续调」——以前注释写 fail-open、让上层自己降级，那是自欺。
//   - **落库，重启不清零**：计数写进 meta 表（llm:<闸>:<日>），进程重启后接着用当天额度。
//     以前 used 只在内存里，一重启就白送一整份额度。
//   - 只卡真正的模型调用（stream / followup），不卡纯计算（情绪、记忆、走神都不经过这里）。
//   - 闸的数值 0 = 不限。
//
// 模型分工（对齐 v2.2）：
//   主对话 → 云端 LLM（大档）
//   反思/整理 → 云端 LLM（可配轻量档）
//   嵌入 → 本地 bge（不经过这里）
//   重排 → 规则融合（不经过这里）

import { ymdIn } from './tz.js'

/** 三个独立的闸（规格 v1.3 Q2）。 */
export const LLM_GATES = ['daily', 'sleep', 'assistant']

/** 每个闸的默认上限（调用次数/天）。0 = 不限。 */
export const DEFAULT_LIMITS = { daily: 30, sleep: 10, assistant: 200 }

export function createLLM({
  limits = DEFAULT_LIMITS,
  dailyLimit = null,     // 旧参数，等价于 limits.daily（保留兼容）
  provider = null,       // 旧的注入方式，等价于 useProvider()
  store = null,          // meta 表所在（node:sqlite）；不给就退回内存（测试可用，但重启会清零）
  timezone = null,
  now = Date.now,
} = {}) {
  let modelProvider = typeof provider === 'function' ? provider : null
  const cap = {}
  for (const g of LLM_GATES) {
    const v = Number(limits?.[g])
    cap[g] = Number.isFinite(v) && v >= 0 ? Math.floor(v) : DEFAULT_LIMITS[g]
  }
  // 注意：不能直接 Number(dailyLimit)——Number(null) === 0，会把「没传」当成「0 = 不限」，日常闸静默失效
  if (dailyLimit !== null && dailyLimit !== undefined && Number.isFinite(Number(dailyLimit)) && Number(dailyLimit) >= 0) {
    cap.daily = Math.floor(Number(dailyLimit))
  }

  // 内存里只做当天缓存；真正的数在 meta 表里
  const used = Object.fromEntries(LLM_GATES.map((g) => [g, 0]))
  let day = localDayKey(now(), timezone)

  function localDayKey(ts, tz = timezone) {
    const d = new Date(ts)
    if (tz) {
      const { year, month, day } = ymdIn(ts, tz)
      return `${year}-${month}-${day}`
    }
    return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
  }

  const metaKey = (gate, d) => `llm:${gate}:${d}`

  function getMeta(key) {
    if (!store) return null
    try {
      const row = store.prepare('SELECT value FROM meta WHERE key = ?').get(key)
      return row ? row.value : null
    } catch {
      return null
    }
  }

  function setMeta(key, value) {
    if (!store) return
    try {
      store.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .run(key, String(value))
    } catch {
      // 落不了库不阻断调用（已经在内存里记着了），但不能假装落成功
    }
  }

  /** 跨天：把内存里的计数换成新一天的（旧一天的留在库里，不删）。 */
  function rollDay() {
    const today = localDayKey(now())
    if (today === day) return
    day = today
    for (const g of LLM_GATES) {
      const stored = Number(getMeta(metaKey(g, day)))
      used[g] = Number.isFinite(stored) && stored > 0 ? stored : 0
    }
  }

  /** 从库里读回当天的用量（启动时调一次，重启不清零）。 */
  function hydrate() {
    day = localDayKey(now())
    for (const g of LLM_GATES) {
      const stored = Number(getMeta(metaKey(g, day)))
      used[g] = Number.isFinite(stored) && stored > 0 ? stored : 0
    }
    return usage()
  }

  /** 这个闸还能不能调？0 = 不限。 */
  function checkBudget(gate = 'daily') {
    rollDay()
    if (!LLM_GATES.includes(gate)) throw new Error(`未知的预算闸：${gate}（可选：${LLM_GATES.join(' / ')}）`)
    if (cap[gate] === 0) return true
    return used[gate] < cap[gate]
  }

  /** 记一次调用（落库）。 */
  function spend(gate) {
    used[gate] += 1
    setMeta(metaKey(gate, day), used[gate])
    return used[gate]
  }

  /**
   * 调一次模型。闸满了就**不调**，返回 ok:false（fail-closed）。
   * @param {string} prompt
   * @param {{ purpose?: string, gate?: 'daily'|'sleep'|'assistant' }} [options]
   */
  async function call(prompt, { purpose = 'chat', gate = 'daily' } = {}) {
    if (!checkBudget(gate)) {
      // fail-closed：不调 provider，也不消耗额度
      return { ok: false, reason: 'budget_exceeded', gate, purpose }
    }
    spend(gate)
    if (!modelProvider) {
      // 哑巴实现：不真调，返回占位（留接口）
      return { ok: true, text: `[LLM占位] ${purpose}`, purpose, gate }
    }
    try {
      const text = await modelProvider(prompt, { purpose, gate })
      return { ok: true, text, purpose, gate }
    } catch (e) {
      return { ok: false, reason: e.message, gate, purpose }
    }
  }

  /** 注入真实模型（null = 退回哑巴实现）。 */
  function useProvider(fn) {
    modelProvider = typeof fn === 'function' ? fn : null
    return modelProvider !== null
  }

  function usage() {
    rollDay()
    const gates = Object.fromEntries(LLM_GATES.map((g) => [g, {
      used: used[g],
      limit: cap[g],
      unlimited: cap[g] === 0,
      remaining: cap[g] === 0 ? null : Math.max(0, cap[g] - used[g]),
    }]))
    const limited = LLM_GATES.filter((g) => cap[g] > 0)
    return {
      day,
      // 旧字段（面板和历史测试在用）：日常闸的口径
      used: used.daily,
      limit: cap.daily,
      remaining: cap.daily === 0 ? null : Math.max(0, cap.daily - used.daily),
      gates,
      // 三个闸里最紧的那个还剩多少（不限的闸不参与）
      tightest: limited.length === 0 ? null : Math.min(...limited.map((g) => Math.max(0, cap[g] - used[g]))),
      persisted: store !== null,
    }
  }

  return {
    call, checkBudget, usage, hydrate, useProvider, gates: LLM_GATES, limits: { ...cap },
  }
}
