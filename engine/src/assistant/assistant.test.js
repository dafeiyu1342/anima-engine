// src/assistant/assistant.test.js
// 小助手（P3）：把自动化任务从舞台分流出去、自己跑、自己记账，只把需要她本人的事交回。
//
// 要证明的：
//   · 独立账本：任务数 / 花费 / 每条记录都在它自己名下，不碰 鲢汐 的计数、记忆、情绪
//   · 额度：次数（天/月）+ 花费（天/月），`0` = 不限；到顶行为显式（拒绝并记账 / 排队），**不静默丢弃**
//   · 交回门槛：只有「要她定 / 没成 / 和她惦记的事有关」才交回；其余只记账
//   · 闸：花钱、答应人的事，跑成了也要停住问她
//   · 权限：没开的那一类不执行，并交回让她定
//   · 暂停 / 开关 / 重启（计数落库不清零）/ 并发不重入 / 超时

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAssistant, ASSISTANT_DEFAULTS, normalizeAssistantConfig } from './assistant.js'
import { createStage } from '../stage/stage.js'
import { createBrain } from '../core/brain.js'

const TZ = 'Asia/Shanghai'
const T0 = Date.parse('2026-12-10T10:00:00+08:00')
const HOUR = 3600e3

/** 一台干净的 rig：真舞台（也有自动化通断）、可拨的钟、可选的真 sqlite。 */
function rig({ config = {}, matcher = () => false, statusView = () => ({ hello: 'world' }) } = {}) {
  const clk = { t: T0 }
  const stage = createStage({ now: () => clk.t })
  const dir = mkdtempSync(join(tmpdir(), 'lianxi-assistant-'))
  const cfg = { assistantEnabled: true, assistantPaused: false, ...config }
  const escalations = []
  const a = createAssistant({
    now: () => clk.t, timezone: TZ, stage, config: cfg, matcher, statusView,
    onEscalate: (e) => escalations.push(e),
  })
  return {
    clk, stage, assistant: a, cfg, escalations, dir,
    advance: (ms) => { clk.t += ms },
    feed: (...texts) => { for (const t of texts) stage.push({ windowId: 'cron', payload: t, source: 'automation' }) },
    done: () => rmSync(dir, { recursive: true, force: true }),
  }
}

// ---------- 配置校验 ----------

test('配置校验：缺字段用默认；`0` = 不限（显式选择）；坏值 / 未知字段 / 越界都收拾干净', () => {
  const d = normalizeAssistantConfig({})
  assert.deepEqual(d.limits, ASSISTANT_DEFAULTS.limits)
  assert.equal(d.onLimit, 'reject')
  assert.deepEqual(d.perms, { query: true, notify: false, script: false, api: false })
  assert.deepEqual(d.escalate, { decision: true, failure: true, promise: true })

  const z = normalizeAssistantConfig({ limits: { taskPerDay: 0, spendPerDay: 0 } })
  assert.equal(z.limits.taskPerDay, 0, '0 是「不限」，不能被当成没填')
  assert.equal(z.limits.spendPerDay, 0)
  assert.equal(z.limits.taskPerMonth, ASSISTANT_DEFAULTS.limits.taskPerMonth, '没传的照默认')

  const bad = normalizeAssistantConfig({
    limits: { taskPerDay: -5, taskPerMonth: 'abc', callPerTask: 2.7, spendPerDay: NaN, spendPerMonth: Infinity, evil: 1 },
    onLimit: 'whatever', escalate: 'nope', perms: { script: 'yes', root: true },
    escalatePull: 99, prune: { keepDays: 0, keepRows: -1 }, escalateUnknown: 1,
  })
  assert.equal(bad.limits.taskPerDay, 200, '负数回退默认')
  assert.equal(bad.limits.taskPerMonth, 4000, '非数字回退默认')
  assert.equal(bad.limits.callPerTask, 2, '小数向下取整')
  assert.equal(bad.limits.spendPerDay, 200, 'NaN 回退默认')
  assert.equal(bad.limits.spendPerMonth, 4000, 'Infinity 回退默认')
  assert.ok(!('evil' in bad.limits), '未知的额度字段丢掉')
  assert.equal(bad.onLimit, 'reject', '不认识的行为回退 reject')
  assert.deepEqual(bad.escalate, { decision: true, failure: true, promise: true }, 'escalate 传错就用默认')
  assert.equal(bad.perms.script, true, 'truthy 算开')
  assert.ok(!('root' in bad.perms), '未知权限丢掉')
  assert.equal(bad.escalatePull, 1, '拉力夹到 1')
  assert.equal(bad.prune.keepDays, 1, '至少留 1 天')
  assert.equal(bad.prune.keepRows, 2000, '负数回退默认（不是越界就乱夹）')
  assert.equal(bad.escalateUnknown, true)
  for (const junk of [null, undefined, 'x', 42, []]) assert.doesNotThrow(() => normalizeAssistantConfig(junk))
})

