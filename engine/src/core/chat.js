// src/core/chat.js
// 真实模型接入 —— OpenAI 兼容的 /chat/completions 客户端。
//
// 为什么是「OpenAI 兼容」而不是绑某一家：这台机器上换过好几次供应商（codekey / opencode / 百炼 / 自建网关），
// 它们都认 `/chat/completions` + `Authorization: Bearer`。绑死一家，下次换人就得改代码。
//
// 三条规矩（和 tools.js 里画图 / 搜索一致）：
//   1. **不连网地失败**：配不齐（开关关 / 没密钥 / 没模型名）就返回 null，上层退回哑巴实现，
//      绝不「假装接了模型」——`status().model.connected` 是拿真实调用数说话，不是拿配置说话。
//   2. **超时必须真的断开**：用 withTimeout（AbortSignal + race 兜底），不靠供应商自己守时。
//   3. **不流式**：流式在中间链路上会被掐（会话里那次 50 万 token 的 idle timeout 就是这么断的）。
//      这里一次要一小段文本，等完整响应更稳。
//
// 密钥只从凭据库来（secret:main），不进 config.json、不进日志、不进状态帧。

import { withTimeout } from './web.js'

/** 默认端点：留空时用它。换供应商改配置，不改代码。 */
export const DEFAULT_CHAT_ENDPOINT = 'https://api.modelgo.ai/v1'

/** 取值边界（超出就夹回来，不报错——配置面板传什么都不该把引擎弄坏）。 */
export const MODEL_BOUNDS = {
  timeoutMs: { default: 60_000, min: 1_000, max: 600_000 },
  maxTokens: { default: 800, min: 16, max: 32_000 },
  temperature: { default: null, min: 0, max: 2 },   // null = 不发，交给模型默认
}

/** 模型配置项（DEFAULT_CONFIG 里也登记一份；这里给校验用）。 */
export const MODEL_KEYS = ['modelEnabled', 'chatApiEndpoint', 'chatModel', 'modelTimeoutMs', 'modelMaxTokens', 'modelTemperature']

function intIn(value, { default: d, min, max }) {
  const n = Number(value)
  // 不是数字 / 负数 / Infinity 一律回默认（负数不是一个「太小的超时」，是坏值）
  if (!Number.isFinite(n) || n < 0) return d
  return Math.min(max, Math.max(min, Math.round(n)))
}

function boolOr(value, d) {
  return typeof value === 'boolean' ? value : d
}

function endpointOk(value) {
  if (value === '' || value === undefined || value === null) return true        // 留空 = 用默认
  if (typeof value !== 'string' || value.length > 300) return false
  if (!/^https?:\/\/[^\s]+$/i.test(value)) return false
  return true
}

/**
 * 把一份配置里的模型项收拾干净：缺的补默认、坏的夹回边界、不认识的键丢掉。
 * 只返回模型相关的键，不动别的配置。
 */
export function normalizeModelConfig(raw = {}) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  // 端点：合法的收下（去空白），不合法的**原样留着**——不偷偷换成默认。
  // 偷偷换掉的话，面板上填了个 ftp:// 的地址，状态会说「已接上」，而请求其实打到了别处。
  const endpoint = typeof src.chatApiEndpoint === 'string' ? src.chatApiEndpoint.trim() : (src.chatApiEndpoint === undefined || src.chatApiEndpoint === null ? '' : String(src.chatApiEndpoint))
  const model = typeof src.chatModel === 'string' ? src.chatModel.trim().slice(0, 100).replace(/[\r\n]/g, '') : ''
  return {
    modelEnabled: boolOr(src.modelEnabled, true),
    chatApiEndpoint: endpoint,
    chatModel: model,
    modelTimeoutMs: intIn(src.modelTimeoutMs, MODEL_BOUNDS.timeoutMs),
    modelMaxTokens: intIn(src.modelMaxTokens, MODEL_BOUNDS.maxTokens),
    modelTemperature: (() => {
      // null / undefined / 空串 = 不发 temperature（交给模型默认）。
      // 为什么默认不发：claude-sonnet-5.5 这类新模型把 temperature 弃用了，发了直接 400。
      if (src.modelTemperature === null || src.modelTemperature === undefined || src.modelTemperature === '') return null
      const n = Number(src.modelTemperature)
      if (!Number.isFinite(n)) return null
      return Math.min(MODEL_BOUNDS.temperature.max, Math.max(MODEL_BOUNDS.temperature.min, Math.round(n * 100) / 100))
    })(),
  }
}

/** 端点 + /chat/completions（尾部斜杠不拼成双斜杠）。 */
export function chatUrl(endpoint) {
  const base = String(endpoint || DEFAULT_CHAT_ENDPOINT).trim() || DEFAULT_CHAT_ENDPOINT
  return `${base.replace(/\/+$/, '')}/chat/completions`
}

