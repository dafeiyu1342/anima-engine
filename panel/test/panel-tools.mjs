// test/panel-tools.mjs
// 画图 / 搜索设置 + 本子 / 画册 展示：
//   · Host：具名密钥（image / search）、取值校验、白名单、明文绝不外泄
//   · 前端：设置页「画图」「搜索」组真的写对 patch、密钥保存后徽标立刻更新
//   · 状态页：本子、画册（缩略图只认 http(s)）、工具就绪状态
//
// 前端的 fetch 直接转给真 Host 路由，Host 背后是真引擎：整条链路端到端走通。
// 跑法：node test/panel-tools.mjs [引擎目录]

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

// ---------- 真 Host + 真引擎 ----------
const dataRoot = mkdtempSync(join(tmpdir(), 'lianxi-tools-panel-'))
const { apply } = await import(pathToFileURL(join(PANEL_ROOT, 'src/index.js')).href)
const routes = new Map()
await apply({
  logger: { warn: () => {} },
  effect: (fn) => fn(),
  webServer: { register: (route) => { routes.set(route.path, route); return () => routes.delete(route.path) } },
}, { engineRoot: ENGINE_ROOT, dataRoot })

async function call(path, init) {
  const route = routes.get(path)
  if (route === undefined) return { status: 404, body: { ok: false, reason: 'no-route' } }
  return invokeJson(route, new Request(`http://127.0.0.1${path}`, init))
}
const post = (path, body) => call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

// 引擎实例：从 /events 路由里拿不到，直接再 import 同一个宿主模块太绕；用 status 看就行。
// 这里需要往引擎里塞数据（本子/画册），借 EngineHost 的同一个 brain：boot 时它挂在 apply 里，
// 所以另起一个宿主指向同一个数据目录不行（sqlite 单写）。改用 globalThis 钩子：看 brain 暴露没有。
const live = await import(pathToFileURL(join(ENGINE_ROOT, 'src/index.js')).href)
void live

// ============ [1] Host：具名密钥 ============
console.log('\n[1] Host：具名密钥 + 取值校验')
const PLAINTEXT_IMAGE = 'sk-image-PLAINTEXT-1234567890abcdef'
const PLAINTEXT_SEARCH = 'tvly-search-PLAINTEXT-0987654321zyx'
const PLAINTEXT_MAIN = 'main-key-PLAINTEXT-abcdefghijklmn'
const leaks = []
const watchLeak = (label, value) => {
  const text = JSON.stringify(value)
  for (const p of [PLAINTEXT_IMAGE, PLAINTEXT_SEARCH, PLAINTEXT_MAIN, 'PLAINTEXT']) if (text.includes(p)) leaks.push(`${label}含明文 ${p}`)
}

let cfg = await call('/api/lianxi/config')
check('GET /config 带三把密钥的状态', ['main', 'image', 'search'].every((k) => cfg.body.secrets?.[k] !== undefined), JSON.stringify(cfg.body.secrets))
check('默认全部未配置', ['main', 'image', 'search'].every((k) => cfg.body.secrets[k].configured === false))
check('旧的 secret 字段仍在（兼容）', cfg.body.secret?.configured === false)
check('默认配置带画图/搜索字段', cfg.body.config.imageEnabled === true && cfg.body.config.searchProvider === 'tavily' && cfg.body.config.imageApiEndpoint === '')

let r = await post('/api/lianxi/secret', { name: 'image', value: PLAINTEXT_IMAGE })
check('写画图密钥 → 200', r.status === 200 && r.body.ok === true, JSON.stringify(r.body))
check('响应带名字', r.body.name === 'image')
check('响应只有掩码', r.body.secret.configured === true && /^sk-\*{8}ef$/.test(r.body.secret.masked), r.body.secret.masked)
watchLeak('POST /secret(image)', r.body)
cfg = await call('/api/lianxi/config')
watchLeak('GET /config', cfg.body)
check('GET /config：image 已配置，search/main 没受影响', cfg.body.secrets.image.configured && !cfg.body.secrets.search.configured && !cfg.body.secrets.main.configured)

