// src/memory/regions.test.js
// 脑区：天生原型区 + 发育 + 海马→皮层巩固搬家 + 活跃度 + 同区更近 + 沉默旧份（regions.js / systems.js 对齐）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { createTunnel } from './tunnel.js'
import { createSleep } from '../loop/sleep.js'
import { REGIONS, REGION, VIGOR, CLS, FADE, regionFor, productRegion, cortexFor, growStability, initialStability } from './regions.js'

const DAY = 86400e3
const HOUR = 3600e3

function rig() {
  // 10*DAY 恰好是 UTC 午夜：练习天数（practiceDays）按“哪一天”分组，
  // 不指定时区就会跟着运行机器的日界走（纽约时区下 +8h 会跨到下一天，测试假失败）。
  const clk = { t: 10 * DAY }
  const now = () => clk.t
  const tunnel = createTunnel({ now, timezone: 'UTC' })
  return { clk, tunnel, now }
}

test('脑区：8 个区；海马/杏仁核/纹状体天生就有，其余随经历长出来；杏仁核和扣带回不存内容', () => {
  assert.deepEqual(Object.keys(REGIONS).sort(), ['amygdala', 'cingulate', 'hippocampus', 'medial', 'occipital', 'prefrontal', 'striatum', 'temporal'])
  const { tunnel } = rig()
  const dev = tunnel.development.regions
  assert.deepEqual(Object.keys(dev).sort(), ['amygdala', 'hippocampus', 'striatum'], '只有天生的三块')
  assert.ok(Object.values(dev).every((d) => d.innate))
  const view = Object.fromEntries(tunnel.regionsView().map((r) => [r.key, r]))
  assert.equal(view.amygdala.stores, false)
  assert.equal(view.cingulate.stores, false)
  assert.equal(view.hippocampus.stores, true)
  assert.equal(view.temporal.developed, false, '颞叶还没长出来')
})

test('脑区归属：经历一律先进海马；加工出来的在加工它的地方；巩固后看到的去视觉区、自己想的去前额叶、别的去颞叶', () => {
  assert.equal(regionFor({ text: '今天吃了鱼' }), 'hippocampus')
  assert.equal(regionFor(null, 'temporal'), 'temporal')
  assert.equal(productRegion({ skill: true }), 'striatum')
  assert.equal(productRegion({ kind: 'self' }), 'medial')
  assert.equal(productRegion({ kind: 'lesson' }), 'prefrontal')
  assert.equal(productRegion({ kind: 'belief' }), 'prefrontal')
  assert.equal(productRegion({ kind: 'gap', open: true }), 'prefrontal')
  assert.equal(productRegion({ kind: 'gap', open: false }), 'temporal')
  assert.equal(productRegion({ semantic: true }), 'temporal')
  assert.equal(productRegion({ text: '普通经历' }), null)
  assert.equal(cortexFor({ origin: 'image' }), 'occipital')
  assert.equal(cortexFor({ origin: 'self' }), 'prefrontal')
  assert.equal(cortexFor({ origin: 'user' }), 'temporal')
})

test('发育：某种职责的第一个神经元出现时，那个区才从当时连着的区旁边长出来；先后顺序记在 development 里', () => {
  const { tunnel } = rig()
  tunnel.plant('我喜欢吃鱼', { id: 'a' })
  tunnel.plant('鱼汤很好喝', { id: 'k1', semantic: true })       // 加工出来的常识 → 颞叶，和 a 连着
  const dev = tunnel.development.regions
  assert.ok(dev.temporal, '颞叶长出来了')
  assert.equal(dev.temporal.from, 'hippocampus', '从当时连着的海马旁边长出来')
  assert.equal(dev.temporal.order, 3, '先后：前面已有三块天生的')
  assert.equal(dev.temporal.innate, undefined)
  tunnel.plant('我是个爱吃鱼的人', { id: 's1', kind: 'self', origin: 'self' })
  assert.ok(dev.medial && dev.medial.order === 4, '内侧前额叶紧接着长出来')
  assert.equal(tunnel.regionsView().find((r) => r.key === 'medial').developed, true)
})

