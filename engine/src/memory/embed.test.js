// src/memory/embed.test.js
// 嵌入测试：量化往返 + fail-open 降级 + 语义召回。

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { createEmbedder, quantize, fromRow, toRow, hashOf, MEANING, modelEnv } from './embed.js'

test('embed：int8 量化往返不丢信息', () => {
  const arr = [0.1, -0.5, 0.9, 0.0, -0.3]
  const { q, s } = quantize(arr)
  assert.ok(q instanceof Int8Array)
  assert.ok(s > 0)
  // 往返：q * s 应近似原值
  for (let i = 0; i < arr.length; i++) {
    assert.ok(Math.abs(q[i] * s - arr[i]) < Math.abs(arr[i]) * 0.05 + 0.01, '量化误差应在 5% 内')
  }
})

test('embed：模型不可用 → near 返回 null（fail-open，不崩）', async () => {
  const embedder = createEmbedder({
    root: '/tmp/no-model',
    load: async () => { throw new Error('model not installed') },
  })
  const r = await embedder.near('查询')
  assert.equal(r, null, '模型不可用应返回 null 让调用方降级')
  const s = embedder.status()
  assert.equal(s.ready, false)
  assert.ok(s.broken, '应记录 broken 原因')
})

test('embed：注入可用模型 → index 能建向量、near 不抛错', async () => {
  const DIM = 512
  const fakeModel = async (texts) => ({
    tolist: () => texts.map(() => Array(DIM).fill(0.05)),  // 常量向量，方向一致
  })
  const embedder = createEmbedder({ root: '/tmp/fake', load: async () => fakeModel })
  const items = [{ id: 'a', content: '我喜欢吃鱼' }]
  const n = await embedder.index(items)
  assert.equal(n, 1, '应建 1 条向量')
  const near = await embedder.near('鱼')
  // 模型可用，near 不返回 null（召回空不空取决于模型质量，这里只验证不崩）
  assert.notEqual(near, null, '模型可用时 near 不应返回 null')
  assert.equal(embedder.status().vectors, 1, '向量数应=1')
})

test('embed：本地模型目录指向 <root>/models，且不联网找模型', async () => {
  const env = modelEnv('/data/lianxi')
  assert.equal(env.localModelPath, '/data/lianxi/models', '应只在数据目录下找模型')
  assert.equal(env.cacheDir, '/data/lianxi/models', '缓存也落这儿，不留一份在包里')
  assert.equal(env.allowRemoteModels, false, '不许偷偷联网下模型')
})

test('embed：装了真模型 → 512 维、已归一化的向量（没有模型/库就跳过）', async (t) => {
  const root = process.env.LIANXI_DATA_ROOT || `${process.env.HOME}/.lianxi-engine`
  const dir = `${root}/models/${MEANING.model}/onnx/model_int8.onnx`
  if (!existsSync(dir)) return t.skip(`没装模型：${dir}`)
  // 真模型路径需要 transformers 库。公开侧引擎**故意零依赖**（embedding fail-open 到字面搜索），
  // 库里没有 transformers；光有模型文件没有库也跑不起来，所以库不可用同样跳过。
  try {
    await import('@huggingface/transformers')
  } catch {
    return t.skip('没装 @huggingface/transformers（公开侧零依赖，真模型是可选项）')
  }
  const embedder = createEmbedder({ root })
  const near = await embedder.near('下雨')
  assert.notEqual(near, null, '真模型应能算出来')
  const st = embedder.status()
  assert.equal(st.ready, true)
  assert.ok(st.vectors >= 0)
  // 直接调一次 embed 看维度和归一化
  const out = (await embedder.embed(['鲢汐']))[0]
  assert.equal(out.length, 512, 'bge-small-zh 是 512 维')
  const norm = Math.sqrt(out.reduce((s, x) => s + x * x, 0))
  assert.ok(Math.abs(norm - 1) < 0.02, `应已归一化，实际 ${norm}`)
})

test('embed：上一套编码留下的向量不当数（内容没变也不拿它算）', async () => {
  const DIM = 4
  // 这条旧向量和查询同向（余弦 ≈1）：如果被当成数，它一定会被召回，测试就看得出差别
  const stale = { ...toRow(hashOf('同一段内容'), quantize([1, 0, 0, 0])), t: 'v1|old-model' }
  const fake = async (texts) => ({ tolist: () => texts.map(() => [1, 0, 0, 0]) })
  const embedder = createEmbedder({ root: '/tmp/fake2', load: async () => fake, vectors: { a: stale } })
  assert.equal(embedder.status().vectors, 0, '指纹对不上的旧向量加载时就丢掉')
  const got = await embedder.near('查询')
  assert.equal(got.size, 0, '不该拿旧向量算分（新向量还没建）')
})

test('embed：换了模型/编码方式后，index 会把旧向量重建一遍', async () => {
  const DIM = 4
  const fake = async (texts) => ({ tolist: () => texts.map(() => [1, 0, 0, 0]) })
  const stale = { ...toRow(hashOf('同一段内容'), quantize([0.1, 0.995, 0, 0])), t: 'v1|old-model' }
  const embedder = createEmbedder({ root: '/tmp/fake2b', load: async () => fake, vectors: { a: stale } })
  assert.equal(await embedder.index([{ id: 'a', content: '同一段内容' }]), 1, '内容没变但指纹变了，要重算')
  assert.equal(embedder.status().vectors, 1)
})