r = await post('/api/lianxi/secret', { name: 'search', value: PLAINTEXT_SEARCH })
check('写搜索密钥 → 200', r.status === 200 && r.body.secret.configured === true)
watchLeak('POST /secret(search)', r.body)
r = await post('/api/lianxi/secret', { value: PLAINTEXT_MAIN })
check('不带 name 仍是主密钥（行为不变）', r.status === 200 && r.body.name === 'main' && r.body.secret.configured === true, JSON.stringify(r.body))
watchLeak('POST /secret(main)', r.body)
cfg = await call('/api/lianxi/config')
check('三把密钥互相独立', ['main', 'image', 'search'].every((k) => cfg.body.secrets[k].configured === true))

r = await post('/api/lianxi/secret', { name: 'audit_secret', value: 'x'.repeat(20) })
check('未知密钥名 → 400（挡掉去写审计密钥之类）', r.status === 400 && r.body.reason === 'unknown-secret', JSON.stringify(r.body))
r = await post('/api/lianxi/secret', { name: '../etc', value: 'x'.repeat(20) })
check('路径穿越式的名字 → 400', r.status === 400)
r = await post('/api/lianxi/secret', { name: 'image', value: '   ' })
check('空值 → 400', r.status === 400 && r.body.reason === 'empty-value')

// 取值校验
const okPatch = await post('/api/lianxi/config', { patch: { imageApiEndpoint: 'https://api.example.com/v1', imageModel: 'dall-e-3', imageProvider: 'custom', searchProvider: 'free', searchApiEndpoint: '', imageEnabled: false } })
check('合法的画图/搜索配置 → 200 并写进去', okPatch.status === 200 && okPatch.body.config.imageApiEndpoint === 'https://api.example.com/v1' && okPatch.body.config.imageProvider === 'custom' && okPatch.body.config.imageEnabled === false, JSON.stringify(okPatch.body).slice(0, 200))
for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'ftp://example.com', 'http://a b.com', 'data:text/html,x', 'https://', 'x'.repeat(301)]) {
  const reply = await post('/api/lianxi/config', { patch: { imageApiEndpoint: bad } })
  check(`端点 ${JSON.stringify(bad.slice(0, 28))} → 400`, reply.status === 400 && reply.body.reason === 'invalid-values', `${reply.status} ${JSON.stringify(reply.body).slice(0, 100)}`)
}
check('空端点合法（用默认）', (await post('/api/lianxi/config', { patch: { searchApiEndpoint: '' } })).status === 200)
check('画图服务只能是 openai/custom', (await post('/api/lianxi/config', { patch: { imageProvider: 'evil' } })).status === 400)
check('搜索服务只能是 tavily/free', (await post('/api/lianxi/config', { patch: { searchProvider: 'bing' } })).status === 400)
check('模型名不能换行', (await post('/api/lianxi/config', { patch: { imageModel: 'a\nb' } })).status === 400)
check('模型名不能太长', (await post('/api/lianxi/config', { patch: { imageModel: 'm'.repeat(101) } })).status === 400)
check('开关必须是布尔', (await post('/api/lianxi/config', { patch: { imageEnabled: 'yes' } })).status === 400)
check('白名单仍然拦未知字段', (await post('/api/lianxi/config', { patch: { imageApiKey: 'leak' } })).body.reason === 'unknown-fields')
check('密钥字段不能走 /config 写（imageApiKey/searchApiKey 不在白名单）', (await post('/api/lianxi/config', { patch: { searchApiKey: 'leak' } })).status === 400)
const before = (await call('/api/lianxi/config')).body.config.imageModel
const mixed = await post('/api/lianxi/config', { patch: { dailyLimit: 77, imageProvider: 'evil' } })
check('一个非法值 → 整个 patch 都不写（不半写）', mixed.status === 400 && (await call('/api/lianxi/config')).body.config.dailyLimit !== 77 && (await call('/api/lianxi/config')).body.config.imageModel === before)

