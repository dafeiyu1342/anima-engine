// test/nerve.mjs
// 神经接线层薄转发测试（规格 v1.3 G1/G3/G5）。
// 纯逻辑（分流表/路由）已在引擎 nerve-route.test.js 测过；这里只验「薄转发」：
// route 的结果怎么驱动 brain.receive / speakIntent / followup / putDown。
//
// 验收：V7（传出路由接线）、V9（putDown 补发）、V11（schedule 不进 stage）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { createNerve } from '../src/nerve.js'

// 分流表就用真实引擎的语义，但以 mock 注入，让本测试只关心「转发」。
const route = {
  routeIncoming: (kind) => (kind === 'user' || kind === 'user-rpc' ? 'receive' : 'drop'),
  pickOutgoing: (agents) => (agents.find((a) => a.followup) ?? null),
  detectBedtime: (text) => /晚安|去睡了|睡了/.test(text) && !/还没|没睡|不睡|吗|呢|[?？]/.test(text),
}

function mockBrain() {
  const queue = []
  const received = []
  const followed = []
  let putDown = null
  let slept = 0
  return {
    received, followed, queue,
    get slept() { return slept },
    config: { workModeEnabled: false },
    receive: async (o) => { received.push(o) },
    goToSleep: async () => { slept++; return true },
    pendingSpeak: () => queue.length,
    speakIntent: () => {
      if (queue.length === 0) return { ok: false, reason: 'empty' }
      return { ok: true, intent: queue.shift() }
    },
    putDownSpeak: (intent) => { putDown = intent; queue.unshift(intent); return true },
    getPutDown: () => putDown,
  }
}

function mockCtx(agents = []) {
  const listeners = {}
  return {
    listeners,
    agents: { list: () => agents },
    on: (evt, fn) => { listeners[evt] = fn; return () => { delete listeners[evt] } },
  }
}

const userMsg = (text) => ({ type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text }] } })
const schedMsg = (text) => ({ type: 'user/message', data: { source: { kind: 'schedule' }, content: [{ type: 'text', text }] } })

test('G5 传入：user 消息 → brain.receive', async () => {
  const brain = mockBrain()
  const ctx = mockCtx()
  const nerve = createNerve({ ctx, brain, route })
  nerve.start()
  await ctx.listeners['session/event']('sid', userMsg('晚安'))
  assert.equal(brain.received.length, 1, 'receive 被调一次')
  assert.equal(brain.received[0].payload, '晚安')
})

test('V11 传入：schedule 不进 stage（brain.receive 不被调）', async () => {
  const brain = mockBrain()
  const ctx = mockCtx()
  const nerve = createNerve({ ctx, brain, route })
  nerve.start()
  await ctx.listeners['session/event']('sid', schedMsg('定时任务'))
  assert.equal(brain.received.length, 0, 'schedule 被丢弃，不进脑')
})

test('传入：非 user/message 事件不处理', async () => {
  const brain = mockBrain()
  const ctx = mockCtx()
  const nerve = createNerve({ ctx, brain, route })
  nerve.start()
  await ctx.listeners['session/event']('sid', { type: 'other/event', data: { source: { kind: 'user' } } })
  assert.equal(brain.received.length, 0)
})

test('V7 传出：speakIntent 放行 → pickOutgoing → followup', async () => {
  const followed = []
  const agent = { id: 'a', followup: (m) => followed.push(m) }
  const brain = mockBrain()
  brain.queue.push({ id: 's1', text: '想跟你说句话' })
  const ctx = mockCtx([agent])
  const nerve = createNerve({ ctx, brain, route })
  await nerve.drainSpeak()
  assert.equal(followed.length, 1, 'followup 被调')
  assert.equal(followed[0].source.kind, 'companion-self')
  assert.equal(followed[0].content[0].text, '想跟你说句话')
  assert.equal(brain.queue.length, 0, '意图已消费')
})

