// src/emotion/neurochem.test.js
// 神经化学测试：6 种（4递质+2激素）快慢分层、独立回落。

import test from 'node:test'
import assert from 'node:assert/strict'
import { createNeurochem, TRANSMITTERS, HORMONES, CHEM_NAMES } from './neurochem.js'

test('神经化学：4 递质 + 2 激素 = 6 种', () => {
  assert.equal(Object.keys(TRANSMITTERS).length, 4)
  assert.equal(Object.keys(HORMONES).length, 2)
  assert.equal(Object.keys(CHEM_NAMES).length, 6)
})

test('神经化学：递质与激素半衰期不同（快慢分层）', () => {
  // 递质最快（ne 1h）远快于慢激素（oxytocin 24h）
  assert.ok(TRANSMITTERS.ne.halfHours < HORMONES.oxytocin.halfHours, '递质应比激素快')
})

test('神经化学：各自独立回落，快的先回到基线', () => {
  const n = createNeurochem()
  // 同时拉高 ne（1h）和 oxytocin（24h）
  n.apply({ ne: 0.4, oxytocin: 0.4 })
  const before = n.snapshot()
  // 过 3 小时
  n.tick(180)
  const after = n.snapshot()
  const neDrop = before.transmitters.ne - after.transmitters.ne
  const oxyDrop = before.hormones.oxytocin - after.hormones.oxytocin
  assert.ok(neDrop > oxyDrop, '快递质 ne 应比慢激素 oxytocin 回落得更快')
})

test('神经化学：有涨有落不卡峰值', () => {
  const n = createNeurochem()
  for (let i = 0; i < 10; i++) n.apply({ da: 0.25 })
  const peak = n.snapshot().transmitters.da
  assert.ok(peak <= 1.0, '不超过上限')
  for (let i = 0; i < 20; i++) n.tick(60)
  const settled = n.snapshot().transmitters.da
  assert.ok(settled < peak, '应回落')
})

test('神经化学：单次变化封顶 ±0.25', () => {
  const n = createNeurochem()
  const before = n.snapshot().transmitters.da
  n.apply({ da: 1.0 })
  const after = n.snapshot().transmitters.da
  assert.ok(after - before <= 0.25 + 1e-9)
})

test('神经化学：递质下游作用——da高→欲望倍率涨，ht低→反刍风险涨', () => {
  const n = createNeurochem()
  // da 拉高
  n.apply({ da: 0.4 })
  const e1 = n.effects()
  assert.ok(e1.wanting > 1, 'da 高时想要倍率应 >1')

  // ht 压低（受威胁）
  n.apply({ ht: -0.4 })
  const e2 = n.effects()
  assert.ok(e2.ruminationRisk > 0, 'ht 低时反刍风险应上升')
  assert.ok(e2.tolerance < 1, 'ht 低时忍耐力应下降')
})

test('神经化学：ne 太高倒U——选择性增益变负', () => {
  const n = createNeurochem()
  n.apply({ ne: 0.5 })  // 拉到 >0.8
  const e = n.effects()
  assert.ok(e.neSelect < 0, 'ne 过载时应倒U（负增益）')
})

test('神经化学：情绪反馈——激动推高去甲、难受压低血清素、平静好受慢慢推高血清素（对齐 _stir 的 chemBump）', async () => {
  const { createNeurochem } = await import('./neurochem.js')
  const { NATURE, AROUSAL } = await import('./emotion.js')
  const n = createNeurochem()
  const ne0 = n.level('ne')
  const ht0 = n.level('ht')
  n.fromFeelings({ 恐: 0.2 }, NATURE, AROUSAL)
  assert.ok(n.level('ne') > ne0, '恐（唤醒度 0.9）推高去甲')
  assert.ok(n.level('ht') < ht0, '难受压低血清素')
  const calm = createNeurochem()
  calm.fromFeelings({ 感激: 0.2 }, NATURE, AROUSAL)     // 好受 + 唤醒度 0.3 < 0.5
  assert.ok(calm.level('ht') > 0.5, '平静的好受慢慢推高血清素')
  const excited = createNeurochem()
  excited.fromFeelings({ 喜: 0.2 }, NATURE, AROUSAL)    // 好受但激动（0.6 ≥ 0.5）：不推血清素
  assert.equal(excited.level('ht'), 0.5)
})