// 真实模型（规格 2.5 / 2.6）：白名单 + 取值校验
const okModel = await post('/api/lianxi/config', { patch: { modelEnabled: true, chatApiEndpoint: 'https://api.example.com/v1', chatModel: 'claude-sonnet-5.5', modelTimeoutMs: 60000, modelMaxTokens: 800, modelTemperature: 0.7 } })
check('合法的模型配置 → 200 并写进去', okModel.status === 200 && okModel.body.config.chatModel === 'claude-sonnet-5.5' && okModel.body.config.modelTemperature === 0.7, JSON.stringify(okModel.body).slice(0, 200))
for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'ftp://example.com', 'http://a b.com']) {
  const reply = await post('/api/lianxi/config', { patch: { chatApiEndpoint: bad } })
  check(`模型端点 ${JSON.stringify(bad.slice(0, 24))} → 400`, reply.status === 400 && reply.body.reason === 'invalid-values', `${reply.status} ${JSON.stringify(reply.body).slice(0, 100)}`)
}
check('模型端点留空合法（用默认）', (await post('/api/lianxi/config', { patch: { chatApiEndpoint: '' } })).status === 200)
check('模型名不能换行', (await post('/api/lianxi/config', { patch: { chatModel: 'a\nb' } })).status === 400)
check('模型名不能太长', (await post('/api/lianxi/config', { patch: { chatModel: 'm'.repeat(101) } })).status === 400)
check('模型开关必须是布尔', (await post('/api/lianxi/config', { patch: { modelEnabled: 'yes' } })).status === 400)
check('模型超时必须是 1000~600000 的整数', (await post('/api/lianxi/config', { patch: { modelTimeoutMs: 50 } })).status === 400 && (await post('/api/lianxi/config', { patch: { modelTimeoutMs: 1.5 } })).status === 400)
check('模型最大输出必须是 16~32000 的整数', (await post('/api/lianxi/config', { patch: { modelMaxTokens: 4 } })).status === 400)
check('模型温度必须是 0~2 的数', (await post('/api/lianxi/config', { patch: { modelTemperature: 9 } })).status === 400 && (await post('/api/lianxi/config', { patch: { modelTemperature: 'hot' } })).status === 400)
check('密钥字段不能走 /config 写（chatApiKey 不在白名单）', (await post('/api/lianxi/config', { patch: { chatApiKey: 'leak' } })).body.reason === 'unknown-fields')
// 嵌入：local / cloud / off 三选一，门槛 0.2~0.95
check('嵌入方式只能是 local/cloud/off', (await post('/api/lianxi/config', { patch: { embedMode: 'banana' } })).status === 400)
for (const mode of ['local', 'cloud', 'off']) {
  check(`嵌入方式 ${mode} → 200`, (await post('/api/lianxi/config', { patch: { embedMode: mode } })).status === 200)
}
check('召回门槛越界 → 400', (await post('/api/lianxi/config', { patch: { embedFloor: 1.5 } })).status === 400 && (await post('/api/lianxi/config', { patch: { embedFloor: -0.1 } })).status === 400 && (await post('/api/lianxi/config', { patch: { embedFloor: 'loose' } })).status === 400)
check('召回门槛 0.7 → 200 并写进去', (await post('/api/lianxi/config', { patch: { embedFloor: 0.7 } })).body.config.embedFloor === 0.7)
check('status 带嵌入状态（调用/log 能看到 ready/mode/floor）', (await call('/api/lianxi/status')).body.status.embed?.mode !== undefined, JSON.stringify((await call('/api/lianxi/status')).body.status.embed).slice(0, 200))

const secretCfg = await call('/api/lianxi/config')
check('模型密钥就是主密钥（main），和画图/搜索分开', ['main', 'image', 'search'].every((k) => secretCfg.body.secrets[k].configured === true))

const status = (await call('/api/lianxi/status')).body.status
watchLeak('GET /status', status)
check('status 带 tools 状态', status.tools?.image !== undefined && status.tools?.search !== undefined)
check('status 带 model 状态（配置 + 没接模型）', status.model !== undefined && status.model.connected === false && status.model.configured === true, JSON.stringify(status.model).slice(0, 200))

// 手动入睡 / 叫醒（POST /api/lianxi/sleep）
check('没带 body 的 POST /sleep → 默认入睡', (await post('/api/lianxi/sleep', {})).body.ok === true)
check('入睡后 status.sleeping.asleep = true', (await call('/api/lianxi/status')).body.status.sleeping.asleep === true)
check('POST /sleep {asleep:false} → 叫醒', (await post('/api/lianxi/sleep', { asleep: false })).body.ok === true)
check('叫醒后 status.sleeping.asleep = false', (await call('/api/lianxi/status')).body.status.sleeping.asleep === false)
check('非 POST 方法 → 405', (await call('/api/lianxi/sleep')).status === 405)

