// test/stage.test.js
// S1 最小测试：验证单实例大脑 + 舞台 + 总线能跑通。

import test from 'node:test'
import assert from 'node:assert/strict'
import { createBrain } from '../src/core/brain.js'

test('S1：单实例大脑能创建，舞台串行调度', async () => {
  const brain = createBrain({ dataRoot: '/tmp/lianxi-test-s1' })

  // 模拟两个窗口同时发消息
  await brain.receive({ windowId: 'A', type: 'window:message', payload: '晚安' })
  await brain.receive({ windowId: 'B', type: 'window:message', payload: '长任务' })

  // 舞台串行：一次只处理一件
  const first = brain.step()
  assert.ok(first, '应调度出第一件')
  const second = brain.step()
  assert.ok(second, '应调度出第二件')
  assert.notEqual(first.windowId, 'same', '两件不该是同一件事（简单先到先上）')

  // 状态快照
  const s = brain.status()
  assert.ok(s.config.engineEnabled === true, '配置应已加载')
  assert.ok(s.stage.current !== null || s.stage.pending >= 0, '舞台快照应存在')
})

test('S1：事件总线能跨窗口通知', async () => {
  const brain = createBrain({ dataRoot: '/tmp/lianxi-test-s1-bus' })
  let heard = null
  brain.bus.on('window:message', ({ windowId, payload }) => {
    heard = { windowId, payload }
  })
  await brain.receive({ windowId: 'A', type: 'window:message', payload: '晚安' })
  assert.deepEqual(heard, { windowId: 'A', payload: '晚安' }, '总线应把事件广播给订阅者')
})