test('神经化学：睡醒——多巴胺/乙酰胆碱回基线，去甲从低处回来；反刍压低血清素；想要倍率跟着多巴胺', async () => {
  const { createNeurochem } = await import('./neurochem.js')
  const n = createNeurochem()
  n.apply({ da: 0.2, ach: 0.2, ne: 0.2 })
  n.wake()
  assert.equal(n.level('da'), 0.5)
  assert.equal(n.level('ach'), 0.5)
  assert.equal(n.level('ne'), 0.35)
  const ht0 = n.level('ht')
  n.ruminate(0.02)
  assert.ok(n.level('ht') < ht0)
  const hi = createNeurochem()
  hi.apply({ da: 0.2 })
  assert.ok(hi.effects().wanting > 1, '多巴胺高 → 想要倍率 > 1')
  assert.equal(createNeurochem().effects().wanting, 1, '基线时是 1')
})

// ---- 受体适应 + rise（对齐 neuro.js chemLevel / chemBump）----
test('受体适应：一直偏高，感受到的水平就比浓度低（耐受）；一直偏低则相反（敏感）', async () => {
  const { createNeurochem } = await import('./neurochem.js')
  const n = createNeurochem()
  assert.equal(n.level('da'), 0.5, '基线：感受到的 = 浓度')
  // 持续高位：每小时推一下，保持浓度偏高，受体跟着往上调
  for (let i = 0; i < 12; i++) { n.apply({ da: 0.2 }); n.tick(60) }
  const s = n.snapshot()
  assert.ok(s.transmitters.da > 0.6, `浓度偏高：${s.transmitters.da}`)
  assert.ok(s.tones.da > 0.5, '受体往上调了')
  assert.ok(s.levels.da < s.transmitters.da, `感受到的比浓度低（耐受）：${s.levels.da} < ${s.transmitters.da}`)
  // 持续低位：反过来
  const low = createNeurochem()
  for (let i = 0; i < 12; i++) { low.apply({ da: -0.2 }); low.tick(60) }
  const ls = low.snapshot()
  assert.ok(ls.tones.da < 0.5)
  assert.ok(ls.levels.da > ls.transmitters.da, `一直偏低：感受到的比浓度高（敏感）：${ls.levels.da} > ${ls.transmitters.da}`)
})

test('bump 返回 rise：从基线推高 = 推了多少；已经适应高位再推，释放被压下来，rise 变小', async () => {
  const { createNeurochem } = await import('./neurochem.js')
  const n = createNeurochem()
  const first = n.bump('ne', 0.2)
  assert.ok(Math.abs(first - 0.2) < 1e-9, `从基线推：rise = 推的量，实际 ${first}`)
  for (let i = 0; i < 10; i++) { n.bump('ne', 0.1); n.tick(20) }       // 长期偏高，受体下调
  const adapted = createNeurochem()
  const baseRise = adapted.bump('ne', 0.2)
  const late = n.bump('ne', 0.2)
  assert.ok(late < baseRise, `适应过的再推，rise 变小：${late} < ${baseRise}`)
  // 往下推返回变了多少（负数）；从低处回到基线不算一次迸发
  const m = createNeurochem()
  assert.ok(m.bump('da', -0.2) < 0)
  const low = createNeurochem()
  low.bump('da', -0.3)                                                 // 浓度 0.2，低于基线
  const climb = low.bump('da', 0.2)                                    // 0.2 → 0.4：还没回到基线
  assert.equal(climb, 0, '从低处回到基线以下不算冒出基线')
  assert.equal(createNeurochem().bump('不存在', 1), 0)
  assert.equal(createNeurochem().bump('da', 0), 0)
  assert.equal(createNeurochem().bump('da', NaN), 0)
})

