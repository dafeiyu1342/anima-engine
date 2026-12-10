// src/emotion/voice.test.js
// 说话方式的顺应（规格 2.2）。
//
// 验收点：量出来的是事实 / 每句只挪一点 / 聊得少不下结论 / 越熟越贴近（提示随亲近度变）/
// 原版几处会误判的标记 / 进快照能恢复 / 接进 brain。

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createVoice, styleOf, describeStyle, MARKERS, LENGTH_CAP, MIN_TURNS, VOICE_RATE } from './voice.js'
import { createBrain } from '../core/brain.js'

test('量说话的样子：每种标记是 0 / 1，长度是字数', () => {
  const s = styleOf('哈哈哈，今天好开心😄！～')
  assert.equal(s.laugh, 1)
  assert.equal(s.emoji, 1)
  assert.equal(s.exclaim, 1)
  assert.equal(s.tilde, 1)
  assert.equal(s.question, 0)
  assert.equal(s.polite, 0)
  assert.equal(s.length, '哈哈哈，今天好开心😄！～'.length)
  assert.equal(styleOf('请问你能帮我看看吗？谢谢').polite, 1)
  assert.equal(styleOf('请问你能帮我看看吗？谢谢').question, 1)
  assert.equal(styleOf('这个 function 怎么用').english, 1)
  assert.equal(styleOf('好的吧').particle, 1)
  assert.equal(styleOf('等等……').ellipsis, 1)
  assert.deepEqual(Object.keys(styleOf('')), ['length', ...Object.keys(MARKERS)], '空消息也有完整的形状')
})

test('粗口标记：真粗口认得，正常话里带「我去 / 操 / 靠」的不算（原版会误判）', () => {
  const swear = (t) => styleOf(t).swear
  for (const t of ['卧槽，吓我一跳', '我靠！', '妈的又出 bug 了', 'tmd 不干了', '这也太 sb 了', '我去！', '我去，真的假的', '我去']) assert.equal(swear(t), 1, t)
  for (const t of ['我去吃饭了', '我去买点东西', '这个操作怎么做', '别操心了', '我们去体操馆', '他很靠谱', '靠近一点', '依靠大家', '可靠的人', 'atm 取钱', 'item 在哪']) assert.equal(swear(t), 0, t)
})

test('长度封顶：贴一大段代码，不会把「用户话多长」的平均拉飞', () => {
  const big = 'x'.repeat(5000)
  assert.equal(styleOf(big).length, LENGTH_CAP)
  const v = createVoice()
  for (let i = 0; i < 20; i++) v.listen('嗯嗯')
  v.listen(big)
  // 一句最多把平均往上挪 rate × (封顶 - 现在)；不封顶的话是 0.1 × (5000 - 2) ≈ 500
  const moved = v.snapshot().avg.length
  assert.ok(moved <= 2 + VOICE_RATE.rate * (LENGTH_CAP - 2) + 0.01, `一大段最多挪到 ${moved}`)
  assert.ok(moved < 30, '而不是被拉到几百')
})

test('听：第一句就是真平均；之后每句只往平均值挪 rate（0.1）', () => {
  const v = createVoice()
  v.listen('哈哈')                                  // 第一句：laugh = 1
  assert.equal(v.snapshot().avg.laugh, 1, '第一句按真平均')
  v.listen('哈哈')
  v.listen('哈哈')
  for (let i = 0; i < 7; i++) v.listen('嗯')          // 到第十句；rate 都已经降到 0.1 以下的真平均
  const before = v.snapshot().avg.laugh
  v.listen('好的')                                   // 第 11 句，没有笑：只往下挪 rate
  const after = v.snapshot().avg.laugh
  assert.ok(Math.abs(after - before * (1 - VOICE_RATE.rate)) < 0.002, `${before} → ${after}`)
  assert.equal(v.snapshot().turns, 11)
})

test('空消息 / 只有空白 / null 不算听过', () => {
  const v = createVoice()
  assert.equal(v.listen(''), null)
  assert.equal(v.listen('   \n'), null)
  assert.equal(v.listen(null), null)
  assert.equal(v.listen(undefined), null)
  assert.equal(v.snapshot().turns, 0)
  assert.equal(v.snapshot().avg, null)
  assert.ok(v.listen(0), '数字 0 是一句话（"0"），不是空')
})

test('聊得太少不下结论：没聊过 / 才几句 → 不说「话很短」之类；够了才说', () => {
  const v = createVoice()
  assert.match(v.style(), /还没怎么聊过/)
  v.listen('好')
  assert.match(v.style(), /才聊了几句/, '一句「好」不能就断定「话很短」')
  for (let i = 1; i < MIN_TURNS; i++) v.listen('好')
  assert.match(v.style(), /话很短/)
})

test('翻成人话：只说明显的（≥0.4 才说有；表情几乎没有才说「几乎不用」）', () => {
  assert.match(describeStyle({ length: 5 }), /话很短/)
  assert.match(describeStyle({ length: 20 }), /话不长/)
  assert.match(describeStyle({ length: 50 }), /好几句/)
  assert.match(describeStyle({ length: 150 }), /一大段/)
  assert.match(describeStyle({ length: 20, laugh: 0.5, emoji: 0.5 }), /哈哈.*表情符号|表情符号.*哈哈/)
  assert.ok(!describeStyle({ length: 20, laugh: 0.3 }).includes('哈哈'), '0.3 不够明显，不提')
  assert.match(describeStyle({ length: 20, emoji: 0.01 }), /几乎不用表情/)
  assert.ok(!describeStyle({ length: 20, emoji: 0.2 }).includes('表情'), '介于中间：不提')
  assert.equal(describeStyle(null), '')
})

