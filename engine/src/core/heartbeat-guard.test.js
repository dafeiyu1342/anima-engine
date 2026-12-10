// src/core/heartbeat-guard.test.js
// 心跳护栏：一次心跳出错不能把整个进程带走。
//
// 为什么重要：这个引擎被嵌在 DSH 面板里跑（进程是宿主的）。Node 里定时器回调抛出 =
// 未捕获异常 = **宿主直接退出**。所以 step() / tickAll() 出错只能记下来、跳过这一拍。

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { boot } from '../index.js'

test('step() 抛错：进程不退出，错误被记下，下一拍照常跑', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lianxi-heartbeat-'))
  const origError = console.error
  const logged = []
  console.error = (...args) => { logged.push(args.join(' ')) }
  let running = null
  try {
    running = boot({ dataRoot: dir })
    assert.equal(running.heartbeatErrors(), 0)
    let calls = 0
    running.brain.step = () => { calls++; throw new Error('step 炸了') }
    // 等两拍（TICK_MS = 1s）
    await new Promise((resolve) => setTimeout(resolve, 2300))
    assert.ok(calls >= 2, `心跳还在跑：${calls}`)
    assert.ok(running.heartbeatErrors() >= 2, `错误被记下：${running.heartbeatErrors()}`)
    assert.ok(logged.some((x) => x.includes('step 炸了')), '日志里有原因')
  } finally {
    console.error = origError
    if (running) running.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('tickAll() 返回的 Promise 拒绝：算错误但不退出（不能让未处理的拒绝冒到宿主）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lianxi-heartbeat2-'))
  const origError = console.error
  console.error = () => {}
  let running = null
  try {
    running = boot({ dataRoot: dir })
    running.brain.tickAll = () => Promise.reject(new Error('tickAll 炸了'))
    await new Promise((resolve) => setTimeout(resolve, 2300))
    assert.ok(running.heartbeatErrors() >= 1, `拒绝被接住并记下：${running.heartbeatErrors()}`)
  } finally {
    console.error = origError
    if (running) running.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('tickAll() 同步抛错：同样不退出', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lianxi-heartbeat3-'))
  const origError = console.error
  console.error = () => {}
  let running = null
  try {
    running = boot({ dataRoot: dir })
    running.brain.tickAll = () => { throw new Error('同步炸了') }
    await new Promise((resolve) => setTimeout(resolve, 2300))
    assert.ok(running.heartbeatErrors() >= 1, String(running.heartbeatErrors()))
  } finally {
    console.error = origError
    if (running) running.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})