test('受体水平有闭式解：一步走 4 小时 = 分 240 步每步 1 分钟（任意步长都对）', async () => {
  const { createNeurochem } = await import('./neurochem.js')
  const a = createNeurochem()
  const b = createNeurochem()
  a.bump('da', 0.25); b.bump('da', 0.25)
  a.bump('ht', -0.2); b.bump('ht', -0.2)
  a.tick(4 * 60)
  for (let i = 0; i < 240; i++) b.tick(1)
  const sa = a.snapshot()
  const sb = b.snapshot()
  for (const k of ['da', 'ne', 'ach', 'ht']) {
    assert.ok(Math.abs(sa.transmitters[k] - sb.transmitters[k]) < 1e-9, `${k} 浓度`)
    assert.ok(Math.abs(sa.tones[k] - sb.tones[k]) < 1e-9, `${k} 受体`)
  }
  // 受体追着浓度走：浓度回落后受体先升后落，不会越过浓度的峰值
  const c = createNeurochem()
  c.bump('da', 0.25)
  const peak = c.snapshot().transmitters.da
  let maxTone = 0
  for (let i = 0; i < 100; i++) { c.tick(10); maxTone = Math.max(maxTone, c.snapshot().tones.da) }
  assert.ok(maxTone > 0.5 && maxTone < peak, `受体先升后落：峰值 ${maxTone} < ${peak}`)
})

test('下游作用看感受到的水平：适应了高多巴胺，想要倍率比用原始浓度算的低', async () => {
  const { createNeurochem } = await import('./neurochem.js')
  const n = createNeurochem()
  for (let i = 0; i < 12; i++) { n.apply({ da: 0.2 }); n.tick(60) }
  const raw = n.snapshot().transmitters.da
  const wantingByRaw = Math.max(0, 1 + 0.5 * (raw - 0.5) / 0.5)
  assert.ok(n.effects().wanting < wantingByRaw, `${n.effects().wanting} < ${wantingByRaw}`)
  assert.ok(n.effects().wanting > 1, '但仍然高于基线')
})

test('受体状态进快照、能恢复；旧快照（没有 tones）当作没适应；睡醒重置多巴胺/乙酰胆碱的受体', async () => {
  const { createNeurochem } = await import('./neurochem.js')
  const n = createNeurochem()
  for (let i = 0; i < 12; i++) { n.apply({ da: 0.2, ach: 0.2 }); n.tick(60) }
  const saved = JSON.parse(JSON.stringify(n.snapshot()))
  const m = createNeurochem()
  m.loadState(saved)
  assert.deepEqual(m.snapshot().tones, saved.tones)
  assert.deepEqual(m.snapshot().levels, saved.levels)
  const legacy = createNeurochem()
  legacy.loadState({ transmitters: { da: 0.8 }, hormones: {} })      // 老格式
  assert.equal(legacy.snapshot().tones.da, 0.5)
  assert.equal(legacy.level('da'), 0.8, '没适应：感受到的 = 浓度')
  n.wake()
  const w = n.snapshot()
  assert.equal(w.tones.da, 0.5)
  assert.equal(w.tones.ach, 0.5)
  assert.equal(n.level('da'), 0.5)
  assert.equal(n.level('ne'), 0.35, '刚醒去甲从低处回来')
})

test('激素按自己的基线适应（皮质醇 0.2、催产素 0.3），不是都按 0.5', async () => {
  const { createNeurochem } = await import('./neurochem.js')
  const n = createNeurochem()
  assert.equal(n.level('cortisol'), 0.2)
  assert.equal(n.level('oxytocin'), 0.3)
  for (let i = 0; i < 12; i++) { n.apply({ cortisol: 0.2 }); n.tick(60) }
  const s = n.snapshot()
  assert.ok(s.tones.cortisol > 0.2)
  assert.ok(s.levels.cortisol < s.hormones.cortisol, `适应了高皮质醇：感受到的 ${s.levels.cortisol} < 浓度 ${s.hormones.cortisol}`)
})

test('V4：无人 2 小时，去甲肾上腺素（ne）回落到 0.6 以下', () => {
  const n = createNeurochem()
  // 顶到高位：单次 apply 封顶 ±0.25，连推几把把 ne 推上去
  for (let i = 0; i < 4; i++) n.apply({ ne: 0.25 })
  const peak = n.level('ne')
  assert.ok(peak >= 0.7, `ne 顶到高位 ${peak}`)
  // 无人 2 小时（120 分钟，ne 半衰期 1h）
  n.tick(120)
  assert.ok(n.level('ne') < 0.6, `2h 后 ne=${n.level('ne')} 应 < 0.6`)
})