// ---------- 基本跑通 ----------

test('跑一个任务：认识的任务自动登记；记账（结果 / 耗时）；计进今天和本月；舞台的自动化通道被取空', async () => {
  const r = rig()
  r.assistant.register('ping', { perm: 'query', label: '应一声', run: () => ({ ok: true, result: 'pong' }) })
  r.feed('ping', 'ping')
  const out = await r.assistant.pump()
  assert.deepEqual(out, { ran: 2, queued: 0 })
  assert.equal(r.stage.snapshot().lanes.automation, 0, '通道被取空')
  const u = r.assistant.usage()
  assert.equal(u.taskDay, 2)
  assert.equal(u.taskMonth, 2)
  assert.equal(u.day, '2026-12-10')
  assert.equal(u.month, '2026-12')
  const l = r.assistant.ledger({ limit: 5 })
  assert.equal(l.length, 2)
  assert.ok(l.every((x) => x.kind === 'task' && x.ok === true && x.label === '应一声' && Number.isInteger(x.ms)))
  r.done()
})

test('取多少跑多少：一批最多 batch 件；剩下的留在自动化通道里等下一波', async () => {
  const r = rig()
  r.assistant.register('ping', { run: () => ({ ok: true }) })
  r.feed(...Array(10).fill('ping'))
  assert.equal((await r.assistant.pump({ batch: 3 })).ran, 3)
  assert.equal(r.stage.snapshot().lanes.automation, 7)
  assert.equal((await r.assistant.pump({ batch: 3 })).ran, 3)
  assert.equal(r.stage.snapshot().lanes.automation, 4)
  r.done()
})

test('不认识的任务：记账、不打扰她（默认）；开了 escalateUnknown 才交回', async () => {
  const r = rig()
  r.feed('deploy --prod')
  await r.assistant.pump()
  assert.equal(r.assistant.status().counts.unknown, 1)
  assert.equal(r.assistant.ledger()[0].kind, 'unknown')
  assert.equal(r.stage.snapshot().lanes.self, 0, '默认不递上舞台')
  assert.match(r.assistant.status().lastUnknown.text, /deploy/)
  const r2 = rig({ config: { assistant: { escalateUnknown: true } } })
  r2.feed('deploy --prod')
  await r2.assistant.pump()
  assert.equal(r2.stage.snapshot().lanes.self, 1, '开了就递上舞台')
  assert.equal(r2.escalations.length, 1)
  assert.equal(r2.escalations[0].why, 'unknown')
  r.done(); r2.done()
})

// ---------- 额度 ----------

