// test/work-note.mjs
// 「她知道自己干过什么」的接线测试。
//
// 验收：
//   - 只有产生后果的工具（改文件/改命令/插件/定时任务）会进她的记忆
//   - 读工具（read/grep/cat/ls）不产生记忆
//   - tool/call 和 tool/result 配对，等结果来了才落（失败的动作不记）
//   - 同一文件短时间改多次只记一条
//   - 引擎没起来（brain=null）不抛、不记

import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorkNote } from '../src/work-note.js'

function mockBrain() {
  const noted = []
  return {
    noted,
    noteWork: (s) => { noted.push(s); return { id: 'n' + noted.length } },
  }
}

const call = (name, args, callId = 'c1') => ({ type: 'tool/call', data: { name, arguments: JSON.stringify(args), callId } })
const result = (callId = 'c1', text = 'ok') => ({
  type: 'tool/result',
  data: { message: { toolCallId: callId, content: [{ type: 'text', text }] } },
})

test('改文件 → 记成「改了个文件」', () => {
  const brain = mockBrain()
  const wn = createWorkNote({ brain })
  wn.onEvent(call('edit', { file_path: '<path>' }))
  wn.onEvent(result())
  assert.deepEqual(brain.noted, ['改了个文件：<path>'])
})

test('读工具不产生记忆', () => {
  const brain = mockBrain()
  const wn = createWorkNote({ brain })
  wn.onEvent(call('read', { file_path: '<path>' }))
  wn.onEvent(result())
  wn.onEvent(call('grep', { pattern: 'x', path: '/root' }))
  wn.onEvent(result())
  wn.onEvent(call('glob', { pattern: '*.js' }))
  wn.onEvent(result())
  assert.equal(brain.noted.length, 0, 'read/grep/glob 不该记')
})

test('ls / cat 这种只看的命令不记', () => {
  const brain = mockBrain()
  const wn = createWorkNote({ brain })
  for (const cmd of ['ls -la', 'cat package.json', 'grep foo', 'find . -name x']) {
    wn.onEvent(call('bash', { command: cmd }))
    wn.onEvent(result())
  }
  assert.equal(brain.noted.length, 0)
})

test('会改东西的命令记一句', () => {
  const brain = mockBrain()
  const wn = createWorkNote({ brain })
  wn.onEvent(call('bash', { command: 'rm -rf /tmp/junk && npm install' }))
  wn.onEvent(result())
  assert.equal(brain.noted.length, 1)
  assert.match(brain.noted[0], /跑了个命令/)
})

test('失败的命令不记（没成功不算干过）', () => {
  const brain = mockBrain()
  const wn = createWorkNote({ brain })
  wn.onEvent(call('bash', { command: 'npm install broken-thing' }))
  wn.onEvent(result('c1', 'npm error ... command failed'))
  assert.equal(brain.noted.length, 0)
})

test('插件操作记一句', () => {
  const brain = mockBrain()
  const wn = createWorkNote({ brain })
  wn.onEvent(call('plugin_manager', { action: 'install_bundle', target: '@local/lianxi-panel' }))
  wn.onEvent(result())
  assert.deepEqual(brain.noted, ['装了插件：@local/lianxi-panel'])
})

test('定时任务记一句', () => {
  const brain = mockBrain()
  const wn = createWorkNote({ brain })
  wn.onEvent(call('schedule_create', { title: '每晚备份记忆' }))
  wn.onEvent(result())
  assert.deepEqual(brain.noted, ['加了定时任务：每晚备份记忆'])
})

test('同一个文件短时间改多次只记一条', () => {
  const brain = mockBrain()
  const wn = createWorkNote({ brain })
  for (let i = 0; i < 5; i++) {
    wn.onEvent(call('edit', { file_path: '<path>' }, 'c' + i))
    wn.onEvent(result('c' + i))
  }
  assert.equal(brain.noted.length, 1, '五连改只记一条')
})

test('引擎没起来：不抛、不记', () => {
  const wn = createWorkNote({ brain: null })
  wn.onEvent(call('edit', { file_path: '<path>' }))
  wn.onEvent(result())
  assert.ok(true)
})

test('noteWork 抛错也不连累事件处理', () => {
  const brain = { noteWork: () => { throw new Error('炸') } }
  const wn = createWorkNote({ brain })
  wn.onEvent(call('edit', { file_path: '<path>' }))
  wn.onEvent(result())
  assert.ok(true, '不该抛')
})

test('没有 callId 的 tool/call（老事件）当场记', () => {
  const brain = mockBrain()
  const wn = createWorkNote({ brain })
  wn.onEvent({ type: 'tool/call', data: { name: 'write', arguments: '{"file_path":"<path>"}' } })
  assert.deepEqual(brain.noted, ['改了个文件：<path>'])
})
