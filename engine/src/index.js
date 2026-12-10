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

  // 工作模式 = 睡着：重启时 workMode 已经是 true（没有「变化」，saveConfig 联动不触发），
  // 这里补上——工作模式开着，她就该睡着、听不到。不跑整理链（forceAsleep）。
  if (brain.config?.workModeEnabled === true && !brain.clock?.snapshot()?.asleep) {
    brain.forceAsleep?.()
  }

  // 注意：不再注册 window:message 监听器 —— brain.receive() 已经负责
  // 把消息 push 进舞台；再注册会导致同一条消息被 push 两次（重复写入）。

  // 统一主循环时钟
  // 一次心跳出错不能把整个进程带走：嵌在宿主里（DSH 面板）时，未捕获异常 = 宿主退出。
  // 出错就记下来、跳过这一拍，下一拍照常。
  let heartbeatErrors = 0
  const heartbeat = setInterval(() => {
    try {
      brain.step()                      // 上台的事 brain.step() 自己会广播 stage:focus（原来这里再广播一次，每件事面板会看到两遍）
    } catch (cause) {
      heartbeatErrors++
      console.error('[heartbeat] step 出错（跳过这一拍）：', cause)
    }
    try {
      const p = brain.tickAll()  // 心跳驱动（单写者串行链已排队；fire-and-forget 即可，不需要等）
      if (p && typeof p.catch === 'function') {
        p.catch((cause) => { heartbeatErrors++; console.error('[heartbeat] tickAll 出错（不影响下一拍）：', cause) })
      }
    } catch (cause) {
      heartbeatErrors++
      console.error('[heartbeat] tickAll 同步出错：', cause)
    }
  }, TICK_MS)

  return {
    brain,
    restored,
    heartbeatErrors: () => heartbeatErrors,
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
    console.log(`[lianxi] 收到 ${signal}：已存快照并停止`)
    process.exit(0)
  }
  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  console.log(`[lianxi] 已启动，数据目录：${defaultDataRoot()}；${running.restored.ok ? '已从快照恢复' : '没有可恢复的快照，按全新状态启动'}`)
}
