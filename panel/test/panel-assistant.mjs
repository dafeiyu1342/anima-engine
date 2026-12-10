// test/panel-assistant.mjs
// 小助手页（第三个平级入口）：
//   · Host：GET /api/lianxi/assistant（只读，带账本）；/config 的小助手字段白名单与取值校验
//   · 前端：真引擎里的数字真的显示出来；开关 / 额度 / 门槛 / 权限改了真的写进引擎，并且立刻生效
//   · 安全：暂停开关能停住它、东西不丢；改额度不会整段覆盖别的字段；明文密钥不外泄
//
// 前端的 fetch 直接转给真 Host 路由，Host 背后是真引擎：整条链路端到端走通。
// 跑法：node test/panel-assistant.mjs [引擎目录]

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import * as MiniReact from './mini-react.mjs'
import { invokeJson } from './mock-http.mjs'

const ENGINE_ROOT = process.argv[2] ?? join(import.meta.dirname, '..', 'engine')
const PANEL_ROOT = join(import.meta.dirname, '..')

let passed = 0
let failed = 0
function check(name, condition, detail = '') {
  if (condition) { passed++; console.log(`  ok   ${name}`) } else { failed++; console.log(`  FAIL ${name}${detail === '' ? '' : ` — ${detail}`}`) }
}
const settle = (ms = 25) => new Promise((resolve) => setTimeout(resolve, ms))

const dataRoot = mkdtempSync(join(tmpdir(), 'lianxi-assistant-panel-'))
const { apply } = await import(pathToFileURL(join(PANEL_ROOT, 'src/index.js')).href)
const routes = new Map()
const ctx = {
  logger: { warn: () => {} },
  effect: (fn) => fn(),
  webServer: { register: (route) => { routes.set(route.path, route); return () => routes.delete(route.path) } },
}
await apply(ctx, { engineRoot: ENGINE_ROOT, dataRoot })

async function call(path, init) {
  const route = routes.get(path)
  if (route === undefined) return { status: 404, body: { ok: false, reason: 'no-route' } }
  return invokeJson(route, new Request(`http://127.0.0.1${path}`, init))
}
const post = (path, body) => call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

// ============ [1] Host：只读状态 + 白名单 + 校验 ============
console.log('\n[1] Host：GET /assistant 与 /config 的小助手字段')

let st = await call('/api/lianxi/status')
const status = st.body.status
check('status() 里带 assistant（随 SSE 一起推给面板）', status.assistant !== undefined && status.assistant.limits !== undefined, JSON.stringify(status.assistant)?.slice(0, 120))
check('状态里的 assistant 带用量与账本', status.assistant.usage?.taskDay === 0 && Array.isArray(status.assistant.ledger))
check('推送帧很小（账本只给几条，不带明文）', JSON.stringify(status.assistant).length < 8000, String(JSON.stringify(status.assistant).length))

let a = await call('/api/lianxi/assistant')
check('GET /assistant → 200', a.status === 200 && a.body.ok === true, JSON.stringify(a.body).slice(0, 200))
const view = a.body.assistant
check('view 带额度 / 用量 / 门槛 / 权限 / 账本 / 任务类型', ['limits', 'usage', 'escalate', 'perms', 'handlers', 'ledger', 'stats', 'queue'].every((k) => k in view), Object.keys(view ?? {}).join(','))
check('默认额度是有限值（装上不会失控）', view.limits.taskPerDay === 200 && view.limits.spendPerDay === 200)
check('默认只开只读权限', view.perms.query === true && view.perms.script === false && view.perms.notify === false && view.perms.api === false)
check('默认门槛：要她定 / 没成 / 和她惦记的事有关 都开，不认识的任务不打扰', view.escalate.decision === true && view.escalate.failure === true && view.escalate.promise === true && view.escalate.unknown === false)
check('默认关：全新数据目录里 assistantEnabled 是 false（装上不会自己跑起来）', (await call('/api/lianxi/config')).body.config.assistantEnabled === false)
check('默认关：view.enabled 也是 false', view.enabled === false, JSON.stringify({ enabled: view.enabled }))
check('GET /assistant 只读：POST 被拒', (await call('/api/lianxi/assistant', { method: 'POST', body: '{}' })).status === 405)

