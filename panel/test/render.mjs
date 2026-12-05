// test/render.mjs
// 验证浏览器半边：真的把 client.js 加载起来，用真的引擎数据渲染两个面板。
//
// 做法：搭一个最小的假浏览器（window / document / fetch），把 client.js 的
// 工厂跑起来，拿到 StatusBody / SettingsBody，用 test/mini-react.mjs
// 那个极小的 React 替身渲染，核对 DOM 里该有的东西都在。
//
// 不装 react（用户明确说「不需要装」），所以用替身。
//
// 跑法：node test/render.mjs <引擎目录>

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import * as MiniReact from './mini-react.mjs'

const ENGINE_ROOT = process.argv[2] ?? join(import.meta.dirname, '..', '..', 'engine')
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

// ---------- 1. 真引擎 + 真数据 ----------
console.log('\n[1] 准备真实数据')
const dataRoot = mkdtempSync(join(tmpdir(), 'anima-render-'))
const engine = await import(pathToFileURL(join(ENGINE_ROOT, 'src/index.js')).href)
const instance = engine.boot({ dataRoot })
const brain = instance.brain

// 让情绪有点内容：直接 apply 几个维度。
brain.emotion.apply({ 喜: 0.2, 感激: 0.1, 孤单: 0.15 })
brain.loop.setRestless(0.35)
const realStatus = brain.status()
console.log('      emotion.dims:', JSON.stringify(realStatus.emotion.dims))
console.log('      clock:', JSON.stringify(realStatus.clock))

// ---------- 2. 假浏览器 + 加载 client.js ----------
console.log('\n[2] 加载 client.js')
let injectedCss = ''
const fakeDocument = {
  head: {
    appendChild: (tag) => { injectedCss = tag.textContent },
  },
  createElement: (tag) => ({ tag, dataset: {}, textContent: '' }),
  querySelector: () => null,
  addEventListener: () => {},
  removeEventListener: () => {},
}

let factory = null
const fakeWindow = {
  __ModuleLoader__: {
    load: (definition) => { factory = definition.factory },
  },
}

// client.js 是浏览器脚本，顶层用 window.__ModuleLoader__。
const clientSource = readFileSync(join(PANEL_ROOT, 'client.js'), 'utf8')
new Function('window', 'document', clientSource)(fakeWindow, fakeDocument)

check('client.js 注册了工厂', factory !== null)

const exports = factory((name) => {
  if (name === 'react') {
    return {
      createElement: MiniReact.createElement,
      useState: MiniReact.useState,
      useEffect: MiniReact.useEffect,
      useCallback: MiniReact.useCallback,
      useRef: MiniReact.useRef,
    }
  }
  throw new Error(`client.js 意外地 require 了：${name}`)
})

check('工厂返回 inject', Array.isArray(exports.inject))
check('inject 含 slots', exports.inject.includes('slots'))
check('inject 含 sidebarRightTabs', exports.inject.includes('sidebarRightTabs'))
check('inject 含 locale', exports.inject.includes('locale'))

// ---------- 3. 注册到假 ctx ----------
console.log('\n[3] 注册两个侧边栏入口')
const registeredTabs = []
const registeredSlots = []
const registeredLocales = []
let dicts = {}

/** 绑定到 zh 词典的文案函数（按注册进去的字典取）。 */
function makeT() {
  return (key, args) => {
    let text = dicts.zh?.[key] ?? key
    if (args !== undefined) {
      for (const [name, value] of Object.entries(args)) {
        text = text.replace(`{${name}}`, String(value))
      }
    }
    return text
  }
}

const ctx = {
  locale: {
    bind: () => makeT(),
    register: (ns, dictionaries) => {
      registeredLocales.push({ ns, dictionaries })
      dicts = dictionaries
    },
  },
  effect: (fn) => fn(),
  sidebarRightTabs: {
    register: (definition) => {
      registeredTabs.push(definition)
      return () => {}
    },
  },
  slots: {
    inject: (name, register) => register(),
    register: (options, component) => {
      registeredSlots.push({ options, component })
      return () => {}
    },
  },
}

exports.apply(ctx)

check('注册了 2 个 tab 类型', registeredTabs.length === 2, `实际 ${registeredTabs.length}`)
const kinds = registeredTabs.map((t) => t.kind).sort()
check('kind 是 status + settings',
  kinds.join(',') === 'anima-settings,anima-status', kinds.join(','))