test('embed：存下来的向量带指纹', async () => {
  const DIM = 4
  const saved = {}
  const fake = async (texts) => ({ tolist: () => texts.map(() => [1, 0, 0, 0]) })
  const embedder = createEmbedder({
    root: '/tmp/fake2c', load: async () => fake,
    saveVector: async (id, row) => { saved[id] = row },
  })
  await embedder.index([{ id: 'a', content: '同一段内容' }])
  assert.ok(saved.a && typeof saved.a.t === 'string' && saved.a.t.includes(MEANING.model), '落盘的向量要带编码指纹')
})

test('embed：编码方式没变时，同样的内容不重算', async () => {
  const DIM = 8
  const fake = async (texts) => ({ tolist: () => texts.map(() => Array(DIM).fill(0.3)) })
  const embedder = createEmbedder({ root: '/tmp/fake3', load: async () => fake })
  const items = [{ id: 'a', content: '同一段内容' }]
  assert.equal(await embedder.index(items), 1)
  assert.equal(await embedder.index(items), 0, '内容没变不应再算一遍')
})

test('embed：门槛可调——同一份向量，松门槛亮、严门槛不亮', async () => {
  // 模型返回的向量都同向（余弦恒为 1），只是绝对分数落在 1.0；用「门槛 > 1」造不亮，
  // 用缺省门槛造亮。这样只验门槛这一件事，不掺模型质量。
  const fake = async (texts) => ({ tolist: () => texts.map(() => [1, 0, 0, 0]) })
  const items = [{ id: 'a', content: 'doc' }]

  const loose = createEmbedder({ root: '/tmp/fake4', load: async () => fake })
  await loose.index(items)
  assert.equal((await loose.near('任意一句')).size, 1, '余弦 1.0 ≥ 缺省 0.55，应亮')

  const strict = createEmbedder({ root: '/tmp/fake5', floor: 0.999, load: async () => fake })
  await strict.index(items)
  // 余弦 1.0 的量化往返会差一点点（int8 量化），把门槛顶到 1 以上才轮到编码误差决定
  const embedder = createEmbedder({ root: '/tmp/fake6', floor: 1.1, load: async () => fake })
  await embedder.index(items)
  assert.equal((await embedder.near('任意一句')).size, 0, '门槛比最高可能的分数还高，不该亮')
})

test('embed：门槛可以是个函数，配置改了立刻算新的（不用重建嵌入器）', async () => {
  const fake = async (texts) => ({ tolist: () => texts.map(() => [1, 0, 0, 0]) })
  let floor = 0.5
  const embedder = createEmbedder({ root: '/tmp/fake7', load: async () => fake, floor: () => floor })
  const items = [{ id: 'a', content: 'doc' }]
  await embedder.index(items)
  assert.equal((await embedder.near('任意一句')).size, 1, '门槛 0.5，余弦 1.0 应亮')
  floor = 2
  assert.equal((await embedder.near('任意一句')).size, 0, '门槛改成 2，同一份向量就不该亮')
  floor = 0.5
  assert.equal((await embedder.near('任意一句')).size, 1, '改回去又该亮')
})

test('embed：门槛函数给出坏值 → 退回默认门槛，不崩', async () => {
  const fake = async (texts) => ({ tolist: () => texts.map(() => [1, 0, 0, 0]) })
  const embedder = createEmbedder({ root: '/tmp/fake8', load: async () => fake, floor: () => NaN })
  const items = [{ id: 'a', content: 'doc' }]
  await embedder.index(items)
  assert.equal((await embedder.near('任意一句')).size, 1, '坏门槛不该把召回废掉')
  const bad = createEmbedder({ root: '/tmp/fake9', load: async () => fake, floor: () => '很相关' })
  await bad.index(items)
  assert.equal((await bad.near('任意一句')).size, 1)
})


// ---- 全库召回：near 不收候选参数，从 store.vectors（全库）召回 ----

test('embed：near 从全库向量召回，不收候选参数（建库和召回分离）', async () => {
  const DIM = 4
  // 假模型：按内容造出可区分的向量（第一维=是否含「鱼」，第二维=是否含「码」）
  const fake = async (texts) => ({ tolist: () => texts.map((t) => {
    const s = String(t)
    return [s.includes('鱼') ? 1 : 0, s.includes('码') ? 1 : 0, 0, 0]
  }) })
  const embedder = createEmbedder({ root: '/tmp/full', load: async () => fake })
  const items = [
    { id: 'a', content: '我喜欢吃鱼' },
    { id: 'b', content: '写代码到很晚' },
  ]
  await embedder.index(items)
  // near 不收 items 参数，直接从已建的全库向量里召回
  const fish = await embedder.near('鱼好吃吗')
  assert.ok(fish.has('a'), '应召回「吃鱼」那条')
  assert.ok(!fish.has('b'), '不该召回「写代码」那条')
  const code = await embedder.near('写代码')
  assert.ok(code.has('b'))
})

test('embed：near 的 limit 是召回条数限制，不是建库限制', async () => {
  const DIM = 2
  const fake = async (texts) => ({ tolist: () => texts.map(() => [1, 0]) })  // 全同向，全部够门槛
  const embedder = createEmbedder({ root: '/tmp/lim', load: async () => fake, floor: 0.5 })
  await embedder.index(Array.from({ length: 20 }, (_, i) => ({ id: 'm' + i, content: '内容' + i })))
  const all = await embedder.near('查询', { limit: 100 })
  assert.equal(all.size, 20, '向量建了 20 条，召回 limit 放宽就能全拿到')
  const top3 = await embedder.near('查询', { limit: 3 })
  assert.equal(top3.size, 3, 'limit=3 只回 3 条（这才是召回限制）')
})