test('跟着用户变：先是短句爱笑，后来换成长句客气——平均值慢慢跟过去，不是一步跳', () => {
  const v = createVoice()
  for (let i = 0; i < 30; i++) v.listen('哈哈好的呀😄')
  assert.match(v.style(), /话很短/)
  assert.match(v.style(), /哈哈/)
  assert.match(v.style(), /表情符号/)
  const long = '请问你能帮我看看这个方案有没有什么需要改进的地方吗？我觉得整体结构还可以，但是细节上还不太确定，麻烦你了，谢谢。'
  v.listen(long)
  assert.match(v.style(), /话很短/, '换了一句不会立刻变')
  for (let i = 0; i < 40; i++) v.listen(long)
  assert.ok(!v.style().includes('话很短'), '持续换了就跟过去了：' + v.style())
  assert.match(v.style(), /客气/)
  assert.ok(!v.style().includes('表情符号'), '不再用表情了：' + v.style())
})

test('提示：随亲近度变称呼；里面有「用户说话的样子」和不学粗口的叮嘱；亲近度乱传也不崩', () => {
  const v = createVoice()
  for (let i = 0; i < 5; i++) v.listen('哈哈，好的')
  assert.match(v.prompt(0.05), /你和用户：刚认识/)
  assert.match(v.prompt(0.3), /有点熟了/)
  assert.match(v.prompt(0.5), /挺熟的/)
  assert.match(v.prompt(0.9), /很熟/)
  const p = v.prompt(0.5)
  assert.match(p, /用户说话的样子：.*哈哈/)
  assert.match(p, /不要学用户的粗口/)
  for (const bad of [NaN, 'x', undefined, null, -5, 99]) assert.doesNotThrow(() => v.prompt(bad), String(bad))
  assert.match(v.prompt(99), /很熟/, '超出范围按边界算')
  assert.match(v.prompt(NaN), /刚认识/, '不是数就当 0')
})

test('不替用户规定腔调：用户爱说粗口，描述里照实说，但提示叮嘱不要学', () => {
  const v = createVoice()
  for (let i = 0; i < 6; i++) v.listen('卧槽，又崩了')
  assert.match(v.style(), /粗口/)
  assert.match(v.prompt(0.9), /不要学用户的粗口/)
})

test('state / loadState：往返；坏数据不动现有状态；未知字段、越界值被收拾掉', () => {
  const v = createVoice()
  for (let i = 0; i < 6; i++) v.listen('哈哈，好的呀～')
  const saved = JSON.parse(JSON.stringify(v.state()))
  const w = createVoice()
  assert.equal(w.loadState(saved), true)
  assert.deepEqual(w.state(), v.state())
  assert.equal(w.style(), v.style())

  const before = JSON.stringify(w.state())
  for (const bad of [null, undefined, 42, 'x', [], { turns: 'x' }, { turns: -1 }, { turns: NaN }]) {
    assert.equal(w.loadState(bad), false, JSON.stringify(bad))
    assert.equal(JSON.stringify(w.state()), before, '坏数据不动现有状态')
  }
  const x = createVoice()
  x.loadState({ turns: 10, avg: { length: 9999, laugh: 5, emoji: 'x', evil: 1, swear: -3 } })
  const s = x.state()
  assert.equal(s.avg.length, LENGTH_CAP, '长度封顶')
  assert.equal(s.avg.laugh, 1, '比例夹到 0~1')
  assert.equal(s.avg.swear, 0)
  assert.ok(!('evil' in s.avg) && !('emoji' in s.avg), '未知字段 / 非数值丢掉')
  const y = createVoice()
  y.loadState({ turns: 7, avg: null })
  assert.equal(y.snapshot().turns, 0, '没有平均值就当没听过')
  assert.ok(!JSON.stringify(y.state()).includes('NaN'))
})

test('state 不泄露内部引用：改拿到的对象不影响内部', () => {
  const v = createVoice()
  v.listen('哈哈')
  v.state().avg.laugh = 0
  v.snapshot().avg.laugh = 0
  assert.equal(v.snapshot().avg.laugh, 1)
})

// ---- 接进 brain ----

test('接线：brain 收到用户的话就听一句；status().voice 有样子、亲近度、提示；voicePrompt() 随亲近度变', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lianxi-voice-'))
  try {
    const brain = createBrain({ dataRoot: dir })
    assert.match(brain.voicePrompt(), /还没怎么聊过/)
    for (let i = 0; i < 5; i++) await brain.receive({ windowId: 'A', payload: '哈哈，好的呀😄' })
    const st = brain.status().voice
    assert.equal(st.turns, 5)
    assert.match(st.style, /哈哈/)
    assert.equal(st.closeness, brain.psyche.closeness(), '亲近度用的是 psyche 的，不重复算')
    assert.match(st.prompt, /你和用户：刚认识/)
    assert.match(brain.voicePrompt(), /用户说话的样子：.*哈哈/)
    assert.ok(!/NaN/.test(JSON.stringify(brain.status({ compact: true }).voice)))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('接线：重启后说话习惯还在（进快照）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lianxi-voice-'))
  try {
    const a = createBrain({ dataRoot: dir })
    for (let i = 0; i < 6; i++) await a.receive({ windowId: 'A', payload: '嗯嗯，好～' })
    a.watchdog.snapshot()
    const b = createBrain({ dataRoot: dir })
    assert.equal(b.status().voice.turns, 0, '新实例一开始什么都没听过')
    assert.equal(b.watchdog.restore().ok, true)
    assert.deepEqual(b.voice.state(), a.voice.state())
    assert.equal(b.voicePrompt(), a.voicePrompt())
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
