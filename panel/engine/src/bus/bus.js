// src/bus/bus.js
// 事件总线 —— 跨窗口实时感知的通道。
//
// 与舞台的分工：
//   - bus：负责「接收」所有窗口事件 + 「通知」订阅者（实时感知）
//   - stage：负责「处理」（一个时刻处理一件）
//
// 不是「广播给每个窗口各自处理」，而是「所有事件进总线 → 舞台挑一件处理」。
// 这样从设计上消掉广播风暴（虚穹枢舞台唯一性的落地）。

export function createBus() {
  const listeners = new Map()  // type -> Set<fn>

  function on(type, fn) {
    if (!listeners.has(type)) listeners.set(type, new Set())
    listeners.get(type).add(fn)
    return () => listeners.get(type)?.delete(fn)
  }

  function emit(type, payload) {
    const set = listeners.get(type)
    if (!set) return
    for (const fn of [...set]) {
      try {
        fn(payload)
      } catch (e) {
        console.error(`[bus] listener error on "${type}":`, e)
      }
    }
  }

  function once(type, fn) {
    const off = on(type, (p) => { off(); fn(p) })
    return off
  }

  function listenerCount(type) {
    return listeners.get(type)?.size ?? 0
  }

  return { on, once, emit, listenerCount }
}
