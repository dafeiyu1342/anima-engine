// src/core/bedtime.test.js
// 道晚安检测：宁可漏判，不误判。

import test from 'node:test'
import assert from 'node:assert/strict'
import { detectBedtime } from './bedtime.js'

test('明确的道晚安 → 该睡', () => {
  for (const s of ['晚安', '晚安啦', '我去睡了', '我先睡了', '去睡了', '睡觉了', '睡了', '要睡了', '先睡了，明天见', '睡觉']) {
    assert.ok(detectBedtime(s), `「${s}」该触发入睡`)
  }
})

test('提「睡」但不是现在要睡 → 不睡', () => {
  for (const s of ['我昨晚没睡好', '昨晚没睡', '还没睡', '睡不着', '不想睡', '别睡了', '睡不好', '我睡醒了', '不困', '昨天睡到很晚']) {
    assert.equal(detectBedtime(s), false, `「${s}」不该触发`)
  }
})

test('问句 → 不睡（是关心，不是道晚安）', () => {
  for (const s of ['睡了吗', '怎么还不睡', '你不睡吗？', '晚安了吗']) {
    assert.equal(detectBedtime(s), false, `「${s}」不该触发`)
  }
})

test('太长的句子 → 不睡（不是单纯道晚安）', () => {
  assert.equal(detectBedtime('晚安，今天工作辛苦了一整天，早点休息，明天还要早起开会，别忘了带电脑'), false)
})

test('空 / 无关 → 不睡', () => {
  for (const s of ['', '在吗', '今天天气怎么样', '   ']) {
    assert.equal(detectBedtime(s), false)
  }
})
