// src/assistant/assistant.js
// 鲢汐的小助手 —— 在外头跑着、专门盯自动化任务（定时 / 心跳 / 看门狗 / 轮询）的执行层。
//
// 为什么要有它：舞台是「一个大脑」的注意力焦点。宿主跑自动化脚本时，脚本输入和真人对话进同一个队列，
// 脚本会把舞台占满，真人说话被挤到队尾，她自己的自发行为永远轮不到。**自动化任务不是「另一个想法」，
// 是外部系统对大脑的调用** —— 所以把它们分流出舞台，交给这里。
//
// 它是什么、不是什么：
//   · 它是替她跑腿的伴儿，**不是另一个她**。不持有情绪、不参与记忆、不占注意力预算。
//   · 它干完活把结果交回，**由她决定要不要记、要不要理**——所以这里**从不写她的记忆、从不改她的情绪**。
//     它只拿到一个只读的状态摘要（statusView），拿不到 brain 本身。
//   · 花钱、答应人这类事**留个闸**：任务自己声明 spends / promises 的，**不执行**，先停住交回给她。
//
// 四本账（都记在它自己名下，和 鲢汐 的对话计数 / 情绪 / 记忆分得清清楚楚）：
//   · 跑了几个任务（今天 / 本月）
//   · 花了多少（单位由宿主定义；任务可以报 cost）
//   · 每一个任务的结果、耗时、为什么没跑成
//   · 交回了几次、为什么交回
//
// 额度上限：次数（每天 / 每月）、单个任务里最多调几次、花费（每天 / 每月）。
//   **`0` = 不限**——这是显式选择，不是默认值；默认给有限值，免得装上就失控。
//   到上限后的行为是显式的（`reject` 拒绝并记账 / `queue` 排队等额度），**绝不静默丢弃**。
//
// 存储：自己的两张表（assistant_ledger / assistant_counters），不碰 鲢汐 的任何表。
//   账本自己修剪（保留 N 天 / N 行），不依赖别处的日志清理。

import { dayKey } from '../core/day.js'

/** 额度与门槛的默认值。`0` 一律表示「不限」。默认全部有限，防装上就失控。 */
export const ASSISTANT_DEFAULTS = {
  limits: {
    taskPerDay: 200,      // 一天最多跑几个任务
    taskPerMonth: 4000,   // 一个月最多跑几个任务
    callPerTask: 3,       // 一个任务里最多调几次模型 / 宿主能力
    spendPerDay: 200,     // 一天最多花多少（单位由宿主定义）
    spendPerMonth: 4000,
  },
  onLimit: 'reject',      // reject（拒绝并记账）/ queue（排队等额度）
  escalate: { decision: true, failure: true, promise: true },   // 三种交回的门槛
  escalateUnknown: false, // 不认识的任务要不要交回（默认只是记账，不打扰她）
  perms: { query: true, notify: false, script: false, api: false },   // 允许它做哪类事
  escalatePull: 0.7,      // 交回舞台时的拉力（0~1）
  prune: { keepDays: 90, keepRows: 2000 },
}

/** 每条通道 / 每个数值的合法范围（超出的按默认值，不静默接受坏配置）。 */
const ON_LIMIT = ['reject', 'queue']
const PERMS = ['query', 'notify', 'script', 'api']
const num = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null)
const int = (v) => { const n = num(v); return n === null ? null : Math.floor(n) }

/**
 * 校验并规整小助手配置（面板可以随便传，这里收拾干净）。
 * 不认识的字段丢掉；数值必须是 ≥0 的数（`0` = 不限）；超出范围的回退默认值。
 * @param {object} raw 用户配置（可能缺字段 / 有多余字段 / 类型不对）
 * @returns {object} 完整的、可以放心用的配置
 */
