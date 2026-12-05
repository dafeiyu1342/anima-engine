// src/index.js
// Host 半边 —— 伴侣面板的服务端。
//
// 职责：
//   1. 拉起伴侣引擎（在 DSH 进程里，成为一个插件）
//   2. 注册三条 HTTP 路由，把引擎能力以窄接口暴露给浏览器面板
//   3. 插件卸载时停掉引擎
//
// 为什么不走 Typert Remote：那条路要生成 typert.host.js / typert.remote-client.js
// （需要 dsh-typert-generator），对「不装东西、代码拿走就能用」这个诉求太重。
// webServer 的 resource 路由是普通 Fetch 语义，浏览器同源 fetch 直接调，
// 零构建、零代码生成。
//
// 路由（都挂在 /api/anima 前缀下）：
//   GET  /api/anima/status   → 引擎状态快照（只读）
//   GET  /api/anima/config   → 当前配置 + 密钥状态（密钥只有掩码）
//   POST /api/anima/config   → 精确字段合并写配置
//   POST /api/anima/secret   → 写密钥明文（响应只回掩码）；body 可带 name：main（默认）| image | search

import { EngineHost } from './engine.js'
import { StatusWatcher, sseFrame } from './watch.js'

/** 路由前缀。改动这里要同步改 client 里的 API_BASE。 */
export const API_BASE = '/api/anima'

/** 具名密钥：画图 / 搜索各一把，和主密钥分开存。 */
const NAMED_SECRETS = ['image', 'search']

/**
 * 配置字段的取值校验。白名单只管「哪些字段能改」，这里管「改成什么算合法」。
 * 返回错误文案；合法返回 null。
 */
const FIELD_RULES = {
  imageProvider: (v) => (['openai', 'custom'].includes(v) ? null : '画图服务只能是 openai / custom'),
  searchProvider: (v) => (['tavily', 'free'].includes(v) ? null : '搜索服务只能是 tavily / free'),
  imageApiEndpoint: (v) => endpointError(v),
  searchApiEndpoint: (v) => endpointError(v),
  imageModel: (v) => (typeof v === 'string' && v.length <= 100 && !/[\r\n]/.test(v) ? null : '模型名最长 100 个字符，不能换行'),
  imageEnabled: (v) => (typeof v === 'boolean' ? null : '开关只能是 true / false'),
  retentionEnabled: (v) => (typeof v === 'boolean' ? null : '开关只能是 true / false'),
  retentionDays: (v) => retentionDaysError(v),
}

/** 日志清理的保留天数：{ 类别: 0~3650 的整数 }，类别只能是约定的几类；0 = 这一类永不清理。 */
const RETENTION_KINDS = ['events', 'evidence', 'review', 'audit', 'contextual']
function retentionDaysError(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return '保留天数必须是对象，如 { events: 30 }'
  for (const [kind, days] of Object.entries(value)) {
    if (!RETENTION_KINDS.includes(kind)) return `不认识的清理类别：${kind}（可选：${RETENTION_KINDS.join(' / ')}）`
    if (!Number.isInteger(days) || days < 0 || days > 3650) return `${kind} 的保留天数必须是 0~3650 的整数（0 = 永不清理）`
  }
  return null
}

/** 端点：空（用默认）或 http(s) 地址。挡掉 javascript:、file:、带空白的值。 */
function endpointError(value) {
  if (value === '') return null
  if (typeof value !== 'string' || value.length > 300) return '端点太长或不是文本'
  if (!/^https?:\/\/[^\s]+$/i.test(value)) return '端点必须是 http(s):// 开头、不含空白的地址（留空表示用默认）'
  return null
}

/** SSE 心跳周期（毫秒）。只发注释行，不触发浏览器的 message 事件。 */
const KEEPALIVE_MS = 15000

/**
 * 插件配置。
 *
 * engineRoot 指向伴侣引擎源码目录（里面有 src/index.js）。
 * dataRoot 指向引擎的数据目录（config.json / sqlite / 密钥都在这儿）。
 */
export const Config = {
  engineRoot: {
    type: 'string',
    description: '伴侣引擎源码目录（含 src/index.js）',
    default: '',
  },
  dataRoot: {
    type: 'string',
    description: '引擎数据目录（config.json / 记忆库 / 密钥）',
    default: '',
  },
}

