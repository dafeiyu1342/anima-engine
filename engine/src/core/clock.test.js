// src/core/clock.test.js
// 身体时钟测试：完整对齐虚穹枢 InnerClock（昼夜 24 点插值 + 睡着状态机 + 急债/慢债双尺度 + 脑力疲劳）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { createClock } from './clock.js'

// 用可变时间源，advance 每次步进 1 分钟（≤ MAX_STEP，不算缺席），驱动 clock 累积真实时间
function make(initial = 0) {
  const time = { t: initial }
  const c = createClock({ now: () => time.t })
  function advance(to) {
    while (time.t < to) {
      time.t = Math.min(time.t + 60e3, to)
      c.tick()
    }
    return time.t
  }
  return { time, c, advance }
}

// 时间常量一律写成带 Z 的 UTC 瞬间。
// 不带时区后缀的 `new Date('2026-12-05T02:00:00')` 会被解析成**运行机器的本地时间**：
// 本机是 UTC+8 时刚好等于下面配置的 Asia/Shanghai，测试就假过了；换台 UTC 的机器就全错。
const SHANGHAI = 'Asia/Shanghai'
const at = (utc) => new Date(utc).getTime()

test('身体时钟：昼夜 24 点插值——凌晨最困（正值），傍晚维持清醒区（负值）', () => {
  let t = at('2026-12-04T18:00:00Z')          // = 上海 12-05 02:00
  const night = createClock({ now: () => t, timezone: SHANGHAI })
  assert.ok(night.circadian() > 0, '凌晨 2 点应偏困（正值）')

  t = at('2026-12-05T10:00:00Z')              // = 上海 12-05 18:00
  const evening = createClock({ now: () => t, timezone: SHANGHAI })
  assert.ok(evening.circadian() < 0, '傍晚 18 点应偏清醒（负值，维持清醒区）')
  assert.ok(evening.inWakeZone(), '傍晚应处于难入睡的维持清醒区')
})

test('身体时钟：hour 返回真实几点（带时区，0~24 含分钟）', () => {
  const t = at('2026-12-05T06:30:00Z')        // = 上海 12-05 14:30
  const c = createClock({ now: () => t, timezone: SHANGHAI })
  assert.equal(c.hour(), 14.5, '14:30 应返回 14.5')
  assert.equal(c.hourOf(), 14, 'hourOf 应取整数小时')

  // 换个时区，同一瞬间就是别的钟点：证明 hour() 用的是配置的时区，不是机器时区
  const ny = createClock({ now: () => t, timezone: 'America/New_York' })
  assert.equal(ny.hour(), 1.5, '同一瞬间在纽约是 01:30（UTC-5）')
  const utc = createClock({ now: () => t, timezone: 'UTC' })
  assert.equal(utc.hour(), 6.5, '同一瞬间在 UTC 是 06:30')
})

test('身体时钟：醒着的时间按真实时间累积，长时间没 tick 记缺席（不在场）', () => {
  const { time, c, advance } = make(0)
  advance(60 * 60e3)                    // 在场 1 小时（每分钟一跳）
  assert.equal(c.snapshot().awakeHours, 1, '在场 1 小时应累计 awake=1h')

  time.t += 2 * 3600e3                  // 2 小时没 tick（远超 MAX_STEP 2 分钟）→ 不在场
  c.tick()
  assert.equal(c.snapshot().awakeHours, 1, '缺席的 2 小时不应计入醒着')
  assert.ok(c.snapshot().absentMin > 60, '缺席应累计超过 1 小时')
})

test('身体时钟：醒超过 16 小时就困（tired），困意=压力 pressure', () => {
  const { c, advance } = make(0)
  assert.equal(c.snapshot().tired, false, '刚醒不困')
  advance(20 * 3600e3)                  // 醒 20 小时（> TIRED_AFTER 16h）
  assert.equal(c.tired(), true, '醒 20 小时应困')
  assert.ok(c.pressure() >= 1, '压力应达到困阈值')
})