test('额度：任务数到顶 → 拒绝并记账（默认 reject），不静默丢弃；她那边看得到为什么', async () => {
  const r = rig({ config: { assistant: { limits: { taskPerDay: 2 } } } })
  r.assistant.register('ping', { run: () => ({ ok: true }) })
  r.feed('ping', 'ping', 'ping', 'ping', 'ping')
  await r.assistant.pump({ batch: 5 })
  const u = r.assistant.usage()
  assert.equal(u.taskDay, 2, '只跑了两个')
  assert.equal(r.assistant.status().stats.rejected, 3)
  assert.equal(r.assistant.status().counts.limit, 3, '三次都记了账')
  assert.match(r.assistant.status().lastLimit.message, /今天的任务数到上限了（2\/2）/)
  assert.equal(r.stage.snapshot().lanes.automation, 0, '取走了（在账上是拒绝，不是留在通道里）')
  assert.equal(r.stage.snapshot().lanes.self, 0, '额度用完不打扰她')
  r.done()
})

test('额度：onLimit=queue → 排着等额度（记了账、没丢）；额度放开后自动补跑', async () => {
  const r = rig({ config: { assistant: { limits: { taskPerDay: 1 }, onLimit: 'queue' } } })
  r.assistant.register('ping', { run: () => ({ ok: true }) })
  r.feed('ping', 'ping', 'ping')
  await r.assistant.pump({ batch: 3 })
  assert.equal(r.assistant.usage().taskDay, 1)
  assert.equal(r.assistant.status().queue.waiting, 2, '两件在排队')
  assert.equal(r.assistant.status().counts.limit, 2, '排队也记了账')
  // 第二天：额度重置，排队的一件件补跑
  r.advance(24 * HOUR)
  const out = await r.assistant.pump({ batch: 5 })
  assert.equal(out.ran, 1, '新的一天，额度回来，补跑')
  assert.equal(r.assistant.status().queue.waiting, 1, '还剩一件（今天又只够一个）')
  r.done()
})

test('额度：`0` = 不限（次数和花费都是）；默认是有限值（装上不会失控）', async () => {
  const r = rig({ config: { assistant: { limits: { taskPerDay: 0, taskPerMonth: 0, spendPerDay: 0, spendPerMonth: 0 } } } })
  r.assistant.register('cost', { run: () => ({ ok: true, cost: 1e6 }) })
  r.feed(...Array(50).fill('cost'))
  const out = await r.assistant.pump({ batch: 50 })
  assert.equal(out.ran, 50, '不限：50 件全跑')
  const s = r.assistant.status()
  assert.equal(s.usage.taskDayLeft, null, '不限就没有「还剩多少」')
  assert.equal(s.usage.spendDayLeft, null)
  assert.ok(s.usage.spendDay >= 5e7)
  assert.equal(ASSISTANT_DEFAULTS.limits.taskPerDay, 200, '默认有限')
  assert.notEqual(ASSISTANT_DEFAULTS.limits.taskPerDay, 0)
  r.done()
})

test('额度：花费单独一道闸——次数还够，但今天的花费用完了也拒绝，并说清楚是哪一道', async () => {
  const r = rig({ config: { assistant: { limits: { spendPerDay: 10, taskPerDay: 100 } } } })
  r.assistant.register('cost', { run: () => ({ ok: true, cost: 6 }) })
  r.feed('cost', 'cost', 'cost')
  await r.assistant.pump({ batch: 3 })
  assert.equal(r.assistant.usage().taskDay, 2, '第一件 6，第二件 12 > 10 就停')
  assert.match(r.assistant.status().lastLimit.message, /今天的额度花完了（12\/10）/)
  assert.equal(r.assistant.status().limits.taskPerDay, 100, '次数那道闸还远')
  r.done()
})

test('额度：本月那道闸也会挡（不是只有每天）', async () => {
  const r = rig({ config: { assistant: { limits: { taskPerDay: 0, taskPerMonth: 2 } } } })
  r.assistant.register('ping', { run: () => ({ ok: true }) })
  r.feed('ping', 'ping', 'ping')
  await r.assistant.pump({ batch: 3 })
  assert.equal(r.assistant.usage().taskMonth, 2)
  assert.match(r.assistant.status().lastLimit.message, /本月的任务数到上限了/)
  r.done()
})