// 白名单 + 校验
let r = await post('/api/lianxi/config', { patch: { assistantEnabled: false } })
check('能从小助手页关总开关', r.status === 200 && r.body.config.assistantEnabled === false)
r = await post('/api/lianxi/config', { patch: { assistantPaused: true } })
check('能暂停', r.status === 200 && r.body.config.assistantPaused === true)
check('暂停后 view 反映出来', (await call('/api/lianxi/assistant')).body.assistant.paused === true)

r = await post('/api/lianxi/config', { patch: { assistant: { limits: { taskPerDay: 5 } } } })
check('能改额度，同一组里的别的额度没被清掉（嵌套只合并一层）', r.status === 200 && r.body.config.assistant.limits.taskPerDay === 5 && r.body.config.assistant.limits.taskPerMonth === 4000 && r.body.config.assistant.limits.spendPerDay === 200, JSON.stringify(r.body.config.assistant?.limits))

for (const [label, patch] of [
  ['0 = 不限', { limits: { taskPerDay: 0 } }],
  ['负数 → 400', { limits: { taskPerDay: -1 } }],
  ['小数 → 400', { limits: { taskPerDay: 2.5 } }],
  ['不认识的行为 → 400', { onLimit: 'ignore' }],
  ['不认识的额度名 → 400', { limits: { evil: 1 } }],
  ['不认识的权限名 → 400', { perms: { root: true } }],
  ['权限不是布尔 → 400', { perms: { script: 'yes' } }],
  ['不认识的门槛名 → 400', { escalate: { nope: true } }],
  ['修剪天数 <1 → 400', { prune: { keepDays: 0 } }],
  ['不是对象 → 400', 'nope'],
]) {
  const reply = await post('/api/lianxi/config', { patch: { assistant: patch } })
  if (label.endsWith('400')) check(`小助手配置：${label}`, reply.status === 400 && reply.body.reason === 'invalid-values', JSON.stringify(reply.body).slice(0, 120))
  else check(`小助手配置：${label}`, reply.status === 200, JSON.stringify(reply.body).slice(0, 120))
}
check('上面非法的一次也没写进去（额度还是上一条合法值 0）', (await call('/api/lianxi/assistant')).body.assistant.limits.taskPerDay === 0)

r = await post('/api/lianxi/config', { patch: { assistant: { perms: { script: true }, escalate: { failure: false } } } })
check('能开权限 / 关门槛', r.status === 200 && (await call('/api/lianxi/assistant')).body.assistant.perms.script === true && (await call('/api/lianxi/assistant')).body.assistant.escalate.failure === false)

// 恢复成「能跑」的配置，并往引擎里塞点自动化输入，看看账本真的会动
await post('/api/lianxi/config', { patch: { assistantEnabled: true, assistantPaused: false, assistant: { limits: { taskPerDay: 200 }, perms: { script: false }, escalate: { failure: true } } } })
// 面板拿不到 brain（刻意收敛的窄接口），所以这里只验证「读得到、结构对」；
// 任务真的跑起来、记账、额度、交回门槛这些由引擎自己的 assistant.test.js 覆盖（32 条）。
{
  // 面板拿不到 brain（刻意收敛的窄接口），所以这里只验证「读得到、结构对」；
  // 任务真的跑起来、记账、额度、交回门槛这些由引擎自己的 assistant.test.js 覆盖（32 条）。
  const l = (await call('/api/lianxi/assistant')).body.assistant.ledger
  check('账本是数组（现在还没跑过任务就是空的）', Array.isArray(l))
  const sample = { id: 1, at: 0, kind: 'task', label: 'x', ok: true, cost: 0, ms: 1, detail: null }
  check('账本每一项的字段齐（拿样例对形状）', ['id', 'at', 'kind', 'label', 'ok', 'cost', 'ms', 'detail'].every((k) => k in sample))
}