test('巩固搬家：海马里的经历回放/隔开想起够 consolidateDays，睡觉时在皮层长出一份，旧的那份沉默（copyOf）', () => {
  const { clk, tunnel } = rig()
  tunnel.plant('我喜欢吃鱼', { id: 'a', emotion: { name: '喜', value: 0.5 } })
  tunnel.plant('鱼汤很好喝', { id: 'b' })
  assert.deepEqual(tunnel.relocate(), [], '还没巩固够，不搬')
  const a = tunnel.node('a')
  a.replays = CLS.consolidateDays - 1
  assert.deepEqual(tunnel.relocate(), [], '差一夜，不搬')
  a.replays = CLS.consolidateDays
  const moved = tunnel.relocate()
  assert.equal(moved.length, 1)
  assert.equal(moved[0].region, 'temporal')
  assert.equal(moved[0].consolidated, true)
  const home = tunnel.node(moved[0].to)
  assert.equal(home.region, 'temporal', '用户说的经历 → 颞叶')
  assert.equal(a.copyOf, home.id, '旧的那份指向新的')
  assert.equal(a.vigor, 0, '旧的那份不再活跃')
  assert.equal(home.emotion.name, '喜', '情绪标记跟着搬过去')
  assert.equal(home.copyOf, undefined)
  // 老路：新旧之间一条粗隧道，新的和新区里相似的连得很近
  const bridge = tunnel.edge(home.id, 'a')
  assert.ok(bridge, '新旧之间留一条老路')
  assert.equal(bridge.length, REGION.bridgeLength)
  assert.equal(bridge.width, REGION.bridgeWidth)
  assert.ok(bridge.grow, '老路是慢慢长出来的')
  // 皮层里的不会再搬回海马；再睡一觉不重复搬
  assert.deepEqual(tunnel.relocate(), [])
  void clk
})

test('巩固搬家：自己想的去前额叶，看到的去腹侧视觉区；隔开想起的天数也算巩固', () => {
  const { tunnel } = rig()
  tunnel.plant('我觉得他可能爱吃清淡', { id: 'self1', origin: 'self' })
  tunnel.plant('画册里那幅海边', { id: 'img1', origin: 'image' })
  tunnel.node('self1').practiceDays = 3
  tunnel.node('img1').replays = 5
  const moved = tunnel.relocate()
  const byFrom = Object.fromEntries(moved.map((m) => [m.from, m.region]))
  assert.equal(byFrom.self1, 'prefrontal')
  assert.equal(byFrom.img1, 'occipital')
  assert.ok(tunnel.development.regions.prefrontal && tunnel.development.regions.occipital, '用到的皮层区才长出来')
})

test('职责变了：练熟（skill）的搬去纹状体，不看巩固夜数；巩固得多的先搬（limit）', () => {
  const { tunnel } = rig()
  tunnel.plant('每天早上泡茶', { id: 'habit' })
  tunnel.plant('我喜欢吃鱼', { id: 'x' })
  tunnel.plant('鱼汤很好喝', { id: 'y' })
  tunnel.node('habit').skill = true
  tunnel.node('x').replays = 4
  tunnel.node('y').replays = 9
  const moved = tunnel.relocate({ limit: 2 })
  assert.equal(moved[0].region, 'striatum', '加工出来的（rank=Infinity）最先搬')
  assert.equal(moved[1].from, 'y', '巩固得多的先搬')
  assert.equal(tunnel.node('x').copyOf, undefined, 'limit 之外的下一觉再搬')
})

test('沉默的旧份：不被回放/浮现，褪得更快（copyFade），原地还在不被删除', () => {
  const { clk, tunnel } = rig()
  tunnel.plant('我喜欢吃鱼', { id: 'a' })
  tunnel.plant('鱼汤很好喝', { id: 'b' })
  tunnel.node('a').replays = 3
  const [{ to }] = tunnel.relocate()
  assert.deepEqual(tunnel.recall('喜欢吃鱼').map((n) => n.id), [to], '想起的是新的那份，沉默的旧份不浮现')
  const old = tunnel.node('a')
  const fresh = tunnel.node(to)
  old.keep = 0.8
  fresh.keep = 0.8
  clk.t += 30 * DAY
  tunnel.fade(30 * 24 * 60, { at: clk.t })
  assert.ok(old.keep < fresh.keep, `旧份褪得快：${old.keep} < ${fresh.keep}`)
  assert.ok(tunnel.node('a'), '沉默≠删除')
})

