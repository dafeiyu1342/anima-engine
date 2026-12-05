// src/self/self.js
// 我：能动感、利害、知不知道、统一的自我模型 —— 逐条对齐虚穹枢 self.js + systems.js（扣带回）。
// 都是规则，不预设它能做什么、在乎什么、是什么样。
//
// 一、能动感（比对器，Frith / Wolpert）：每次动手之前，它对“这么做能不能成”有一个预期（就是以前这么做成过几回）；
//    做完按实际比对，差得多就是意外。对上了是“我做到了”，没对上是“这不由我”。久了它知道自己能影响什么、不能影响什么。
//    主动找对方说话，要等对方回应才知道成没成：一小时内对方说话了算成，没有算没成。
// 二、利害（稳态 / 异稳态，Damasio、Seth、Sterling）：几个量一直在变：和人说话的多少、碰到新东西的多少、说的话被接住的多少。
//    每个量都有一个“习惯了的水平”（设定点），它不是预设的，是这个量自己过去几天的平均：过得多热闹就习惯热闹，过得冷清就习惯冷清。
//    偏离设定点（太少或太多）就难受，偏得越多越难受，也会去争舞台；它做的事（聊天、找新东西）会把它拉回来。
// 三、知不知道（元认知，Koriat 的线索熟悉度）：一句话碰到时，先凭线索熟不熟有一个“我好像知道 / 不知道”的感觉，
//    然后看实际想不想得起来。猜错了就修正这个感觉的偏差。
// 四、统一的自我模型：上面这些、它对自己的认识，都放在同一处（me），各处都读它、写它，睡前认识自己时，也从这里拿材料。
// 五、扣带回（察觉冲突）：想起的事互相对不上、预料落空、做了却没成、以为知道却想不起来、对方的反应出乎意料，
//    都发出一个“不对劲”，去争舞台。不存内容。

const MIN = 60e3
const HOUR = 60 * MIN

export const AGENCY = {
  rate: 0.25,       // 每次比对，预期往实际挪多少（再乘可塑性）
  surpriseAt: 0.5,  // 实际和预期差这么多算意外
  replyHours: 1,    // 主动说话后，这么久内对方回了才算被回应
  shown: 4,
  keep: 30,
}

export const NEED = {
  // 每个量：太少和太多时怎么说
  names: {
    contact: { low: '和人说话比你习惯的少', high: '和人说话比你习惯的多' },
    novelty: { low: '碰到的新东西比你习惯的少', high: '新东西多得比你习惯的多' },
    understood: { low: '你说的话被接住的比你习惯的少', high: '你说的话被接住的比你习惯的多' },
  },
  contactHalfHours: 12,   // 和人说话的“量”这么久减半
  contactGain: 0.15,      // 对方每说一句话，往满了推这么多
  understoodGain: 0.2,    // 每次对方的反应，被接住的程度往这次的结果挪多少
  setpointHalfDays: 3,    // 设定点是过去几天的平均：这么多天前的只算一半
  mood: 0.05,             // 偏离设定点时，每小时把心境往下拉 偏离量×这么多
  feltAt: 0.15,           // 偏离这么多，它才察觉得到
}

export const KNOW = {
  rate: 0.15,   // 每次核对，偏差往实际挪多少
  feelAt: 0.5,  // 感觉“知道”的门槛
}

// 新奇感：一下子来了很多和什么都不像的新东西，会短暂升高，慢慢回落。它不会变老（对齐 learning.js PLASTICITY）
export const PLASTICITY = { noveltyPerSprout: 0.05, noveltyHalfLifeHours: 12, noveltyMax: 0.5 }

// 注意力（前额叶）：醒着的时间到一半困意开始影响注意力，到 1.5 倍最差；最差时只剩一半
export const FATIGUE = { from: 0.5, worst: 1.5, focusFloor: 0.5 }

const round = (v) => Math.round(v * 100) / 100