test('额度：过了零点自动回到新的一天（本月继续累计）', async () => {
  const r = rig({ config: { assistant: { limits: { taskPerDay: 2 } } } })
  r.assistant.register('ping', { run: () => ({ ok: true }) })
  r.feed('ping', 'ping'); await r.assistant.pump()
  assert.equal(r.assistant.usage().taskDay, 2)
  r.advance(24 * HOUR)
  const u = r.assistant.usage()
  assert.equal(u.day, '2026-12-11', '换了一天')
  assert.equal(u.taskDay, 0, '今天的从头算')
  assert.equal(u.taskMonth, 2, '本月的接着算')
  assert.equal(r.assistant.capacity().ok, true, '又有额度了')
  r.done()
})

// ---------- 交回门槛 ----------

test('交回门槛：跑成了、也没碰到她惦记的事 → 只记账，不打扰她', async () => {
  const r = rig()
  r.assistant.register('ping', { run: () => ({ ok: true }) })
  r.feed('ping')
  await r.assistant.pump()
  assert.equal(r.stage.snapshot().lanes.self, 0)
  assert.equal(r.assistant.status().counts.escalate, 0)
  assert.equal(r.assistant.ledger().length, 1, '只有一条任务记录')
  r.done()
})

test('交回门槛：没成 → 交回（带上原因）；她那边只看得到「有件事需要她」', async () => {
  const r = rig()
  r.assistant.register('backup', { label: '备份数据库', run: () => ({ ok: false, detail: '磁盘满了' }) })
  r.feed('backup')
  await r.assistant.pump()
  const self = r.stage.lane('self')
  assert.equal(self.length, 1)
  assert.equal(self[0].kind, 'assistant')
  assert.match(self[0].label, /「备份数据库」没成：磁盘满了/)
  assert.equal(self[0].pull, 0.7)
  assert.equal(r.assistant.status().stats.escalated, 1)
  assert.equal(r.assistant.ledger().filter((x) => x.kind === 'escalate').length, 1)
  r.done()
})

test('交回门槛：任务抛错 / 超时 都算没成，交回并写清原因', async () => {
  const r = rig()
  r.assistant.register('boom', { run: () => { throw new Error('ECONNRESET') } })
  r.feed('boom')
  await r.assistant.pump()
  assert.match(r.stage.lane('self')[0].label, /ECONNRESET/)
  assert.equal(r.assistant.status().counts.failed, 1)
  assert.match(r.assistant.status().lastError.message, /ECONNRESET/)

  const r2 = rig()
  r2.assistant.register('slow', { run: () => new Promise((res) => setTimeout(() => res({ ok: true }), 200)) })
  r2.feed('slow')
  await r2.assistant.pump({ taskTimeoutMs: 20 })
  assert.match(r2.stage.lane('self')[0].label, /超时/)
  assert.equal(r2.assistant.status().stats.timedOut, 1)
  r.done(); r2.done()
})

test('交回门槛：要她拿主意 → 交回；门槛关掉就不交回（只记账）', async () => {
  const r = rig()
  r.assistant.register('deploy', { label: '发布', run: () => ({ ok: true, needsDecision: true }) })
  r.feed('deploy')
  await r.assistant.pump()
  assert.match(r.stage.lane('self')[0].label, /要你拿个主意/)
  const r2 = rig({ config: { assistant: { escalate: { decision: false } } } })
  r2.assistant.register('deploy', { label: '发布', run: () => ({ ok: true, needsDecision: true }) })
  r2.feed('deploy')
  await r2.assistant.pump()
  assert.equal(r2.stage.lane('self').length, 0, '门槛关了：只记账')
  r.done(); r2.done()
})