// 工作模式联动：开 → 强制入睡；关 → 叫醒
check('工作模式开 → 强制入睡', (await post('/api/lianxi/config', { patch: { workModeEnabled: true } })).status === 200)
await settle()
check('工作模式开启后她睡着了', (await call('/api/lianxi/status')).body.status.sleeping.asleep === true)
check('工作模式关 → 叫醒', (await post('/api/lianxi/config', { patch: { workModeEnabled: false } })).status === 200)
check('工作模式关闭后她醒了', (await call('/api/lianxi/status')).body.status.sleeping.asleep === false)


check('画图：关着开关 → 未就绪', status.tools.image.configured === false && status.tools.image.enabled === false)
check('搜索：切到 free 但密钥在 → configured 仍反映密钥', status.tools.search.configured === true && status.tools.search.provider === 'free')
const configFile = readFileSync(join(dataRoot, 'config.json'), 'utf8')
check('config.json 里没有任何明文密钥', !/PLAINTEXT/.test(configFile))
check('整条链路上没有泄漏明文', leaks.length === 0, leaks.join('；'))

// ============ [2] 前端 ↔ Host ↔ 引擎 ============
console.log('\n[2] 前端：设置页画图/搜索组')
let factory = null
const doc = { head: { appendChild: () => {} }, createElement: (tag) => ({ tag, dataset: {}, textContent: '' }), querySelector: () => null, addEventListener: () => {}, removeEventListener: () => {} }
new Function('window', 'document', readFileSync(join(PANEL_ROOT, 'client.js'), 'utf8'))({ __ModuleLoader__: { load: (d) => { factory = d.factory } } }, doc)
const exportsClient = factory(() => ({ createElement: MiniReact.createElement, useState: MiniReact.useState, useEffect: MiniReact.useEffect, useCallback: MiniReact.useCallback, useRef: MiniReact.useRef }))
let dicts = {}
const slots = []
const ctx = {
  locale: {
    bind: () => (key, args) => { let text = dicts.zh?.[key] ?? key; if (args !== undefined) for (const [n, v] of Object.entries(args)) text = text.replace(`{${n}}`, String(v)); return text },
    register: (ns, d) => { dicts = d },
  },
  effect: (fn) => fn(),
  sidebarRightTabs: { register: () => () => {} },
  slots: { inject: (name, register) => register(), register: (options, component) => { slots.push({ options, component }); return () => {} } },
}
exportsClient.apply(ctx)
const t = ctx.locale.bind('lianxiPanel')
const StatusBody = slots.find((s) => s.options.key.endsWith('#status')).component
const SettingsBody = slots.find((s) => s.options.key.endsWith('#settings')).component

// 前端的 fetch 直接转给真 Host 路由
globalThis.fetch = async (url, init) => {
  const path = String(url)
  const route = routes.get(path)
  if (route === undefined) return { json: async () => ({ ok: false, reason: 'no-route' }) }
  const { body } = await invokeJson(route, new Request(`http://127.0.0.1${path}`, init))
  return { json: async () => body }
}
class FakeEventSource {
  static instances = []
  constructor(url) { this.url = url; this.handlers = new Map(); this.closed = false; FakeEventSource.instances.push(this) }
  addEventListener(type, fn) { if (!this.handlers.has(type)) this.handlers.set(type, new Set()); this.handlers.get(type).add(fn) }
  fire(type, payload) { for (const fn of this.handlers.get(type) ?? []) fn(payload) }
  close() { this.closed = true }
}
globalThis.EventSource = FakeEventSource

function findNode(node, predicate) {
  if (node === null || node === undefined || typeof node !== 'object') return null
  if (Array.isArray(node)) { for (const c of node) { const f = findNode(c, predicate); if (f !== null) return f } return null }
  if (predicate(node)) return node
  for (const c of node.children ?? []) { const f = findNode(c, predicate); if (f !== null) return f }
  return null
}
async function settingsTree() {
  for (let i = 0; i < 40; i++) {
    const html = MiniReact.renderToMarkup(SettingsBody, { t })
    if (!html.includes('loading')) return MiniReact.renderToTree(SettingsBody, { t })
    await settle(5)
  }
  return MiniReact.renderToTree(SettingsBody, { t })
}
const group = (tree, name) => findNode(tree, (n) => n.props?.['data-lianxi-group'] === name)
const textInput = (tree, label) => findNode(tree, (n) => n.type === 'input' && n.props?.type === 'text' && n.props?.['aria-label'] === label)

