// src/core/watchdog.js
// 看门狗 + 快照 —— 崩溃防护（S8）。
//
// 快照：把大脑的可恢复状态（情绪/神经化学/身体时钟/内循环/舞台）落盘。
// 恢复：restore() 真正把这些状态写回 brain（不只读回来返回）。
// 记忆在 sqlite 里自带持久化，不需要快照。
// 真正的进程重启由 systemd/pm2 这类 supervisor 做（代码不自己重启自己）。

import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, unlinkSync, renameSync } from 'node:fs'
import { join } from 'node:path'

export function createWatchdog({ dataRoot, brain, intervalMs = 60e3 } = {}) {
  let lastBeat = Date.now()
  let snapshotTimer = null
  let seq = 0     // 同一毫秒内连拍也不会重名、不会乱序

  function snapshot() {
    const dir = join(dataRoot, 'snapshots')
    mkdirSync(dir, { recursive: true })
    const payload = JSON.stringify({
      at: Date.now(),
      emotion: brain.emotion.snapshot(),
      neurochem: brain.neurochem.snapshot(),
      clock: brain.clock.snapshot(),
      loop: brain.loop.status(),
      stage: brain.stage.snapshot(),
      sleep: brain.sleep && brain.sleep.state ? brain.sleep.state() : null,
      psyche: brain.psyche && brain.psyche.state ? brain.psyche.state() : null,
      self: brain.self && brain.self.state ? brain.self.state() : null,
      tunnel: brain.tunnel && brain.tunnel.state ? brain.tunnel.state() : null,
      recaller: brain.recaller && brain.recaller.state ? brain.recaller.state() : null,
    })
    // 原子写：先写临时文件再改名。进程死在写到一半，留下的是 .tmp（恢复时不认），不是一份坏的快照
    const name = `snapshot-${String(Date.now()).padStart(15, '0')}-${String(seq++).padStart(4, '0')}.json`
    const file = join(dir, name)
    writeFileSync(`${file}.tmp`, payload)
    renameSync(`${file}.tmp`, file)
    prune(dir, 10)
    return file
  }

  function beat() {
    lastBeat = Date.now()
  }

  function isAlive() {
    return Date.now() - lastBeat < intervalMs * 3
  }

  function start() {
    if (snapshotTimer) return { ok: true }
    snapshotTimer = setInterval(() => {
      try { snapshot() } catch (cause) { console.error('[watchdog] 快照失败：', cause) }
    }, intervalMs)
    if (typeof snapshotTimer.unref === 'function') snapshotTimer.unref()   // 快照定时器不该拖住进程退出
    return { ok: true }
  }

  function stop() {
    if (snapshotTimer) clearInterval(snapshotTimer)
    snapshotTimer = null
  }

  // 真正恢复：把快照写回各子系统。
  // 从最新的往旧的试：最新那份坏了（盘满、被截断）就退到上一份，不让启动因为一份坏快照失败。
  function restore(dataRoot2 = dataRoot) {
    const dir = join(dataRoot2, 'snapshots')
    if (!existsSync(dir)) return { ok: false, reason: 'no_snapshots' }
    const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort().reverse()
    if (!files.length) return { ok: false, reason: 'no_snapshots' }
    let skipped = 0
    for (const file of files) {
      let snap
      try {
        snap = JSON.parse(readFileSync(join(dir, file), 'utf8'))
      } catch {
        skipped++
        continue
      }
      // 写回各子系统（存在 loadState 才调用）
      if (snap.emotion && brain.emotion.loadState) brain.emotion.loadState(snap.emotion)
      if (snap.neurochem && brain.neurochem.loadState) brain.neurochem.loadState(snap.neurochem)
      if (snap.clock && brain.clock.loadState) brain.clock.loadState(snap.clock)
      if (snap.loop && brain.loop.loadState) brain.loop.loadState(snap.loop)
      if (snap.sleep && brain.sleep && brain.sleep.loadState) brain.sleep.loadState(snap.sleep)
      if (snap.psyche && brain.psyche && brain.psyche.loadState) brain.psyche.loadState(snap.psyche)
      if (snap.self && brain.self && brain.self.loadState) brain.self.loadState(snap.self)
      if (snap.tunnel && brain.tunnel && brain.tunnel.loadState) brain.tunnel.loadState(snap.tunnel)
      // 浮现状态（当下情境/抑制连接/话到嘴边/余温）引用精神网的节点，必须在精神网恢复之后
      if (snap.recaller && brain.recaller && brain.recaller.loadState) brain.recaller.loadState(snap.recaller)
      return { ok: true, restoredAt: snap.at, file, skipped }
    }
    return { ok: false, reason: 'all_snapshots_corrupt', skipped }
  }

  return { snapshot, beat, isAlive, start, stop, restore, lastBeat: () => lastBeat }
}

function prune(dir, keep) {
  const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort()
  while (files.length > keep) {
    unlinkSync(join(dir, files.shift()))
  }
}