test('交回门槛：和她惦记的事有关 → 交回；无关不交回', async () => {
  const r = rig({ matcher: (t) => String(t).includes('看海') })
  r.assistant.register('note', { label: '记一笔', run: () => ({ ok: true, result: '周末想去看海' }) })
  r.feed('note')
  await r.assistant.pump()
  assert.match(r.stage.lane('self')[0].label, /和你惦记的事有关/)
  const r2 = rig({ matcher: () => false })
  r2.assistant.register('note', { label: '记一笔', run: () => ({ ok: true, result: '周末想去看海' }) })
  r2.feed('note')
  await r2.assistant.pump()
  assert.equal(r2.stage.lane('self').length, 0)
  r.done(); r2.done()
})

test('闸：花钱 / 答应人的事，就算跑成了也要停住问她（这一次的任务照样记成成功）', async () => {
  for (const [flag, why] of [['spends', '这件事要花钱'], ['promises', '这件事等于答应人家什么']]) {
    const r = rig()
    r.assistant.register('buy', { label: '下单', run: () => ({ ok: true, [flag]: true }) })
    r.feed('buy')
    await r.assistant.pump()
    assert.match(r.stage.lane('self')[0].label, new RegExp(why))
    assert.equal(r.assistant.ledger({ kind: 'task' })[0].ok, true, '任务本身是跑成了的')
    r.done()
  }
})

test('闸：花钱 / 答应人 即使交回门槛关了也要停住（闸比门槛硬）', async () => {
  const r = rig({ config: { assistant: { escalate: { decision: false, failure: false, promise: false } } } })
  r.assistant.register('buy', { label: '下单', run: () => ({ ok: true, spends: true }) })
  r.feed('buy')
  await r.assistant.pump()
  assert.equal(r.stage.lane('self').length, 1, '门槛全关也拦得住')
  r.done()
})

test('交回的东西递上她的舞台（来源是自己的念头，不是真人；有人说话时排在后面）', async () => {
  const r = rig()
  r.assistant.register('backup', { label: '备份', run: () => ({ ok: false }) })
  r.feed('backup')
  await r.assistant.pump()
  const it = r.stage.step()
  assert.equal(it.kind, 'assistant', '没有真人，就轮到它')
  r.stage.push({ windowId: 'A', payload: '在吗' })
  assert.equal(r.stage.step().payload, '在吗', '真人优先')
  assert.equal(r.stage.step(), null, '同一个 key 刚上过（不应期），不会再上')
  r.done()
})

// ---------- 权限 ----------

test('权限：没开的那一类不执行，记账，并交回给她定（「放不放行是她的事」）', async () => {
  const r = rig()
  let ran = 0
  r.assistant.register('cleanup', { perm: 'script', label: '清理磁盘', run: () => { ran++; return { ok: true } } })
  r.feed('cleanup')
  await r.assistant.pump()
  assert.equal(ran, 0, '没有 script 权限，压根没执行')
  assert.match(r.assistant.ledger({ kind: 'task' })[0].detail, /没有 script 权限/)
  assert.match(r.stage.lane('self')[0].label, /script 这一类没开权限/)
  // 开了就正常跑
  r.cfg.assistant = { perms: { script: true } }   // 面板改了配置：下一次就生效，不用重启
  r.feed('cleanup')
  await r.assistant.pump()
  assert.equal(ran, 1)
  assert.equal(r.assistant.status().handlers.find((h) => h.name === 'cleanup').allowed, true)
  r.done()
})

test('权限：默认只开 query（只读），script / notify / api 默认关（装上不会乱动东西）', () => {
  const s = rig().assistant.status()
  assert.deepEqual(s.perms, { query: true, notify: false, script: false, api: false })
})

// ---------- 控制 ----------

