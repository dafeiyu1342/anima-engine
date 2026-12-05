// src/memory/embed.js
// 本地语义嵌入 —— 适配虚穹枢 embed.js（bge-small-zh-v1.5，int8，纯本地）。
//
// 关键设计（对齐昨天定的「先规则后模型，模型超时回退规则」）：
//   - transformers 没装 / 模型没下载 / 加载失败 → 静默降级，返回 null
//   - 调用方（recall）拿到 null 就退回字面 + 关键词检索，绝不崩
//
// 复用虚穹枢的 int8 量化：向量除以最大绝对值×127 取整 + 记比例 s，
// 体积是 float32 的 1/4，余弦相似度差不到千分之几。

import { createHash } from 'node:crypto'

export const MEANING = {
  model: 'Xenova/bge-small-zh-v1.5',
  floor: 0.5,   // 余弦相似度低于这个算意思不沾边
  top: 6,       // 一句话最多从几件意思相近的记忆开始亮
  batch: 16,
  chars: 400,
  query: '为这个句子生成表示以用于检索相关文章：',
}

const hashOf = (text) => createHash('sha1').update(text).digest('hex').slice(0, 16)

function quantize(arr) {
  let max = 0
  for (const x of arr) max = Math.max(max, Math.abs(x))
  const s = max / 127 || 1
  const q = Int8Array.from(arr, (x) => Math.round(x / s))
  return { q, s }
}

function toRow(h, { q, s }) {
  return { h, q: Buffer.from(q.buffer, q.byteOffset, q.length).toString('base64'), s }
}

function fromRow(row) {
  if (!row || typeof row.h !== 'string') return null
  if (typeof row.q === 'string') {
    const buf = Buffer.from(row.q, 'base64')
    return { h: row.h, q: new Int8Array(buf.buffer, buf.byteOffset, buf.length), s: Number(row.s) || 0 }
  }
  return null
}

/**
 * @param {object} options
 * @param {string} options.root - 模型缓存目录（放 @huggingface/transformers 的 models）
 * @param {() => Promise<any>} [options.load] - 自定义加载器（测试注入）；缺省动态 import transformers
 * @param {Record<string, any>} [options.vectors] - 已存的向量
 * @param {(id, row) => Promise<void>} [options.saveVector] - 存向量回调
 */
export function createEmbedder({ root, load = null, vectors = {}, saveVector = null } = {}) {
  let extractor = null
  let loading = null
  let broken = null
  const store = { vectors: {} }
  for (const [id, row] of Object.entries(vectors || {})) {
    const v = fromRow(row)
    if (v) store.vectors[id] = v
  }

  async function ready() {
    if (extractor) return extractor
    if (broken) return null
    if (!loading) {
      loading = (async () => {
        try {
          if (load) {
            extractor = await load()
          } else {
            const lib = await import('@huggingface/transformers')
            lib.env.cacheDir = `${root}/models`
            lib.env.allowRemoteModels = false
            extractor = await lib.pipeline('feature-extraction', MEANING.model, { dtype: 'int8' })
          }
          return extractor
        } catch (err) {
          broken = err
          return null
        }
      })()
    }
    return loading
  }

  async function embed(texts) {
    const fe = await ready()
    if (!fe) return null
    const out = await fe(texts, { pooling: 'cls', normalize: true })
    return out.tolist()
  }

  // 给一批记忆建向量（内容变了会重算）
  async function index(items) {
    if (!(await ready())) return 0
    const todo = items
      .map((x) => ({ id: x.id, text: String(x.content || '').slice(0, MEANING.chars), h: hashOf(String(x.content || '')) }))
      .filter((x) => !store.vectors[x.id] || store.vectors[x.id].h !== x.h)
    for (let i = 0; i < todo.length; i += MEANING.batch) {
      const part = todo.slice(i, i + MEANING.batch)
      const vecs = await embed(part.map((x) => x.text))
      if (!vecs) break
      for (let k = 0; k < part.length; k++) {
        const x = part[k]
        const qv = quantize(vecs[k])
        store.vectors[x.id] = { h: x.h, ...qv }
        if (saveVector) await saveVector(x.id, toRow(x.h, qv))
      }
      await new Promise((r) => setImmediate(r))
    }
    return todo.length
  }

  // 语义召回：返回 Map(id → 0~1)，模型不在返回 null
  async function near(items, text) {
    const q = String(text || '').trim()
    if (!q) return null
    const got = await embed([MEANING.query + q.slice(0, MEANING.chars)])
    if (!got) return null
    const qv = got[0]  // 查询向量（float，已归一化）
    const byId = new Map(items.map((x) => [x.id, x]))
    const scored = []
    for (const [id, row] of Object.entries(store.vectors)) {
      if (!byId.has(id)) continue
      // 还原 int8 → float，再和查询向量点积（量纲一致）
      let dot = 0
      for (let i = 0; i < row.q.length; i++) {
        dot += (row.q[i] * row.s) * qv[i]
      }
      if (dot >= MEANING.floor) scored.push([id, (dot - MEANING.floor) / (1 - MEANING.floor)])
    }
    scored.sort((a, b) => b[1] - a[1])
    return new Map(scored.slice(0, MEANING.top))
  }

  function status() {
    return {
      ready: !!extractor,
      broken: broken ? String(broken.message || broken).slice(0, 200) : null,
      vectors: Object.keys(store.vectors).length,
    }
  }

  return { ready, index, near, status }
}

export { quantize, fromRow, toRow, hashOf }
