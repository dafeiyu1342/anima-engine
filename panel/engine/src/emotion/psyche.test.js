// src/emotion/psyche.test.js
// 性格：虚穹枢没有性格轴——它是什么样的人，从在乎、习惯化/敏感化、感染、最常用的做法里长出来。

import test from 'node:test'
import assert from 'node:assert/strict'
import { createPsyche, coreAffect, closeness, closenessText, CARE, HABIT, CONTAGION, CONCERN, HABITS, ACTS, ABOUT_SELF } from './psyche.js'

const DAY = 86400e3

function rig() {
  const clk = { t: 100 * DAY }
  return { clk, p: createPsyche({ now: () => clk.t }) }
}

test('在乎：为什么事动了情，用自己的话记下来；同样的事常让它动情就越来越在乎', () => {
  const { p } = rig()
  assert.equal(p.careFor('炉子烫到手'), null, '没有预先写好的在乎清单')
  assert.equal(p.careAbout('炉子烫到手', 0, 1), null, '没动情就不记')
  const c1 = p.careAbout('炉子烫到手', 0.5, -1)
  assert.ok(c1.w > CARE.start, '动了一次就比起点更在乎')
  const w1 = c1.w
  const c2 = p.careAbout('炉子烫到手了', 0.5, -1)
  assert.equal(c2, c1, '相像的算同一件（sameAt）')
  assert.ok(c2.w > w1, '又动情一次，更在乎')
  assert.equal(c2.n, 2)
  assert.ok(c2.v < 0, '多半让它难受：valence 往负走')
  assert.equal(p.careFor('炉子烫到手好疼'), c1, '换个说法，只要够像')
  assert.equal(p.careFor('炉子'), null, '太短，占不到那句话的多少（相似度看在乎的那句话有多大比例出现在这次的话里）')
  assert.equal(p.careFor('今天天气不错'), null)
  assert.equal(p.caresView()[0].text, '炉子烫到手')
})

test('关切：和“我自己”有关的事，在乎得快一点（只是倾向）', () => {
  assert.ok(ABOUT_SELF.test('我今天很开心'))
  assert.ok(!ABOUT_SELF.test('我们去公园'))
  assert.ok(!ABOUT_SELF.test('帮我看看天气'), '帮我 / 给我 不算和自己有关')
  const { p } = rig()
  const me = p.careAbout('我失眠了好几天', 0.5, -1)
  const other = p.careAbout('邻居装修吵得慌', 0.5, -1)
  assert.notEqual(me, other, '两件不同的事')
  const expectMe = CARE.start + CARE.rate * (1 + CONCERN.self) * 0.5 * (1 - CARE.start)
  const expectOther = CARE.start + CARE.rate * 0.5 * (1 - CARE.start)
  assert.ok(Math.abs(me.w - expectMe) < 0.002)
  assert.ok(Math.abs(other.w - expectOther) < 0.002)
  assert.ok(me.w > other.w)
})

test('在乎会淡：很久碰不到就慢慢淡，有下限；上限 max 条留最在乎的', () => {
  const { p } = rig()
  p.careAbout('炉子烫到手', 1, -1)
  const w0 = p.caresView()[0].weight
  p.step(30 * 24)                          // 一个半衰期
  const w1 = p.caresView()[0].weight
  assert.ok(Math.abs((w1 - CARE.floor) - (w0 - CARE.floor) / 2) < 0.01, '偏离下限的部分减半')
  p.step(365 * 24 * 10)
  assert.ok(p.caresView()[0].weight >= CARE.floor, '淡了也不低于 floor')
  const q = createPsyche()
  for (let i = 0; i < CARE.max + 5; i++) q.careAbout(`独特的事${String.fromCharCode(0x4e00 + i * 11)}${String.fromCharCode(0x4e00 + i * 17)}${i}`, 0.3 + (i % 5) / 10, 1)
  assert.ok(q.state().cares.length <= CARE.max)
})

test('习惯化与敏感化：同一类事接连来，每次都习惯一点（越来越淡）；够强烈的同时在敏感化', () => {
  const weak = createPsyche()
  const ks = []
  for (let i = 0; i < 5; i++) ks.push(weak.habituate('天气', 0.1))
  assert.equal(ks[0], 1, '第一次不打折')
  for (let i = 1; i < ks.length; i++) assert.ok(ks[i] < ks[i - 1], `越来越淡：${ks.join(',')}`)

  const strong = createPsyche()
  const kk = []
  for (let i = 0; i < 5; i++) kk.push(strong.habituate('吵架', 1))
  assert.ok(kk[4] > ks[4], `强烈的事不容易习惯，还在敏感化：${kk[4]} > ${ks[4]}`)
  assert.ok(strong.state().habit['吵架'].s >= 5 * 1 - 0.001, '够强烈的（≥ strongAt）记一次敏感化')
  assert.equal(weak.state().habit['天气'].s, 0, '弱的不敏感化')
  assert.ok(HABIT.maxSense > 0 && HABIT.strongAt === 0.6)
})

