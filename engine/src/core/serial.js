// src/core/serial.js
// 单写者串行链（规格 v1.3 Q3）。
//
// 等价 async-mutex 的 Mutex.runExclusive，零依赖：所有会写状态/库的入口
// （receive 收消息、tickAll 心跳）排进同一条 promise 链，保证同一时刻只有一个在跑。
// sqlite 本身开 WAL + busy_timeout 兜底；这条链是「脑侧单写者」这个不变量本身。
//
// 参照 companion-core host.js 的 serial()（单写者 promise 链），语义完全一致。

export function createSerial() {
  let tail = Promise.resolve()

  /**
   * 把 fn 排到链尾执行，返回它的结果（promise）。
   * 前一个无论成功还是抛错，链都不会断——错误由调用方处理，下一个照常跑。
   * @template T
   * @param {() => T | Promise<T>} fn
   * @returns {Promise<T>}
   */
  function run(fn) {
    const p = tail.then(() => fn())
    // 吞掉结果与错误，让 tail 永远指向「已 settle」的 promise，链不断
    tail = p.then(() => {}, () => {})
    return p
  }

  return { run }
}