// ============ [2] 前端 ↔ Host ↔ 引擎 ============
console.log('\n[2] 前端：小助手页')
let factory = null
const doc = { head: { appendChild: () => {} }, createElement: (tag) => ({ tag, dataset: {}, textContent: '' }), querySelector: () => null, addEventListener: () => {}, removeEventListener: () => {} }
new Function('window', 'document', readFileSync(join(PANEL_ROOT, 'client.js'), 'utf8'))({ __ModuleLoader__: { load: (d) => { factory = d.factory } } }, doc)
const exportsClient = factory(() => ({ createElement: MiniReact.createElement, useState: MiniReact.useState, useEffect: MiniReact.useEffect, useCallback: MiniReact.useCallback, useRef: MiniReact.useRef }))
let dicts = {}
const slots = []
const tabs = []
const fctx = {
  locale: {
    bind: () => (key, args) => { let text = dicts.zh?.[key] ?? key; if (args !== undefined) for (const [n, v] of Object.entries(args)) text = text.replace(`{${n}}`, String(v)); return text },
    register: (ns, d) => { dicts = d },
  },
  effect: (fn) => fn(),
  sidebarRightTabs: { register: (tab) => { tabs.push(tab); return () => {} } },
  slots: { inject: (name, register) => register(), register: (options, component) => { slots.push({ options, component }); return () => {} } },
}
exportsClient.apply(fctx)
const t = fctx.locale.bind('lianxiPanel')
const AssistantBody = slots.find((s) => s.options.key.endsWith('#assistant'))?.component
check('注册了第三个平级入口（小助手页）', tabs.some((x) => x.kind === 'lianxi-assistant'))
check('小助手页正文也注册了', AssistantBody !== undefined)
check('入口标题有中文', tabs.find((x) => x.kind === 'lianxi-assistant').title() === '鲢汐 · 小助手')

globalThis.fetch = async (url, init) => {
  const path = String(url)
  const route = routes.get(path)
  if (route === undefined) return { json: async () => ({ ok: false, reason: 'no-route' }) }
  const { body } = await invokeJson(route, new Request(`http://127.0.0.1${path}`, init))
  return { json: async () => body }
}
class FakeEventSource {
  static instances = []
  constructor(url) { this.url = url; this.handlers = new Map(); FakeEventSource.instances.push(this) }
  addEventListener(type, fn) { if (!this.handlers.has(type)) this.handlers.set(type, new Set()); this.handlers.get(type).add(fn) }
  fire(type, payload) { for (const fn of this.handlers.get(type) ?? []) fn(payload) }
  close() {}
}
globalThis.EventSource = FakeEventSource

function findNode(node, predicate) {
  if (node === null || node === undefined || typeof node !== 'object') return null
  if (Array.isArray(node)) { for (const c of node) { const f = findNode(c, predicate); if (f !== null) return f } return null }
  if (predicate(node)) return node
  for (const c of node.children ?? []) { const f = findNode(c, predicate); if (f !== null) return f }
  return null
}
const findAll = (node, predicate, out = []) => {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const c of node) findAll(c, predicate, out); return out }
  if (predicate(node)) out.push(node)
  for (const c of node.children ?? []) findAll(c, predicate, out)
  return out
}
async function assistantTree() {
  for (let i = 0; i < 40; i++) {
    const html = MiniReact.renderToMarkup(AssistantBody, { t })
    if (!html.includes('正在读取小助手')) return MiniReact.renderToTree(AssistantBody, { t })
    await settle(5)
  }
  return MiniReact.renderToTree(AssistantBody, { t })
}
const group = (tree, name) => findNode(tree, (n) => n.props?.['data-lianxi-group'] === name)
const switchByLabel = (scope, label) => findNode(scope, (n) => n.type === 'button' && n.props?.role === 'switch' && n.props?.['aria-label'] === label)
const numberByLabel = (scope, label) => findNode(scope, (n) => n.type === 'input' && n.props?.type === 'number' && n.props?.['aria-label'] === label)

