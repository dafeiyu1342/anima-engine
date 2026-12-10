// test/interaction.mjs
// 验证面板的交互：开关、二次确认、密钥输入。
//
// 重点是安全规则：
//   - 持续进化开启前必须弹二次确认，确认前不能写
//   - 治理开关（审批裁决/审计链）关闭前必须弹二次确认
//   - 普通开关直接写
//   - 密钥写完只回掩码
//
// 跑法：node test/interaction.mjs

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as MiniReact from './mini-react.mjs'

const PANEL_ROOT = join(import.meta.dirname, '..')

let passed = 0
let failed = 0

/**
 * 断言。
 * @param {string} name - 用例名。
 * @param {boolean} condition - 是否通过。
 * @param {string} [detail] - 失败时打印的细节。
 */
function check(name, condition, detail = '') {
  if (condition) {
    passed++
    console.log(`  ok   ${name}`)
  } else {
    failed++
    console.log(`  FAIL ${name}${detail === '' ? '' : ` — ${detail}`}`)
  }
}

// ---------- 装好假浏览器 ----------
let factory = null
const doc = {
  head: { appendChild: () => {} },
  createElement: (tag) => ({ tag, dataset: {}, textContent: '' }),
  querySelector: () => null,
  addEventListener: () => {},
  removeEventListener: () => {},
}
const w = { __ModuleLoader__: { load: (d) => { factory = d.factory } } }
new Function('window', 'document', readFileSync(join(PANEL_ROOT, 'client.js'), 'utf8'))(w, doc)

const exports = factory((name) => {
  if (name !== 'react') throw new Error(`意外 require：${name}`)
  return {
    createElement: MiniReact.createElement,
    useState: MiniReact.useState,
    useEffect: MiniReact.useEffect,
    useCallback: MiniReact.useCallback,
    useRef: MiniReact.useRef,
  }
})

let dicts = {}
const slots = []
const ctx = {
  locale: {
    bind: () => (key, args) => {
      let text = dicts.zh?.[key] ?? key
      if (args !== undefined) {
        for (const [name, value] of Object.entries(args)) text = text.replace(`{${name}}`, String(value))
      }
      return text
    },
    register: (ns, d) => { dicts = d },
  },
  effect: (fn) => fn(),
  sidebarRightTabs: { register: () => () => {} },
  slots: {
    inject: (name, register) => register(),
    register: (options, component) => { slots.push({ options, component }); return () => {} },
  },
}
exports.apply(ctx)
const t = ctx.locale.bind('lianxiPanel')
const SettingsBody = slots.find((s) => s.options.key.endsWith('#settings')).component

// ---------- 记录写请求 ----------
const writes = []
let currentConfig = {
  engineEnabled: true,
  museEnabled: true,
  speakEnabled: true,
  sleepEnabled: true,
  feelEnabled: true,
  stateInjectEnabled: true,
  selfEvolutionEnabled: false,
  quietStart: '22:00',
  quietEnd: '07:00',
  speakStart: '12:00',
  speakEnd: '19:00',
  deepTidyHour: 4,
  dailyLimit: 30,
  writeGate: 'warn',
  reviewEnabled: true,
  auditEnabled: true,
  encryptionEnabled: true,
}
let secret = { configured: false, masked: null }

globalThis.fetch = async (url, init) => {
  const path = String(url).replace('/api/lianxi', '')
  const method = init?.method ?? 'GET'
  if (path === '/config' && method === 'GET') {
    return { json: async () => ({ ok: true, config: currentConfig, secret }) }
  }
  if (path === '/config' && method === 'POST') {
    const patch = JSON.parse(init.body).patch
    writes.push(patch)
    currentConfig = { ...currentConfig, ...patch }
    return { json: async () => ({ ok: true, config: currentConfig }) }
  }
  if (path === '/secret' && method === 'POST') {
    const value = JSON.parse(init.body).value
    secret = { configured: true, masked: `${value.slice(0, 3)}${'*'.repeat(8)}${value.slice(-2)}` }
    return { json: async () => ({ ok: true, secret }) }
  }
  return { json: async () => ({ ok: false, reason: 'unexpected' }) }
}

// ---------- 工具 ----------

/** 让挂起的 promise 落地。 */
async function flush() {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 2))
}

/**
 * 在树里找节点。
 * @param {any} node - 根节点。
 * @param {(node: any) => boolean} predicate - 匹配条件。
 * @returns {any} 找到的节点。
 */
