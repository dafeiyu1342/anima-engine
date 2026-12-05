// src/core/clock.js
// 身体时钟 —— 完整对齐虚穹枢 InnerClock（clock.js 的语义逐条移植）。
//
// 和用户活在同一个时间里：几点就是真实的几点，一小时就是真实的一小时。
// 程序关着的那段，它不在场：不算醒着，也不算睡着。
//
// 移植的机制（对应虚穹枢 clock.js 常量/方法）：
//   - MAX_STEP：两次心跳隔得比这久 = 程序关了/电脑睡了，这段不在场（running=0，不攒醒着时长）
//   - CIRCADIAN.byHour：每个整点的「困意偏移」24 点插值（正值=更困）；wakeZone 维持清醒区（难入睡）
//   - SLEEP.recovery：睡一小时消两小时醒着攒的困；pressure 退到 wakeAt 以下自然醒，最多 maxHours
//   - DEBT：急债（熬过头部分，睡一整觉能还）+ 慢债（急债久拖沉下，几晚才退）；补一觉补不回连着几天的缺觉
//   - STRAIN：脑力疲劳 0~1，费脑子攒，歇/睡慢慢退；让人累，不让人困
//   - pressure()/load()/tired()/restedEnough()/inWakeZone() 全套
//
// 与虚穹枢的差异（接口层，非机制层）：
//   - tick() 用注入的 now() 绝对时间戳驱动（等价原版 tick(now)），dtMin 参数保留但不用于 awake 累积
//   - 额外暴露 meet()/gapHours()/hourOf()/awakeHours()/snapshot()/loadState()（Anima 时间感知 + 崩溃恢复）

import { focusOf } from '../self/self.js'

const MINUTE = 60e3
const HOUR = 3600e3
const MAX_STEP = 2 * MINUTE        // 两次心跳隔得比这久，说明程序关了，这段不在场
const TIRED_AFTER = 16 * HOUR      // 醒着这么久就困了

// 昼夜（过程 C）：凌晨四五点最困；午饭后小低谷；傍晚到睡前两三个小时最清醒（维持清醒区）。
// 每个整点的困意偏移，单位和睡意相同，中间按分钟插值。
const CIRCADIAN = {
  byHour: [0.1, 0.15, 0.2, 0.24, 0.25, 0.25, 0.2, 0.1, 0, -0.08, -0.12, -0.12, -0.08, -0.02, 0.02, -0.02, -0.1, -0.16, -0.2, -0.25, -0.25, -0.2, -0.08, 0.02],
  wakeZone: -0.18, // 比这还清醒的时段，困意没到很高就睡不着
}

// 睡觉：睡一小时消掉两小时醒着攒的困（16 小时要睡 8 小时）；困意退到 wakeAt 以下自然醒，最多睡 maxHours
const SLEEP = { recovery: 2, wakeAt: 0.15, maxHours: 12 }

// 欠的觉两个时间尺度：熬过头先记急债，睡一整觉能还上；急债久拖沉成慢债（几天积，几晚退）
const DEBT = { payRate: 1, max: 2 * TIRED_AFTER, slowBuildDays: 3, slowRepayDays: 2, slowWeight: 0.5 }

// 脑力疲劳 0~1：费脑子攒，歇着慢慢退，睡着退得快。让人累，不让人困
const STRAIN = { restHalfMinutes: 20, asleepHalfMinutes: 5, weight: 0.6 }