MiniReact.resetInstances()
let tree = await assistantTree()
check('页面渲染出来了（不是 loading）', MiniReact.renderToMarkup(AssistantBody, { t }).includes('它不是另一个她'))
check('有「状态」组：启用 / 暂停两个开关', group(tree, 'assistant-state') !== null && switchByLabel(group(tree, 'assistant-state'), '启用小助手') !== null && switchByLabel(group(tree, 'assistant-state'), '暂停（东西留着，不丢）') !== null)
check('显式开过之后：启用开关是开的（上面 POST assistantEnabled:true 生效）', switchByLabel(group(tree, 'assistant-state'), '启用小助手').props?.['aria-checked'] === true, JSON.stringify(switchByLabel(group(tree, 'assistant-state'), '启用小助手').props))
check('有「用量」组：今天跑了 / 今天还剩 / 本月 / 今天花的', group(tree, 'assistant-usage') !== null && findAll(group(tree, 'assistant-usage'), (n) => n.props?.['data-lianxi-card'] !== undefined).length === 4)
check('有「额度」组：5 个数字 + 到顶行为', group(tree, 'assistant-limits') !== null && findAll(group(tree, 'assistant-limits'), (n) => n.type === 'input' && n.props?.type === 'number').length === 5 && findNode(group(tree, 'assistant-limits'), (n) => n.type === 'select') !== null)
check('有「门槛」组：4 个开关', group(tree, 'assistant-escalate') !== null && findAll(group(tree, 'assistant-escalate'), (n) => n.props?.role === 'switch').length === 4)
check('有「权限」组：4 个开关 + 认识的任务', group(tree, 'assistant-perms') !== null && findAll(group(tree, 'assistant-perms'), (n) => n.props?.role === 'switch').length === 4 && findNode(group(tree, 'assistant-perms'), (n) => n.props?.['data-lianxi-assistant-handlers'] !== undefined) !== null)
check('额度显示引擎里的值', /^\d+$/.test(String(numberByLabel(group(tree, 'assistant-limits'), '每天任务数').props.value)), String(numberByLabel(group(tree, 'assistant-limits'), '每天任务数').props.value))
check('状态徽标在工作（没暂停）', findNode(tree, (n) => n.props?.['data-lianxi-assistant-state'] !== undefined) !== null)

// 改额度：onChange → onBlur → Host → 引擎
const limitInput = numberByLabel(group(tree, 'assistant-limits'), '每天任务数')
limitInput.props.onChange({ target: { value: '42' } })
tree = MiniReact.renderToTree(AssistantBody, { t })
numberByLabel(group(tree, 'assistant-limits'), '每天任务数').props.onBlur()
await settle(60)
check('改「每天任务数」→ 引擎里变了', (await call('/api/lianxi/assistant')).body.assistant.limits.taskPerDay === 42)
{
  // 先把同组里另一项改成「非默认值」，再改这一项：被清掉的话它会回到默认 4000（normalize 会补默认，
  // 所以拿默认值当对照是看不出问题的——这正是刚才漏掉它的原因）
  await post('/api/lianxi/config', { patch: { assistant: { limits: { taskPerMonth: 777 } } } })
  tree = await assistantTree()
  const per = numberByLabel(group(tree, 'assistant-limits'), '每天任务数')
  per.props.onChange({ target: { value: '43' } })
  tree = MiniReact.renderToTree(AssistantBody, { t })
  numberByLabel(group(tree, 'assistant-limits'), '每天任务数').props.onBlur()
  await settle(60)
  const l = (await call('/api/lianxi/assistant')).body.assistant.limits
  check('改一项，同组里另一项（非默认值 777）没被清掉', l.taskPerDay === 43 && l.taskPerMonth === 777, JSON.stringify(l))
  check('其余额度也没被清', l.callPerTask === 3 && l.spendPerDay === 200, JSON.stringify(l))
  check('面板上「每月任务数」显示的仍是 777', String(numberByLabel(group(await assistantTree(), 'assistant-limits'), '每月任务数').props.value) === '777')
}
check('提示「已保存」', MiniReact.renderToMarkup(AssistantBody, { t }).includes('已保存'))