check('两个入口平级（各自一个 guide 条目）',
  registeredTabs.every((t) => Array.isArray(t.guide) && t.guide.length === 1))
check('两个入口用 extension 档',
  registeredTabs.every((t) => t.priority === 'extension'))
check('注册了 2 个正文', registeredSlots.length === 2, `实际 ${registeredSlots.length}`)
check('正文 slot 名正确',
  registeredSlots.every((s) => s.options.name === 'sidebar.right.pane.tab'))
check('正文 key 各自对应 tab id',
  registeredSlots.some((s) => s.options.key.endsWith('#status'))
  && registeredSlots.some((s) => s.options.key.endsWith('#settings')))
check('注册了文案字典', registeredLocales.length === 1)
check('字典有 zh 和 en', dicts.zh !== undefined && dicts.en !== undefined)
check('zh 和 en 的 key 集一致',
  Object.keys(dicts.zh).sort().join(',') === Object.keys(dicts.en).sort().join(','),
  `zh ${Object.keys(dicts.zh).length} 个，en ${Object.keys(dicts.en).length} 个`)
check('注入样式', injectedCss.length > 0)
check('样式只用主题 token', !/#[0-9a-fA-F]{3,6}/.test(injectedCss), '发现硬编码颜色')

const StatusBody = registeredSlots.find((s) => s.options.key.endsWith('#status'))?.component
const SettingsBody = registeredSlots.find((s) => s.options.key.endsWith('#settings'))?.component
check('拿到 StatusBody', typeof StatusBody === 'function')
check('拿到 SettingsBody', typeof SettingsBody === 'function')

// ---------- 4. 渲染 ----------
console.log('\n[4] 渲染两个面板')

// fetch 假实现：按路径回真引擎的数据。
globalThis.fetch = async (url) => {
  const path = String(url).replace('/api/anima', '')
  if (path === '/status') {
    return { json: async () => ({ ok: true, status: JSON.parse(JSON.stringify(realStatus)) }) }
  }
  if (path === '/config') {
    return {
      json: async () => ({
        ok: true,
        config: JSON.parse(JSON.stringify(realStatus.config)),
        secret: { configured: false, masked: null },
      }),
    }
  }
  return { json: async () => ({ ok: false, reason: 'unexpected' }) }
}

/**
 * 渲染一个组件并等它把异步数据拉完。
 * @param {Function} Component - 组件。
 * @param {object} props - 组件属性。
 * @returns {Promise<string>} HTML。
 */
async function renderSettled(Component, props) {
  let html = ''
  for (let i = 0; i < 30; i++) {
    html = MiniReact.renderToMarkup(Component, props)
    if (!html.includes('loading')) return html
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  return html
}

const t = makeT()

const statusHtml = await renderSettled(StatusBody, { t })
console.log('      状态面板 HTML 长度:', statusHtml.length)

// 状态面板该有的东西
check('状态面板有脸', statusHtml.includes('data-anima-face'))
check('状态面板有情绪条', statusHtml.includes('data-anima-emotions'))
check('状态面板有身体时钟', statusHtml.includes('data-anima-clock'))
check('状态面板有内循环', statusHtml.includes('data-anima-loop'))
check('状态面板有记忆治理', statusHtml.includes('data-anima-memory'))
check('状态面板渲染完成', statusHtml.includes('data-anima-status="ready"'), statusHtml.slice(0, 300))

// 情绪：喜 0.2 应该排第一（最高）
check('主情绪是喜', statusHtml.includes('现在是 喜'),
  statusHtml.match(/lx-face-caption[^>]*>([^<]*)/)?.[1])
check('情绪条只画 >0 的维度', !statusHtml.includes('>怒<'))
check('感激也在情绪条里', statusHtml.includes('>感激<'))
check('孤单也在情绪条里', statusHtml.includes('>孤单<'))
// 排序：按引擎实际算出的值降序。引擎的 onset 会打折、DAMPEN 会互压，
// 所以这里从真数据里算期望顺序，而不是假设 apply 时的入参顺序。
const expectedOrder = Object.entries(realStatus.emotion.dims)
  .filter(([, value]) => value > 0)
  .sort((a, b) => b[1] - a[1])
  .map(([dim]) => dim)
const barOrder = [...statusHtml.matchAll(/lx-bar-label">([^<]+)</g)].map((m) => m[1])
check('情绪条按值降序', barOrder.join(',') === expectedOrder.join(','),
  `实际 ${barOrder.join(',')}，期望 ${expectedOrder.join(',')}`)
check('三个数字卡片都在',
  statusHtml.includes('data-anima-card="memory"')
  && statusHtml.includes('data-anima-card="review"')
  && statusHtml.includes('data-anima-card="audit"'))
check('内循环显示清醒', statusHtml.includes('data-anima-loop-state="awake"'))
check('冲动条画出来了', statusHtml.includes('lx-meter'))

// 设置面板
const settingsHtml = await renderSettled(SettingsBody, { t })
console.log('      设置面板 HTML 长度:', settingsHtml.length)
check('设置面板渲染完成', settingsHtml.includes('data-anima-settings="ready"'))
check('有功能开关组', settingsHtml.includes('data-anima-group="features"'))
check('有时段组', settingsHtml.includes('data-anima-group="windows"'))
check('有预算组', settingsHtml.includes('data-anima-group="budget"'))
check('有治理组', settingsHtml.includes('data-anima-group="governance"'))
check('有密钥组', settingsHtml.includes('data-anima-group="secret"'))
check('持续进化标了 danger', settingsHtml.includes('data-anima-switch="danger"'))
check('开关用 role=switch', settingsHtml.includes('role="switch"'))
check('开关有 aria-checked', settingsHtml.includes('aria-checked="true"'))
check('密钥显示未配置', settingsHtml.includes('data-anima-secret-state="missing"'))
check('密钥输入框是 password', settingsHtml.includes('type="password"'))
check('没有明文密钥回显', !settingsHtml.includes('sk-'))
// 两个 NumberRow 各自独立：深度整理时刻和每日上限不能共用一份 state。
check('每日上限显示 30', settingsHtml.includes(`value="${realStatus.config.dailyLimit}"`),
  [...settingsHtml.matchAll(/<input[^>]*type="number"[^>]*>/g)].map((m) => m[0]).join(' | '))
check('深度整理时刻显示 4', settingsHtml.includes(`value="${realStatus.config.deepTidyHour}"`))
check('免打扰时段显示 22:00 – 07:00', settingsHtml.includes('22:00 – 07:00'))
check('写闸下拉有三个档位',
  settingsHtml.includes('>warn<') && settingsHtml.includes('>enforce<') && settingsHtml.includes('>off<'))

// ---------- 5. 引擎不可用时的渲染 ----------
console.log('\n[5] 引擎不可用时')
MiniReact.resetInstances()
globalThis.fetch = async () => ({ json: async () => ({ ok: false, reason: 'engine-unavailable' }) })
const downStatus = await renderSettled(StatusBody, { t })
check('状态面板不白屏', downStatus.includes('data-anima-status="loading"'))
check('状态面板说明原因', downStatus.includes('引擎未加载'), downStatus.slice(0, 200))
const downSettings = await renderSettled(SettingsBody, { t })
check('设置面板不白屏', downSettings.includes('data-anima-settings="loading"'))

// ---------- 6. 卸载清理 ----------
console.log('\n[6] 卸载')
MiniReact.resetInstances()
globalThis.fetch = async () => ({ json: async () => ({ ok: true, status: realStatus }) })
// 渲染一次让轮询定时器起来，然后卸载，核对定时器被清掉。
let activeTimers = 0
const realSetInterval = globalThis.setInterval
const realClearInterval = globalThis.clearInterval
const liveTimers = new Set()
globalThis.setInterval = (fn, ms) => {
  const id = realSetInterval(fn, ms)
  liveTimers.add(id)
  activeTimers++
  return id
}
globalThis.clearInterval = (id) => {
  liveTimers.delete(id)
  activeTimers--
  return realClearInterval(id)
}
const mounted = await renderSettled(StatusBody, { t })
check('挂载后起了轮询定时器', liveTimers.size > 0, `实际 ${liveTimers.size}`)
MiniReact.unmountAll()
check('卸载后定时器被清掉', liveTimers.size === 0, `还剩 ${liveTimers.size}`)
globalThis.setInterval = realSetInterval
globalThis.clearInterval = realClearInterval
void activeTimers

// ---------- 收尾 ----------
instance.stop()
rmSync(dataRoot, { recursive: true, force: true })
console.log(`\n结果：${passed} 通过，${failed} 失败\n`)
process.exit(failed === 0 ? 0 : 1)
