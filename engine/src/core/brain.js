// src/core/brain.js
// 单实例大脑 —— 把所有能力串成一个实例（集成版）。
//
// 链路：窗口消息 → 事件总线 → 舞台（注意力）→ 情绪反应 → 记忆写入（过写闸+审计）→ 内循环
// 一个进程、一个 brain，所有窗口共享同一份状态。

import { loadConfig } from './config.js'
import { openStore, getMeta, setMeta } from './store.js'
import { getOrCreateAuditSecret, getSecret, setSecret, secretState as readSecretState } from './credentials.js'
import { paint as paintTool, search as searchTool } from './tools.js'
import { createBus } from '../bus/bus.js'
import { createStage } from '../stage/stage.js'
import { createMemory } from '../memory/memory.js'
import { createTunnel } from '../memory/tunnel.js'
import { createNotebook } from '../memory/notebook.js'
import { createPaintings } from '../memory/paintings.js'
import { createLearn } from '../memory/learn.js'
import { createEmbedder } from '../memory/embed.js'
import { createCause } from '../memory/cause.js'
import { createAudit } from '../governance/audit.js'
import { createReview } from '../governance/review.js'
import { checkWrite } from '../governance/write-gate.js'
import { createEmotion, AROUSAL, AFFECT, RUMINATE, BODY, HOLD, MAX_DELTA } from '../emotion/emotion.js'
import { createSelf } from '../self/self.js'
import { createRecall } from '../memory/recall.js'
import { reconsolidate, settleIfLight } from '../memory/reconsolidate.js'
import { createPsyche, coreAffect } from '../emotion/psyche.js'
import { tokenize, similarity } from '../memory/tokens.js'
import { createNeurochem } from '../emotion/neurochem.js'
import { createLoop } from '../loop/loop.js'
import { createSleep } from '../loop/sleep.js'
import { createClock } from './clock.js'
import { createLLM } from './llm.js'
import { createWatchdog } from './watchdog.js'
import { createRetention } from './retention.js'
import { migrate, SCHEMA_VERSION } from './version.js'
import { dayKey } from './day.js'