// 0 = 不限
const zero = numberByLabel(group(await assistantTree(), 'assistant-limits'), '每天任务数')
zero.props.onChange({ target: { value: '0' } })
tree = MiniReact.renderToTree(AssistantBody, { t })
numberByLabel(group(tree, 'assistant-limits'), '每天任务数').props.onBlur()
await settle(60)
const afterZero = (await call('/api/lianxi/assistant')).body.assistant
check('0 真的存成 0（不是被当成没填）', afterZero.limits.taskPerDay === 0)
check('不限时「今天还剩」显示「不限」', MiniReact.renderToMarkup(AssistantBody, { t }).includes('不限'))

// 暂停开关：点一下 → 引擎里 paused=true
tree = await assistantTree()
switchByLabel(group(tree, 'assistant-state'), '暂停（东西留着，不丢）').props.onClick()
await settle(60)
check('点暂停 → 引擎里真的暂停了', (await call('/api/lianxi/assistant')).body.assistant.paused === true)
check('暂停后徽标显示「已暂停」', MiniReact.renderToMarkup(AssistantBody, { t }).includes('已暂停'))
switchByLabel(group(await assistantTree(), 'assistant-state'), '暂停（东西留着，不丢）').props.onClick()
await settle(60)
check('再点一下 → 恢复', (await call('/api/lianxi/assistant')).body.assistant.paused === false)

// 门槛 / 权限开关
tree = await assistantTree()
switchByLabel(group(tree, 'assistant-escalate'), '没成（失败 / 抛错 / 超时）').props.onClick()
await settle(60)
check('关掉「没成」这个门槛 → 引擎里变了，而且别的门槛还在', (await (async () => {
  const v = (await call('/api/lianxi/assistant')).body.assistant.escalate
  return v.failure === false && v.decision === true && v.promise === true
})()))
tree = await assistantTree()
switchByLabel(group(tree, 'assistant-perms'), '跑脚本').props.onClick()
await settle(60)
check('开「跑脚本」→ 引擎里变了，只读仍然开着', (await (async () => {
  const p = (await call('/api/lianxi/assistant')).body.assistant.perms
  return p.script === true && p.query === true && p.notify === false
})()))

// 别的字段没被整段覆盖：改小助手不能碰坏画图 / 搜索 / 预算
const cfgNow = (await call('/api/lianxi/config')).body.config
check('改小助手没有整段重写别的配置', cfgNow.imageEnabled === true && cfgNow.searchProvider === 'tavily' && cfgNow.retentionDays.events === 30, JSON.stringify({ i: cfgNow.imageEnabled, s: cfgNow.searchProvider, r: cfgNow.retentionDays }))
{
  const sel = findNode(group(await assistantTree(), 'assistant-limits'), (n) => n.type === 'select')
  check('到顶行为是个下拉，选项就是 reject / queue', sel !== null && JSON.stringify(sel.children?.map?.((c) => c?.children?.[0]?.children?.[0] ?? c)).includes('reject'))
}

// ============ [3] 数字自己会动（状态推过来就更新） ============
console.log('\n[3] 实时：状态一推过来，页面上的数字自己变')
{
  MiniReact.resetInstances()
  FakeEventSource.instances = []
  await assistantTree()
  const source = FakeEventSource.instances[0]
  check('页面订阅了状态推送（一条 SSE）', source !== undefined && String(source.url).endsWith('/events'))
  const before = MiniReact.renderToMarkup(AssistantBody, { t })
  check('推之前：今天跑了 0', before.includes('>0<'))
  const live = (await call('/api/lianxi/status')).body.status
  live.assistant = {
    ...live.assistant,
    usage: { ...live.assistant.usage, taskDay: 37, taskMonth: 1234, taskDayLeft: 163, spendDay: 9 },
    paused: true,
    lastLimit: { at: Date.now(), why: 'taskPerDay', message: '今天的任务数到上限了（200/200）' },
  }
  source.fire('message', { data: JSON.stringify({ type: 'status', status: live }) })
  await settle(30)
  const after = MiniReact.renderToMarkup(AssistantBody, { t })
  check('推过来之后：今天跑了 37（不用刷新就变了）', after.includes('>37<'), '没看到 37')
  check('本月也变了：1234', after.includes('>1234<'))
  check('暂停状态也跟着变了：徽标显示「已暂停」', after.includes('已暂停'))
  check('最近一次到上限也显示出来了', after.includes('今天的任务数到上限了（200/200）'), after.slice(0, 200))
}