MiniReact.resetInstances()
FakeEventSource.instances = []
let tree = await settingsTree()
check('设置页有「画图」组', group(tree, 'image') !== null)
check('设置页有「搜索」组', group(tree, 'search') !== null)
check('设置页有画图密钥块和搜索密钥块', group(tree, 'secret-image') !== null && group(tree, 'secret-search') !== null)
check('主密钥块仍在', group(tree, 'secret') !== null)
check('画图组有 4 项：开关/服务/地址/模型', findNode(group(tree, 'image'), (n) => n.props?.role === 'switch') !== null && findNode(group(tree, 'image'), (n) => n.type === 'select') !== null && textInput(group(tree, 'image'), 'API 地址') !== null && textInput(group(tree, 'image'), '模型') !== null)
check('搜索组有 2 项：服务/地址', findNode(group(tree, 'search'), (n) => n.type === 'select') !== null && textInput(group(tree, 'search'), 'API 地址（留空用默认）') !== null)
check('画图开关反映引擎里的值（关着）', findNode(group(tree, 'image'), (n) => n.props?.role === 'switch').props['aria-checked'] === false)
check('地址输入框显示引擎里的值', textInput(group(tree, 'image'), 'API 地址').props.value === 'https://api.example.com/v1')
check('服务下拉显示引擎里的值', findNode(group(tree, 'image'), (n) => n.type === 'select').props.value === 'custom')

// 改模型：onChange 改草稿 → onBlur 提交 → Host → 引擎
const modelInput = textInput(group(tree, 'image'), '模型')
modelInput.props.onChange({ target: { value: '  gpt-image-1  ' } })
tree = MiniReact.renderToTree(SettingsBody, { t })
textInput(group(tree, 'image'), '模型').props.onBlur()
await settle(40)
check('改模型 → 引擎里变了（已去掉首尾空白）', (await call('/api/lianxi/config')).body.config.imageModel === 'gpt-image-1')
tree = await settingsTree()
check('提示「已保存」', MiniReact.renderToMarkup(SettingsBody, { t }).includes('已保存'))

// 没改就不写
const writesBefore = JSON.stringify((await call('/api/lianxi/config')).body.config)
textInput(group(tree, 'image'), '模型').props.onBlur()
await settle(30)
check('没改动就不发写请求', JSON.stringify((await call('/api/lianxi/config')).body.config) === writesBefore)

// 改成非法端点：Host 拒绝，面板显示原因，引擎里没变
tree = MiniReact.renderToTree(SettingsBody, { t })
textInput(group(tree, 'image'), 'API 地址').props.onChange({ target: { value: 'javascript:alert(1)' } })
tree = MiniReact.renderToTree(SettingsBody, { t })
textInput(group(tree, 'image'), 'API 地址').props.onBlur()
await settle(40)
const html = MiniReact.renderToMarkup(SettingsBody, { t })
check('非法端点：面板显示原因', html.includes('data-lianxi-notice="error"') && html.includes('端点必须是 http(s)://'), html.match(/data-lianxi-notice[^<]{0,120}/)?.[0])
check('非法端点：引擎里没变', (await call('/api/lianxi/config')).body.config.imageApiEndpoint === 'https://api.example.com/v1')

// 开关、下拉
tree = await settingsTree()
findNode(group(tree, 'image'), (n) => n.props?.role === 'switch').props.onClick()
await settle(40)
check('开关打开 → 引擎里 imageEnabled=true', (await call('/api/lianxi/config')).body.config.imageEnabled === true)
tree = await settingsTree()
findNode(group(tree, 'search'), (n) => n.type === 'select').props.onChange({ target: { value: 'tavily' } })
await settle(40)
check('搜索服务切到 tavily', (await call('/api/lianxi/config')).body.config.searchProvider === 'tavily')