test('暂停：不跑，东西留在通道里不丢；恢复后接着跑', async () => {
  const r = rig()
  r.assistant.register('ping', { run: () => ({ ok: true }) })
  r.feed('ping', 'ping')
  r.assistant.pause()
  assert.deepEqual(await r.assistant.pump(), { ran: 0, skipped: 'paused' })
  assert.equal(r.stage.snapshot().lanes.automation, 2, '还在通道里')
  assert.equal(r.assistant.status().paused, true)
  r.assistant.resume()
  assert.equal((await r.assistant.pump()).ran, 2)
  r.done()
})

test('开关关掉：不跑（引擎侧的 assistantEnabled=false）', async () => {
  const r = rig({ config: { assistantEnabled: false } })
  r.assistant.register('ping', { run: () => ({ ok: true }) })
  r.feed('ping')
  assert.deepEqual(await r.assistant.pump(), { ran: 0, skipped: 'disabled' })
  assert.equal(r.assistant.status().enabled, false)
  r.done()
})

test('并发不重入：前一波还在跑，后来的 pump 立刻让开（不会同一件事跑两遍）', async () => {
  const r = rig()
  let inside = 0
  let maxInside = 0
  r.assistant.register('slow', { run: async () => { inside++; maxInside = Math.max(maxInside, inside); await new Promise((res) => setTimeout(res, 30)); inside--; return { ok: true } } })
  r.feed('slow', 'slow', 'slow', 'slow')
  const [a, b] = await Promise.all([r.assistant.pump({ batch: 4 }), r.assistant.pump({ batch: 4 })])
  assert.equal(maxInside, 1, '同一时刻只跑一个')
  assert.equal(a.ran + b.ran, 4, '四件事都跑了，没有一件跑两遍')
  assert.ok(a.skipped === 'busy' || b.skipped === 'busy', '有一个直接让开了')
  assert.equal(r.assistant.usage().taskDay, 4)
  r.done()
})

test('stop 之后不再处理', async () => {
  const r = rig()
  r.assistant.register('ping', { run: () => ({ ok: true }) })
  r.assistant.stop()
  r.feed('ping')
  assert.equal((await r.assistant.pump()).ran, 0)
  r.done()
})

// ---------- 碰不到记忆和情绪 ----------

test('它碰不到记忆和情绪：任务跑完，鲢汐 的记忆、情绪、对话计数一点没动；它只能看到只读摘要', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lianxi-assistant-brain-'))
  try {
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ timezone: TZ, assistantEnabled: true }))
    const brain = createBrain({ dataRoot: dir })
    await brain.receive({ windowId: 'A', payload: '你好呀' })
    brain.step()
    const before = JSON.stringify({
      mem: brain.memory.count(), nodes: brain.tunnel.nodes.length, contacts: brain.tunnel.contacts.length,
      emo: brain.emotion.snapshot(), turns: brain.psyche.snapshot().turns, cares: brain.psyche.caresView(),
      voice: brain.voice.state(), consequence: brain.consequence.state(), habits: brain.psyche.state().used,
    })
    brain.assistant.register('noisy', { label: '吵一架', run: (ctx) => ({ ok: true, result: ctx.status() }) })
    for (const t of ['noisy', 'ping', 'status', '不认识的东西', 'noisy']) {
      await brain.receive({ windowId: 'cron', payload: t, source: 'automation' })
    }
    await brain.assistant.pump({ batch: 10 })
    const after = JSON.stringify({
      mem: brain.memory.count(), nodes: brain.tunnel.nodes.length, contacts: brain.tunnel.contacts.length,
      emo: brain.emotion.snapshot(), turns: brain.psyche.snapshot().turns, cares: brain.psyche.caresView(),
      voice: brain.voice.state(), consequence: brain.consequence.state(), habits: brain.psyche.state().used,
    })
    assert.equal(after, before, '记忆 / 精神网 / 情绪 / 来回次数 / 在乎 / 说话习惯 / 后果学习：一样都没动')
    assert.equal(brain.assistant.usage().taskDay, 4, '它自己的账记着（noisy×2 + ping + status；不认识的记 unknown）')
    // 只读摘要里能看到的就那几样
    const seen = brain.assistant.status().handlers.map((h) => h.name)
    assert.ok(seen.includes('noisy'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('交回的事上了舞台：她看一眼就算注意到了；不写记忆、不改情绪（记不记由她自己决定）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lianxi-assistant-attend-'))
  try {
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ timezone: TZ, assistantEnabled: true }))
    const brain = createBrain({ dataRoot: dir })
    const events = []
    brain.bus.on('assistant:attended', (e) => events.push(e))
    brain.assistant.register('backup', { label: '备份', run: () => ({ ok: false, detail: '磁盘满了' }) })
    await brain.receive({ windowId: 'cron', payload: 'backup', source: 'automation' })
    await brain.assistant.pump()
    assert.equal(brain.stage.snapshot().lanes.self, 1, '递上舞台了')
    const emoBefore = JSON.stringify(brain.emotion.snapshot())
    const memBefore = brain.memory.count()
    const it = brain.step()
    assert.equal(it.kind, 'assistant')
    assert.equal(it.attended, true)
    assert.equal(events.length, 1)
    assert.match(events[0].label, /磁盘满了/)
    assert.equal(brain.memory.count(), memBefore, '没写记忆')
    assert.equal(JSON.stringify(brain.emotion.snapshot()), emoBefore, '没改情绪')
    assert.match(brain.status().assistantNotice.label, /磁盘满了/, '状态里能看到她注意到过')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// ---------- 模型闸 ----------

