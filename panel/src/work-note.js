// src/work-note.js
// 「她知道自己干过什么」——把 DSH agent（我）的工具活动，挑出有意义的，
// 用她自己的判据记进她的记忆。
//
// 为什么只挑「改」类的工具：read/grep/glob/cat 是噪音，一天几百次，记下来她
// 记到的全是「看了一眼」。值得记的是**产生了后果**的：改了哪个文件、装了哪个
// 插件、加了哪个定时任务。这些带「work」信号（引擎 judge 认），而且她记得住。
//
// 判据在引擎（learn.retain → judge），不在这里——这里只负责把工具活动压缩成
// 一句人话。要不要记、多重要，她说了算。

/** 会产生后果的工具 → 怎么把它的参数压成一句人话。 */
const MUTATORS = {
  write: (a) => a.file_path ? `改了个文件：${short(a.file_path)}` : null,
  edit: (a) => a.file_path ? `改了个文件：${short(a.file_path)}` : null,
  bash: (a) => {
    const c = firstLine(String(a.command ?? ''))
    // 只记「改东西」的命令；ls/cat/grep 这类只看不动的，直接不记
    if (!/^(?:ls|cat|head|tail|sed -n|grep|find|pwd|which|node -v|npm -v)\b/.test(c)) {
      return c ? `跑了个命令：${short(c)}` : null
    }
    return null
  },
  plugin_manager: (a) => {
    const verb = { install_bundle: '装了插件', set_bundle: '开了插件', set_plugin: '设了插件', remove_bundle: '卸了插件' }[a.action]
    return verb && a.target ? `${verb}：${short(String(a.target))}` : null
  },
  schedule_create: (a) => a.title ? `加了定时任务：${short(String(a.title))}` : null,
  schedule_edit: (a) => a.title ? `改了定时任务：${short(String(a.title))}` : null,
}

function short(s, n = 48) {
  const t = String(s).replace(/\s+/g, ' ').trim()
  return t.length > n ? t.slice(0, n - 1) + '…' : t
}

function firstLine(s) {
  return s.split('\n')[0].trim()
}

/**
 * @param {object} options
 * @param {object|null} options.brain - 引擎大脑；没有就整块不接
 * @param {object} [options.logger]
 */
export function createWorkNote({ brain = null, logger = null } = {}) {
  // 把 tool/call 的意图先存下来，等 tool/result 来了再落。
  // 只存「会产生后果」的工具，读工具根本不进这个表。
  const pending = new Map()
  // 同一句摘要短时间不重复记（改一个文件改十次 = 一条记忆，不是十条）
  const seen = new Map()
  const TTL = 10 * 60_000
  const CAP = 500

  function remember(summary) {
    const t = Date.now()
    if (seen.get(summary) && t - seen.get(summary) < TTL) return null
    seen.set(summary, t)
    // 防止 seen 无限涨
    if (seen.size > CAP) {
      for (const [k, v] of seen) if (t - v > TTL) seen.delete(k)
    }
    try {
      return brain?.noteWork?.(summary) ?? null
    } catch (cause) {
      logger?.warn?.(`[lianxi-panel] 记录干活痕迹失败：${cause?.message ?? cause}`)
      return null
    }
  }

  /** 收一个 session/event，挑出该记的工具活动。返回记了几条。 */
  function onEvent(event) {
    if (!brain) return 0
    const type = event?.type
    if (type === 'tool/call') {
      const name = event.data?.name
      if (!name || !MUTATORS[name]) return 0
      const args = parseArgs(event.data?.arguments)
      const summary = MUTATORS[name](args)
      if (!summary) return 0
      const callId = event.data?.callId ?? event.data?.id ?? null
      if (callId) {
        pending.set(callId, summary)
        if (pending.size > CAP) pending.delete(pending.keys().next().value)
      } else {
        // 没有 callId（老事件 / 假 ctx），当场记
        return remember(summary) ? 1 : 0
      }
      return 0
    }
    if (type === 'tool/result') {
      const callId = event.data?.message?.toolCallId ?? event.data?.message?.source?.callId ?? null
      if (!callId || !pending.has(callId)) return 0
      const summary = pending.get(callId)
      pending.delete(callId)
      // 结果文本看起来是报错就不记（比如 bash 返回非零）——失败的动作不是「干过的事」
      if (looksFailed(event)) return 0
      return remember(summary) ? 1 : 0
    }
    return 0
  }

  function parseArgs(raw) {
    if (raw && typeof raw === 'object') return raw
    if (typeof raw !== 'string') return {}
    try {
      return JSON.parse(raw)
    } catch {
      return {}
    }
  }

  function looksFailed(event) {
    const content = event.data?.message?.content ?? []
    const text = content.filter((p) => p?.type === 'text').map((p) => p.text).join('')
    if (!text) return false
    return /\b(?:error|failed|denied|PermissionError|ReferenceError|SyntaxError|command not found|ExitCode)\b/i.test(text)
  }

  return { onEvent, pending, seen }
}
