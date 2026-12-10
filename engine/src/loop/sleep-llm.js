// src/loop/sleep-llm.js
// 睡眠整理的模型入口（规格 2.6）：把 createLLM 的 call 适配成 sleep.js 要的签名。
//
// 三种用途，各自有提示词 + 解析：
//   retell    复述：记忆用她自己的话重讲一遍——保留大意、丢掉细节、语气更淡、只能变短。
//   reframe   重评：睡前还难受的，换个角度重新看；想通了写新看法，想不通/自我安慰就不写。
//   generalize 泛化：同类经历总结成一条常识。
//
// 铁律和 judge.js 一样：模型说的话是「产出」，不是命令。回来的一切都要解析 + 校验：
// 不认识的结构当没给，调用方退回规则版；模型不能借这里往记忆里塞东西（复述只能变短由 sleep.js 把关）。

/** 从一段回复里掏出第一个「值是字符串的对象」（{ id: 文本 } 或 { items: { id: 文本 } }）。 */
export function parseIdMap(raw) {
  if (raw === null || raw === undefined) return {}
  const text = String(raw).trim()
  if (!text) return {}

  const candidates = []
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)
  if (fenced) candidates.push(fenced[1].trim())
  candidates.push(text)
  const first = text.indexOf('{')
  const last = text.lastIndexOf('}')
  if (first >= 0 && last > first) candidates.push(text.slice(first, last + 1))

  for (const c of candidates) {
    let obj
    try { obj = JSON.parse(c) } catch { continue }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) continue
    // sleep.js 认两种形状：{ id: 文本 } 或 { items: { id: 文本 } }
    const src = obj.items && typeof obj.items === 'object' && !Array.isArray(obj.items) ? obj.items : obj
    const out = {}
    let any = false
    for (const [k, v] of Object.entries(src)) {
      if (typeof v !== 'string' || !v.trim()) continue
      out[k] = v.trim().slice(0, 400)
      any = true
    }
    if (any) return out
  }
  return {}
}

/** 复述的提示词：一批记忆各自重讲一遍（变短、变淡）。 */
export function buildRetellPrompt(items) {
  const lines = items.map((n) => `- ${n.id}: ${String(n.text ?? '').slice(0, 200)}`)
  return [
    '把下面几段记忆各自用你自己的话重讲一遍：',
    '保留大意、丢掉细节、语气比原来淡，不要放大情绪，要比原来短。',
    '只回一个 JSON 对象，键是编号、值是重讲后的文字；重讲不出来的那段就整个省略，不要硬凑。',
    '',
    ...lines,
  ].join('\n')
}

/** 重评的提示词：睡前还难受的，换个角度重新看。 */
export function buildReframePrompt(items) {
  const lines = items.map((n) => `- ${n.id}: ${String(n.text ?? '').slice(0, 160)}（${n.emotion ?? ''} ${Number(n.value ?? 0).toFixed(2)}）`)
  return [
    '睡前有几段记忆还让它难受。帮它换个角度重新看这些事：',
    '想通了就写一句新的看法（放下、释然，从她自己出发，用「我」的口吻）；',
    '想不通、或者只是自我安慰的，就省略，不要硬写。',
    '只回一个 JSON 对象，键是编号、值是新的看法。',
    '',
    ...lines,
  ].join('\n')
}

/** 泛化的提示词：把同类经历总结成一条常识。 */
export function buildGeneralizePrompt(contents) {
  const lines = contents.map((c) => `- ${String(c ?? '').slice(0, 200)}`)
  return [
    '下面是几件同类的事。把它们总结成一条简短、可复用的常识（不是复述，是提炼出来的规律）。',
    '只回这一句话，不要别的字。',
    '',
    ...lines,
  ].join('\n')
}

/**
 * 造一个适配函数，给 sleep.js 的 retell / retellNodes / generalize 用。
 * @param {{ call: Function }} llm - createLLM() 的实例
 */
export function createSleepLlm(llm) {
  return async function sleepLlm({ purpose, items = [], content = null } = {}) {
    // 复述一批节点（retellNodes）：回 { id: 重讲 }，sleep.js 自己写回（只能变短）
    if (purpose === 'retell' && Array.isArray(items) && items.length > 0) {
      const r = await llm.call(buildRetellPrompt(items), { purpose: 'retell', gate: 'sleep' })
      if (!r.ok) throw new Error(r.reason)
      return { items: parseIdMap(r.text) }
    }
    // 复述单条（retell 的 content 版，暂时只回文本，写回由 sleep.js 决定）
    if (purpose === 'retell' && typeof content === 'string' && content.trim()) {
      const r = await llm.call(buildRetellPrompt([{ id: '_', text: content }]), { purpose: 'retell', gate: 'sleep' })
      if (!r.ok) throw new Error(r.reason)
      const map = parseIdMap(r.text)
      return { text: map['_'] ?? Object.values(map)[0] ?? null }
    }
    // 泛化（generalize）：回一句话常识
    if (purpose === 'generalize' && Array.isArray(content) && content.length > 0) {
      const r = await llm.call(buildGeneralizePrompt(content), { purpose: 'generalize', gate: 'sleep' })
      if (!r.ok) throw new Error(r.reason)
      return { text: String(r.text ?? '').trim() }
    }
    throw new Error(`sleep-llm 不认识的用途：${purpose}`)
  }
}

/**
 * 造一个 reframe 函数，给 sleep.js 的 reappraiseNodes 用。签名：reframe(items) → { id: 新看法 }。
 * @param {{ call: Function }} llm - createLLM() 的实例
 */
export function createSleepReframe(llm) {
  return async function reframe(items) {
    if (!Array.isArray(items) || items.length === 0) return {}
    const r = await llm.call(buildReframePrompt(items), { purpose: 'reframe', gate: 'sleep' })
    if (!r.ok) throw new Error(r.reason)
    return parseIdMap(r.text)
  }
}
