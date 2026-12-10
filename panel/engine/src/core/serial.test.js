// src/core/serial.test.js
// 单写者串行链（规格 v1.3 Q3）：receive / tickAll 两个入口排进同一条 promise 链，
// 保证同一时刻只有一个在写。这里验的是 serial 本身的语义。

import test from 'node:test'
import assert from 'node:assert/strict'
import { createSerial } from './serial.js'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

test('串行：并发的两个任务，第二个等第一个彻底跑完才动（不交错）', async () => {
  const serial = createSerial()
  const order = []
  await Promise.all([
    serial.run(async () => {
      order.push('a1')
      await sleep(20)
      order.push('a2')
    }),
    serial.run(async () => {
      order.push('b1')
    }),
  ])
  assert.deepEqual(order, ['a1', 'a2', 'b1'], '第二个必须等第一个收尾，不能插进去')
})

test('串行：前一个抛错，链不断，下一个照常跑', async () => {
  const serial = createSerial()
  const first = serial.run(async () => { throw new Error('boom') })
  const second = serial.run(async () => 'ok')
  await assert.rejects(first, /boom/, '错误原样抛给调用方')
  assert.equal(await second, 'ok', '但链没断，下一个照常执行')
})

test('串行：返回值正确传递', async () => {
  const serial = createSerial()
  assert.equal(await serial.run(() => 42), 42)
  assert.equal(await serial.run(async () => 'hi'), 'hi')
})

test('串行：同步任务也按顺序（不因为同步就抢先）', async () => {
  const serial = createSerial()
  const order = []
  const p1 = serial.run(() => { order.push(1) })
  const p2 = serial.run(() => { order.push(2) })
  const p3 = serial.run(() => { order.push(3) })
  await Promise.all([p1, p2, p3])
  assert.deepEqual(order, [1, 2, 3])
})

test('串行：receive 与 tickAll 走同一条链（brain 里两个入口共享一个 serial）', async () => {
  // 这是 Q3 的落点：两个入口如果共享同一串 serial，就能保证不交错。
  // 这里用两个入口模拟：一个「慢」的 tickAll 和一个「快」的 receive，验证快的不插队。
  const serial = createSerial()
  const log = []
  const tickAll = () => serial.run(async () => { log.push('tick开始'); await sleep(15); log.push('tick结束') })
  const receive = () => serial.run(() => { log.push('receive') })
  const pTick = tickAll()
  const pReceive = receive()   // 在 tick 没跑完时进来
  await Promise.all([pTick, pReceive])
  assert.deepEqual(log, ['tick开始', 'tick结束', 'receive'], 'receive 排在 tick 之后，不插进 tick 中间')
})