/**
 * 配好了吗：开关开着、端点合法、有模型名、有密钥。缺一样都不算。
 * @param {{ config?: object, apiKey?: string|null }} input
 */
export function isModelReady({ config = {}, apiKey = null } = {}) {
  const c = normalizeModelConfig(config)
  if (!c.modelEnabled) return false
  if (!c.chatModel) return false
  if (!endpointOk(c.chatApiEndpoint)) return false
  return typeof apiKey === 'string' && apiKey.length > 0
}

/** 从响应体里尽量掏出「为什么失败」——供应商的报错格式各不相同。 */
function whyFailed(payload, status) {
  const msg = payload?.error?.message ?? payload?.message ?? payload?.error ?? null
  if (typeof msg === 'string' && msg.trim()) return `${status}：${msg.trim().slice(0, 200)}`
  return `${status}`
}

/**
 * 调一次模型，拿一段文本回来。
 *
 * @param {object} cfg - { enabled, chatApiEndpoint, chatModel, modelTimeoutMs, modelMaxTokens, modelTemperature, system, apiKey }
 * @param {string} prompt - 用户这一句
 * @param {{ fetchFn?: Function, sleep?: Function, timeoutMs?: number }} [opts]
 * @returns {Promise<{ ok: true, text: string } | { ok: false, reason: string }>}
 */
export async function chatComplete(cfg, prompt, { fetchFn = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), timeoutMs = null } = {}) {
  const c = normalizeModelConfig(cfg)
  if (!endpointOk(c.chatApiEndpoint)) return { ok: false, reason: '端点必须是 http(s):// 开头、不含空白的地址' }
  if (!c.chatModel) return { ok: false, reason: '没填模型名' }
  const url = chatUrl(c.chatApiEndpoint)
  const ms = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0 ? Number(timeoutMs) : c.modelTimeoutMs
  const messages = []
  if (typeof cfg?.system === 'string' && cfg.system.trim()) messages.push({ role: 'system', content: cfg.system.trim() })
  messages.push({ role: 'user', content: String(prompt ?? '') })

  const body = JSON.stringify({
    model: c.chatModel,
    messages,
    max_tokens: c.modelMaxTokens,
    // temperature 为 null = 不放进请求体（新模型如 claude-sonnet-5.5 弃用了它，发了会 400）
    ...(c.modelTemperature === null ? {} : { temperature: c.modelTemperature }),
  })
  const init = {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${String(cfg?.apiKey ?? '')}`,
    },
    body,
  }

  let res
  try {
    res = await withTimeout(fetchFn, url, init, ms)
  } catch (cause) {
    // 连不上 / 超时 / DNS 失败：都是「这次没成」，说得出原因，不往上抛
    return { ok: false, reason: String(cause?.message ?? cause).slice(0, 200) }
  }

  // 先读文本再解析：网关故障时回的是 HTML，直接 .json() 会抛一个看不出所以然的错误
  let raw = ''
  try {
    raw = await res.text()
  } catch {
    raw = ''
  }
  let payload = null
  try {
    payload = raw ? JSON.parse(raw) : null
  } catch {
    payload = null
  }

  if (!res.ok) {
    return { ok: false, reason: whyFailed(payload, res.status) }
  }
  if (payload === null) {
    return { ok: false, reason: `响应不是 JSON（${raw.slice(0, 80) || '空'}）` }
  }
  const choices = payload.choices
  if (!Array.isArray(choices) || choices.length === 0) {
    return { ok: false, reason: '响应里没有 choices' }
  }
  const text = choices[0]?.message?.content ?? choices[0]?.text ?? ''
  if (typeof text !== 'string' || text.trim().length === 0) {
    return { ok: false, reason: '模型返回了空内容' }
  }
  return { ok: true, text: text.trim() }
}

/**
 * 造一个 provider 交给 createLLM().useProvider()。
 * 没配好返回 null（调用方据此**不挂**，保持哑巴实现——不假装接了模型）。
 *
 * provider 调不通时**抛错**：llm.call 的 catch 会把它变成 { ok:false, reason }，
 * 这样预算闸照样记账、失败原因照样能显示，而不是被吞成一段空文本。
 *
 * @param {{ config?: object, apiKey?: string|null, fetchFn?: Function, sleep?: Function }} input
 * @returns {null | ((prompt: string, opts?: object) => Promise<string>)}
 */
export function createChatProvider({ config = {}, apiKey = null, fetchFn = fetch, sleep } = {}) {
  if (!isModelReady({ config, apiKey })) return null
  const cfg = normalizeModelConfig(config)
  const base = { ...cfg, apiKey }
  return async function provider(prompt, opts = {}) {
    const system = typeof opts.system === 'string' ? opts.system : undefined
    const r = await chatComplete({ ...base, system }, prompt, sleep === undefined ? { fetchFn } : { fetchFn, sleep })
    if (!r.ok) throw new Error(r.reason)
    return r.text
  }
}