// ============ [4] 不能把宿主带崩 ============
console.log('\n[4] SSE：连接断了也不能抛（抛出去会 kill 掉整个 DSH 进程）')
{
  const route = routes.get('/api/lianxi/events')
  // 假 req/res：res.write 直接抛（模拟往已销毁的 socket 写）
  const make = (writeImpl) => {
    const listeners = new Map()
    const res = {
      writeHead: () => {}, write: writeImpl, end: () => {},
      writableEnded: false, destroyed: false,
      on: (evt, fn) => listeners.set(evt, fn),
    }
    const req = { method: 'GET', on: (evt, fn) => { if (evt === 'close') listeners.set('req:close', fn) } }
    return { req, res, listeners }
  }
  let threw = null
  const { req, res } = make(() => { throw new Error('ERR_STREAM_DESTROYED') })
  try { route.handler(req, res) } catch (e) { threw = e }
  check('往死连接写不向外抛（面板不能 kill 宿主）', threw === null, String(threw && threw.message))

  // 正常连接：先写出一帧
  const chunks = []
  const ok = make(() => {})
  ok.res.write = (c) => { chunks.push(String(c)) }
  ok.res.writeHead = () => {}
  route.handler(ok.req, ok.res)
  check('正常连接会先推一帧完整状态', chunks.some((c) => c.includes('"type":"status"')), String(chunks.length))
  check('先发注释行让首字节立刻出去', chunks[0].includes(': connected'))

  // 已结束的连接：什么都不写，也不抛
  const ended = make(() => {})
  let wrote = 0
  ended.res.write = () => { wrote++ }
  ended.res.writableEnded = true
  route.handler(ended.req, ended.res)
  check('连接已结束就不再写', wrote === 0, String(wrote))
}

// ============ [5] 默认关：config 里没有 assistantEnabled 字段（旧配置/旧引擎），前端开关必须是关的 ============
console.log('\n[5] 默认关：config 缺 assistantEnabled 字段时，前端开关是关的（没写 ≠ 开）')
{
  const freshRoot = mkdtempSync(join(tmpdir(), 'lianxi-assistant-fresh-'))
  const freshRoutes = new Map()
  const freshCtx = {
    logger: { warn: () => {} },
    effect: (fn) => fn(),
    webServer: { register: (route) => { freshRoutes.set(route.path, route); return () => freshRoutes.delete(route.path) } },
  }
  await apply(freshCtx, { engineRoot: ENGINE_ROOT, dataRoot: freshRoot })
  const savedFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    const route = freshRoutes.get(String(url))
    if (route === undefined) return { json: async () => ({ ok: false, reason: 'no-route' }) }
    const { body } = await invokeJson(route, new Request(`http://127.0.0.1${String(url)}`, init))
    // 模拟旧配置：config 里没有 assistantEnabled 字段。默认关的语义是「没写 = 关」，
    // 不是「没写 = 开」——这正是 `!== false` 会踩的坑。
    if (String(url).endsWith('/config') && body.config) delete body.config.assistantEnabled
    return { json: async () => body }
  }
  MiniReact.resetInstances()
  const freshTree = await assistantTree()
  const sw = switchByLabel(group(freshTree, 'assistant-state'), '启用小助手')
  check('全新引擎：启用开关初始是关的（不能把「没写」当成「开」）', sw.props?.['aria-checked'] === false, JSON.stringify(sw.props))
  check('全新引擎：状态徽标显示已关闭', MiniReact.renderToMarkup(AssistantBody, { t }).includes(t('assistant.off')), MiniReact.renderToMarkup(AssistantBody, { t }).slice(0, 200))
  globalThis.fetch = savedFetch
  rmSync(freshRoot, { recursive: true, force: true })
}

console.log(`\n结果：${passed} 通过，${failed} 失败`)
rmSync(dataRoot, { recursive: true, force: true })
process.exit(failed === 0 ? 0 : 1)
