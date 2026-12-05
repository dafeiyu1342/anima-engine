// src/index.js
// 引擎入口 —— 单实例大脑的启动点。
//
// 主循环：1 秒统一时钟（不是 100ms 忙等）：
//   - 每秒调 step() 处理舞台（新上台才产生事件，稳态不重复）
//   - 每秒调 tickAll() 驱动情绪/神经化学/身体时钟/内循环随真实时间演化

import { pathToFileURL } from 'node:url'
import { createBrain } from './core/brain.js'
import { defaultDataRoot } from './core/config.js'

const TICK_MS = 1000

export function boot(options = {}) {
  const brain = createBrain(options)

  // 崩溃恢复：把上次的快照写回（情绪/神经化学/身体时钟/欲望/性格/自我/精神网）。
  // 没有快照就是第一次启动；快照坏了退到上一份；任何失败都不能让启动失败。
  let restored = { ok: false, reason: 'not_run' }
  try {
    restored = brain.watchdog.restore()
  } catch (cause) {
    console.error('[boot] 快照恢复失败，按全新状态启动：', cause)
  }
  // 定时快照（默认每分钟；记忆本体在 sqlite 里自带持久化，这里存的是随时间演化的状态）
  brain.watchdog.start()

  // 注意：不再注册 window:message 监听器 —— brain.receive() 已经负责
  // 把消息 push 进舞台；再注册会导致同一条消息被 push 两次（重复写入）。

  // 统一主循环时钟
  const heartbeat = setInterval(() => {
    const item = brain.step()
    if (item) {
      brain.bus.emit('stage:focus', item)
    }
    brain.tickAll()  // 驱动随时间演化（情绪回落/身体时钟/内循环）
  }, TICK_MS)

  return {
    brain,
    restored,
    stop() {
      clearInterval(heartbeat)
      brain.watchdog.stop()
      try { brain.watchdog.snapshot() } catch { /* 最后一份快照写不下也不能让停机失败 */ }
    },
  }
}

export { createBrain }

// 直接运行（`node src/index.js` / `npm start`）时独立启动；被别处 import（面板、测试）时不会自动启动。
// 收到 SIGINT / SIGTERM：停主循环、存最后一份快照、正常退出（退出码 0）。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const running = boot()
  let stopping = false
  const shutdown = (signal) => {
    if (stopping) return
    stopping = true
    running.stop()
    console.log(`[anima] 收到 ${signal}：已存快照并停止`)
    process.exit(0)
  }
  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  console.log(`[anima] 已启动，数据目录：${defaultDataRoot()}；${running.restored.ok ? '已从快照恢复' : '没有可恢复的快照，按全新状态启动'}`)
}