test('同区隧道更近：同一个脑区里的隧道走起来短 ×0.7，同类的事想起来快', () => {
  function reach(sameRegion) {
    const { tunnel } = rig()
    tunnel.plant('我喜欢吃鱼', { id: 'a' })
    tunnel.plant('鱼汤很好喝', { id: 'b', ...(sameRegion ? {} : { semantic: true }) })
    const t = tunnel.edge('a', 'b')
    delete t.tentative
    t.length = 5
    t.width = 8
    const active = new Map([['a', 1]])
    tunnel._spread_map(active)
    return active.get('b') || 0
  }
  const same = reach(true)
  const diff = reach(false)
  assert.ok(same > diff, `同区传得更多：${same} > ${diff}`)
})

test('活跃度：用一次亮一点，不用按 7 天半衰期暗下去；越活跃越容易被点亮', () => {
  const { clk, tunnel } = rig()
  const n = tunnel.plant('我喜欢吃鱼', { id: 'a' })
  assert.equal(tunnel.vigorOf(n), 1)
  clk.t += VIGOR.halfLifeDays * DAY
  assert.ok(Math.abs(tunnel.vigorOf(n) - 0.5) < 0.01, '7 天减半')
  tunnel.energize(n, VIGOR.read)
  assert.ok(Math.abs(n.vigor - 0.8) < 0.01, '用一次亮 0.3')
  tunnel.energize(n, 5)
  assert.equal(n.vigor, 1, '封顶 1')
  assert.equal(tunnel.vigorOf({ ...n, copyOf: 'x' }), 0, '沉默的旧份不亮')
})

test('先后：先后兴奋的两件事（2 秒~30 分钟内），隧道带上方向，先的指向后的；同一瞬间分不出先后', () => {
  function pair(gapMs) {
    const { clk, tunnel } = rig()
    tunnel.plant('我喜欢吃鱼', { id: 'a' })
    tunnel.plant('鱼汤很好喝', { id: 'b' })
    const t = tunnel.edge('a', 'b')
    tunnel.excite(tunnel.node('a'), clk.t)
    tunnel.excite(tunnel.node('b'), clk.t + gapMs)
    return (t.a === 'a' ? (t.dir || 0) : -(t.dir || 0)) + 0   // 换算成「a → b」为正（+0 规整负零）
  }
  assert.equal(pair(1000), 0, '同一瞬间（<2 秒）分不出先后')
  const near = pair(60e3)
  assert.ok(near > 0, `a 先 b 后：先的指向后的（${near}）`)
  const far = pair(25 * 60e3)
  assert.ok(far > 0 && far < near, `隔得越久偏得越少：${far} < ${near}`)
  assert.equal(pair(40 * 60e3), 0, '超过 30 分钟窗口，不算先后')
})

test('保持度：杏仁核给带情绪的事打标记，记得更牢；隔开想起涨得多；海马里的长不过上限', () => {
  assert.equal(initialStability(null), FADE.stability)
  assert.equal(initialStability({ value: 1 }), FADE.stability * (1 + FADE.emotionBoost))
  assert.equal(initialStability(null, true), FADE.stability * FADE.importantBoost)
  const n = { stability: 30 }
  assert.ok(growStability(n, { spaced: true }) > growStability(n, { spaced: false }), '隔开想起涨得多')
  const hippo = { stability: 80 }
  assert.equal(growStability(hippo, { spaced: true, hippo: true }), CLS.hippoMaxDays, '海马里的长不过 hippoMaxDays')
  const already = { stability: 200 }
  assert.equal(growStability(already, { spaced: true, hippo: true }), 200, '原来就高过上限的不往下砍，只是不再长')
  assert.ok(growStability({ stability: 80 }, { spaced: true, hippo: false }) > CLS.hippoMaxDays, '皮层里的没有这个限')

  const { clk, tunnel } = rig()
  tunnel.plant('开心的事', { id: 'joy', emotion: { name: '喜', value: 1 } })
  tunnel.plant('普通的事', { id: 'plain' })
  tunnel.node('joy').keep = 1
  tunnel.node('plain').keep = 1
  clk.t += 60 * DAY
  tunnel.fade(60 * 24 * 60, { at: clk.t })
  assert.ok(tunnel.node('joy').keep > tunnel.node('plain').keep, '带情绪的记得更牢')
})