// 密钥：保存后徽标立刻变（修的 bug：以前要刷新才变）
tree = await settingsTree()
const imageSecretBefore = MiniReact.renderToMarkup(SettingsBody, { t })
check('画图密钥块显示「已配置」（上面 Host 测试里已存过）', /data-lianxi-group="secret-image".{0,400}data-lianxi-secret-state="configured"/.test(imageSecretBefore))
check('画图密钥块显示掩码', imageSecretBefore.includes('sk-********ef'))
check('页面里没有任何明文密钥', !/PLAINTEXT/.test(imageSecretBefore))

// 保存后徽标立刻变：必须从「未配置」开始，否则断言什么也证明不了。
// 换一个全新的 Host + 引擎（新数据目录），路由表里的路由被新实例顶替。
const freshRoot = mkdtempSync(join(tmpdir(), 'lianxi-tools-panel2-'))
await apply({
  logger: { warn: () => {} },
  effect: (fn) => fn(),
  webServer: { register: (route) => { routes.set(route.path, route); return () => routes.delete(route.path) } },
}, { engineRoot: ENGINE_ROOT, dataRoot: freshRoot })
MiniReact.resetInstances()
tree = await settingsTree()
const virgin = MiniReact.renderToMarkup(SettingsBody, { t })
check('新引擎：搜索密钥一开始是「未配置」', /data-lianxi-group="secret-search".{0,400}data-lianxi-secret-state="missing"/.test(virgin))
check('新引擎：画图密钥也是「未配置」', /data-lianxi-group="secret-image".{0,400}data-lianxi-secret-state="missing"/.test(virgin))
check('新引擎：没有掩码可显示', !/\*{8}/.test(virgin))

const newKey = 'tvly-FROM-PANEL-1234567890abcdef'
const input = findNode(group(tree, 'secret-search'), (n) => n.props?.['data-lianxi-secret-input'] === true)
input.props.onChange({ target: { value: newKey } })
tree = MiniReact.renderToTree(SettingsBody, { t })
findNode(group(tree, 'secret-search'), (n) => n.props?.['data-lianxi-secret-submit'] === true).props.onClick()
await settle(60)
const afterHtml = MiniReact.renderToMarkup(SettingsBody, { t })
check('保存搜索密钥 → 徽标立刻变成「已配置」（不用刷新）', /data-lianxi-group="secret-search".{0,400}data-lianxi-secret-state="configured"/.test(afterHtml))
check('保存后显示掩码 tvl********ef', afterHtml.includes('tvl********ef'), afterHtml.match(/tvl[*]+\w+/)?.[0])
check('画图密钥块不受影响，仍是「未配置」', /data-lianxi-group="secret-image".{0,400}data-lianxi-secret-state="missing"/.test(afterHtml))
check('保存后输入框清空，明文不在页面里', !afterHtml.includes('FROM-PANEL'))
check('引擎的凭据库里确实存了', (await call('/api/lianxi/config')).body.secrets.search.configured === true)
check('另一把密钥在引擎里也没被动', (await call('/api/lianxi/config')).body.secrets.image.configured === false)

// 主密钥：保存后徽标同样立刻变（原来的 bug：要刷新才变）
const mainInput = findNode(group(MiniReact.renderToTree(SettingsBody, { t }), 'secret'), (n) => n.props?.['data-lianxi-secret-input'] === true)
mainInput.props.onChange({ target: { value: 'main-FROM-PANEL-abcdefghijklmnop' } })
findNode(group(MiniReact.renderToTree(SettingsBody, { t }), 'secret'), (n) => n.props?.['data-lianxi-secret-submit'] === true).props.onClick()
await settle(60)
const mainHtml = MiniReact.renderToMarkup(SettingsBody, { t })
check('主密钥：保存后徽标立刻变成「已配置」', /data-lianxi-group="secret".{0,400}data-lianxi-secret-state="configured"/.test(mainHtml))
check('主密钥：页面里没有明文', !mainHtml.includes('FROM-PANEL'))

