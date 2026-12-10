// src/core/day.test.js —— 日界必须明确：给了时区按时区，没给沿用机器本地。
import test from 'node:test'
import assert from 'node:assert/strict'
import { dayKey } from './day.js'
import { createTunnel } from '../memory/tunnel.js'
import { createPsyche } from '../emotion/psyche.js'

// 2026-12-05T20:00:00Z：UTC+8 已是 12-06，纽约还是 12-05 下午
const T = Date.parse('2026-12-05T20:00:00Z')

test('dayKey：显式时区下同一瞬间属于哪一天是确定的，不受机器时区影响', () => {
  assert.equal(dayKey(T, 'UTC'), '2026-12-05')
  assert.equal(dayKey(T, 'Asia/Shanghai'), '2026-12-06')       // UTC+8：跨到第二天
  assert.equal(dayKey(T, 'America/New_York'), '2026-12-05')    // UTC-5：还在当天
  assert.equal(dayKey(T, 'Asia/Kathmandu'), '2026-12-06')      // UTC+5:45 这种半小时偏移也算对
  assert.notEqual(dayKey(T, 'Asia/Shanghai'), dayKey(T, 'America/New_York'))
  // 格式稳定：不受进程 locale/环境变化影响
  assert.match(dayKey(T, 'UTC'), /^\d{4}-\d{2}-\d{2}$/)
})

test('dayKey：不传时区沿用机器本地日界（兼容旧行为与已存数据）', () => {
  assert.equal(dayKey(T), new Date(T).toDateString())
  assert.equal(dayKey(T, null), dayKey(T))
  assert.equal(dayKey(T, ''), dayKey(T))
})

test('精神网：practiceDays 按指定时区的日界计，跨时区边界那天不会多算', () => {
  let t = T
  const sh = createTunnel({ now: () => t, timezone: 'Asia/Shanghai' })
  const a = sh.plant('我喜欢吃鱼', { id: 'a' })
  sh.recollect(a, 1, t)
  t += 3 * 3600e3                                  // 上海跨了午夜，UTC 还在 12-05
  sh.recollect(a, 1, t)
  assert.equal(a.practiceDays, 1, '上海：算同一天（同一天想起多次只算一天）')
  t += 24 * 3600e3
  sh.recollect(a, 1, t)
  assert.equal(a.practiceDays, 2, '过了一天就算第二天')

  // 同样两个时刻，用 UTC 定日界：3 小时后跨了 UTC 的午夜吗？没有 → 仍是同一天
  const u = createTunnel({ now: () => t, timezone: 'UTC' })
  const b = u.plant('我喜欢吃鱼', { id: 'b' })
  u.recollect(b, 1, T)
  u.recollect(b, 1, T + 3 * 3600e3)
  assert.equal(b.practiceDays, 1)
})

test('性格：聊天天数也按指定时区分界', () => {
  const p = createPsyche({ now: () => T, timezone: 'Asia/Shanghai' })
  p.meet()
  assert.equal(p.snapshot().chatDays, 1)
  const q = createPsyche({ now: () => T, timezone: 'Asia/Shanghai' })
  q.meet()
  q.meet()
  assert.equal(q.snapshot().chatDays, 1, '同一天聊两次只算一天')
})
