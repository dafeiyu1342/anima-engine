// src/core/speak-intent.test.js
// 说话意图通路（规格 v1.3 §3.2 + G6 有限否决权 + §3.4 三铁律）。
//
// 验收：V14（speakIntent 送达）、V17（意志力耗尽放行）、铁律③（连续否决 2 次第 3 次放行）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBrain } from './brain.js'

function fresh() {
  const dir = mkdtempSync(join(tmpdir(), 'lianxi-speak-'))
  const brain = createBrain({ dataRoot: dir })
  return { dir, brain, done: () => rmSync(dir, { recursive: true, force: true }) }
}

test('V14：speakIntent 通路——入队 → 取出 → 放行 → 送达', () => {
  const { brain, done } = fresh()
  try {
    brain.enqueueSpeak('想跟你说晚安')
    assert.equal(brain.pendingSpeak(), 1)
    const r = brain.speakIntent()
    assert.equal(r.ok, true)
    assert.equal(r.intent.text, '想跟你说晚安')
    assert.equal(r.vetoed, false)
    assert.equal(brain.pendingSpeak(), 0, '送达后队列清空')
  } finally { done() }
})

test('G6：不传 veto 默认放行（脑没说不，就放行）', () => {
  const { brain, done } = fresh()
  try {
    brain.enqueueSpeak('hi')
    const r = brain.speakIntent()
    assert.equal(r.ok, true)
    assert.equal(r.reason, 'allow')
  } finally { done() }
})

test('G6：veto 注入 → 否决，消耗意志力，意图留队首不丢弃', () => {
  const { brain, done } = fresh()
  try {
    brain.enqueueSpeak('想说')
    const r = brain.speakIntent({ veto: () => true })
    assert.equal(r.ok, false)
    assert.equal(r.vetoed, true)
    assert.equal(brain.pendingSpeak(), 1, '否决后意图留在队首，不丢弃')
    assert.equal(brain.willpower.remaining(), 2, '消耗了 1 点意志力（3 → 2）')
  } finally { done() }
})

test('铁律③：连续否决 2 次，第 3 次强制放行', () => {
  const { brain, done } = fresh()
  try {
    brain.enqueueSpeak('一句话')
    const r1 = brain.speakIntent({ veto: () => true })
    const r2 = brain.speakIntent({ veto: () => true })
    assert.equal(r1.ok, false)
    assert.equal(r2.ok, false)
    assert.equal(r1.vetoed && r2.vetoed, true, '前两次都否决')
    const r3 = brain.speakIntent({ veto: () => true })   // 还想否决
    assert.equal(r3.ok, true, '第 3 次强制放行')
    assert.equal(r3.reason, 'forced-allow')
    assert.equal(r3.intent.text, '一句话', '同一条意图被放行送达')
    assert.equal(brain.pendingSpeak(), 0)
  } finally { done() }
})

test('V17：意志力耗尽 → 放行（不再否决）', () => {
  const { brain, done } = fresh()
  try {
    brain.willpower.loadState({ limit: 1 })
    brain.enqueueSpeak('想说')
    const r1 = brain.speakIntent({ veto: () => true })
    assert.equal(r1.ok, false, '第 1 次否决，消耗唯一 1 点意志力')
    assert.equal(brain.willpower.remaining(), 0)
    const r2 = brain.speakIntent({ veto: () => true })   // 还想否决
    assert.equal(r2.ok, true, '意志力耗尽 → 放行')
    assert.equal(r2.reason, 'willpower-exhausted')
    assert.equal(r2.intent.text, '想说')
  } finally { done() }
})

test('speakIntent：队列空时返回 empty，不报错', () => {
  const { brain, done } = fresh()
  try {
    const r = brain.speakIntent()
    assert.equal(r.ok, false)
    assert.equal(r.reason, 'empty')
  } finally { done() }
})

test('否决放行后，连续否决计数清零（不跨意图累积）', () => {
  const { brain, done } = fresh()
  try {
    brain.enqueueSpeak('A')
    brain.enqueueSpeak('B')
    // 否决 A 两次
    assert.equal(brain.speakIntent({ veto: () => true }).ok, false)
    assert.equal(brain.speakIntent({ veto: () => true }).ok, false)
    // 第 3 次放行 A（铁律③），计数清零
    assert.equal(brain.speakIntent({ veto: () => true }).reason, 'forced-allow')
    // B 从新计数：默认放行
    const b = brain.speakIntent()
    assert.equal(b.ok, true)
    assert.equal(b.intent.text, 'B')
  } finally { done() }
})
