// src/core/tz.js
// 带时区的时间格式化：把 Intl.DateTimeFormat 缓存起来。
//
// 原来 clock.hour() / dayKey() / llm.localDayKey() 每次调用都 new 一个 Intl.DateTimeFormat。
// 浸泡测试里量到：配了时区，每次心跳构造 61 个（clock.hour() 被 pressure()/circadian() 等反复调用），
// 而且进程内存只在配了时区时才一天天往上涨（没配时区：58 → 72 MB 持平；配了：65 → 253 MB，两天）。
// 格式化器只和 (locale, 时区, 选项) 有关，构造一次就够。

const cache = new Map()
const MAX = 64   // 时区名来自配置，种类很少；防万一被乱传撑大

/**
 * 取一个格式化器（同样的 locale / 选项 / 时区只构造一次）。
 * 时区名不合法时 Intl 会抛 RangeError——抛出来，不缓存失败（和原来每次 new 时一样）。
 */
export function formatter(locale, options) {
  const key = `${locale}|${JSON.stringify(options)}`
  let f = cache.get(key)
  if (!f) {
    f = new Intl.DateTimeFormat(locale, options)
    if (cache.size >= MAX) cache.clear()
    cache.set(key, f)
  }
  return f
}

/** 某时区此刻的钟点（0~24，带分钟）。 */
export function hourIn(ts, timeZone) {
  const parts = formatter('en-US', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(ts))
  // hour12:false 在个别环境会把午夜写成 24：取模归到 0~23
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0')
  return h + m / 60
}

/** 某时区的 YYYY-MM-DD。 */
export function dateIn(ts, timeZone) {
  return formatter('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ts))
}

/** 某时区的 { year, month, day } 三段（字符串）。 */
export function ymdIn(ts, timeZone) {
  const parts = formatter('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ts))
  const g = (t) => parts.find((p) => p.type === t)?.value ?? '0'
  return { year: g('year'), month: g('month'), day: g('day') }
}

/** 清空缓存（测试用）。 */
export function _resetForTest() { cache.clear() }

/** 缓存里有几个格式化器（测试用）。 */
export function _cacheSize() { return cache.size }
