// src/stage/stage.js
// 舞台（全局工作空间）——单实例大脑的注意力焦点。
//
// 当前语义（诚实、最小正确）：
//   - 所有窗口输入进候选队列（同时接收）
//   - step() 每次从队列取一件、上台、返回它（串行处理，一次一件）
//   - 处理完即下台，下一次 step 取下一件 —— 绝不重复返回同一件
//   - interrupt() 把某件事插到队首（供后续"重要事件打断"用）
//
// 注意：虚穹枢的「惯性 / 越占越腻 / 注意力竞争」是精细的注意力调度，
// 尚未实现（之前用 HOLD/DECAY 试图模拟，结果导致同一 item 被卡住重复
// 返回 25 次，已移除）。等串行调度稳定后再加优先级竞争，不提前硬塞。

export function createStage({ now = Date.now } = {}) {
  let current = null     // 当前正在处理的一件
  let candidates = []    // 候选队列

  function push(candidate) {
    candidates.push({ ...candidate, ts: now() })
  }

  function step() {
    if (candidates.length === 0) {
      current = null
      return null
    }
    const next = candidates.shift()
    current = { ...next, since: now() }
    return current  // 每次都是新的一件，处理完即下台
  }

  function currentItem() {
    return current
  }

  function interrupt(item) {
    // 插到队首：下一件优先处理它
    candidates.unshift({ ...item, ts: now() })
  }

  function pending() {
    return candidates.length
  }

  function snapshot() {
    return {
      current: current ? { ...current } : null,
      pending: candidates.length,
    }
  }

  return { push, step, currentItem, interrupt, pending, snapshot }
}