function findNode(node, predicate) {
  if (node === null || node === undefined || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findNode(child, predicate)
      if (found !== null) return found
    }
    return null
  }
  if (predicate(node)) return node
  for (const child of node.children ?? []) {
    const found = findNode(child, predicate)
    if (found !== null) return found
  }
  return null
}

/**
 * 按 aria-label 找开关。
 * @param {any} tree - 元素树。
 * @param {string} label - 开关的 aria-label。
 * @returns {any} 开关节点。
 */
function findSwitch(tree, label) {
  return findNode(tree, (n) => n.props?.role === 'switch' && n.props?.['aria-label'] === label)
}

/**
 * 渲染设置面板并等数据落地，返回元素树。
 * @returns {Promise<any>} 元素树。
 */
async function getTree() {
  for (let i = 0; i < 30; i++) {
    const tree = MiniReact.renderToTree(SettingsBody, { t })
    const html = MiniReact.renderToMarkup(SettingsBody, { t })
    if (!html.includes('loading')) return tree
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  return MiniReact.renderToTree(SettingsBody, { t })
}

/**
 * 渲染设置面板并等数据落地，返回 HTML。
 * @returns {Promise<string>} HTML。
 */
async function getHtml() {
  for (let i = 0; i < 30; i++) {
    const html = MiniReact.renderToMarkup(SettingsBody, { t })
    if (!html.includes('loading')) return html
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  return MiniReact.renderToMarkup(SettingsBody, { t })
}

// ---------- [1] 普通开关：直接写 ----------
console.log('\n[1] 普通开关')
writes.length = 0
const html0 = await getHtml()
check('初始没有确认框', !html0.includes('data-lianxi-dialog="confirm"'))

const tree = await getTree()
const museSwitch = findSwitch(tree, '内循环（自主醒来）')
check('找到内循环开关', museSwitch !== null)
museSwitch.props.onClick()
await flush()
check('普通开关直接写了', writes.length === 1 && writes[0].museEnabled === false, JSON.stringify(writes))
check('普通开关不碰危险字段', !writes.some((p) => 'selfEvolutionEnabled' in p))

// ---------- [2] 持续进化：必须二次确认 ----------
console.log('\n[2] 持续进化二次确认')
writes.length = 0
currentConfig.selfEvolutionEnabled = false

const tree2 = await getTree()
const evoSwitch = findSwitch(tree2, '持续进化')
check('找到持续进化开关', evoSwitch !== null)
evoSwitch.props.onClick()
await flush()
check('点开后没有立刻写', writes.length === 0, `写了 ${JSON.stringify(writes)}`)

const html2 = await getHtml()
check('弹出了确认框', html2.includes('data-lianxi-dialog="confirm"'), html2.slice(0, 300))
check('确认框标题正确', html2.includes('开启持续进化？'))
check('确认框有警告文案', html2.includes('自我修改代码'),
  html2.match(/lx-dialog-body[^>]*>([^<]*)/)?.[1])

// 点取消
const tree3 = await getTree()
const cancelButton = findNode(tree3, (n) => n.props?.['data-lianxi-confirm'] === 'cancel')
check('找到取消按钮', cancelButton !== null)
cancelButton.props.onClick()
await flush()
check('取消后没有写', writes.length === 0, JSON.stringify(writes))
const htmlAfterCancel = await getHtml()
check('取消后确认框关了', !htmlAfterCancel.includes('data-lianxi-dialog="confirm"'))

// 再点开，然后确认
const tree4 = await getTree()
findSwitch(tree4, '持续进化').props.onClick()
await flush()
const tree5 = await getTree()
const acceptButton = findNode(tree5, (n) => n.props?.['data-lianxi-confirm'] === 'accept')
check('找到确认按钮', acceptButton !== null)
acceptButton.props.onClick()
await flush()
check('确认后才写', writes.length === 1 && writes[0].selfEvolutionEnabled === true, JSON.stringify(writes))

// ---------- [3] 治理开关 ----------
console.log('\n[3] 治理开关')
writes.length = 0
currentConfig.reviewEnabled = true
currentConfig.auditEnabled = true

const tree6 = await getTree()
findSwitch(tree6, '审批裁决').props.onClick()
await flush()
check('关审批裁决没有立刻写', writes.length === 0, JSON.stringify(writes))
const html3 = await getHtml()
check('关审批裁决弹了确认框', html3.includes('data-lianxi-dialog="confirm"'))
check('审批裁决警告文案正确', html3.includes('不再经过复核'),
  html3.match(/lx-dialog-body[^>]*>([^<]*)/)?.[1])

// 关掉审计链：同样要确认
writes.length = 0
const tree7 = await getTree()
findSwitch(tree7, '审计链').props.onClick()
await flush()
check('关审计链没有立刻写', writes.length === 0, JSON.stringify(writes))
const html4 = await getHtml()
check('关审计链弹了确认框', html4.includes('data-lianxi-dialog="confirm"'))
check('审计链警告文案正确', html4.includes('无法回溯'),
  html4.match(/lx-dialog-body[^>]*>([^<]*)/)?.[1])

// 「开启」治理开关不需要确认
writes.length = 0
currentConfig.reviewEnabled = false
const tree8 = await getTree()
findSwitch(tree8, '审批裁决').props.onClick()
await flush()
check('开审批裁决直接写', writes.length === 1 && writes[0].reviewEnabled === true, JSON.stringify(writes))

// 加密开关不是治理闸：关掉不用确认
writes.length = 0
const tree9 = await getTree()
findSwitch(tree9, '加密').props.onClick()
await flush()
check('关加密不用确认', writes.length === 1 && writes[0].encryptionEnabled === false, JSON.stringify(writes))

// ---------- [4] 密钥 ----------
console.log('\n[4] 密钥')
const tree10 = await getTree()
const secretInput = findNode(tree10, (n) => n.props?.['data-lianxi-secret-input'] === true)
check('找到密钥输入框', secretInput !== null)
secretInput.props.onChange({ target: { value: 'sk-live-0123456789abcdef' } })
await flush()

const tree11 = await getTree()
const submit = findNode(tree11, (n) => n.props?.['data-lianxi-secret-submit'] === true)
check('找到保存按钮', submit !== null)
check('有值时按钮可点', submit.props.disabled === false)
submit.props.onClick()
await flush()
check('密钥已配置', secret.configured === true)
check('掩码不是明文', secret.masked !== 'sk-live-0123456789abcdef', secret.masked)
check('掩码不含原文', !secret.masked.includes('0123456789'), secret.masked)

// 空值时按钮禁用
const tree12 = await getTree()
const submitEmpty = findNode(tree12, (n) => n.props?.['data-lianxi-secret-submit'] === true)
check('空值时按钮禁用', submitEmpty.props.disabled === true)

// ---------- [5] 数字输入 ----------
console.log('\n[5] 数字输入')
writes.length = 0
const tree13 = await getTree()
const limitInput = findNode(tree13, (n) => n.props?.type === 'number' && n.props?.['aria-label'] === '每日调用上限')
check('找到每日上限输入框', limitInput !== null)
check('输入框显示 30', limitInput.props.value === '30', limitInput.props.value)
limitInput.props.onChange({ target: { value: '50' } })
await flush()
const tree14 = await getTree()
const limitInput2 = findNode(tree14, (n) => n.props?.type === 'number' && n.props?.['aria-label'] === '每日调用上限')
limitInput2.props.onBlur()
await flush()
check('失焦提交了新值', writes.length === 1 && writes[0].dailyLimit === 50, JSON.stringify(writes))

// 另一个 NumberRow 没被这次输入带跑
const tree15 = await getTree()
const tidyInput = findNode(tree15, (n) => n.props?.type === 'number' && n.props?.['aria-label'] === '深度整理时刻')
check('深度整理时刻没被带跑', tidyInput.props.value === '4', tidyInput.props.value)

// 越界值被夹到范围内
writes.length = 0
const tree16 = await getTree()
const limitInput3 = findNode(tree16, (n) => n.props?.type === 'number' && n.props?.['aria-label'] === '每日调用上限')
limitInput3.props.onChange({ target: { value: '9999' } })
await flush()
const tree17 = await getTree()
findNode(tree17, (n) => n.props?.type === 'number' && n.props?.['aria-label'] === '每日调用上限').props.onBlur()
await flush()
check('越界值被夹到上限', writes.length === 1 && writes[0].dailyLimit === 999, JSON.stringify(writes))

// ---------- 收尾 ----------
console.log(`\n结果：${passed} 通过，${failed} 失败\n`)
process.exit(failed === 0 ? 0 : 1)