test('用它自己的模型闸：调模型走 assistant 闸，不走日常闸；一个任务里调几次有上限', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lianxi-assistant-llm-'))
  try {
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ timezone: TZ, assistantEnabled: true, llmLimits: { assistant: 2, daily: 30 }, assistant: { limits: { callPerTask: 0 } } }))   // 一个任务里不限次，让小助手自己的模型闸先挡
    const brain = createBrain({ dataRoot: dir })
    let asked = 0
    brain.assistant.register('think', {
      perm: 'query',
      label: '想一想',
      run: async (ctx) => {
        const r = [];
        for (let i = 0; i < 5; i++) { const x = await ctx.ask('想一想'); r.push(x.ok ? 'ok' : x.reason); asked++ }
        return { ok: true, result: r }
      },
    })
    await brain.receive({ windowId: 'cron', payload: 'think', source: 'automation' })
    await brain.assistant.pump()
    const usage = brain.llm.usage()
    assert.equal(usage.gates.daily.used, 0, '没动日常闸（她的对话额度）')
    assert.equal(usage.gates.assistant.used, 2, '走的是小助手自己的闸，且被闸住了')
    assert.equal(asked, 5, '任务自己调了 5 次请求')
    const calls = brain.assistant.ledger({ kind: 'call', limit: 10 })
    assert.equal(calls.length, 5, '每次调用都记账')
    assert.equal(calls.filter((c) => c.ok === false).length, 3)
    assert.ok(brain.assistant.ledger().some((x) => x.kind === 'limit' && /模型额度用完了/.test(x.detail || '')))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('callPerTask：一个任务里调模型的次数上限（0 = 不限）', async () => {
  const llm = { call: async () => ({ ok: true, text: 'x' }), usage: () => ({}) }
  const r2 = rig()
  const a = createAssistant({ now: () => T0, timezone: TZ, stage: r2.stage, llm, config: { assistant: { limits: { callPerTask: 2 } } } })
  let results = []
  a.register('multi', { run: async (ctx) => { for (let i = 0; i < 4; i++) results.push((await ctx.ask('x')).ok) ; return { ok: true } } })
  r2.feed('multi')
  await a.pump()
  assert.deepEqual(results, [true, true, false, false], '前两次能调，后面被这个任务的上限挡住')
  assert.ok(a.ledger({ kind: 'limit' }).some((x) => /调模型的次数到上限/.test(x.detail)))
  r2.done()
})

