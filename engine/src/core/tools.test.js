// src/core/tools.test.js
// 工具适配层测试：画图降级 + 搜索降级。

import test from 'node:test'
import assert from 'node:assert/strict'
import { paint, search } from './tools.js'

test('画图：没配 API → 返回 null（默认不画）', async () => {
  const r = await paint(null, '一只猫')
  assert.equal(r, null, '没配 API 应返回 null 不画')
})

test('画图：配了 OpenAI 兼容 API → 能画', async () => {
  const fakeFetch = async (url, opts) => ({
    ok: true,
    json: async () => ({ data: [{ url: 'https://example.com/img.png' }] }),
  })
  const r = await paint({ baseUrl: 'https://api.example.com', apiKey: 'k', model: 'dall-e' }, '一只猫', { fetchFn: fakeFetch })
  assert.equal(r.url, 'https://example.com/img.png', '应返回图片 url')
})

test('搜索：优先 Tavily，配了 key → 走 tavily', async () => {
  const fakeFetch = async (url, opts) => {
    assert.ok(url.includes('tavily'), '应走 tavily 端点')
    return { ok: true, json: async () => ({ results: [{ title: 't', url: 'u', content: 'c' }] }) }
  }
  const r = await search({ provider: 'tavily', apiKey: 'k' }, 'test', { fetchFn: fakeFetch })
  assert.equal(r.provider, 'tavily')
  assert.equal(r.results.length, 1)
})

test('搜索：没配 API → 降级免费（空结果，不报错）', async () => {
  const r = await search({ provider: 'tavily' }, 'test')  // 没 apiKey
  assert.equal(r.provider, 'free', '没 key 应降级免费')
  assert.deepEqual(r.results, [])
})

// ---- 接进 brain：配置 + 凭据库 ----
import { createBrain } from './brain.js'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { maskSecret, SECRET_NAMES } from './credentials.js'

function freshBrain(config = {}) {
  const root = mkdtempSync(join(tmpdir(), 'anima-tools-'))
  const brain = createBrain({ dataRoot: root })
  Object.assign(brain.config, config)
  return { root, brain }
}

test('密钥：只存凭据库，不进 config.json；对外只有「配没配」和掩码', () => {
  const { root, brain } = freshBrain()
  assert.deepEqual(brain.secretState('image'), { configured: false, masked: null })
  const st = brain.saveSecret('image', 'sk-abcdefghijklmnopqrstuvwxyz')
  assert.equal(st.configured, true)
  assert.equal(st.masked, 'sk-********yz')
  assert.ok(!JSON.stringify(st).includes('abcdefghij'), '掩码里没有明文')
  assert.ok(!readFileSync(join(root, 'config.json'), 'utf8').includes('abcdefghij'), '明文没有写进 config.json')
  assert.ok(!JSON.stringify(brain.view()).includes('abcdefghij'), '推送给面板的状态里没有明文')
  assert.ok(!JSON.stringify(brain.status()).includes('abcdefghij'), 'status 里也没有明文')
  assert.equal(brain.secretState('search').configured, false, '两把密钥互不影响')
  assert.equal(brain.saveSecret('image', '').configured, false, '空串 = 清掉')
  assert.throws(() => brain.secretState('main'), /未知密钥名/)
  assert.throws(() => brain.saveSecret('../x', 'v'), /未知密钥名/)
  assert.deepEqual(SECRET_NAMES, ['image', 'search'])
  assert.equal(maskSecret('short'), '********', '太短的整个遮住，不泄露头尾')
  assert.equal(maskSecret(''), null)
  rmSync(root, { recursive: true, force: true })
})