export function normalizeAssistantConfig(raw = {}) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const d = ASSISTANT_DEFAULTS
  const lim = r.limits && typeof r.limits === 'object' ? r.limits : {}
  const limits = {}
  for (const [k, dv] of Object.entries(d.limits)) {
    const v = int(lim[k])
    limits[k] = v === null ? dv : v
  }
  const esc = r.escalate && typeof r.escalate === 'object' ? r.escalate : {}
  const perms = r.perms && typeof r.perms === 'object' ? r.perms : {}
  const prune = r.prune && typeof r.prune === 'object' ? r.prune : {}
  const pull = num(r.escalatePull)
  return {
    limits,
    onLimit: ON_LIMIT.includes(r.onLimit) ? r.onLimit : d.onLimit,
    escalate: {
      decision: esc.decision === undefined ? d.escalate.decision : !!esc.decision,
      failure: esc.failure === undefined ? d.escalate.failure : !!esc.failure,
      promise: esc.promise === undefined ? d.escalate.promise : !!esc.promise,
    },
    escalateUnknown: r.escalateUnknown === undefined ? d.escalateUnknown : !!r.escalateUnknown,
    perms: Object.fromEntries(PERMS.map((k) => [k, perms[k] === undefined ? d.perms[k] : !!perms[k]])),
    escalatePull: pull === null ? d.escalatePull : Math.min(1, pull),
    prune: {
      keepDays: int(prune.keepDays) === null ? d.prune.keepDays : Math.max(1, int(prune.keepDays)),
      keepRows: int(prune.keepRows) === null ? d.prune.keepRows : Math.max(1, int(prune.keepRows)),
    },
  }
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS assistant_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,          -- task | call | limit | escalate | unknown | control
  task_id TEXT,
  label TEXT,
  ok INTEGER,
  cost REAL,
  ms INTEGER,
  detail TEXT
);
CREATE TABLE IF NOT EXISTS assistant_counters (
  key TEXT PRIMARY KEY,        -- task:2026-12-10 / spend:2026-12 / …
  value REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS assistant_ledger_at ON assistant_ledger(at);
`

/**
 * 「哪个月」的键：YYYY-MM。日界由 dayKey 决定（配了时区按那个时区，没配就按机器本地），
 * 月份键跟着同一个日界走：ISO 的日键直接截前 7 位，机器本地的日键（toDateString）用同一个时刻自己的年月。
 */
function monthKeyOf(at, timezone) {
  const day = dayKey(at, timezone)
  const iso = /^(\d{4})-(\d{2})/.exec(day)
  if (iso) return `${iso[1]}-${iso[2]}`
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
const monthOf = (day) => (/^\d{4}-\d{2}/.test(String(day)) ? String(day).slice(0, 7) : null)
const round6 = (v) => Math.round(v * 1e6) / 1e6

/**
 * @param {object} o
 * @param {object} [o.store]         sqlite（node:sqlite）；不给就用内存计数（测试用，重启清零）
 * @param {object} [o.stage]         舞台（取自动化通道、交回时递上去）
 * @param {object} [o.llm]           模型（用它自己的 assistant 闸）
 * @param {object} [o.config]        { enabled, paused, assistant: 原样配置 }
 * @param {() => object} [o.statusView]  只读的状态摘要（它只能看这么多，拿不到 brain）
 * @param {(text: string) => boolean} [o.matcher]  这段文字和她答应过 / 想要的事有关吗
 */
export function createAssistant({
  now = Date.now, timezone = null, store = null, stage = null, llm = null,
  config = {}, statusView = () => ({}), matcher = () => false, onEscalate = () => {},
} = {}) {
  const handlers = new Map()
  let busy = false
  let closed = false
  let lastTask = null
  let lastError = null
  let lastLimit = null
  let lastUnknown = null
  const counts = { task: 0, call: 0, escalate: 0, limit: 0, unknown: 0, failed: 0 }   // 本次进程内（面板一眼看）
  const memory = new Map()          // 没有 store 时的内存计数
  const memLedger = []              // 没有 store 时的内存账本（同样是它自己的账，只是不落盘）
  let memSeq = 0
  const queue = []                  // onLimit='queue' 时被挡下、等额度的输入
  const stats = { ran: 0, escalated: 0, rejected: 0, unknown: 0, timedOut: 0 }

  if (store) store.exec(SCHEMA)

  /** 现在的完整配置（每次现算：面板改了立刻生效，不用重启）。 */
  function conf() {
    const raw = config.assistant && typeof config.assistant === 'object' ? config.assistant : {}
    return {
      ...normalizeAssistantConfig(raw),
      enabled: config.assistantEnabled !== false,
      paused: config.assistantPaused === true,
    }
  }

  // ---------- 计数（两本账：今天 / 本月） ----------

  function readCount(key) {
    if (!store) return memory.get(key) || 0
    try { const row = store.prepare('SELECT value FROM assistant_counters WHERE key = ?').get(key); return row ? Number(row.value) : 0 } catch { return 0 }
  }

  function bumpCount(key, amount) {
    if (!store) { memory.set(key, round6((memory.get(key) || 0) + amount)); return memory.get(key) }
    try {
      store.prepare('INSERT INTO assistant_counters (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value + assistant_counters.value').run(key, amount)
      return readCount(key)
    } catch { return 0 }
  }

  /** 今天 / 本月的用量（任务数、花费）。 */
  function usage() {
    const day = dayKey(now(), timezone)
    const month = monthKeyOf(now(), timezone)
    return {
      day, month,
      taskDay: readCount(`task:${day}`), taskMonth: readCount(`task:${month}`),
      spendDay: round6(readCount(`spend:${day}`)), spendMonth: round6(readCount(`spend:${month}`)),
    }
  }

  // ---------- 账本 ----------

  function record({ kind, taskId = null, label = null, ok = null, cost = 0, ms = null, detail = null }) {
    const at = now()
    if (kind in counts) counts[kind]++
    if (kind === 'task' && ok === false && !/没有 \w+ 权限/.test(detail || '')) counts.failed++   // 没跑成的任务（权限没开不算任务失败）
    if (!store) {
      // 内存账本：只留最近 keepRows 条，免得长跑把内存撑大
      memLedger.push({ id: ++memSeq, at, kind, taskId, label: label === null ? null : String(label).slice(0, 120), ok, cost: Number(cost) || 0, ms: ms === null ? null : Math.round(ms), detail: detail === null ? null : String(detail).slice(0, 300) })
      const cap = conf().prune.keepRows
      while (memLedger.length > cap) memLedger.shift()
    }
    if (store) {
      try {
        store.prepare('INSERT INTO assistant_ledger (at, kind, task_id, label, ok, cost, ms, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(at, kind, taskId, label === null ? null : String(label).slice(0, 120), ok === null ? null : (ok ? 1 : 0), Number(cost) || 0, ms === null ? null : Math.round(ms), detail === null ? null : String(detail).slice(0, 300))
      } catch (e) { lastError = { at, message: `记账失败：${String(e.message).slice(0, 120)}` } }
    }
    return { at, kind, taskId, label, ok, cost, ms, detail }
  }

  /** 账本（最近的在前）。kind 可选过滤。 */
  function ledger({ limit = 20, kind = null } = {}) {
    if (!store) {
      const n = Math.max(1, Math.min(200, Number(limit) || 20))
      return memLedger.filter((x) => !kind || x.kind === kind).slice(-n).reverse().map((x) => ({ ...x }))
    }
    const n = Math.max(1, Math.min(200, Number(limit) || 20))
    try {
      const rows = kind
        ? store.prepare('SELECT * FROM assistant_ledger WHERE kind = ? ORDER BY id DESC LIMIT ?').all(String(kind), n)
        : store.prepare('SELECT * FROM assistant_ledger ORDER BY id DESC LIMIT ?').all(n)
      return rows.map((x) => ({ id: x.id, at: x.at, kind: x.kind, taskId: x.task_id, label: x.label, ok: x.ok === null ? null : !!x.ok, cost: x.cost, ms: x.ms, detail: x.detail }))
    } catch { return [] }
  }

  /** 修剪自己的账本（保留 N 天 / N 行）与过期的计数行；一天最多做一次。 */
  let prunedOn = null
  function prune({ force = false } = {}) {
    if (!store) return { pruned: 0 }
    const c = conf()
    const day = dayKey(now(), timezone)
    if (!force && prunedOn === day) return { pruned: 0, skipped: true }
    prunedOn = day
    let pruned = 0
    try {
      const before = now() - c.prune.keepDays * 24 * 3600e3
      const r1 = store.prepare('DELETE FROM assistant_ledger WHERE at < ?').run(before)
      pruned += Number(r1.changes) || 0
      const total = Number(store.prepare('SELECT COUNT(*) c FROM assistant_ledger').get().c) || 0
      if (total > c.prune.keepRows) {
        const cut = store.prepare('SELECT id FROM assistant_ledger ORDER BY id DESC LIMIT 1 OFFSET ?').get(c.prune.keepRows)
        // cut 是第 keepRows+1 新的那一行：它和更早的都删，正好留 keepRows 行
        if (cut) { const r2 = store.prepare('DELETE FROM assistant_ledger WHERE id <= ?').run(cut.id); pruned += Number(r2.changes) || 0 }
      }
      // 计数行只留本月和上月（别的月份的数没用了；本月要用来算月额度）
      const month = monthKeyOf(now(), timezone)
      const prev = monthKeyOf(now() - 32 * 24 * 3600e3, timezone)
      const r3 = store.prepare("DELETE FROM assistant_counters WHERE key LIKE '%:%' AND substr(key, instr(key, ':') + 1, 7) NOT IN (?, ?)").run(month, prev)
      pruned += Number(r3.changes) || 0
    } catch (e) { lastError = { at: now(), message: `修剪账本失败：${String(e.message).slice(0, 120)}` } }
    return { pruned }
  }

  // ---------- 任务登记 ----------

  /**
   * 登记一种任务。
   * @param {string} name 任务名（自动化输入里用它）
   * @param {{ perm?: 'query'|'notify'|'script'|'api', run: Function, label?: string }} spec
   *   run(ctx) → { ok, result?, cost?, needsDecision?, spends?, promises?, relatesTo?, detail? }
   *   ctx：{ ask(prompt), status(), now(), callCount, taskId }
   */
  function register(name, spec = {}) {
    const key = String(name || '').trim()
    if (!key) throw new Error('任务名不能为空')
    if (typeof spec.run !== 'function') throw new Error(`任务「${key}」得有个 run 函数`)
    const perm = PERMS.includes(spec.perm) ? spec.perm : 'query'
    handlers.set(key, { name: key, perm, label: spec.label || key, run: spec.run })
    return { name: key, perm }
  }

  function handlerOf(name) { return handlers.get(String(name || '')) || null }

  // ---------- 收到一件事 → 跑 → 记账 / 交回 ----------

  /** 把舞台自动化通道里的输入取过来跑（最多 batch 件）。同一时刻只跑一波。 */
  async function pump({ batch = 3, taskTimeoutMs = 30e3 } = {}) {
    if (busy || closed) return { ran: 0, skipped: 'busy' }
    const c = conf()
    if (!c.enabled) return { ran: 0, skipped: 'disabled' }
    if (c.paused) return { ran: 0, skipped: 'paused' }
    if (!stage || typeof stage.take !== 'function') return { ran: 0, skipped: 'no_stage' }
    busy = true
    let ran = 0
    try {
      // 先还排队等额度的（它们比新来的先来）
      const wave = [...queue.splice(0, queue.length), ...stage.take('automation', Math.max(1, batch))]
      let tried = 0
      for (const item of wave) {
        if (tried >= batch) { queue.push(item); continue }      // 这一波做够了，剩下的下一波再来
        tried++
        // **每件之前现查额度**（不是一批之前查一次）：不然一批里的每一件都会按同一份旧计数放行
        const can = capacity(c)
        if (!can.ok) {
          lastLimit = { at: now(), why: can.why, message: can.message }
          record({ kind: 'limit', label: item && item.payload, detail: can.message })
          stats.rejected++
          if (c.onLimit === 'queue') queue.push(item)          // 排队等额度；仍然记账，不静默丢
          continue
        }
        const r = await runOne(item, c, taskTimeoutMs)
        if (r && r.ran) ran++
      }
    } finally {
      busy = false
    }
    if (ran) prune()
    return { ran, queued: queue.length }
  }

  /** 额度还够不够再跑一个任务（任务数 + 花费两道闸）。 */
  function capacity(c = conf()) {
    const u = usage()
    const L = c.limits
    const hit = (used, limit, what) => limit !== 0 && used >= limit
    if (hit(u.taskDay, L.taskPerDay, 'taskPerDay')) return { ok: false, why: 'taskPerDay', message: `今天的任务数到上限了（${u.taskDay}/${L.taskPerDay}）` }
    if (hit(u.taskMonth, L.taskPerMonth, 'taskPerMonth')) return { ok: false, why: 'taskPerMonth', message: `本月的任务数到上限了（${u.taskMonth}/${L.taskPerMonth}）` }
    if (hit(u.spendDay, L.spendPerDay, 'spendPerDay')) return { ok: false, why: 'spendPerDay', message: `今天的额度花完了（${u.spendDay}/${L.spendPerDay}）` }
    if (hit(u.spendMonth, L.spendPerMonth, 'spendMonth')) return { ok: false, why: 'spendMonth', message: `本月的额度花完了（${u.spendMonth}/${L.spendPerMonth}）` }
    return { ok: true }
  }

  /** 跑一个：认任务 → 跑（带超时）→ 记账 → 按门槛决定交不交回。 */
  async function runOne(item, c, taskTimeoutMs) {
    const text = String((item && item.payload) ?? '').trim()
    const taskId = `a${now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`
    const started = now()
    const h = handlerOf(text.split(/\s+/)[0].toLowerCase())
    const label = text.slice(0, 60)

    // 不认识的任务：记账；默认不打扰她（可配）
    if (!h) {
      stats.unknown++
      lastUnknown = { at: now(), text: label }
      record({ kind: 'unknown', taskId, label, ok: false, detail: '不认识的任务' })
      if (c.escalateUnknown) escalate({ taskId, label: `脚本发来一件我处理不了的事：${label}`, why: 'unknown', c })
      return { ran: true, unknown: true }
    }

    // 没这一类的权限：不执行，记账（这算「需要她决定」——放不放行是她的事）
    if (!c.perms[h.perm]) {
      record({ kind: 'task', taskId, label: `${h.label}（${h.perm} 没开）`, ok: false, detail: `没有 ${h.perm} 权限` })
      if (c.escalate.decision) escalate({ taskId, label: `脚本想做「${h.label}」，但 ${h.perm} 这一类没开权限`, why: 'decision', c })
      return { ran: true, denied: true }
    }

    bumpCount(`task:${dayKey(started, timezone)}`, 1)
    bumpCount(`task:${monthKeyOf(started, timezone)}`, 1)

    const ctx = makeCtx(taskId, c)
    let out = null
    let failure = null
    try {
      out = await withTimeout(h.run(ctx), taskTimeoutMs, `任务超时（${Math.round(taskTimeoutMs / 1000)} 秒）`)
      if (!out || typeof out !== 'object') out = { ok: true, result: out }
    } catch (err) {
      failure = String((err && err.message) || err).slice(0, 200)
      if (/^任务超时/.test(failure)) stats.timedOut++
    }
    const ms = now() - started
    const ok = failure === null && out.ok !== false
    const cost = Number(out && out.cost) || 0
    if (cost > 0) {
      bumpCount(`spend:${dayKey(started, timezone)}`, cost)
      bumpCount(`spend:${monthKeyOf(started, timezone)}`, cost)
    }
    const detail = failure || (out && out.detail) || null
    record({ kind: 'task', taskId, label: h.label, ok, cost, ms, detail })
    if (!ok) lastError = { at: now(), taskId, label: h.label, message: detail || '任务没成' }
    stats.ran++
    lastTask = { at: now(), taskId, name: h.name, label: h.label, ok, cost, ms, detail }

    // 闸：花钱 / 答应人的事，即使跑成了也要交回给她定
    const gate = []
    if (out && out.spends) gate.push('这件事要花钱')
    if (out && out.promises) gate.push('这件事等于答应人家什么')
    if (gate.length) { escalate({ taskId, label: `脚本想「${h.label}」，${gate.join('、')}，等你定`, why: 'decision', c }); return { ran: true, ok, gated: true } }
    if (out && out.needsDecision && c.escalate.decision) { escalate({ taskId, label: `脚本想「${h.label}」，要你拿个主意`, why: 'decision', c }); return { ran: true, ok } }
    if (!ok && c.escalate.failure) { escalate({ taskId, label: `脚本「${h.label}」没成：${detail || '没有说原因'}`, why: 'failure', c }); return { ran: true, ok } }
    if (out && c.escalate.promise) {
      const probe = [out.relatesTo, out.result, text].filter(Boolean).map(String).join(' ')
      if (probe && matcher(probe)) { escalate({ taskId, label: `脚本「${h.label}」和你惦记的事有关：${label}`, why: 'promise', c }); return { ran: true, ok } }
    }
    return { ran: true, ok }
  }

  /** 交回：递上她自己的舞台（只在没人在等的空档轮得到），并记账。**不写记忆、不改情绪。** */
  function escalate({ taskId, label, why, c }) {
    const pull = c.escalatePull
    stats.escalated++
    record({ kind: 'escalate', taskId, label, detail: why })
    if (stage && typeof stage.offer === 'function') {
      stage.offer({ key: `assistant:${taskId}`, kind: 'assistant', label: String(label).slice(0, 80), pull, data: { taskId, why } })
    }
    try { onEscalate({ taskId, label, why }) } catch { /* 交回失败不影响记账 */ }
    return { ok: true }
  }

  /** 任务能用的一点点东西：只读状态、用她自己的模型闸问一句话、计数。 */
  function makeCtx(taskId, c) {
    const ctx = {
      taskId,
      now,
      callCount: 0,
      status: () => { try { return statusView() } catch { return {} } },
      async ask(prompt) {
        if (!llm || typeof llm.call !== 'function') return { ok: false, reason: 'no_llm' }
        if (c.limits.callPerTask !== 0 && ctx.callCount >= c.limits.callPerTask) {
          record({ kind: 'limit', taskId, detail: `这个任务里调模型的次数到上限了（${c.limits.callPerTask}）` })
          return { ok: false, reason: 'call_per_task_limit' }
        }
        ctx.callCount++
        const r = await llm.call(prompt, { purpose: 'assistant', gate: 'assistant' })   // 用它自己的闸
        record({ kind: 'call', taskId, ok: !!(r && r.ok), detail: r && r.ok ? null : (r && r.reason) || null })
        if (r && !r.ok && r.reason === 'budget_exceeded') record({ kind: 'limit', taskId, detail: '小助手的模型额度用完了' })
        return r
      },
    }
    return ctx
  }

  // ---------- 控制 ----------

  /** 暂停 / 恢复（走配置，面板一改就生效，也就会持久化）。 */
  function pause() { config.assistantPaused = true; return { paused: true } }
  function resume() { config.assistantPaused = false; return { paused: false } }
  function stop() { closed = true; return { closed: true } }

  /** 面板要看的：状态、额度、用量、账本、任务记录、暂停。 */
  function status() {
    const c = conf()
    const u = usage()
    const L = c.limits
    const left = (used, limit) => (limit === 0 ? null : Math.max(0, limit - used))
    return {
      enabled: c.enabled,
      paused: c.paused,
      limits: { ...L },
      onLimit: c.onLimit,
      escalate: { ...c.escalate, unknown: c.escalateUnknown, pull: c.escalatePull },
      perms: { ...c.perms },
      usage: {
        ...u,
        taskDayLeft: left(u.taskDay, L.taskPerDay),
        taskMonthLeft: left(u.taskMonth, L.taskPerMonth),
        spendDayLeft: L.spendPerDay === 0 ? null : round6(Math.max(0, L.spendPerDay - u.spendDay)),
        spendMonthLeft: L.spendPerMonth === 0 ? null : round6(Math.max(0, L.spendPerMonth - u.spendMonth)),
      },
      queue: { waiting: queue.length, inStage: stage && typeof stage.snapshot === 'function' ? stage.snapshot().lanes.automation : null },
      handlers: [...handlers.values()].map((h) => ({ name: h.name, label: h.label, perm: h.perm, allowed: !!c.perms[h.perm] })),
      counts: { ...counts },
      stats: { ...stats },
      lastTask, lastError, lastLimit, lastUnknown,
      busy,
    }
  }

  /** 面板用的账本视图（最近的在前）。 */
  function view({ limit = 10 } = {}) { return { ...status(), ledger: ledger({ limit }) } }

  return { register, pump, status, view, ledger, usage, capacity, pause, resume, stop, prune, conf, handlerOf }
}

/** 给任务加超时：到点就抛（任务自己的 run 不理会也没关系，这里靠 race 兜底）。 */
function withTimeout(promise, ms, message) {
  let timer
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), Math.max(1, ms)) })
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => clearTimeout(timer))
}