export function createBrain({ dataRoot } = {}) {
  const config = loadConfig(dataRoot)
  const root = dataRoot || process.env.ANIMA_DATA_ROOT || `${process.env.HOME}/.anima-engine`
  const store = openStore(root)

  // 版本迁移（升级兜底）
  migrate(store, root)

  // 审计密钥：从凭据库/环境变量取，绝不硬编码
  const secret = getOrCreateAuditSecret(store)

  const bus = createBus()
  const stage = createStage()
  const memory = createMemory(store)
  const tunnel = createTunnel({ timezone: config.timezone })   // 日界跟着配置的时区，不跟机器
  const notebook = createNotebook()
  const paintings = createPaintings()
  const audit = createAudit(store, secret)
  const review = createReview(store, audit)
  const emotion = createEmotion()
  const neurochem = createNeurochem()
  const psyche = createPsyche({ timezone: config.timezone })   // 聊天天数按配置时区分界
  const loop = createLoop({ timezone: config.timezone })       // 每日 musing 计数按配置时区清零
  const clock = createClock({ timezone: config.timezone })
  // 自我模型（能动感/利害/知不知道）+ 扣带回的“不对劲”：感受和精神网通过回调接上
  const self = createSelf({
    onSurprise: (amount) => emotion.stir('惊', amount),
    // 多巴胺只跟着「比预期好多少」走；意外时去甲升起。明显冒出基线 = 要紧事 → 捕获
    onOutcome: ({ error, surprise }) => {
      capture(neurochem.bump('da', CHEM_FX.daPerError * error / 2))
      if (surprise > 0) capture(neurochem.bump('ne', CHEM_FX.nePerSurprise * surprise))
    },
    onConflict: (c) => bus.emit('conflict', c),
    pullMood: (amount) => emotion.pullMood(amount),
    seedScore: (text) => {
      const probe = String(text || '')
      let best = 0
      for (const n of tunnel.nodes) {
        if (n.copyOf) continue
        const v = similarity({ text: probe }, tokenize(n.text))
        if (v > best) best = v
      }
      return best
    },
    selves: () => memory.list({ layer: 'self', limit: 3 }).map((m) => ({
      text: String(m.content || '').split('\n').map((l) => l.replace(/^[#·\s]+/, '').trim()).find(Boolean) || '',
      confidence: Number(m.importance) || 0.5,
    })),
  })
  const llm = createLLM({ dailyLimit: config.dailyLimit, timezone: config.timezone })

  // 学习/整理/嵌入/因果：之前只写了模块没接进大脑，这里全接上
  const sleep = createSleep({ memory, audit, config, tunnel, desire: loop.desire, emotion })
  const embedder = createEmbedder({ root })                    // fail-open：模型装不上返回 null，recall 退字面
  const learn = createLearn({ memory, audit, writeGate: config.writeGate, now: Date.now, embedder })
  const cause = createCause({ db: store, audit, review, config })
  const retention = createRetention({ store, audit, config, dataRoot: root })   // 定期清理长期积累的无用记录
  // 浮现引擎：听到一句话，哪些记忆会自己浮上来（IDF 字面 + 联想 + 情境 + 心境 + 活跃度 + 清晰度 + 注意力 + 话到嘴边 + 去甲增益 + 竞争抑制）
  const recaller = createRecall({
    tunnel,
    focus: () => clock.focus(),
    neLevel: () => neurochem.level('ne'),
    feeling: () => {
      const top = Object.entries(emotion.snapshot().dims).sort((a, b) => b[1] - a[1])[0]
      return top && top[1] > 0.05 ? { name: top[0], value: top[1] } : null
    },
    moodFit: (tone) => emotion.moodFit(tone),
    arousal: () => arousalNow(),
  })
  // 提取即再巩固：想起一件事，此刻的感受和记忆里的差多少，决定会不会改写它（窗口 6 小时，睡觉时复述/重评/关窗）
  tunnel.onRecollect((node, k, at) => {
    const top = Object.entries(emotion.snapshot().dims).sort((a, b) => b[1] - a[1])[0]
    const feeling = top && top[1] >= 0.2 ? { name: top[0], value: top[1] } : null      // 最强的感受够明显才算
    reconsolidate(node, feeling, emotion.NATURE, at)
  })
  let lastDeepTidy = null   // 深度整理日闸（每天只跑一次）
  let lastReplyAt = 0       // 上次说话的时间（对方的反应算后果）

  // watchdog 引用这几个已创建的子系统（brain 完整对象最后才 return）
  const subsystems = { emotion, neurochem, clock, loop, stage, sleep, psyche, self, tunnel, recaller }
  const watchdog = createWatchdog({ dataRoot: root, brain: subsystems })

  // 递质对「要紧事」的系数（对齐 neuro.js CHEM）
  const CHEM_FX = { daPerError: 0.25, daSatisfy: 0.15, nePerSurprise: 0.3 }

  /** 要紧事：递质明显冒出基线（rise），前几小时用过的隧道候选深度被定下来、那段时间记下想起的事记得更牢。 */
  function capture(rise) { return tunnel.capture(rise) }

  // 情绪起来时的身体背景：精神（累了难受来得更猛）、血清素（高则难受来得慢）。缺省中性。
  function feelCtx() {
    const load = clock.load()
    const energy = Math.max(0, Math.min(1, (BODY.emptyAt - load) / (BODY.emptyAt - BODY.fullUntil)))   // 有没有精神：醒得久了就没劲
    return { energy, ht: neurochem.level('ht') }
  }

  // 情绪起来 + 它对身体的反馈：激动的推高去甲、难受的压低血清素；强烈的感受也耗神（EFFORT.feelAt/feel）
  //   hold: true = 它决定不流露：难受的大部分压进心里，压得住多少看前额叶的力气（注意力）：越累越压不住
  function feel(delta, opts = {}) {
    const o = { ...opts }
    if (o.hold === true) o.hold = HOLD * clock.focus()
    const r = emotion.apply(delta, { ...feelCtx(), ...o })
    // 激动的情绪推高去甲、难受的压低血清素；去甲明显冒出基线 = 要紧事 → 捕获。
    // 尺度：原版一句话的感受强度是 0~1（模型判断）；这里情绪每次变化封顶 MAX_DELTA，
    // 所以把 gain 按封顶归一化回 0~1 再反馈给递质，否则「很强烈」的事件也到不了捕获的门槛。
    const scaled = Object.fromEntries(Object.entries(r.gains).map(([name, g]) => [name, Math.min(1, g / MAX_DELTA)]))
    capture(neurochem.fromFeelings(scaled, emotion.NATURE, AROUSAL).ne)
    for (const gain of Object.values(r.gains)) if (gain >= 0.3) clock.exert(0.05 * gain)
    return r
  }

  // 情绪与事件类型映射（收到什么消息，情绪怎么动）；返回 { delta, valence, total, care }
  //   delta：规则判出的感受；真正起来的量要过「在乎」（越在乎越强：乘 0.5 + 在乎）和「习惯化/敏感化」（同类事接连来，越来越淡）
  function reactTo(type, payload) {
    const text = String(payload ?? '')
    const delta = {}
    if (/晚安|睡|累|休息/.test(text)) delta.思 = 0.1
    if (/亲|抱|爱你|想/.test(text)) { delta.喜 = 0.2; delta.感激 = 0.1 }
    if (/气|怒|烦|讨厌/.test(text)) delta.怒 = 0.2
    if (/怕|担心|危险/.test(text)) delta.恐 = 0.2
    if (/难过|伤心|哭/.test(text)) delta.悲 = 0.2
    let valence = 0
    for (const [dim, step] of Object.entries(delta)) valence += (emotion.NATURE[dim]?.v ?? 0) * step
    valence = Math.max(-1, Math.min(1, valence))
    const total = Object.values(delta).reduce((sum, v) => sum + Math.abs(v), 0)
    let care = null
    if (total > 0) {
      const about = text.trim().slice(0, 60)
      care = psyche.careFor(about)
      const key = care ? care.text : about
      const k = (care ? 0.5 + care.w : 1) * (key ? psyche.habituate(key, Math.max(...Object.values(delta))) : 1)
      const r = feel(Object.fromEntries(Object.entries(delta).map(([n, x]) => [n, x * k])))
      // 为要紧的事起的情绪，退得慢
      if (care) for (const name of Object.keys(r.gains)) emotion.care(name, care.w)
      psyche.careAbout(about, total, valence)    // 动了情：记进在乎的事，动得越多越在乎
    }
    return { delta, valence, total, care }
  }

  // 窗口消息进来
  // userFeels：它觉得用户此刻是什么情绪（{情绪: 0~1}），那份情绪会传过来一点，越熟传得越多
  function receive({ windowId, type = 'window:message', payload, userFeels = null }) {
    bus.emit(type, { windowId, payload })
    stage.push({ windowId, type, payload })
    psyche.meet()                                  // 聊过的日子和来回，越多越熟
    self.needContact()                             // 对方说话：和人说话的量往上推
    self.resolvePending(true)                      // 主动找对方说话的，对方回了就算成
    // 情绪反应（每个窗口消息都让大脑"感受到"）
    const { delta, valence, total } = reactTo(type, payload)
    if (userFeels) feel(psyche.contagion(userFeels))
    // 刚说完话对方的反应：被接住的程度（好受的反应 = 接住了）
    if (lastReplyAt && Date.now() - lastReplyAt <= 3600e3) self.needUnderstood(valence)
    // 因果层：情绪价（好受/难受加权）落证据；当场不动因果边
    if (valence !== 0) cause.fromText(payload, { value: valence, origin: 'user' })
    // 因果预激活：见起因自动想到结果 —— 只落躯体标记（忧 stir / 多巴胺），不执行行为
    const { markers } = cause.preactivateFor(payload)
    for (const m of markers) {
      if (m.feel === '忧') feel({ 忧: 0.05 })
      else neurochem.apply({ da: 0.05 })
    }
    // 新一轮开始：本轮用过的隧道记录清空（竞争只在同一轮里分摊）
    tunnel.clearUsed()
    // 听到一句话：哪些记忆自己浮上来；没聊到正在反刍的那件事，有一半机会被打断
    hear(payload)
    // 用户说话 = 见面，重置 gap 时间感知
    clock.meet()
    const fx = neurochem.effects()
    // 受生爱：感受够深（≥ bornFrom）才生出欲望，好受的想再要、难受的想避开；想要靠多巴胺
    loop.desire.feel(String(payload ?? ''), total, valence, { wanting: fx.wanting })
  }

  // 主循环：舞台调度 + 记忆写入（过写闸+审计）
  function step() {
    const item = stage.step()
    if (!item) return null  // 稳态或空台：无新事件
    bus.emit('stage:focus', item)

    // 情景层写入：默认放行（tier 0），但也要走审计
    const verdict = checkWrite('contextual', [], config.writeGate)
    if (verdict.allow) {
      const r = memory.add({ layer: 'contextual', content: `[${item.windowId}] ${item.payload}`, session: item.windowId, tags: ['origin:user'] })
      audit.record('write', { nodeId: r.id, payload: { layer: 'contextual', verdict } })
      // 记忆精神网：新经历种下节点（与已有记忆按亲和度建隧道）；带上此刻最强的情绪，供睡觉回放按情绪挑
      const dims = emotion.snapshot().dims
      const top = Object.entries(dims).sort((a, b) => b[1] - a[1])[0]
      const node = tunnel.plant(item.payload, { id: r.id, emotion: top && top[1] > 0.05 ? { name: top[0], value: top[1] } : null })
      recaller.stampContext(node)          // 记下时带着当下情境：以后情境越像越容易想起
      recaller.noteExcited(node.id)        // 新记下的事，也进入当下情境
      clock.exert(0.01)   // 处理一件事费一点脑子
      // 和什么都不像的新事：新奇感升、乙酰胆碱升（高时偏向记新的）
      if (!tunnel.tunnels.some((t) => t.a === r.id || t.b === r.id)) {
        self.noteNovel()
        neurochem.apply({ ach: 0.05 })
      }
      // 学习层：值得记的碎片进 jot（寒暄不记；当场不动因果边/心智模型）
      learn.retain(item.payload, { windowId: item.windowId })
    }
    return item
  }

  // 统一主循环时钟：驱动所有随时间演化的子系统（情绪/神经化学/身体/内循环/记忆网）
  let lastTickAt = Date.now()
  /**
   * 心跳一步。
   * @param {{ at?: number }} [options] at = 本步的时刻（ms），默认取真实时间。
   *   可以显式传入是为了让「同一毫秒内被调用」这种情形能被测试确定地复现——
   *   它过去只能靠运气（贴着创建时间调用时是否落在同一毫秒），CI 上因此偶发失败过。
   */
  function tickAll({ at = Date.now() } = {}) {
    const nowMs = at
    const dtMin = Math.max(0, (nowMs - lastTickAt) / 60e3)
    lastTickAt = nowMs
    // 心绪乱度是由当前状态算出的**瞬时值**，不随时间累积，所以放在「没有 elapsed 就不往下走」那道闸之前：
    // 否则同一毫秒内被调用（进程刚起、测试紧贴创建）整段跳过，restless 永远停在旧值——面板和走神节奏都会拿到脏值。
    // 心绪乱不乱：最强的情绪、察觉到的缺/满、没平息的“不对劲”，越强走神越频繁
    const emoMax = Math.max(0, ...Object.values(emotion.snapshot().dims))
    const needPull = Math.max(0, ...self.needCandidates().map((c) => c.pull))
    const conflictPull = Math.max(0, ...self.conflicts().filter((c) => Date.now() - c.at < 3600e3).map((c) => c.pull))
    loop.setRestless(1 - (1 - emoMax) * (1 - needPull) * (1 - conflictPull))

    if (dtMin <= 0) return null
    const clk = clock.snapshot()
    emotion.tick(dtMin, { asleep: clk.asleep, load: clk.load })
    psyche.step(dtMin / 60)                          // 在乎慢慢淡，习惯化的次数淡忘
    neurochem.tick(dtMin, { asleep: clk.asleep })
    clock.tick(dtMin)
    // 利害：设定点慢慢跟上过去几天的样子，偏离了难受；醒着时才走
    if (!clk.asleep) {
      self.needsStep()
      self.resolvePending(false)
    }
    const r = loop.tick()                              // 欲望按真实时间：求不得/放下/长回来
    if (r && r.reason === 'urge' && r.action && (r.action.type === 'muse' || r.action.type === 'desire')) {
      drift({ about: r.action.type === 'desire' ? r.action.label : null })
      loop.rest(30 * (5 / 30) ** loop.status().restless)   // 走神的节奏由心绪长出来：平静 30 分钟一次，最乱 5 分钟
    }
    try { retention.maybeRun() } catch (cause) { console.error('[retention] 清理失败（不影响主循环）：', cause) }   // 到点（一天一次）才真的跑
    tunnel.fade(dtMin)                                 // 记忆网褪色（久不用沉睡）
    tunnel.fadeAffect(nowMs, { isNegative: (n) => (emotion.NATURE[n]?.v ?? 0) < 0, ...AFFECT, settle: (n) => settleIfLight(n, emotion.NATURE) })   // 记忆里的情绪也会自己淡
    maybeDeepTidy()
    return null     // 心跳不需要状态快照（面板自己按变化取 view()）
  }

  // 此刻的唤醒度：喜怒恐惊里最强的那个（激动时，用一次隧道记得更牢）
  function arousalNow() {
    const dims = emotion.snapshot().dims
    return Math.max(...['喜', '怒', '恐', '惊'].map((n) => dims[n] || 0))
  }

  // 想起一段带情绪的记忆，那份情绪被重新唤起一点（REEVOKE）。k 是这次提取的强度（走神弱）；放下了的事不再把难受带回来
  function reevokeFrom(nodes, k = 1) {
    for (const n of nodes) {
      if (n && n.emotion && !n.letGo) emotion.reevoke(n.emotion.name, n.emotion.value, k, feelCtx())
    }
  }

  // 主动想起：字面命中的记忆被唤起，带情绪的重新唤起，联想沿隧道传出去；不在反刍的那件事上，就有机会打断反刍
  function recall(query) {
    psyche.noteTool('recall')                        // 先去翻记忆：这是它的一种做法
    const fok = self.feelingOfKnowing(query)         // 碰到时先有个“我好像知道/不知道”的感觉
    const seeds = tunnel.recall(query)
    self.noteKnowing(query, fok, seeds.length > 0)   // 再看实际想不想得起来；猜错了修正偏差
    if (!seeds.length) return { seeds: [], touched: [] }
    reevokeFrom(seeds)
    const touched = tunnel.spread(seeds, { arousal: arousalNow() })
    const rum = emotion.snapshot().rumination
    if (rum && !seeds.some((n) => n.id === rum)) emotion.interrupt()
    return { seeds, touched }
  }

  /**
   * 听到一句话，哪些记忆会自己浮上来（对齐 surface）：字面（IDF 加权）+ 联想 + 情境 + 心境 + 活跃度 + 清晰度 + 注意力，
   * 沿隧道扩散，去甲增益，竞争抑制。想得起内容的算一次回忆（兴奋、推迟遗忘、重新唤起带的情绪）；
   * 差一点没点亮的「话到嘴边」，过一阵会自己冒出来；没浮上来的话题能打断正在反刍的事。
   * cue < 1：是它自己的念头勾起的联想，比听到别人的话弱。
   */
  function hear(message, { cue = 1, related = [], meaning = null, random = Math.random } = {}) {
    const r = recaller.surface(String(message ?? ''), { cue, related, meaning })
    for (const { node, k } of r.vivid) reevokeFrom([node], k)
    const rum = emotion.snapshot().rumination
    if (cue === 1 && rum && !r.items.some((i) => i.id === rum)) emotion.interrupt(random)   // 聊到别的话题：有一半机会被打断
    return r
  }

  /**
   * 走神：一段记忆自己冒出来（对齐 drift）。
   * 起点优先：刚才卡在嘴边、现在冒出来的（话到嘴边）→ 话题（about）→ 被最强的欲望牵着走；
   * 都没有就看反刍：正在反刍的接着想（耗神、压低血清素）；否则按情绪强度、清晰度、心境合不合随机挑一个。
   * 然后和听到一句话一样：扩散 → 去甲增益 → 竞争（只读不学）→ 最多 3 件。
   * 走神也是提取，只是弱一些（WANDER.recall=0.5）；反刍那件是真的在想。压着的情绪积多了，会在这时漏出来。
   */
  function drift({ random = Math.random, about = null } = {}) {
    const nodes = tunnel.nodes.filter((n) => !n.copyOf)      // 职责变了留在原处的旧份很难再被想起
    if (!nodes.length) return null
    const WEAK = 0.5                                          // WANDER.recall
    const ht = neurochem.level('ht')
    const exists = (id) => !!tunnel.node(id) && !tunnel.node(id).copyOf
    const tone = (n) => (n.emotion ? { name: n.emotion.name, strength: Math.min(1, n.emotion.value) } : null)
    // 刚才卡在嘴边的，过了一阵自己冒出来
    const ripe = about ? null : recaller.ripeTip()
    const pulled = !about && !ripe ? loop.desire.pulled(random) : null
    const thought = about || (pulled ? pulled.text : null)
    let active = ripe ? new Map([[ripe.id, 1]]) : thought ? recaller.seedFromText(tokenize(thought)) : new Map()
    emotion.releaseIfLight({ ht, exists })                    // 心里不沉了、或那件事不在了：放下
    let ruminating = null
    if (!active.size) {
      const rum = emotion.ruminate({ random, ht, exists })
      if (rum) {
        // 又想起那件事：这次是真的在想，越想越清楚，也越难受
        ruminating = rum
        active = new Map([[rum, 1]])
        clock.exert(RUMINATE.strain)                          // 反刍耗神，也慢慢压低血清素
        neurochem.ruminate(RUMINATE.ht)
      } else {
        const feeling = Object.entries(emotion.snapshot().dims).sort((a, b) => b[1] - a[1])[0]
        const weigh = (n) => {
          const t = tone(n)
          const mood = feeling && feeling[1] > 0 && t && t.name === feeling[0] ? 1 + 2 * feeling[1] : 1
          return (0.2 + (t ? t.strength : 0)) * (0.3 + recaller.clarity(n)) * mood * emotion.moodFit(t)
        }
        let pick = random() * nodes.reduce((sum, n) => sum + weigh(n), 0)
        const seed = nodes.find((n) => (pick -= weigh(n)) <= 0) || nodes[nodes.length - 1]
        active = new Map([[seed.id, 1]])
        const t = tone(seed)
        if (t && (emotion.NATURE[t.name]?.v ?? 0) < 0 && !seed.letGo) emotion.fixate(seed.id, { ht })   // 心里沉，又想到难受的事：陷进去
      }
    }
    const seeds = new Set(active.keys())
    // 走神也是提取，只是弱一些；反刍那件是真的在想
    const r = recaller.resolve(active, {
      limit: 3, learn: false, edgeUse: 0.15 * 0.3 * WEAK / WEAK, kFor: (id) => (id === ruminating ? 1 : WEAK),
    })
    if (ripe && r.items[0] && r.items[0].id === ripe.id) r.items[0].popped = ripe.cue
    if (ruminating && r.items[0] && r.items[0].id === ruminating) r.items[0].ruminating = true
    for (const { node, k } of recaller.touch(r.items)) reevokeFrom([node], k)
    const leaked = emotion.leak(random)
    return {
      seed: r.items.map((i) => i.id), items: r.items, ruminating: !!ruminating,
      touched: r.items.filter((i) => !seeds.has(i.id)).map((i) => i.id), leaked,
    }
  }

  // 夜间深度整理：每天 deepTidyHour 只跑一次（config.sleepEnabled 关了就不跑）
  function maybeDeepTidy() {
    if (!config.sleepEnabled) return null
    if (clock.hourOf() !== Number(config.deepTidyHour)) return null
    const today = dayKey(Date.now(), config.timezone)          // 深度整理的“一天”按配置时区，不跟机器
    if (lastDeepTidy === today) return null
    lastDeepTidy = today
    return sleepCycle().catch((e) => {
      audit.record('sleep_error', { payload: { message: String(e.message || e) } })
      return { error: e.message }
    })
  }

  // 夜间整理全链：泛化 → 反思（碎片升华心智模型）→ 复述（先于沉淀，否则记录已被沉寂）→ 沉淀（按来源分组）→ 因果提边
  async function sleepCycle({ llm = null, reframe = null } = {}) {
    clock.fallAsleep()                                          // 入睡：熬过头记成急债
    try {
      const generalized = await sleep.generalize({ llm: null })   // 同类经历 → 常识（先于 reflect 消费 jot）
      const reflected = learn.reflect()                           // jot 碎片 → 心智模型（过治理闸，随后沉寂）
      const retold = await sleep.retell({ llm: null })            // 复述淡化情绪（趁记录还没被沉淀沉寂）
      const retoldNodes = await sleep.retellNodes({ llm })        // 想起时打开了改写窗口的记忆，重新讲一遍（只能变短）
      const reappraised = await sleep.reappraiseNodes({          // 重评：平静时想起、睡前仍难受的事，换个角度想（看法由模型写）
        reframe, nature: emotion.NATURE, skill: psyche.reframe(), onSkill: (v) => psyche.practiceReframe(v),
      })
      const consolidated = sleep.consolidate()                    // 其余情景记忆按来源分组沉淀
      const grown = plantProducts({ generalized, reflected, consolidated })   // 加工出来的东西长在加工它的脑区
      emotion.endSleep()                                          // 睡一觉：情绪退到三成，心境缓和，反刍的事放下
      const offline = sleep.offline()                             // 回放 → 定型 → REM → 搬家（精神网整理）
      for (const m of offline.moved || []) emotion.retarget(m.from, m.to)   // 反刍的那件事搬了家：接着想新的那份
      neurochem.wake()                                            // 刚醒：多巴胺/乙酰胆碱回基线，去甲从低处慢慢回来
      const causeReflect = cause.reflect()                        // 因果证据 → 多次同向印证才提边（过治理闸）
      const causeFade = cause.fade(1)                             // 边每日衰减一步
      return { generalized, reflected, retold, retoldNodes, reappraised, consolidated, offline, causeReflect, causeFade, grown }
    } finally {
      clock.wakeUp()
    }
  }

  // 睡前整理出来的东西（常识/看法/因果心得/自我反思）种进精神网：它们是加工的产物，直接在加工它的脑区
  //   常识、沉淀 → 颞叶（知识）；看法（对用户的认识）、因果心得 → 前额叶（判断）；对自己的认识 → 内侧前额叶（自我）
  function plantProducts({ generalized, reflected, consolidated } = {}) {
    const grown = []
    const add = (id, text, opts) => {
      if (!id || tunnel.node(id)) return
      tunnel.plant(String(text || '').replace(/^#.*\n/, ''), { id, origin: 'self', ...opts })
      grown.push(id)
    }
    for (const g of (generalized && generalized.nodes) || []) add(g.id, g.text, { semantic: true })
    if (reflected && reflected.node) add(reflected.node, (memory.get(reflected.node) || {}).content, { kind: 'belief' })
    for (const g of (consolidated && consolidated.groups) || []) add(g.node, (memory.get(g.node) || {}).content, { semantic: true })
    for (const e of cause.edges()) add(`lesson:${e.cause}>${e.effect}`, `${e.cause}会让人${e.value < 0 ? '难受' : '好受'}（${e.effect}）`, { kind: 'lesson' })
    return grown
  }

  // 对自己的认识（睡前自我反思）：写进 self 层（过写闸），同时在内侧前额叶长出一个神经元
  function reflectSelf(insight) {
    const r = sleep.reflect(insight)
    if (r && r.id && !tunnel.node(r.id)) tunnel.plant(String(insight), { id: r.id, origin: 'self', kind: 'self' })
    return r
  }

  // 能动感：动手之前有预期，做完按实际比对（ok 0~1）；主动找对方说话，成没成要看对方回不回
  function noteAgency(name, ok, opts) { return self.noteAgency(name, ok, opts) }
  function reachOut() { return self.reachOut() }

  // 说了一段话 / 用了一个工具：记下它用了哪种做法——最常用的几种就是它的习惯
  function noteReply(text) { lastReplyAt = Date.now(); return psyche.noteReply(text) }
  function noteTool(name) { return psyche.noteTool(name) }

  // ---- 工具：画图 / 搜索（API 空就降级，不报错）----

  /** 密钥状态：只回「配没配」和掩码，绝不回显明文。 */
  function secretState(name) { return readSecretState(store, name) }
  function saveSecret(name, value) { return setSecret(store, name, value) }

  /** 画图配好了吗：开关开着、端点/模型/密钥都有。 */
  function imageReady() {
    return !!(config.imageEnabled && config.imageApiEndpoint && config.imageModel && getSecret(store, 'image'))
  }

  /**
   * 画一张图存进画册。没配好就默认不画（返回 null，不记成「没做成」——不是她试了没成，是压根没条件）。
   * 配好了画不出来，才记一次「没成」（能动感）。
   */
  async function paint(prompt, { fetchFn } = {}) {
    if (!imageReady()) return null
    const r = await paintTool({
      baseUrl: config.imageApiEndpoint, model: config.imageModel, apiKey: getSecret(store, 'image'),
    }, prompt, fetchFn ? { fetchFn } : undefined)
    psyche.noteTool('paint')
    if (!r) { self.noteAgency('paint', 0, { label: '画画' }); return null }
    const p = paintings.add({ prompt, url: r.url || null, b64: r.b64 || null })
    self.noteAgency('paint', 1, { label: '画画' })
    return p
  }

  /** 搜索。没配 Tavily 密钥就降级免费（空结果，不报错，也不算没成）。 */
  async function search(query, { fetchFn } = {}) {
    const key = getSecret(store, 'search')
    const r = await searchTool({
      provider: config.searchProvider, apiKey: key, endpoint: config.searchApiEndpoint || undefined,
    }, query, fetchFn ? { fetchFn } : undefined)
    psyche.noteTool('web_search')
    if (r.provider === 'tavily') self.noteAgency('search', r.results.length > 0 ? 1 : 0, { label: '上网查' })
    return r
  }

  // 想要的得到了：欲望退下去；多巴胺只跟着“没料到”走（头一回最意外，得到过几回就在意料之中）
  function satisfyWant(idOrText) {
    const r = loop.desire.satisfy(idOrText)
    if (r) capture(neurochem.bump('da', CHEM_FX.daSatisfy * r.unexpected))   // 得到了想要的：头一回最意外，多巴胺升得最多 → 可能是要紧事
    return r
  }

  // compact：给面板推送的轻量版——精神网只给摘要（计数/脑区/发育/最活跃几个），不带全部节点文本
  function status({ compact = false } = {}) {
    return {
      config: { ...config },
      stage: stage.snapshot(),
      emotion: emotion.snapshot(),
      self: self.snapshot(),
      psyche: { ...psyche.snapshot(), coreAffect: coreAffect({ dims: emotion.snapshot().dims, mood: emotion.snapshot().mood, energy: feelCtx().energy }) },
      neurochem: neurochem.snapshot(),
      loop: loop.status(),
      clock: clock.snapshot(),
      memory: memory.count(),
      tunnel: compact ? tunnel.summary() : tunnel.snapshot(),
      // 面板推送用的轻量版：本子只给最近几篇的开头，画册只给最近几张的链接；
      // 图片数据（b64）不进推送帧，否则每张几百 KB，每次变化都推一遍
      notebook: compact ? notebookSummary() : notebook.snapshot(),
      paintings: compact ? paintingsSummary() : paintings.snapshot(),
      retention: retention.stats(),
      recall: recaller.snapshot(),
      tools: {
        image: { enabled: !!config.imageEnabled, configured: imageReady(), provider: config.imageProvider },
        search: { provider: config.searchProvider, configured: !!getSecret(store, 'search') },
      },
      embed: embedder.status(),
      cause: cause.snapshot(),
      reviewPending: review.count(),
      auditCount: audit.count(),
      llm: llm.usage(),
      lastDeepTidy,
    }
  }

  function notebookSummary(limit = 6) {
    const snap = notebook.snapshot()
    return {
      count: snap.count,
      recent: snap.pieces.slice(0, limit).map((p) => ({
        id: p.id, book: p.book, title: p.title, preview: String(p.text).slice(0, 80), chars: String(p.text).length, touched: p.touched,
      })),
    }
  }

  function paintingsSummary(limit = 6) {
    const snap = paintings.snapshot()
    return {
      count: snap.count,
      recent: snap.paintings.slice(-limit).reverse().map((p) => ({
        id: p.id, prompt: String(p.prompt).slice(0, 80), url: p.url, hasImage: !!(p.url || p.b64), at: p.at,
      })),
    }
  }

  /** 面板用的轻量状态：和 status() 同构，精神网只给摘要。 */
  function view() { return status({ compact: true }) }

  return {
    config, store, bus, stage, memory, tunnel, notebook, paintings, audit, review, emotion, neurochem, loop, clock, llm, watchdog,
    sleep, psyche, self, learn, embedder, cause, retention, noteReply, noteTool, noteAgency, reachOut, receive, step, tickAll, sleepCycle, satisfyWant, reflectSelf, recall, hear, drift, recaller, feel, paint, search, secretState, saveSecret, status, view,
  }
}