test('身体时钟：睡着状态机——入睡把熬过头记成急债，睡中慢慢还', () => {
  const { time, c, advance } = make(0)
  advance(20 * 3600e3)                  // 醒 20 小时 → 熬过头 4 小时
  c.fallAsleep()
  const atSleep = c.snapshot()
  assert.equal(atSleep.asleep, true, '入睡后 asleep=true')
  assert.ok(atSleep.debtHours > 0, '熬过头应记成急债')
  assert.ok(atSleep.debtHours <= 48, '急债有上限')

  // 睡 8 小时：先把"正常的醒着时长"还掉（16h×2 恢复），急债还没轮到
  advance(28 * 3600e3)
  assert.equal(c.snapshot().awakeHours, 0, '睡 8 小时应还清醒着攒的困')
  assert.equal(c.snapshot().debtHours, atSleep.debtHours, '熬过头急债要额外睡眠，8 小时不够还')

  // 再睡满 maxHours（12 小时）：熬过头的急债这一觉补回来
  advance(32 * 3600e3)
  assert.ok(c.snapshot().debtHours < atSleep.debtHours, '睡满一觉应还掉急债')

  c.wakeUp()
  assert.equal(c.snapshot().asleep, false, '醒来后 asleep=false')
  assert.equal(time.t, 32 * 3600e3)
})

test('身体时钟：脑力疲劳——费脑子攒，歇着退，睡着退得快', () => {
  const { c, advance } = make(0)
  c.exert(0.3)
  c.exert(0.3)
  assert.ok(c.snapshot().strain > 0.5, '费脑子应累积疲劳')

  advance(40 * 60e3)                    // 歇 40 分钟（两个 restHalfMinutes）
  const rested = c.snapshot().strain
  assert.ok(rested < 0.5, `歇 40 分钟疲劳应下降，实际 ${rested}`)

  c.exert(0.5)                          // 再攒点
  const beforeSleep = c.snapshot().strain
  c.fallAsleep()
  advance(40 * 60e3 + 10 * 60e3)        // 睡 10 分钟
  assert.ok(c.snapshot().strain < beforeSleep, '睡着时疲劳退得更快')
})

test('身体时钟：慢债——急债久拖沉成慢债，慢慢还（几晚才退）', () => {
  const { c, advance } = make(0)
  let cursor = 0
  for (let day = 0; day < 4; day++) {
    cursor += 20 * 3600e3
    advance(cursor)                     // 熬到 20 小时
    c.fallAsleep()
    cursor += 8 * 3600e3
    advance(cursor)                     // 睡 8 小时（不够还，急债拖着）
    c.wakeUp()
  }
  assert.ok(c.snapshot().slowHours > 0, '连续缺觉应累积慢债')
})

test('身体时钟：快照含完整时间感知字段（hour/circadian/tired/gapHours/…）', () => {
  const { c } = make(0)
  c.meet()
  const s = c.snapshot()
  for (const k of ['hour', 'circadian', 'tired', 'gapHours', 'debt', 'slow', 'strain', 'absentMin', 'asleep', 'pressure', 'load']) {
    assert.ok(k in s, `快照应含 ${k}`)
  }
})

test('身体时钟：gap 感知——长时间没见 gapHours 变大，见面后归零', () => {
  const { time, c } = make(0)
  c.meet()
  assert.equal(c.gapHours(), 0, '刚见面 gap=0')
  time.t = 5 * 3600e3
  assert.ok(Math.abs(c.gapHours() - 5) < 0.01, `gap 应约 5 小时，实际 ${c.gapHours()}`)
  c.meet()
  assert.equal(c.gapHours(), 0, '再见面 gap 归零')
})

test('身体时钟：loadState 崩溃恢复——awake/debt/slow/strain/asleep 都能写回', () => {
  const { c, advance } = make(0)
  advance(10 * 3600e3)
  c.exert(0.4)
  const saved = c.snapshot()

  const c2 = createClock({ now: () => 0 })
  c2.loadState(saved)
  const s = c2.snapshot()
  assert.equal(s.awakeHours, saved.awakeHours, 'awake 应写回')
  assert.equal(s.debtHours, saved.debtHours, 'debt 应写回')
  assert.equal(s.slowHours, saved.slowHours, 'slow 应写回')
  assert.equal(s.strain, saved.strain, 'strain 应写回')
})