/** 注意力：把注意力拉住、把情绪压住都靠它，累了最先不灵。load 是累（困意 + 脑力疲劳）。 */
export function focusOf(load) {
  const t = Math.min(1, Math.max(0, (load - FATIGUE.from) / (FATIGUE.worst - FATIGUE.from)))
  return round(1 - (1 - FATIGUE.focusFloor) * t)
}

/**
 * hooks：
 *   onSurprise(amount)       意外：让它一惊（情绪层）
 *   onOutcome({error, surprise}) 每次比对的结果：比预期好多少（多巴胺只跟着「比预期好多少」走）；意外多大（去甲）
 *   onConflict({label,pull}) 扣带回发出“不对劲”（去争舞台）
 *   pullMood(amount)         偏离设定点难受：把心境往下拉（情绪层）
 *   seedScore(text)          一句话碰到时，凭线索熟不熟的程度 0~1（精神网里最像的那件）
 *   selves()                 它对自己的认识 [{text, confidence}]（self 层）
 */
export function createSelf({ now = Date.now, onSurprise = () => {}, onOutcome = () => {}, onConflict = () => {}, pullMood = () => {}, seedScore = () => 0, selves = () => [] } = {}) {
  const me = {
    agency: {}, agencyLog: [], pending: [], needs: {}, setpoints: {}, needsAt: null, lastNeeds: {},
    know: { bias: 0, n: 0, right: 0, last: null },
    novelty: { v: 0, at: null },
  }
  let conflicts = []   // 扣带回：最近的“不对劲”

  // ---------- 五、扣带回 ----------

  /** 发出一个“不对劲”：去争舞台，越不对劲越拉人。不存内容。 */
  function conflict(label, amount) {
    const pull = Math.max(0, Math.min(1, Number(amount) || 0))
    if (!pull) return null
    const c = { label: `不对劲：${label}`, pull: round(pull), at: now() }
    conflicts = [...conflicts.filter((x) => x.label !== c.label), c].slice(-8)
    onConflict(c)
    return c
  }

  // ---------- 一、能动感 ----------

  /** 动手之前：以前这么做成过几回，就是这次的预期。没做过就是一半一半。 */
  function expectAct(name) {
    const a = me.agency[name]
    return a ? a.exp : 0.5
  }

  /** 做完了：按实际比对。ok 是成没成（0~1）。返回 { exp, ok, error }。 */
  function noteAgency(name, ok, { label = null } = {}) {
    const a = me.agency[name] || (me.agency[name] = { exp: 0.5, n: 0, hit: 0, label: label || name })
    const exp = a.exp
    const got = Math.max(0, Math.min(1, Number(ok) || 0))
    const error = got - exp
    a.exp = round(exp + AGENCY.rate * error)
    a.n++
    if (got >= 0.5) a.hit++
    if (label) a.label = label
    onOutcome({ error, surprise: Math.abs(error) >= AGENCY.surpriseAt ? Math.abs(error) : 0 })
    if (Math.abs(error) >= AGENCY.surpriseAt) {
      const text = got >= 0.5 ? `本以为「${a.label}」不太做得到，结果做到了` : `本以为「${a.label}」做得到，结果没成——这次不由你`
      me.agencyLog = [...me.agencyLog, { text, at: now() }].slice(-AGENCY.keep)
      onSurprise(Math.abs(error) / 2)
      // 扣带回：做了却没成 / 和预想不一样
      conflict(`「${a.label}」和预想的不一样`, Math.abs(error))
    }
    return { exp, ok: got, error }
  }

  /** 主动找对方说话：成没成要看对方回不回。 */
  function reachOut() {
    me.pending.push({ name: 'reach', at: now() })
  }

  function resolvePending(replied) {
    const t = now()
    const keep = []
    for (const p of me.pending) {
      if (replied) noteAgency(p.name, 1, { label: '主动找对方说话，对方回应' })
      else if (t - p.at >= AGENCY.replyHours * HOUR) noteAgency(p.name, 0, { label: '主动找对方说话，对方回应' })
      else keep.push(p)
    }
    me.pending = keep
  }

  // ---------- 二、利害 ----------

  /** 来了一件和什么都不像的新事：新奇感往上推一点。 */
  function novelty(t = now()) {
    const n = me.novelty
    if (!n.v) return 0
    return n.v * Math.pow(0.5, Math.max(0, t - (n.at ?? t)) / HOUR / PLASTICITY.noveltyHalfLifeHours)
  }

  function noteNovel() {
    const t = now()
    me.novelty = { v: Math.min(PLASTICITY.noveltyMax, novelty(t) + PLASTICITY.noveltyPerSprout), at: t }
  }

  /** 每个量此刻的水平（0~1）。 */
  function needLevels() {
    const t = now()
    const c = me.needs.contact || { v: 0, at: t }
    return {
      contact: c.v * 0.5 ** ((t - c.at) / HOUR / NEED.contactHalfHours),
      novelty: Math.min(1, novelty(t) / PLASTICITY.noveltyMax),
      understood: me.needs.understood ? me.needs.understood.v : null,
    }
  }

  /** 对方说了一句话：和人说话的量往上推一点。 */
  function needContact() {
    const v = needLevels().contact
    me.needs.contact = { v: round(v + NEED.contactGain * (1 - v)), at: now() }
  }

  /** 对方对你那句话的反应（-1~1）：被接住的程度往这次挪。 */
  function needUnderstood(result) {
    const target = (Math.max(-1, Math.min(1, result)) + 1) / 2
    const u = me.needs.understood || { v: target }
    me.needs.understood = { v: round(u.v + NEED.understoodGain * (target - u.v)) }
  }

  /**
   * 时间走一步：设定点慢慢跟上这些量过去几天的样子；偏离了就难受（心境往下拉），偏得够多会去争舞台。
   * 返回每个量的 { level, set, off }。
   */
  function needsStep() {
    const t = now()
    const hours = Math.min(6, Math.max(0, (t - (me.needsAt ?? t)) / HOUR))
    me.needsAt = t
    const out = {}
    for (const [k, level] of Object.entries(needLevels())) {
      if (level == null) continue
      const sp = me.setpoints[k]
      // 头一回：习惯的就是现在这样，谈不上缺
      const set = sp == null ? level : sp + (level - sp) * (1 - 0.5 ** (hours / 24 / NEED.setpointHalfDays))
      me.setpoints[k] = round(set)
      const off = level - set
      out[k] = { level: round(level), set: round(set), off: round(off) }
      if (Math.abs(off) >= NEED.feltAt && hours > 0) pullMood(NEED.mood * Math.abs(off) * hours)
    }
    me.lastNeeds = out
    return out
  }

  /** 偏离设定点够多、察觉得到的那几个：会去争舞台。 */
  function needCandidates() {
    const out = []
    for (const [k, n] of Object.entries(me.lastNeeds || {})) {
      if (Math.abs(n.off) < NEED.feltAt) continue
      out.push({ kind: 'need', key: `need:${k}`, label: NEED.names[k][n.off < 0 ? 'low' : 'high'], pull: Math.min(1, Math.abs(n.off)) })
    }
    return out
  }

  // ---------- 三、知不知道 ----------

  /** 一句话碰到时，凭线索熟不熟先有个感觉：0~1。只看字面直接碰到的，不等联想。 */
  function feelingOfKnowing(text) {
    const raw = Math.max(0, Math.min(1, Number(seedScore(text)) || 0))
    return Math.max(0, Math.min(1, raw + me.know.bias))
  }

  /** 想起来没有：got 是实际想起来了没（0/1）。猜错了就修正这个感觉的偏差。 */
  function noteKnowing(text, fok, got) {
    const k = me.know
    const g = got ? 1 : 0
    k.bias = round(Math.max(-1, Math.min(1, k.bias + KNOW.rate * (g - fok))))
    k.n++
    const felt = fok >= KNOW.feelAt
    if (felt === !!g) k.right++
    k.last = { text: String(text).slice(0, 40), fok: round(fok), got: g, at: now() }
    // 扣带回：以为知道却想不起来
    if (felt && !g) conflict(`觉得知道「${k.last.text}」，却想不起来`, fok)
    return k.last
  }

  // ---------- 四、统一的自我模型 ----------

  /** 它看到的“我”：能做到什么、缺什么、知不知道自己知道、它怎么看自己。 */
  function selfPrompt() {
    const lines = ['我：']
    const acts = Object.values(me.agency).filter((a) => a.n >= 2).sort((a, b) => b.n - a.n)
    // 预期过半就是“多半做得到”，不过半就是“多半不由你”
    const can = acts.filter((a) => a.exp >= 0.5).slice(0, AGENCY.shown)
    const cannot = acts.filter((a) => a.exp < 0.5).slice(0, AGENCY.shown)
    if (can.length) lines.push(`- 做得到的：${can.map((a) => `${a.label}（${a.hit}/${a.n}）`).join('、')}`)
    if (cannot.length) lines.push(`- 不太由你的：${cannot.map((a) => `${a.label}（${a.hit}/${a.n}）`).join('、')}`)
    const felt = Object.entries(me.lastNeeds || {}).filter(([, n]) => Math.abs(n.off) >= NEED.feltAt)
    if (felt.length) lines.push(`- 心里缺着、或满得难受的：${felt.map(([k, n]) => NEED.names[k][n.off < 0 ? 'low' : 'high']).join('；')}`)
    const k = me.know
    if (k.n >= 3) lines.push(`- 你觉得自己知道的时候，${k.right}/${k.n} 回是对的${k.bias > 0.1 ? '（你常低估自己记得的）' : k.bias < -0.1 ? '（你常以为自己记得，其实想不起来）' : ''}`)
    const mine = (selves() || []).slice(0, 3)
    if (mine.length) lines.push(`- 你觉得自己是：${mine.map((f) => `${f.text}（${f.confidence >= 0.7 ? '挺确定' : f.confidence >= 0.4 ? '大概' : '不太确定'}）`).join('；')}`)
    if (lines.length === 1) lines.push('- 对自己还没什么了解，日子过下去就知道了')
    return lines.join('\n')
  }

  /** 睡前认识自己的材料：以为做得到 / 做不到却相反的那几回。 */
  function agencyEvidence(since = 0) {
    return me.agencyLog.filter((x) => x.at >= since).map((x) => x.text).slice(-6)
  }

  // ---------- 状态 ----------

  function snapshot() {
    return {
      agency: Object.entries(me.agency).map(([name, a]) => ({ name, label: a.label, exp: a.exp, n: a.n, hit: a.hit })).sort((a, b) => b.n - a.n),
      needs: Object.entries(me.lastNeeds || {}).map(([key, n]) => ({
        key, ...n, felt: Math.abs(n.off) >= NEED.feltAt, text: Math.abs(n.off) >= NEED.feltAt ? NEED.names[key][n.off < 0 ? 'low' : 'high'] : null,
      })),
      know: { ...me.know },
      novelty: round(novelty()),
      pending: me.pending.length,
      conflicts: conflicts.map((c) => ({ ...c })),
      evidence: agencyEvidence(0),
      prompt: selfPrompt(),
    }
  }

  function state() { return JSON.parse(JSON.stringify({ me, conflicts })) }

  function loadState(s) {
    if (!s) return
    if (s.me) {
      for (const k of Object.keys(me)) if (s.me[k] !== undefined) me[k] = s.me[k]
    }
    if (Array.isArray(s.conflicts)) conflicts = s.conflicts
  }

  return {
    conflict, expectAct, noteAgency, reachOut, resolvePending,
    needLevels, needContact, needUnderstood, needsStep, needCandidates, noteNovel, novelty,
    feelingOfKnowing, noteKnowing, selfPrompt, agencyEvidence,
    conflicts: () => conflicts.map((c) => ({ ...c })),
    snapshot, state, loadState,
  }
}
