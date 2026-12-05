// src/core/llm.js
// LLM 接入层 —— 主对话/反思/整理的可注入适配器。
//
// 默认是「哑巴」实现（不真调云端 API，返回占位），
// 注入真实 provider 后才真正调用。所有调用走预算闸（每日 30 次硬上限）。
//
// 模型分工（对齐 v2.2）：
//   主对话 → 云端 LLM（大档）
//   反思/整理 → 云端 LLM（可配轻量档）
//   嵌入 → 本地 bge（不经过这里）
//   重排 → 规则融合（不经过这里）

export function createLLM({ dailyLimit = 30, provider = null, timezone = null } = {}) {
  let used = 0
  let day = localDayKey(Date.now(), timezone)

  function localDayKey(ts, tz = timezone) {
    const d = new Date(ts)
    if (tz) {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      }).formatToParts(d)
      const g = (t) => parts.find((p) => p.type === t)?.value ?? '0'
      return `${g('year')}-${g('month')}-${g('day')}`
    }
    return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
  }

  function checkBudget() {
    const today = localDayKey(Date.now())
    if (today !== day) { day = today; used = 0 }
    return used < dailyLimit
  }

  async function call(prompt, { purpose = 'chat' } = {}) {
    if (!checkBudget()) {
      // fail-open：超预算只告警不阻断（返回 null 让上层决定降级）
      return { ok: false, reason: 'budget_exceeded', purpose }
    }
    used++
    if (!provider) {
      // 哑巴实现：不真调，返回占位（留接口）
      return { ok: true, text: `[LLM占位] ${purpose}`, purpose }
    }
    // 注入真实 provider 后走这里
    try {
      const text = await provider(prompt, { purpose })
      return { ok: true, text, purpose }
    } catch (e) {
      return { ok: false, reason: e.message, purpose }
    }
  }

  function usage() {
    return { used, day, limit: dailyLimit, remaining: Math.max(0, dailyLimit - used) }
  }

  return { call, checkBudget, usage }
}