/** 把任意值变成 JSON 安全的结构（丢掉 undefined、循环引用、函数）。 */
function jsonSafe(value) {
  return JSON.parse(JSON.stringify(value ?? null))
}

/** 统一的 JSON 响应。 */
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

/**
 * 宿主插件主体。
 * @param {import('@deepseek-ai/cordis').Context} ctx - 宿主上下文。
 * @param {any} config - 插件配置。
 */
export async function apply(ctx, config) {
  const engine = new EngineHost({
    engineRoot: config.engineRoot || undefined,
    dataRoot: config.dataRoot || undefined,
  })

  // 引擎加载失败不是致命错误：面板照常打开，只是每块都显示「引擎未加载」。
  await engine.start()
  if (engine.error !== null) {
    ctx.logger?.warn?.(`[anima-panel] 引擎未加载：${engine.error.message}`)
  }

  // 变化检测：按引擎心跳采样，但只在可感知的变化出现时才推。
  // 没有连接时它也照常采样——指纹只有一份，谁连上来都从当前状态接上。
  const watcher = new StatusWatcher({
    read: () => engine.status(),
    intervalMs: 1000,
  })
  watcher.start(engine.brain?.bus)
  // 插件卸载时停掉采样器。
  ctx.effect(() => () => watcher.stop(), 'anima-panel: 状态观察者')

  // 状态路由：只读。给面板首屏用，也给 SSE 断线时兜底用。
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${API_BASE}/status`,
    resource: async () => {
      const status = engine.status()
      if (status === null) {
        return json({
          ok: false,
          reason: 'engine-unavailable',
          message: engine.error?.message ?? '引擎未加载',
        }, 503)
      }
      return json({ ok: true, status: jsonSafe(status) })
    },
  }), 'anima-panel: 状态路由')

  // 实时推送：SSE 长连接。数据一变就推一帧，不变就不推。
  //
  // 用 handler 而不是 resource：resource 只能回一次性 Response，
  // handler 独占整个响应生命周期，可以一直挂着往外写。
  // 宿主的 gzip 中间件明确放行 text/event-stream，不会把流缓冲住。
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${API_BASE}/events`,
    handler: (req, res) => {
      if (req.method !== 'GET') {
        res.writeHead(405, { allow: 'GET' })
        res.end()
        return
      }
      if (engine.brain === null) {
        res.writeHead(503, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: false, reason: 'engine-unavailable' }))
        return
      }

      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
        // 本地回环部署时不需要；留着让中间代理别缓存。
        'x-accel-buffering': 'no',
      })
      // 注释行：告诉浏览器「连上了」，同时让首字节立刻出去。
      res.write(': connected\n\n')

      // 连上先给一帧完整状态，面板不用再单独拉一次 /status。
      const current = engine.status()
      if (current !== null) {
        res.write(sseFrame({ type: 'status', status: jsonSafe(current) }))
      }

      // 之后只在变化时推。
      const unsubscribe = watcher.subscribe((status, reason) => {
        res.write(sseFrame({ type: 'status', reason, status: jsonSafe(status) }))
      })

      // 心跳注释行：让中间代理知道连接还活着。
      // 只发注释，不发 data，所以不会触发浏览器的 message 事件。
      const keepAlive = setInterval(() => {
        res.write(': ping\n\n')
      }, KEEPALIVE_MS)
      if (typeof keepAlive.unref === 'function') keepAlive.unref()

      const cleanup = () => {
        clearInterval(keepAlive)
        unsubscribe()
      }
      req.on('close', cleanup)
      res.on('close', cleanup)
      res.on('error', cleanup)
    },
  }), 'anima-panel: 实时推送路由')

  // 配置读取：返回完整配置 + 密钥状态（只给掩码）。
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${API_BASE}/config`,
    resource: async (request) => {
      if (request.method === 'POST') return writeConfig(engine, request)
      const status = engine.status()
      if (status === null) {
        return json({ ok: false, reason: 'engine-unavailable' }, 503)
      }
      return json({
        ok: true,
        config: jsonSafe(status.config),
        secret: jsonSafe(engine.secretState()),
        // 画图 / 搜索各自的密钥状态：只有「配没配」和掩码
        secrets: {
          main: jsonSafe(engine.secretState()),
          image: jsonSafe(engine.namedSecretState('image')),
          search: jsonSafe(engine.namedSecretState('search')),
        },
      })
    },
  }), 'anima-panel: 配置路由')

  // 密钥写入：明文只往里走，出来的是掩码。
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${API_BASE}/secret`,
    resource: async (request) => {
      if (request.method !== 'POST') {
        return json({ ok: false, reason: 'method-not-allowed' }, 405)
      }
      if (engine.brain === null) {
        return json({ ok: false, reason: 'engine-unavailable' }, 503)
      }
      let body
      try {
        body = await request.json()
      } catch {
        return json({ ok: false, reason: 'bad-json' }, 400)
      }
      const name = body?.name === undefined ? 'main' : body.name
      if (name !== 'main' && !NAMED_SECRETS.includes(name)) {
        return json({ ok: false, reason: 'unknown-secret', message: `密钥名只能是 main / ${NAMED_SECRETS.join(' / ')}` }, 400)
      }
      const value = typeof body?.value === 'string' ? body.value.trim() : ''
      if (value.length === 0) {
        return json({ ok: false, reason: 'empty-value' }, 400)
      }
      try {
        const secret = name === 'main' ? engine.writeSecret(value) : engine.writeNamedSecret(name, value)
        return json({ ok: true, name, secret: jsonSafe(secret) })
      } catch (cause) {
        return json({ ok: false, reason: 'write-failed', message: String(cause) }, 500)
      }
    },
  }), 'anima-panel: 密钥路由')

  // 引擎跟着插件一起活：插件卸载时停掉它自己那颗心跳。
  ctx.effect(() => () => engine.stop(), 'anima-panel: 引擎生命周期')
}