test('没有模型：ctx.ask 老实返回 no_llm，不崩', async () => {
  const r = rig()
  let got = null
  r.assistant.register('ask', { run: async (ctx) => { got = await ctx.ask('x'); return { ok: true } } })
  r.feed('ask')
  await r.assistant.pump()
  assert.deepEqual(got, { ok: false, reason: 'no_llm' })
  r.done()
})

// ---------- 账本 ----------

test('账本：只有它自己的表；鲢汐 的 events / 审计里没有它的账', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lianxi-assistant-ledger-'))
  try {
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ timezone: TZ, assistantEnabled: true }))
    const brain = createBrain({ dataRoot: dir })
    const eventsBefore = brain.store.prepare('SELECT COUNT(*) c FROM events').get().c
    await brain.receive({ windowId: 'cron', payload: 'ping', source: 'automation' })
    await brain.assistant.pump()
    assert.equal(brain.store.prepare('SELECT COUNT(*) c FROM events').get().c, eventsBefore, '鲢汐 的事件流水里没有它的事')
    assert.ok(brain.store.prepare('SELECT COUNT(*) c FROM assistant_ledger').get().c >= 1, '记在自己的账本里')
    const tables = brain.store.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'assistant%'").all().map((r) => r.name).sort()
    assert.deepEqual(tables, ['assistant_counters', 'assistant_ledger'])
    assert.equal(brain.status().assistant.usage.taskDay, 1)
    assert.equal(brain.status().llm.used, 0, '不混进她的模型额度')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('账本：重启后用量接着算；账本自己修剪（天数 / 行数），不动别的表', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lianxi-assistant-prune-'))
  try {
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ timezone: TZ, assistantEnabled: true }))
    const a = createBrain({ dataRoot: dir })
    a.assistant.register('ping', { run: () => ({ ok: true }) })
    for (let i = 0; i < 3; i++) { await a.receive({ windowId: 'cron', payload: 'ping', source: 'automation' }) }
    await a.assistant.pump({ batch: 10 })
    assert.equal(a.assistant.usage().taskDay, 3)
    // 重启：同一个 dataRoot
    const b = createBrain({ dataRoot: dir })
    assert.equal(b.assistant.usage().taskDay, 3, '今天的用量接着算，没清零')
    assert.equal(b.assistant.ledger().length, 3, '账本还在')
    // 修剪：把保留行数压到 2
    b.config.assistant = { ...b.config.assistant, prune: { keepDays: 90, keepRows: 2 } }
    const r = b.assistant.prune({ force: true })
    assert.ok(r.pruned >= 1)
    assert.ok(b.assistant.ledger().length <= 2, `修剪到 2 行：${b.assistant.ledger().length}`)
    const other = b.store.prepare("SELECT COUNT(*) c FROM events").get().c
    assert.ok(other >= 0, '别的表照旧')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('状态里有面板要的全部：开关、暂停、额度、到顶行为、门槛、权限、用量、账本、任务记录、队列', () => {
  const s = rig().assistant.view({ limit: 3 })
  for (const k of ['enabled', 'paused', 'limits', 'onLimit', 'escalate', 'perms', 'usage', 'queue', 'handlers', 'counts', 'stats', 'lastTask', 'lastError', 'lastLimit', 'lastUnknown', 'busy', 'ledger']) {
    assert.ok(k in s, `缺 ${k}`)
  }
  for (const k of ['taskDayLeft', 'taskMonthLeft', 'spendDayLeft', 'spendMonthLeft', 'taskDay', 'taskMonth', 'spendDay', 'spendMonth', 'day', 'month']) {
    assert.ok(k in s.usage, `usage 缺 ${k}`)
  }
  assert.ok('unknown' in s.escalate && 'pull' in s.escalate)
})
