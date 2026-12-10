// src/core/config.test.js
// 配置的合并规则（U1 铁律：精确字段合并，绝不整段重写）。
//
// 来自小助手面板测试抓到的一个真问题：配置里有几项是**两层**的（assistant 的 limits/perms/escalate/prune），
// 浅合并会把整个 assistant 换掉——面板上只改「每天任务数」，每月任务数、门槛、权限全被清回默认，
// 等于没声没响地丢了配置。这里锁住「只合并一层、别的不动」。

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { saveConfig, loadConfig, mergeNested, NESTED_CONFIG, DEFAULT_CONFIG } from './config.js'

const root = () => mkdtempSync(join(tmpdir(), 'lianxi-config-'))

test('嵌套：改 limits 里的一项，别的额度、门槛、权限都留着', () => {
  const dir = root()
  try {
    let c = saveConfig({ assistant: { limits: { taskPerDay: 5, spendPerDay: 50 }, perms: { script: true }, escalate: { failure: false } } }, dir)
    assert.deepEqual(c.assistant.limits, { ...DEFAULT_CONFIG.assistant.limits, taskPerDay: 5, spendPerDay: 50 })
    c = saveConfig({ assistant: { limits: { callPerTask: 1 } } }, dir)
    assert.equal(c.assistant.limits.taskPerDay, 5, '前一次改的还在')
    assert.equal(c.assistant.limits.spendPerDay, 50)
    assert.equal(c.assistant.limits.callPerTask, 1)
    assert.equal(c.assistant.perms.script, true, '权限没被清')
    assert.equal(c.assistant.escalate.failure, false, '门槛没被清')
    c = saveConfig({ assistant: { perms: { notify: true } } }, dir)
    assert.equal(c.assistant.perms.script, true, '同组里前一次的还在')
    assert.equal(c.assistant.perms.notify, true)
    assert.equal(c.assistant.onLimit, 'reject', '同层里没碰的字段还在')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('嵌套：只合并一层，深处的东西整体替换（不做无底洞式的合并）', () => {
  const dir = root()
  try {
    saveConfig({ assistant: { prune: { keepDays: 7, keepRows: 100 } } }, dir)
    const c = saveConfig({ assistant: { prune: { keepDays: 3 } } }, dir)
    assert.equal(c.assistant.prune.keepDays, 3)
    assert.equal(c.assistant.prune.keepRows, 100, '同一层里的兄弟字段还在')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('普通字段仍是浅合并（原来那条规矩不变）：改一个不碰别的；顶层对象整体换（合并只对它登记过的键做）', () => {
  const dir = root()
  try {
    let c = saveConfig({ dailyLimit: 9, timezone: 'Asia/Shanghai' }, dir)
    c = saveConfig({ dailyLimit: 11 }, dir)
    assert.equal(c.dailyLimit, 11)
    assert.equal(c.timezone, 'Asia/Shanghai', '别的顶层字段没被动')
    assert.ok(c.retentionDays.events > 0)
    // retentionDays 是登记过的：改一类，别的类还在
    c = saveConfig({ retentionDays: { events: 7 } }, dir)
    assert.equal(c.retentionDays.events, 7)
    assert.equal(c.retentionDays.audit, DEFAULT_CONFIG.retentionDays.audit, '别的类别还在')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('怪输入不崩、不写坏文件：嵌套字段传成数字 / 数组 / null 时原样交给调用方校验，配置文件仍然能读回来', () => {
  const dir = root()
  try {
    for (const bad of [5, 'x', [], null, true]) {
      assert.doesNotThrow(() => saveConfig({ assistant: bad }, dir), JSON.stringify(bad))
      const back = loadConfig(dir)
      assert.ok(back && typeof back === 'object')
      assert.ok(back.assistant !== undefined)
    }
    // 文件里是合法 JSON，且没有整段丢失别的字段
    const raw = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'))
    assert.equal(typeof raw.dailyLimit, 'number')
    assert.ok(raw.retentionDays !== undefined)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('配置损坏不覆盖、不崩：读到坏 JSON 用默认值兜底，原文件不被改写', () => {
  const dir = root()
  try {
    writeFileSync(join(dir, 'config.json'), '{ 坏掉的 JSON')
    const before = readFileSync(join(dir, 'config.json'), 'utf8')
    const c = loadConfig(dir)
    assert.equal(c.dailyLimit, DEFAULT_CONFIG.dailyLimit)
    assert.equal(readFileSync(join(dir, 'config.json'), 'utf8'), before, '没有覆盖原文件')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('mergeNested 本身：只碰登记过的键；patch 里没有的不动；分组不是对象就跳过', () => {
  const current = { assistant: { limits: { a: 1, b: 2 }, perms: { q: true }, onLimit: 'reject' }, other: { x: 1, y: 2 } }
  const out = mergeNested(current, { assistant: { limits: { a: 9 } } })
  assert.deepEqual(out.assistant.limits, { a: 9, b: 2 })
  assert.deepEqual(out.assistant.perms, { q: true }, '没传的分组原样')
  assert.equal(out.assistant.onLimit, 'reject')
  assert.ok(!('other' in out), 'patch 里没有的键，mergeNested 不会自己带出来（它只处理 patch 有的）')
  assert.deepEqual(mergeNested(current, { other: { y: 9 } }).other, { y: 9 }, '没登记的对象：整体替换（不做合并）')
  assert.deepEqual(mergeNested(current, { assistant: { limits: 'nope' } }).assistant.limits, 'nope', '不是对象：原样交给校验')
  assert.deepEqual(mergeNested({}, { assistant: { limits: { a: 1 } } }).assistant.limits, { a: 1 }, '现在没有也要合并得出来')
  assert.deepEqual(mergeNested(current, {}), {}, '空 patch')
  assert.deepEqual(Object.keys(NESTED_CONFIG).sort(), ['assistant', 'retentionDays'])
})

test('config：embedMode 默认能用上本地嵌入，embedFloor 有默认门槛', () => {
  const d = DEFAULT_CONFIG
  assert.equal(d.embedMode, 'local', '默认应当是 local（模型没装会自己退回字面检索，不会崩）')
  assert.equal(typeof d.embedFloor, 'number')
  assert.ok(d.embedFloor > 0 && d.embedFloor < 1, '门槛是 0~1 之间的小数')
})

test('config：小助手默认关（对外装上不失控；要开由用户显式拍板）', () => {
  assert.equal(DEFAULT_CONFIG.assistantEnabled, false, '小助手默认应是关的')
  assert.equal(DEFAULT_CONFIG.assistantPaused, false, '暂停位默认 false（开关才是主闸）')
})
