// src/cognition.js
// 面板这边：把引擎的「鲢汐此刻」接到 DSH 的系统提示词上。
//
// 为什么这么接：DSH 的系统提示词是一个组装注册表（`ctx.systemPrompt.section()`），
// 每一段都可以是一个「组装时现算」的函数。也就是说——模型还是那个模型、循环还是那个循环，
// 但**喂给它的那段话每一轮由鲢汐自己的记忆和情绪决定**。
//
// 同步的坑：section 的 text 是同步函数（不能 await），而语义召回是异步的。
// 所以分两步：消息进来时 `prime()` 预取（异步、尽力而为），组装时 `render()` 读缓存。
// 缓存没热就只出状态——不拖慢首轮，也不编一条假记忆出来。

/** 这一段在提示词里的位置：排在人格之后、其余段落之前（persona 的 order 小于 100）。 */
export const SECTION_ORDER = 950

/** 段落名。全局唯一，重复注册会抛。 */
export const SECTION_NAME = 'lianxi:cognition'

/**
 * @param {object} options
 * @param {object|null} options.cognition - 引擎侧的 createCognition()；没有就整块不注册
 * @param {object} [options.logger]
 */
export function createSection({ cognition = null, logger = null } = {}) {
  // 每条会话最近那句用户消息。system-prompt 的组装上下文里不带消息本身，
  // 所以从 session/event 上记：谁说的话，记在谁头上。
  const said = new Map()

  function note(sessionId, text) {
    const s = String(text ?? '').trim()
    if (!s) return
    // DSH 传的是 Session 对象；这里统一取 id，字符串直接放行（测试里常用）
    const sid = typeof sessionId === 'string' ? sessionId : (sessionId?.id ?? '')
    said.set(sid, s)
    return s
  }

  /** 预热：消息进来时调，把召回算好，组装时才读得到。 */
  async function prime(sessionId, text) {
    const s = note(sessionId, text)
    if (!cognition || !s) return
    try {
      await cognition.prime(s)
    } catch (cause) {
      logger?.warn?.(`[lianxi-panel] 认知预取失败（组装时只出状态）：${cause?.message ?? cause}`)
    }
  }

  /** 组装：返回这一段文本。出任何问题都返回空串，绝不让提示词组装失败。 */
  function render(sessionId) {
    if (!cognition) return ''
    try {
      return cognition.render({ message: said.get(String(sessionId ?? '')) || '' })
    } catch (cause) {
      logger?.warn?.(`[lianxi-panel] 认知段落渲染失败：${cause?.message ?? cause}`)
      return ''
    }
  }

  /**
   * 组装上下文里找会话 id。
   *
   * 上一版的坑：以为 section 的 text 拿不到会话 id，只能退回「最近说话的那条」，
   * 多会话同时聊时 A 的组装会读到 B 刚说的话。其实 dsh-agent 给组装上下文加了
   * `agent` 字段（`assembleContextFor(agent)` 返回 `{ agent, scope: agent }`），
   * `agent.id` 就是 SessionId，和 session/event 里那个 Session 的 `.id` 是同一个值。
   *
   * 所以：有 agent/scope 就按它的 id 取；裸组装（既没 agent 也没 scope）才退回最近那条。
   */
  function sessionIdOf(context) {
    const carrier = context?.agent ?? context?.scope
    const id = typeof carrier === 'string' ? carrier : (carrier?.id ?? null)
    return id ? String(id) : latestSession()
  }

  /** 注册到宿主。宿主没有 systemPrompt（老版本 / 测试假 ctx）就跳过，不当错误。 */
  function register(ctx) {
    if (!cognition) return null
    if (typeof ctx?.systemPrompt?.section !== 'function') {
      logger?.warn?.('[lianxi-panel] 宿主没有 systemPrompt.section，鲢汐此刻不进提示词')
      return null
    }
    const dispose = ctx.systemPrompt.section({
      name: SECTION_NAME,
      order: SECTION_ORDER,
      // 组装上下文带 agent（= 那个会话），按它的 id 取「当下那句话」；
      // 只有裸组装才退回最近那条。
      text: (context) => render(sessionIdOf(context)),
      // 她的状态里有大括号也只是普通文字，别当模板变量去插值
      interpolate: false,
    })
    return dispose
  }

  /** 最后说话的那条会话（裸组装拿不到会话 id 时的兜底）。 */
  function latestSession() {
    let last = null
    for (const key of said.keys()) last = key
    return last
  }

  return { register, prime, render, note, said, sessionIdOf }
}