test('习惯化的次数按真实时间淡忘：隔几天慢慢恢复', () => {
  const { p } = rig()
  for (let i = 0; i < 4; i++) p.habituate('天气', 0.1)
  const n0 = p.state().habit['天气'].n
  p.step(HABIT.halfDays * 24)
  assert.ok(Math.abs(p.state().habit['天气'].n - n0 / 2) < 0.01)
  p.step(HABIT.halfDays * 24 * 20)
  assert.equal(p.state().habit['天气'], undefined, '淡忘光了就删')
})

test('习惯：最常用的做法就是它的习惯（≥ minTimes 次，最多 shown 个，按次数排），不评好坏', () => {
  const { p } = rig()
  assert.deepEqual(p.habits(), [])
  assert.deepEqual(p.noteReply('好的'), ['short'])
  assert.ok(p.noteReply('哈哈，笑死，离谱').includes('joke'))
  assert.ok(p.noteReply('抱歉，是我弄错了？').includes('sorry'))
  for (let i = 0; i < 3; i++) p.noteReply('抱歉，是我的问题')
  for (let i = 0; i < 4; i++) p.noteTool('web_search')
  p.noteTool('recall')
  assert.equal(p.noteTool('不存在的工具'), null)
  const h = p.habits()
  assert.ok(h.every((x) => x.times >= HABITS.minTimes))
  assert.ok(h.length <= HABITS.shown)
  assert.deepEqual(h.map((x) => x.tag), [...h].sort((a, b) => b.times - a.times).map((x) => x.tag))
  assert.ok(h.some((x) => x.tag === 'sorry' && x.name === '道歉'))
  assert.ok(h.some((x) => x.tag === 'web' && x.times === 4))
  assert.ok(!h.some((x) => x.tag === 'recall'), '只用过一次的不算习惯')
  assert.ok(h.every((x) => x.share > 0 && x.share <= 1))
  assert.ok(ACTS.length >= 16)
})

test('亲近度：聊过的日子和来回越多越熟；感染：用户的情绪传过来一点，越熟传得越多', () => {
  assert.equal(closeness(0, 0), 0)
  assert.ok(closeness(10, 200) > 0.6)
  assert.ok(closeness(100, 2000) <= 1)
  assert.equal(closenessText(0.1), '刚认识')
  assert.equal(closenessText(0.3), '有点熟了')
  assert.equal(closenessText(0.5), '挺熟的')
  assert.equal(closenessText(0.9), '很熟')
  const { clk, p } = rig()
  const stranger = p.contagion({ 悲: 0.8, 不存在: 1 })
  assert.ok(Math.abs(stranger.悲 - 0.8 * CONTAGION.rate * 0.3) < 0.001, '刚认识也传一点')
  assert.equal(stranger['不存在'], undefined)
  for (let day = 0; day < 20; day++) {
    clk.t += DAY
    for (let i = 0; i < 20; i++) p.meet(clk.t)
  }
  assert.ok(p.closeness() > 0.5)
  assert.ok(p.contagion({ 悲: 0.8 }).悲 > stranger.悲, '越熟传得越多')
  assert.equal(p.snapshot().chatDays, 20)
  assert.equal(p.snapshot().turns, 400)
  assert.equal(p.snapshot().closenessText, closenessText(p.closeness()))
})

test('身体的感觉（核心感受）：好受/难受 × 激动/平静；累了没精神', () => {
  assert.equal(coreAffect({ dims: {}, mood: 0, energy: 1 }).text, '平静')
  assert.equal(coreAffect({ dims: {}, mood: 0, energy: 0.2 }).text, '犯困、没精神')
  const happy = coreAffect({ dims: { 喜: 0.9 }, mood: 0.5, energy: 1 })
  assert.equal(happy.text, '兴奋')
  assert.ok(happy.valence > 0.1 && happy.arousal >= 0.5)
  assert.equal(coreAffect({ dims: { 感激: 0.5 }, mood: 0.3, energy: 1 }).text, '放松、满足')
  assert.equal(coreAffect({ dims: { 恐: 0.9 }, mood: -0.3, energy: 1 }).text, '紧张、烦躁')
  assert.equal(coreAffect({ dims: { 悲: 0.8 }, mood: -0.5, energy: 1 }).text, '低落、没劲')
  const tiredA = coreAffect({ dims: { 喜: 0.5 }, mood: 0, energy: 0 }).arousal
  const freshA = coreAffect({ dims: { 喜: 0.5 }, mood: 0, energy: 1 }).arousal
  assert.ok(tiredA < freshA, '累了更不激动')
})

test('性格状态往返（崩溃恢复）', () => {
  const { p } = rig()
  p.careAbout('炉子烫到手', 0.6, -1)
  p.habituate('天气', 0.2)
  p.noteReply('抱歉')
  p.meet()
  const s = JSON.parse(JSON.stringify(p.state()))
  const q = createPsyche()
  q.loadState(s)
  assert.deepEqual(q.state().cares, s.cares)
  assert.deepEqual(q.state().habit, s.habit)
  assert.equal(q.snapshot().turns, 1)
  assert.equal(q.snapshot().chatDays, 1)
})
