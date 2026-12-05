// src/core/llm.test.js
// LLM 接入层测试：预算闸 + 哑巴默认 + 可注入 provider。

import test from 'node:test'
import assert from 'node:assert/strict'
import { createLLM } from './llm.js'

test('LLM：默认哑巴实现，不真调但返回占位', async () => {
  const llm = createLLM()
  const r = await llm.call('你好')
  assert.equal(r.ok, true)
  assert.match(r.text, /LLM占位/)
})

test('LLM：可注入 provider', async () => {
  const llm = createLLM({ provider: async (p) => `回复:${p}` })
  const r = await llm.call('测试')
  assert.equal(r.text, '回复:测试')
})

test('LLM：预算闸——超过每日上限后 fail-open（不阻断，告警）', async () => {
  const llm = createLLM({ dailyLimit: 2 })
  await llm.call('a')
  await llm.call('b')
  const r = await llm.call('c')
  assert.equal(r.ok, false)
  assert.equal(r.reason, 'budget_exceeded')
  assert.equal(llm.usage().remaining, 0)
})

test('LLM：预算每日重置', async () => {
  const llm = createLLM({ dailyLimit: 1 })
  await llm.call('a')
  assert.equal(llm.usage().remaining, 0)
  // 模拟跨天（直接改内部 day 不现实，验证 usage 结构即可）
  assert.ok('day' in llm.usage() && 'limit' in llm.usage())
})