test('V9 传出：挑不到目标 → putDownSpeak 放回，不丢话', async () => {
  const brain = mockBrain()
  brain.queue.push({ id: 's1', text: '想跟你说句话' })
  const ctx = mockCtx([])   // 没有 agent
  const nerve = createNerve({ ctx, brain, route })
  await nerve.drainSpeak()
  assert.ok(brain.getPutDown(), 'putDownSpeak 被调，意图放回')
  assert.equal(brain.queue.length, 1, '意图还在队列里，等下次')
})

test('传出：speakIntent 否决（ok=false）→ 停下，不 followup', async () => {
  const followed = []
  const agent = { id: 'a', followup: (m) => followed.push(m) }
  const brain = mockBrain()
  brain.pendingSpeak = () => 1
  brain.speakIntent = () => ({ ok: false, vetoed: true })
  const ctx = mockCtx([agent])
  const nerve = createNerve({ ctx, brain, route })
  await nerve.drainSpeak()
  assert.equal(followed.length, 0, '被否决，不发出')
})

test('stop() 注销监听；重复 start 不重复注册', () => {
  const brain = mockBrain()
  const ctx = mockCtx()
  const nerve = createNerve({ ctx, brain, route })
  nerve.start()
  assert.ok(ctx.listeners['session/event'], '注册了监听')
  nerve.stop()
  assert.equal(ctx.listeners['session/event'], undefined, 'stop 后注销')
  nerve.start()
  nerve.start()
  assert.ok(ctx.listeners['session/event'], '重复 start 不重复注册')
})

test('工作模式开着：user 消息不进脑，她也不说话（放假）', async () => {
  const brain = mockBrain()
  brain.config.workModeEnabled = true
  brain.queue.push({ text: '本该说的话' })   // 有话说，但工作模式下不该往外送
  const ctx = mockCtx([{ followup: (m) => brain.followed.push(m) }])
  const nerve = createNerve({ ctx, brain, route })
  nerve.start()
  await ctx.listeners['session/event']('sid', userMsg('帮我写个函数'))
  assert.equal(brain.received.length, 0, '工作模式：不进脑')
  assert.equal(brain.followed.length, 0, '工作模式：也不主动说话')
})

test('工作模式关着：恢复普通，进脑且说话', async () => {
  const brain = mockBrain()
  brain.config.workModeEnabled = false
  brain.queue.push({ text: '想说的话' })
  const ctx = mockCtx([{ followup: (m) => brain.followed.push(m) }])
  const nerve = createNerve({ ctx, brain, route })
  nerve.start()
  await ctx.listeners['session/event']('sid', userMsg('你好呀'))
  assert.equal(brain.received.length, 1, '关着：正常进脑')
  assert.equal(brain.followed.length, 1, '关着：正常说话')
})


test('道晚安 → 同步入睡（goToSleep 被调），且这句话本身也进脑', async () => {
  const brain = mockBrain()
  const ctx = mockCtx()
  const nerve = createNerve({ ctx, brain, route })
  nerve.start()
  await ctx.listeners['session/event']('sid', userMsg('晚安'))
  assert.equal(brain.slept, 1, '道晚安该触发入睡')
  assert.equal(brain.received.length, 1, '「晚安」这句话也要进脑')
})

test('「睡了吗」是问句 → 不触发入睡', async () => {
  const brain = mockBrain()
  const ctx = mockCtx()
  const nerve = createNerve({ ctx, brain, route })
  nerve.start()
  await ctx.listeners['session/event']('sid', userMsg('你睡了吗'))
  assert.equal(brain.slept, 0, '问句不触发')
})

test('「还没睡」是否定 → 不触发入睡', async () => {
  const brain = mockBrain()
  const ctx = mockCtx()
  const nerve = createNerve({ ctx, brain, route })
  nerve.start()
  await ctx.listeners['session/event']('sid', userMsg('我还没睡'))
  assert.equal(brain.slept, 0)
})