// ============ [3] 状态页：本子 / 画册 / 工具 ============
console.log('\n[3] 状态页：本子、画册、工具')
const { createBrain } = await import(pathToFileURL(join(ENGINE_ROOT, 'src/core/brain.js')).href)
const demo = createBrain({ dataRoot: mkdtempSync(join(tmpdir(), 'lianxi-tools-demo-')) })
function renderFrame(status) {
  MiniReact.resetInstances()
  FakeEventSource.instances = []
  MiniReact.renderToMarkup(StatusBody, { t })
  FakeEventSource.instances[0].fire('message', { data: JSON.stringify({ type: 'status', status }) })
  return MiniReact.renderToMarkup(StatusBody, { t })
}
let page = renderFrame(JSON.parse(JSON.stringify(demo.view())))
check('空本子：显示「还没写过」', page.includes('data-lianxi-notebook-empty') && page.includes('（还没写过）'))
check('空画册：显示「还没画过」', page.includes('data-lianxi-paintings-empty') && page.includes('（还没画过）'))
check('工具状态：没配好默认不画', page.includes('data-lianxi-tool-image="off"') && page.includes('没配好，默认不画'))
check('工具状态：搜索免费（空结果）', page.includes('data-lianxi-tool-search="free"') && page.includes('免费（空结果）'))

demo.notebook.write('今天画了一幅海边的画，天很蓝。' + '字'.repeat(300), { title: '海边' })
demo.notebook.write('想起答应过他的事', { title: '待办' })
demo.paintings.add({ prompt: '海边', url: 'https://img.example.com/sea.png' })
demo.paintings.add({ prompt: '花园（只有 b64）', b64: 'QUJD'.repeat(100000) })
demo.paintings.add({ prompt: '恶意链接', url: 'javascript:alert(1)' })
demo.paintings.add({ prompt: '内联数据', url: 'data:image/svg+xml,<svg onload=alert(1)>' })
demo.config.imageApiEndpoint = 'https://api.example.com/v1'
demo.config.imageModel = 'dall-e'
demo.saveSecret('image', 'sk-demo-key-1234567890')
demo.saveSecret('search', 'tvly-demo-key-1234567890')
demo.config.searchProvider = 'tavily'
const frame = JSON.parse(JSON.stringify(demo.view()))
page = renderFrame(frame)
check('本子：列出标题', page.includes('data-lianxi-notebook') && page.includes('海边') && page.includes('待办'))
check('本子：只显示开头，不显示全文（预览最多 80 字，全文有 300+ 字）', page.includes('今天画了一幅海边的画') && !page.includes('字'.repeat(100)))
check('本子：显示字数', /\d+ 字/.test(page))
check('本子：折叠区头部显示篇数', /data-lianxi-fold="notebook"[^>]*><summary[^>]*><span>本子<\/span><span[^>]*>2<\/span>/.test(page))
check('画册：https 链接渲染成缩略图', page.includes('<img') && page.includes('src="https://img.example.com/sea.png"'))
check('画册：缩略图懒加载、不带 referrer', page.includes('loading="lazy"') && page.includes('referrerPolicy="no-referrer"'))
check('画册：javascript: 链接不渲染成图', !page.includes('javascript:'))
check('画册：data: 链接不渲染成图', !page.includes('data:image/svg'))
check('画册：只有 b64 的显示占位，不带图片数据', page.includes('🖼') && !page.includes('QUJDQUJD'))
check('推送帧里没有图片 b64 数据', !JSON.stringify(frame).includes('QUJDQUJD'))
check('推送帧里没有任何明文密钥', !JSON.stringify(frame).includes('demo-key'))
check('推送帧很小（本子全文/b64 不进帧）', JSON.stringify(frame).length < 25000, String(JSON.stringify(frame).length))
check('工具状态：画图已就绪', page.includes('data-lianxi-tool-image="ready"') && page.includes('已就绪'))
check('工具状态：搜索走 Tavily', page.includes('data-lianxi-tool-search="ready"') && page.includes('Tavily'))
page = renderFrame({ ...frame, tools: { image: { enabled: false, configured: true }, search: { provider: 'tavily', configured: false } } })
check('开关关着：显示「开关关着」', page.includes('开关关着'))
check('Tavily 没密钥：显示免费', page.includes('免费（空结果）'))

// ---------- 收尾 ----------
MiniReact.unmountAll()
rmSync(dataRoot, { recursive: true, force: true })
console.log(`\n结果：${passed} 通过，${failed} 失败`)
process.exit(failed === 0 ? 0 : 1)