export function createClock({ now = Date.now, timezone = null, tireless = false } = {}) {
  const started = now()
  let lived = 0     // 实际在场了多久（ms）
  let awake = 0     // 上次睡醒后，醒着过了多久（ms）
  let debt = 0      // 欠的觉·急债（ms）
  let slow = 0      // 欠的觉·慢债（ms）
  let strain = 0    // 脑力疲劳 0~1
  let last = now()  // 上次心跳的真实时间
  let asleep = false
  let lastSeen = now()  // 上次和用户对话的时间（gap 时间感知，Anima 扩展）
  let absentMin = 0     // 累计不在场（分钟，Anima 扩展）

  /** 现在几点（0~24，带分钟）：真实的几点。 */
  function hour() {
    const d = new Date(now())
    if (timezone) {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone, hour: '2-digit', minute: '2-digit', hour12: false,
      }).formatToParts(d)
      const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0')
      const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0')
      return h + m / 60
    }
    return d.getHours() + d.getMinutes() / 60
  }

  /** 整数小时（0~23），brain 深度整理时刻判定用。 */
  function hourOf() {
    return Math.floor(hour()) % 24
  }

  /** 昼夜带来的困意偏移（正值=更困）。 */
  function circadian() {
    const h = hour()
    const i = Math.floor(h) % 24
    const k = h - Math.floor(h)
    return CIRCADIAN.byHour[i] * (1 - k) + CIRCADIAN.byHour[(i + 1) % 24] * k
  }

  /** 正处在傍晚那段最清醒、难入睡的时候。 */
  function inWakeZone() {
    return circadian() <= CIRCADIAN.wakeZone
  }

  /** 睡意：醒了多久 + 欠的觉（急债 + 一部分慢债）/ 该困的时长，再加昼夜。1 就是困了。 */
  function pressure() {
    if (tireless) return 0
    return Math.max(0, (awake + debt + DEBT.slowWeight * slow) / TIRED_AFTER + circadian())
  }

  function tired() {
    return pressure() >= 1
  }

  /** 累：困意加上脑力疲劳。决定注意力和精神，不决定什么时候睡。 */
  function load() {
    if (tireless) return 0
    return pressure() + STRAIN.weight * strain
  }

  /** 睡够了：困意退下去，自己会醒。 */
  function restedEnough() {
    return pressure() < SLEEP.wakeAt
  }

  /** 注意力（前额叶）：累了最先不灵——困意 + 脑力疲劳到一半开始掉，最差时只剩一半。 */
  function focus() {
    return focusOf(load())
  }

  /** 醒了多久（小时）。 */
  function awakeHours() {
    return awake / HOUR
  }

  /** 距离上次见面多久（小时）。 */
  function gapHours() {
    return (now() - lastSeen) / HOUR
  }

  /** 见面了：重置 gap 感知。 */
  function meet() {
    lastSeen = now()
  }

  function tick() {
    const t = now()
    const step = t - last
    last = t
    // 超过 MAX_STEP 的部分不在场：不算醒着，也不算睡着（程序关了/电脑睡了）
    const running = step > 0 && step <= MAX_STEP ? step : 0
    if (step > MAX_STEP) absentMin += (step - MAX_STEP) / MINUTE
    lived += running

    if (tireless) {
      // 没开精力与困意：不攒困、不累
    } else if (!asleep) {
      awake += running
    } else {
      // 睡着：先消醒着攒的困，消完了再慢慢还欠的觉
      let pay = running * SLEEP.recovery
      const fromAwake = Math.min(awake, pay)
      awake -= fromAwake
      pay -= fromAwake
      if (pay > 0) debt = Math.max(0, debt - (pay / SLEEP.recovery) * DEBT.payRate)
    }

    // 慢债慢慢跟着急债走：急债高时积起来，急债还清后慢慢退
    if (running && !tireless) {
      const target = debt + Math.max(0, awake - TIRED_AFTER)
      const days = target > slow ? DEBT.slowBuildDays : DEBT.slowRepayDays
      slow = Math.max(0, slow + (target - slow) * (1 - Math.exp(-running / (days * 24 * HOUR))))
    }

    // 脑力疲劳慢慢退，睡着时退得快
    if (running && strain) {
      const half = (asleep ? STRAIN.asleepHalfMinutes : STRAIN.restHalfMinutes) * MINUTE
      strain = round3(strain * 0.5 ** (running / half))
    }
    return snapshot()
  }

  /** 费了一点脑子。 */
  function exert(amount) {
    if (amount > 0 && !tireless) strain = round3(Math.min(1, strain + amount))
  }

  /** 睡着了：熬过头的那部分记成急债。 */
  function fallAsleep() {
    tick()
    const overtime = Math.max(0, awake - TIRED_AFTER)
    debt = Math.min(DEBT.max, debt + overtime)
    awake -= overtime
    asleep = true
  }

  function wakeUp() {
    tick()
    asleep = false
  }

  function snapshot() {
    return {
      hour: round3(hour()),
      circadian: round3(circadian()),
      tired: tired(),
      sleepiness: round3(pressure()),
      pressure: round3(pressure()),
      load: round3(load()),
      focus: focus(),            // 注意力（前额叶）：累了最先不灵
      strain,
      fatigue: strain,           // 旧名，保留兼容
      debt: round1(debt / HOUR),          // 急债（小时）
      debtHours: round1(debt / HOUR),
      debtMs: Math.round(debt),
      slow: round1(slow / HOUR),          // 慢债（小时）
      slowHours: round1(slow / HOUR),
      slowMs: Math.round(slow),
      absentMin,
      awakeHours: round1(awake / HOUR),
      awakeMs: Math.round(awake),
      gapHours: round1(gapHours()),
      asleep,
      livedHours: round1(lived / HOUR),
      livedMs: Math.round(lived),
      inWakeZone: inWakeZone(),
      restedEnough: restedEnough(),
    }
  }

  function loadState(s) {
    if (!s) return snapshot()
    if (Number.isFinite(Number(s.awakeMs))) awake = Number(s.awakeMs)
    else if (Number.isFinite(Number(s.awakeHours))) awake = Number(s.awakeHours) * HOUR
    if (Number.isFinite(Number(s.debtMs))) debt = Number(s.debtMs)
    else if (Number.isFinite(Number(s.debtHours))) debt = Number(s.debtHours) * HOUR
    if (Number.isFinite(Number(s.slowMs))) slow = Number(s.slowMs)
    else if (Number.isFinite(Number(s.slowHours))) slow = Number(s.slowHours) * HOUR
    if (Number.isFinite(Number(s.livedMs))) lived = Number(s.livedMs)
    else if (Number.isFinite(Number(s.livedHours))) lived = Number(s.livedHours) * HOUR
    strain = clamp(Number(s.strain ?? s.fatigue) || 0, 0, 1)
    absentMin = Math.max(0, Number(s.absentMin) || 0)
    asleep = !!s.asleep
    if (Number.isFinite(Number(s.lastSeen))) lastSeen = Number(s.lastSeen)
    if (Number.isFinite(Number(s.last))) last = Number(s.last)
    return snapshot()
  }

  return {
    hour, hourOf, circadian, inWakeZone, pressure, tired, load, focus, restedEnough,
    awakeHours, gapHours, meet, tick, exert, fallAsleep, wakeUp, snapshot, loadState,
  }
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v))
}
function round1(v) {
  return Math.round(v * 10) / 10
}
function round3(v) {
  return Math.round(v * 1000) / 1000
}