test('画图：没配好 → 默认不画（null，不报错，不算没成）；配好了 → 存进画册并记能动感', async () => {
  const { root, brain } = freshBrain()
  assert.equal(await brain.paint('一只猫'), null, '没配 API：默认不画')
  assert.equal(brain.self.snapshot().agency.length, 0, '没条件不算「她试了没成」')
  assert.equal(brain.status().tools.image.configured, false)

  brain.config.imageApiEndpoint = 'https://api.example.com/v1'
  brain.config.imageModel = 'dall-e'
  assert.equal(await brain.paint('一只猫'), null, '缺密钥：仍不画')
  brain.saveSecret('image', 'sk-abcdefghijklmnop')
  assert.equal(brain.status().tools.image.configured, true)

  const calls = []
  const ok = async (url, opts) => { calls.push({ url, auth: opts.headers.authorization }); return { ok: true, json: async () => ({ data: [{ url: 'https://img.example.com/1.png' }] }) } }
  const p = await brain.paint('一只猫', { fetchFn: ok })
  assert.equal(p.url, 'https://img.example.com/1.png')
  assert.equal(calls[0].url, 'https://api.example.com/v1/images/generations')
  assert.equal(calls[0].auth, 'Bearer sk-abcdefghijklmnop', '密钥只在发请求时用明文')
  assert.equal(brain.paintings.snapshot().count, 1)
  assert.equal(brain.self.expectAct('paint') > 0.5, true, '画成了：预期上升')
  assert.ok(brain.psyche.state().used.draw >= 1, '画画是她的一种做法')

  const bad = async () => ({ ok: false })
  const expBefore = brain.self.expectAct('paint')
  assert.equal(await brain.paint('再画一张', { fetchFn: bad }), null, '配好了却画不出来：静默不画')
  assert.ok(brain.self.expectAct('paint') < expBefore, '记了一次没成：预期往下挪')
  assert.equal(brain.self.snapshot().agency[0].n, 2)
  assert.equal(brain.paintings.snapshot().count, 1, '没成不入画册')

  brain.config.imageEnabled = false
  assert.equal(await brain.paint('关了开关', { fetchFn: ok }), null, '开关关了不画')
  rmSync(root, { recursive: true, force: true })
})

test('搜索：配了 Tavily 密钥 → 走 tavily；没配 → 降级免费（空结果，不报错，不算没成）', async () => {
  const { root, brain } = freshBrain()
  const free = await brain.search('今天天气')
  assert.equal(free.provider, 'free')
  assert.deepEqual(free.results, [])
  assert.equal(brain.self.snapshot().agency.length, 0)

  brain.saveSecret('search', 'tvly-abcdefghijklmnop')
  assert.equal(brain.status().tools.search.configured, true)
  const fetchFn = async (url, opts) => ({ ok: true, json: async () => ({ results: [{ title: 't', url: 'u', content: 'c' }] }) })
  const r = await brain.search('今天天气', { fetchFn })
  assert.equal(r.provider, 'tavily')
  assert.equal(r.results.length, 1)
  assert.ok(brain.psyche.state().used.web >= 1, '上网查是她的一种做法')
  assert.equal(brain.self.snapshot().agency.find((a) => a.name === 'search').hit, 1)

  const none = await brain.search('冷门', { fetchFn: async () => ({ ok: true, json: async () => ({ results: [] }) }) })
  assert.equal(none.results.length, 0)
  assert.equal(brain.self.snapshot().agency.find((a) => a.name === 'search').n, 2, '配好了却一无所获：记一次没成')

  brain.config.searchApiEndpoint = 'https://search.example.com/q'
  let seen = null
  await brain.search('x', { fetchFn: async (url) => { seen = url; return { ok: true, json: async () => ({ results: [] }) } } })
  assert.equal(seen, 'https://search.example.com/q', '可独立配置端点')
  rmSync(root, { recursive: true, force: true })
})

test('view()：本子和画册只给最近几条的摘要，图片数据（b64）不进推送帧', () => {
  const { root, brain } = freshBrain()
  for (let i = 0; i < 9; i++) brain.notebook.write(`第${i}篇：${'字'.repeat(200)}`, { title: `标题${i}` })
  brain.paintings.add({ prompt: '海边', url: 'https://img.example.com/a.png' })
  brain.paintings.add({ prompt: '花园', b64: 'A'.repeat(500000) })
  const v = brain.view()
  assert.equal(v.notebook.count, 9)
  assert.equal(v.notebook.recent.length, 6)
  assert.ok(v.notebook.recent.every((p) => p.preview.length <= 80 && !('text' in p)), '只给开头，不给全文')
  assert.equal(v.paintings.count, 2)
  assert.equal(v.paintings.recent[0].prompt, '花园', '最近的在前')
  assert.equal(v.paintings.recent[0].hasImage, true)
  assert.equal(v.paintings.recent[0].url, null)
  assert.ok(!JSON.stringify(v).includes('AAAAAAAAAA'), 'b64 不进推送帧')
  assert.ok(JSON.stringify(v).length < 20000, `推送帧很小：${JSON.stringify(v).length}`)
  assert.ok(JSON.stringify(brain.status()).includes('AAAAAAAAAA'), '完整 status() 仍带全部')
  assert.ok('tools' in v && 'image' in v.tools && 'search' in v.tools)
  rmSync(root, { recursive: true, force: true })
})
