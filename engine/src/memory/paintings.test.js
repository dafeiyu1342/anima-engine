// src/memory/paintings.test.js
// 画册测试：存画 + 列表。

import test from 'node:test'
import assert from 'node:assert/strict'
import { createPaintings } from './paintings.js'

test('画册：能存画、能列表', () => {
  let t = 0
  const ps = createPaintings({ now: () => t })
  ps.add({ prompt: '一只猫', url: 'https://x.com/cat.png' })
  assert.equal(ps.list().length, 1)
  assert.equal(ps.list()[0].prompt, '一只猫')
  assert.equal(ps.snapshot().count, 1)
})

test('画册：没画时为空（面板显示还没画过）', () => {
  const ps = createPaintings()
  assert.equal(ps.snapshot().count, 0)
  assert.deepEqual(ps.list(), [])
})
