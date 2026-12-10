// src/memory/notebook.test.js
// 本子测试：写/读/改/删 + 上限。

import test from 'node:test'
import assert from 'node:assert/strict'
import { createNotebook } from './notebook.js'

test('本子：能写、读、改', () => {
  const nb = createNotebook({ now: () => 0 })
  const p = nb.write('明天记得买牛奶')
  assert.ok(p.id, '写应有 id')
  assert.equal(nb.read(p.id).text, '明天记得买牛奶', '能读回')
  nb.edit(p.id, '明天记得买牛奶和鸡蛋')
  assert.equal(nb.read(p.id).text, '明天记得买牛奶和鸡蛋', '能改')
})

test('本子：字数/篇数上限防膨胀', () => {
  const nb = createNotebook({ now: () => 0 })
  // 写一个超长会报错（这里用正常长度验证 list 上限）
  const r = nb.write('x'.repeat(21000))
  assert.ok(r && r.error, '超字数应报错')
})

test('本子：list 按 touched 排序（最近改的在前）', () => {
  let t = 0
  const nb = createNotebook({ now: () => t })
  const a = nb.write('第一条', { at: 0 })
  t = 1000
  const b = nb.write('第二条')
  const list = nb.list()
  assert.equal(list[0].id, b.id, '最近写的应在前')
})

test('本子：state/loadState 往返，编号只增不回头（删掉的号不复用）', () => {
  const nb = createNotebook({ now: () => 5 })
  nb.write('甲'); const b = nb.write('乙'); nb.write('丙')
  nb.remove(b.id)
  const saved = JSON.parse(JSON.stringify(nb.state()))
  const u = createNotebook({ now: () => 9 })
  assert.equal(u.loadState(saved), true)
  assert.deepEqual(u.list().map((p) => p.text).sort(), ['丙', '甲'])
  assert.equal(u.write('丁').id, 'n4', '新编号接着往后，不复用已删的 n2')
})

test('本子：loadState 遇到坏数据不崩、坏的篇丢掉、上限照守', () => {
  const nb = createNotebook()
  assert.equal(nb.loadState(null), false)
  assert.equal(nb.loadState({ pieces: 'x' }), false)
  assert.equal(nb.loadState({ pieces: [null, { id: 5, text: 'x' }, { id: 'n1', text: '好的' }, { id: 'n1', text: '重号' }, { id: 'n2' }] }), true)
  assert.deepEqual(nb.list().map((p) => p.id), ['n1'], '只留下合格且不重号的')
  const big = Array.from({ length: 300 }, (_, i) => ({ id: `n${i + 1}`, text: 'x' }))
  nb.loadState({ pieces: big })
  assert.ok(nb.list().length <= 200, '篇数上限')
})