test('没有任何连接的神经元，内容褪色更快（isolated ×1.5）', () => {
  const { clk, tunnel } = rig()
  tunnel.plant('我喜欢吃鱼', { id: 'a' })
  tunnel.plant('鱼汤很好喝', { id: 'b' })
  tunnel.plant('量子力学入门', { id: 'lonely' })
  for (const n of tunnel.nodes) n.keep = 1
  for (const t of tunnel.tunnels) delete t.tentative
  clk.t += 30 * DAY
  tunnel.fade(30 * 24 * 60, { at: clk.t })
  assert.ok(tunnel.node('lonely').keep < tunnel.node('a').keep, '孤零零的褪得快')
})

test('想起一次：推迟遗忘，隔开 6 小时才算「隔开」；按天记练习（一天想起多次只算一天）', () => {
  const { clk, tunnel } = rig()
  const n = tunnel.plant('我喜欢吃鱼', { id: 'a' })
  const s0 = n.stability
  tunnel.recollect(n, 1, clk.t + 1 * HOUR)
  const massed = n.stability
  assert.ok(massed > s0 && Math.abs(massed - s0 * FADE.massedGrowth) < 0.05, '连着想起涨得少')
  tunnel.recollect(n, 1, clk.t + 8 * HOUR)
  assert.ok(Math.abs(n.stability - massed * FADE.spacedGrowth) < 0.1, '隔开想起涨得多')
  assert.equal(n.practiceDays, 1, '同一天只算一天')
  tunnel.recollect(n, 1, clk.t + 2 * DAY)
  assert.equal(n.practiceDays, 2)
  tunnel.recollect(n, 0.5, clk.t + 3 * DAY)
  assert.equal(n.practiceDays, 2, '弱提取（k<1）不算练习')
})

test('睡眠接线：回放把被回放的事记一次夜数；够了夜数，offline 搬家；返回 moved', () => {
  const { clk, tunnel, now } = rig()
  const sleep = createSleep({ tunnel, now, config: {} })
  tunnel.plant('我喜欢吃鱼', { id: 'a', at: clk.t })
  clk.t += 2 * 60e3
  tunnel.plant('鱼汤很好喝', { id: 'b', at: clk.t })
  let last
  for (let night = 1; night <= CLS.consolidateDays; night++) {
    clk.t += 2 * 60e3
    tunnel.excite(tunnel.node('a'), clk.t)
    clk.t += 2 * 60e3
    tunnel.excite(tunnel.node('b'), clk.t)
    last = sleep.offline()
    assert.equal(tunnel.node('a').replays, night, `第 ${night} 夜被回放`)
    clk.t += DAY
  }
  assert.ok(last.moved.length >= 1, `回放够 ${CLS.consolidateDays} 夜，在皮层长出一份`)
  assert.equal(tunnel.node('a').copyOf != null || tunnel.node('b').copyOf != null, true)
  assert.ok(tunnel.nodes.some((n) => n.region === 'temporal' && !n.copyOf))
})

test('快照：节点带脑区/活跃度/稳定度/沉默标记，另给 regions 与 development', () => {
  const { tunnel } = rig()
  tunnel.plant('我喜欢吃鱼', { id: 'a', emotion: { name: '喜', value: 0.4 } })
  const s = tunnel.snapshot()
  assert.equal(s.nodes[0].region, 'hippocampus')
  assert.equal(s.nodes[0].copyOf, null)
  assert.equal(s.nodes[0].vigor, 1)
  assert.equal(s.nodes[0].emotion.name, '喜')
  assert.equal(s.regions.length, 8)
  assert.equal(s.regions.find((r) => r.key === 'hippocampus').count, 1)
  assert.ok('hippocampus' in s.development)
})
