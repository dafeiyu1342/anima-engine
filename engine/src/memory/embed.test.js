// src/memory/embed.test.js
// 嵌入测试：量化往返 + fail-open 降级 + 语义召回。

import test from 'node:test'
import assert from 'node:assert/strict'
import { createEmbedder, quantize, fromRow, toRow, MEANING } from './embed.js'

test('embed：int8 量化往返不丢信息', () => {
  const arr = [0.1, -0.5, 0.9, 0.0, -0.3]
  const { q, s } = quantize(arr)
  assert.ok(q instanceof Int8Array)
  assert.ok(s > 0)
  // 往返：q * s 应近似原值
  for (let i = 0; i < arr.length; i++) {
    assert.ok(Math.abs(q[i] * s - arr[i]) < Math.abs(arr[i]) * 0.05 + 0.01, '量化误差应在 5% 内')
  }
})

test('embed：模型不可用 → near 返回 null（fail-open，不崩）', async () => {
  const embedder = createEmbedder({
    root: '/tmp/no-model',
    load: async () => { throw new Error('model not installed') },
  })
  const r = await embedder.near([{ id: 'x', content: 'abc' }], '查询')
  assert.equal(r, null, '模型不可用应返回 null 让调用方降级')
  const s = embedder.status()
  assert.equal(s.ready, false)
  assert.ok(s.broken, '应记录 broken 原因')
})

test('embed：注入可用模型 → index 能建向量、near 不抛错', async () => {
  const DIM = 512
  const fakeModel = async (texts) => ({
    tolist: () => texts.map(() => Array(DIM).fill(0.05)),  // 常量向量，方向一致
  })
  const embedder = createEmbedder({ root: '/tmp/fake', load: async () => fakeModel })
  const items = [{ id: 'a', content: '我喜欢吃鱼' }]
  const n = await embedder.index(items)
  assert.equal(n, 1, '应建 1 条向量')
  const near = await embedder.near(items, '鱼')
  // 模型可用，near 不返回 null（召回空不空取决于模型质量，这里只验证不崩）
  assert.notEqual(near, null, '模型可用时 near 不应返回 null')
  assert.equal(embedder.status().vectors, 1, '向量数应=1')
})
