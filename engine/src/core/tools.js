// src/core/tools.js
// 工具适配层 —— 画图 + 搜索（可接 API，空则降级）。
//
// 画图：OpenAI 兼容 /images/generations 协议（OpenAI/硅基流动/智谱/通义等多数都兼容）。
//       API 空 → 默认不画（fail-open，静默返回 null，不报错）。
// 搜索：优先塔利维 Tavily，API 空 → 用免费搜索（降级，不报错）。

const IMAGE_ENDPOINT_SUFFIX = '/images/generations'

/**
 * 画一张图。
 * @param {object} cfg - { baseUrl, apiKey, model, size }
 * @param {string} prompt - 描述
 * @returns {Promise<{buffer: Buffer, ext: string} | null>} null = 没配 API，不画
 */
export async function paint(cfg, prompt, { fetchFn = fetch } = {}) {
  if (!cfg || !cfg.baseUrl || !cfg.model || !cfg.apiKey) {
    return null  // 没配 API，默认不画（fail-open）
  }
  const root = String(cfg.baseUrl).trim().replace(/\/images\/generations$/, '')
  const url = `${root}${IMAGE_ENDPOINT_SUFFIX}`
  const headers = { 'content-type': 'application/json' }
  if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`
  const body = {
    model: cfg.model,
    prompt: String(prompt || '').slice(0, 4000),
    n: 1,
    size: cfg.size || '1024x1024',
  }
  try {
    const res = await fetchFn(url, { method: 'POST', headers, body: JSON.stringify(body) })
    if (!res.ok) return null  // 画图失败也静默不画
    const data = await res.json()
    const item = (data.data || data.images || [])[0]
    if (!item) return null
    // OpenAI 兼容：返回 url 或 b64_json
    if (item.url) return { url: item.url }
    if (item.b64_json) return { b64: item.b64_json, ext: 'png' }
    return null
  } catch {
    return null  // 网络/解析失败，静默不画
  }
}

/**
 * 搜索。
 * @param {object} cfg - { provider: 'tavily'|'free', apiKey, endpoint }
 * @param {string} query
 * @returns {Promise<{results: Array<{title,url,snippet}>, provider: string}>}
 */
export async function search(cfg, query, { fetchFn = fetch } = {}) {
  const q = String(query || '').trim()
  if (!q) return { results: [], provider: cfg?.provider || 'free' }

  // 优先 Tavily（独立 API）
  if (cfg && cfg.provider === 'tavily' && cfg.apiKey) {
    try {
      const endpoint = cfg.endpoint || 'https://api.tavily.com/search'
      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ api_key: cfg.apiKey, query: q }),
      })
      if (res.ok) {
        const data = await res.json()
        const results = (data.results || []).map((r) => ({
          title: r.title || '', url: r.url || '', snippet: r.content || r.snippet || '',
        }))
        return { results, provider: 'tavily' }
      }
    } catch {
      // Tavily 失败 → 降级免费
    }
  }

  // 免费降级：返回空结果（调用方自己决定怎么用，不报错）
  return { results: [], provider: 'free', note: '未配置搜索 API，返回空结果' }
}
