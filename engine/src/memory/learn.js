// src/memory/learn.js
// 记忆学习层 —— Hindsight 式 retain / recall / reflect，全本地。
//
// retain：从对话抽「值得记的碎片」进 jot 层（不治理，像海马体）
// recall：字面 + 关键词融合召回（语义嵌入后续接入）
// reflect：夜间把碎片升华成「心智模型」，产物必过治理闸
//
// 与治理层（governance/）分工：这里管「学什么」，治理层管「学进去的受不受审」。

import { gateWrite } from '../governance/write-gate.js'

export function createLearn({ memory, audit, writeGate = 'warn', now = Date.now, embedder = null } = {}) {
  // ---- retain：抽碎片 ----
  // 规则：含「约定/偏好/事实/关系」信号的句子才值得记，纯寒暄不记
  const WORTHY = [
    /(?:记住|别忘了|以后|总是|一直|从不|喜欢|讨厌|不想|想要|别给我|我是|我在|我住|我胃|我怕)/,
    /(?:约定|答应|生日|纪念日|家|孩子|工作|身体|过敏|忌口)/,
  ]

  function retain(text, { windowId = null, origin = 'user' } = {}) {
    const s = String(text || '').trim()
    if (s.length < 4) return null
    if (!WORTHY.some((re) => re.test(s))) return null
    // 碎片进 contextual 层（jot），不治理
    const r = memory.add({
      layer: 'contextual',
      content: s,
      session: windowId,
      tags: ['jot', `origin:${origin === 'self' ? 'self' : 'user'}`],
    })
    return r
  }

  // ---- recall：召回（字面 + 关键词 + 语义融合） ----
  async function recall(query, { limit = 5 } = {}) {
    const q = String(query || '').trim()
    if (!q) return []
    const all = memory.list({ limit: 200 })
    const scored = all.map((m) => {
      const content = String(m.content || '')
      let score = 0
      // 字面：整句包含
      if (content.includes(q)) score += 3
      // 关键词：拆成 2 字以上词，命中越多分越高
      const terms = (q.match(/[\u4e00-\u9fa5]{2,}|[A-Za-z0-9_-]{3,}/g) || [])
      for (const t of terms) {
        if (content.includes(t)) score += 1
      }
      // 越近越相关（时间衰减）
      const ageDays = (now() - (m.createdAt || 0)) / 86400e3
      const recency = Math.max(0, 1 - ageDays / 90)
      return { memory: m, score: score * (0.5 + 0.5 * recency) }
    })

    // 语义召回：模型可用时融合（语义分加权，不影响字面分兜底）
    if (embedder) {
      try {
        const semantic = await embedder.near(all, q)
        if (semantic && semantic.size > 0) {
          for (const item of scored) {
            const semScore = semantic.get(item.memory.id)
            if (semScore !== undefined) item.score += semScore * 2  // 语义分权重
          }
        }
      } catch {
        // 语义失败静默降级到字面（fail-open）
      }
    }

    return scored
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((x) => ({ id: x.memory.id, content: x.memory.content, score: x.score }))
  }

  // ---- reflect：碎片 → 心智模型（过治理闸） ----
  // 规则版：从多条 jot 碎片里找「反复出现的对象 + 稳定的述谓」，
  // 归纳成一条「对某人的认识/一条约定」。LLM 接上后换成真归纳。
  function reflect() {
    const jots = memory.list({ layer: 'contextual', limit: 200 })
      .filter((m) => (m.tags || []).includes('jot'))
    if (jots.length < 2) return { reflected: 0 }

    // 规则归纳：抽出「(主体) + (高频动词/形容词)」的粗模式
    const patterns = extractPatterns(jots.map((m) => m.content))
    if (patterns.length === 0) return { reflected: 0 }

    const model = patterns.map((p) => `· ${p.subject}${p.predicate}`).join('\n')
    // 心智模型是写入，必须过治理闸（self 层，需要 reflect+verify+human）
    const r = gateWrite(memory, audit, 'self',
      `# 心智模型\n${model}`,
      { reviewers: ['reflect', 'verify'], mode: writeGate }
    )

    // 碎片标记已消化
    for (const j of jots) {
      const cur = memory.get(j.id)
      if (cur) {
        memory.update(j.id, { tags: [...(cur.tags || []), 'reflected'] })
        memory.silence(j.id)
      }
    }
    return { reflected: jots.length, node: r.id, patterns }
  }

  return { retain, recall, reflect }
}

// 粗模式抽取：中文主体 + 述谓（不依赖分词库）
function extractPatterns(contents) {
  const freq = new Map()
  // 述谓可以是：喜欢/讨厌/想要这类动词，也可以是「不好/过敏/怕」这类形容词/否定
  const seg = /(?:我|你|她|他|爸|妈|女儿|自己)(.{0,8}?)(?:喜欢|讨厌|不想|想要|总是|从不|一直|觉得|怕|不好|不|过敏|忌口|爱|想|要)/g
  for (const text of contents) {
    const m = String(text).match(seg)
    if (!m) continue
    for (const s of m) {
      const key = s.slice(0, 12)
      freq.set(key, (freq.get(key) || 0) + 1)
    }
  }
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([seg]) => ({ subject: seg.slice(0, 1), predicate: seg.slice(1) }))
}
