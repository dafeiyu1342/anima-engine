// src/core/day.js
// 「哪一天」的判定 —— 日界必须明确，不能悄悄跟着运行机器的时区走。
//
// 背景：代码里几处按天做的事（练习天数、聊天天数、每日 musing 计数、每日深度整理日闸）
// 原来直接用 new Date().toDateString()，那是**机器本地日界**：同一瞬间在 UTC+8 和 UTC-5
// 是不同的一天，测试换台机器就会假过或假失败。
//
// 规则：
//   - 传了 timezone（IANA 名，和 config.timezone 同源）→ 用那个时区的日界
//   - 没传 → 保持机器本地日界（兼容既有行为与已存数据，不静默改变语义）

/**
 * @param {number} at - 时刻（ms）
 * @param {string|null} [timezone] - IANA 时区名；null/空 = 机器本地（沿用旧行为）
 * @returns {string} 作为分组键的“哪一天”
 */
import { dateIn } from './tz.js'

export function dayKey(at, timezone = null) {
  if (!timezone) return new Date(at).toDateString()
  // en-CA 给出 YYYY-MM-DD；固定格式，不受 locale 影响（格式化器缓存在 tz.js，不每次新建）
  return dateIn(at, timezone)
}