/**
 * 写配置：只接受白名单字段，精确合并，绝不整段重写。
 * @param {EngineHost} engine - 引擎宿主。
 * @param {Request} request - 请求体是 `{ patch: {...} }`。
 * @returns {Promise<Response>}
 */
async function writeConfig(engine, request) {
  if (engine.brain === null) {
    return json({ ok: false, reason: 'engine-unavailable' }, 503)
  }
  let body
  try {
    body = await request.json()
  } catch {
    return json({ ok: false, reason: 'bad-json' }, 400)
  }
  const patch = body?.patch
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    return json({ ok: false, reason: 'bad-patch' }, 400)
  }

  // 白名单：只有这些字段能从面板改。挡掉拼错的键和越权写入。
  const allowed = new Set([
    'engineEnabled', 'museEnabled', 'speakEnabled', 'sleepEnabled',
    'feelEnabled', 'stateInjectEnabled', 'selfEvolutionEnabled',
    'quietStart', 'quietEnd', 'speakStart', 'speakEnd', 'deepTidyHour',
    'dailyLimit', 'bucketShares', 'embedMode', 'timezone',
    'writeGate', 'reviewEnabled', 'auditEnabled', 'encryptionEnabled',
    'imageEnabled', 'imageProvider', 'imageApiEndpoint', 'imageModel',
    'searchProvider', 'searchApiEndpoint',
    'retentionEnabled', 'retentionDays',
  ])
  const clean = {}
  const rejected = []
  for (const [key, value] of Object.entries(patch)) {
    if (!allowed.has(key)) {
      rejected.push(key)
      continue
    }
    clean[key] = value
  }
  if (rejected.length > 0) {
    return json({ ok: false, reason: 'unknown-fields', fields: rejected }, 400)
  }
  // 取值校验：白名单字段也不能随便写什么都行
  const invalid = []
  for (const [key, value] of Object.entries(clean)) {
    const message = FIELD_RULES[key]?.(value)
    if (message) invalid.push({ field: key, message })
  }
  if (invalid.length > 0) {
    return json({ ok: false, reason: 'invalid-values', fields: invalid, message: invalid.map((i) => i.message).join('；') }, 400)
  }

  try {
    const next = engine.saveConfig(clean)
    return json({ ok: true, config: jsonSafe(next) })
  } catch (cause) {
    return json({ ok: false, reason: 'save-failed', message: String(cause) }, 500)
  }
}
