// src/loop/boredom.test.js
// 无聊驱动测试：没被抓住就涨、被抓住就退、到阈值想找新鲜的。

import test from 'node:test'
import assert from 'node:assert/strict'
import { createBoredom } from './boredom.js'

test('无聊：没被抓住时随时间涨', () => {
  let t = 0
  const b = createBoredom({ now: () => t })
  b.setEngagement(0)  // 完全没被抓住
  t = 3600e3  // 1 小时
  b.tick()
  const s = b.snapshot()
  assert.ok(s.bored > 0.4, `1小时完全无聊应涨到0.4以上，实际 ${s.bored}`)
})

test('无聊：被抓住后退（relief）', () => {
  let t = 0
  const b = createBoredom({ now: () => t })
  b.setEngagement(0)
  t = 3600e3
  b.tick()  // 先涨起来
  // 被抓住
  b.setEngagement(1)
  t += 5 * 60e3  // 5 分钟
  b.tick()
  const after = b.snapshot().bored
  assert.ok(after < 0.5, '被抓住后无聊应退')
})

test('无聊：到阈值想找点新鲜的', () => {
  let t = 0
  const b = createBoredom({ now: () => t })
  b.setEngagement(0)
  // 连续 2 小时完全无聊
  for (let i = 0; i < 2; i++) {
    t += 3600e3
    b.tick()
  }
  assert.equal(b.wantsNovelty(), true, '无聊到阈值应想找点新鲜的')
})
