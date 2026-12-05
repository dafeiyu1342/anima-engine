// src/memory/tunnel.js
// 记忆精神网 —— 完整对齐虚穹枢 memory.js 的隧道模型（逐条移植核心机制）。
//
// 节点：{id, text, keep, lastActive}
// 隧道：{a, b, length, width, uses, dormant, dir, lastUsed,
//         labileLength, settled, tentative, best, peak, decay, tagged, born, grow}
//   · length：越短越深（亲和度越高越短）；labileLength：还没定型的候选深度（睡觉前掉一半）
//   · width：随使用生长，降到 minScale 就沉睡（dormant）——暗而不灭，再走一次亮回来
//   · grow：{from,start,end}：隧道还在生长过程中（影响传播带宽）
//
// 核心机制（对齐虚穹枢 _use/_wear/_compete/_point/_age/_revive/_grow/_spread）：
//   - _use(t,base,arousal)：用一次→宽度生长+深度增加（越难想起加深越多）
//   - _age(t,hours,nowMs)：按真实时间变旧（宽度随深度指数衰减，候选深度每天掉一半）
//   - _spread_map(activeMap,{dream})：多跳 BFS，dream 模式多传 2 跳 × 1.5
//   - usedTunnels Set：本轮用过的，竞争时不互相压；clearUsed() 在每轮起始调用
//
// 脑区（对齐 regions.js + systems.js）：每个节点长在某个脑区；新经历先进海马，睡眠里回放/隔开想起够了，
// 在皮层长出一份（搬家），海马那份慢慢沉默（copyOf，褪得快）；同区隧道走起来更短；
// 活跃度 vigor：用一次亮一点、不用按 7 天半衰期暗下去；先后：先后兴奋的两件事，隧道带上方向。

import { tokenize, similarity } from './tokens.js'
import { dayKey } from '../core/day.js'
import {
  REGIONS, REGION, VIGOR, CLS, ISOLATED, ORDER, FADE as STAB,
  regionFor, productRegion, cortexFor, growStability, initialStability,
} from './regions.js'

const RULES = {
  linkAt: 0.08,      // 亲和度阈值
  minScale: 1,
  maxScale: 10,
  fadeDays: 30,      // 节点活跃度半衰期
  dormantAt: 1.01,   // 宽度降到这个以下就沉睡（保留，_wear 用 minScale+0.01）
}

// 对齐虚穹枢 neuro.js TUNNEL 常量
const TUNNEL_C = {
  growMs: { sprout: 60e3, co: 2.5*60e3, shortcut: 2.5*60e3, reach: 30e3, regrow: 10e3, learn: 60e3 },
  accessUp: 0.3,
  depthUp: 2,
  accessHalfDays: 1,
  depthDoublings: 10,
  shallowPerDay: 0.001,
  labileHalfLifeHours: 24,
  regrowShare: 0.5,
}
const SPROUT_C = { pruneDays: 7 }
const COMPETE_C = { share: 0.3 }
const ORDER_C = { bias: 0.4 }
const SURFACE_C = { minPass: 0.15, maxHops: 3, vivid: 0.5 }
const WANDER_C = { use: 0.3 }
// 捕获（对齐 neuro.js CAPTURE）：窗口几小时、至少冒出多少才算要紧事、有限的蛋白份额、定下来的深度/稳定度
const CAPTURE_C = { windowHours: 3, at: 0.05, share: 2, stability: 1 }
const GROW_REF_LENGTH = 5
const DAY = 24 * 3600e3

const clamp = (v) => Math.min(RULES.maxScale, Math.max(RULES.minScale, v))
const round = (v) => Math.round(v * 100) / 100
const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`)

// 旧版 tokens（保留原接口：chars + 整段词，确保已有测试不变）
function tokens_old(text) {
  const s = String(text || '')
  const STOP = new Set(['我','你','他','她','它','们','的','了','是','在','很','就','都','也','有','和','与','不','这','那','好'])
  const chars = (s.match(/[\u4e00-\u9fa5]/g) || []).filter((c) => !STOP.has(c))
  const words = (s.match(/[\u4e00-\u9fa5]{2,}|[A-Za-z0-9_-]{3,}/g) || []).filter((w) => !STOP.has(w))
  return [...new Set([...chars, ...words])]
}

// 亲和度：共享 token 越多越亲（对齐虚穹枢 affinity link 分）
function affinityScore(a, b) {
  const ta = tokens_old(a)
  const tb = tokens_old(b)
  if (ta.length === 0 || tb.length === 0) return 0
  let shared = 0
  for (const t of ta) if (tb.includes(t)) shared++
  return shared / Math.min(ta.length, tb.length)
}

// 亲和度 → 隧道长度（越亲越短）
function affinityToLength(aff) {
  return RULES.minScale + (1 - aff) * (RULES.maxScale - RULES.minScale)
}

// 激活传播带宽（对齐虚穹枢 transmit）
function transmit(edge) {
  if (!Number.isFinite(edge.width)) return 0.9
  return Math.sqrt(edge.width / RULES.maxScale) * Math.exp(-edge.length / 8)
}

// 隧道长到哪了（0=刚冒头，1=长通）—— 顺便清理已完成的 grow
function reachOf(t, nowMs) {
  if (!t.grow) return 1
  if (nowMs >= t.grow.end) { delete t.grow; return 1 }
  if (t.grow.start === t.grow.end) return 1
  return Math.max(0, (nowMs - t.grow.start) / (t.grow.end - t.grow.start))
}

// 邻接表：grow 中的隧道用起来像最细最长的，长通了就正常
function buildAdjacency(tunnelList, nowMs, regionOf = () => null) {
  const adj = new Map()
  const add = (id, e) => {
    const list = adj.get(id)
    if (list) list.push(e); else adj.set(id, [e])
  }
  for (const t of tunnelList) {
    if (t.dormant) continue
    const p = reachOf(t, nowMs)
    // 同一个脑区里的隧道走起来更短，同类的事想起来快
    const ra = regionOf(t.a)
    const same = ra && ra === regionOf(t.b)
    const length = (t.length + (RULES.maxScale - t.length) * (1 - p)) * (same ? REGION.near : 1)
    const width = RULES.minScale + (t.width - RULES.minScale) * p
    const dir = t.dir || 0
    add(t.a, { to: t.b, length, width, dir })
    add(t.b, { to: t.a, length, width, dir: -dir })
  }
  return adj
}

export function createTunnel({ now = Date.now, timezone = null } = {}) {
  let nodes = []
  let tunnels = []
  let usedTunnels = new Set()
  let firing = []                          // 最近兴奋过的（先后：隧道带方向）
  const development = { regions: {} }      // 脑区发育：{ key: { order, from, at, innate? } }，大脑的形状是长出来的

  /** 天生就有的原型区（海马、杏仁核、纹状体）：一开始就在，不等经历长出来。 */
  function innateRegions() {
    const dev = development.regions
    for (const [k, r] of Object.entries(REGIONS)) {
      if (!r.innate || dev[k]) continue
      const order = Object.keys(dev).length
      dev[k] = { order, from: order ? Object.keys(dev).find((x) => dev[x].order === 0) || null : null, at: now(), innate: true }
    }
  }
  innateRegions()

  /** 某种职责的第一个神经元出现：那块脑区从当时连着的区旁边长出来。 */
  function bornRegion(region, nearIds = []) {
    const dev = development.regions
    if (dev[region]) return
    const neighbor = nearIds.map((id) => getNode(id)).find((x) => x && x.region && x.region !== region && dev[x.region])
    const order = Object.keys(dev).length
    const from = neighbor ? neighbor.region : order ? Object.keys(dev).find((k) => dev[k].order === 0) : null
    dev[region] = { order, from, at: now() }
  }

  // ---- 节点/隧道查找 ----
  function getNode(id) { return nodes.find((n) => n.id === id) }
  function getTunnel(a, b) {
    return tunnels.find((t) => (t.a === a && t.b === b) || (t.a === b && t.b === a))
  }

  // ---- 植入（建节点+初始隧道）----
  // emotion：{name,value} 当时带的情绪（对应 fragment.emotion，回放按情绪强度挑；杏仁核据此调稳定度）
  // practice：想记牢的意图（睡觉时优先回放）
  // origin：user/self/image（巩固时去哪块皮层）；kind/skill/semantic：加工出来的东西直接在加工它的地方
  function plant(text, { id, at = now(), emotion = null, practice = false, origin = 'user', kind = null, skill = false, semantic = false, important = false } = {}) {
    const nid = id || `m_${nodes.length}`
    const m = {
      id: nid, text, keep: 0.5, lastActive: at, origin, at,
      vigor: 1, vigorAt: at, lastUsed: at, recalls: 0, replays: 0, practiceDays: 0,
    }
    if (kind) m.kind = kind
    if (skill) m.skill = true
    if (semantic) m.semantic = true
    if (emotion && emotion.name) m.emotion = { name: emotion.name, value: Number(emotion.value) || 0 }
    if (practice) m.practice = true
    m.stability = initialStability(m.emotion, important)
    m.region = regionFor(m)
    // 和谁连（不连沉默的旧份）
    const near = []
    for (const other of nodes) {
      if (other.id === nid || other.copyOf) continue
      if (affinityScore(text, other.text) >= RULES.linkAt) near.push(other)
    }
    bornRegion(m.region, near.map((o) => o.id))
    nodes.push(m)
    for (const other of near) {
      const aff = affinityScore(text, other.text)
      tunnels.push({
        a: nid, b: other.id,
        length: round(clamp(affinityToLength(aff))),
        width: RULES.minScale,
        uses: 0, dormant: false, dir: 0,
        lastUsed: at, born: at, settled: false,
        // 新种出的是试探性的细隧道（SPROUT）：没用上不沉寂，一周没用上才退回去；用上了就不再是试探
        tentative: true,
        labileLength: 0, tagged: at,
      })
    }
    return m
  }

  // ---- 活跃度 / 先后 / 保持度 ----

  /** 活跃度：不用就按半衰期暗下去。 */
  function vigorOf(n, at = now()) {
    if (n.copyOf) return 0
    return (n.vigor ?? 1) * 0.5 ** (Math.max(0, at - (n.vigorAt || at)) / DAY / VIGOR.halfLifeDays)
  }

  function energize(n, amount, at = now()) {
    n.vigor = Math.round(Math.min(1, vigorOf(n, at) + amount) * 100) / 100
    n.vigorAt = at
  }

  /** 先后：刚才兴奋过的、和这个连着隧道的，隧道往“先 → 后”偏一点。同一瞬间一起亮的分不出先后。 */
  function order(id, at) {
    const window = ORDER.windowMinutes * 60e3
    firing = firing.filter((f) => at - f.at < window && f.id !== id)
    for (const f of firing) {
      const gap = at - f.at
      if (gap < ORDER.minGapMs) continue
      const t = getTunnel(f.id, id)
      if (t) _point(t, f.id, ORDER.rate * (1 - gap / window))
    }
    firing.push({ id, at })
    if (firing.length > ORDER.recent) firing.shift()
  }

  /** 神经元刚兴奋过（想起/被点亮得够亮）：活跃度升、先后。 */
  function excite(n, at = now()) {
    n.lastActive = at
    energize(n, VIGOR.read, at)
    order(n.id, at)
  }

  let recollectHook = null
  /** 想起时的外挂：提取即再巩固（此刻的感受和记忆里的差多少，决定会不会改写它）。由大脑接上，精神网自己不知道感受。 */
  function onRecollect(fn) { recollectHook = typeof fn === 'function' ? fn : null }

  /** 想起一次照常推迟遗忘，隔开想起涨得多；海马里的长不过上限；按天记练习（隔开练才算）。 */
  function recollect(n, k = 1, at = now()) {
    const spaced = at - (n.lastUsed ?? at) >= STAB.spacedHours * 3600e3
    n.stability = growStability(n, { spaced, k, hippo: n.region === 'hippocampus' && !n.copyOf })
    n.lastUsed = at
    n.recalls = Math.round(((n.recalls || 0) + k) * 100) / 100
    const day = dayKey(at, timezone)          // 日界明确：默认机器本地，给了时区就按时区
    if (k >= 1 && n.practiced !== day) {
      n.practiced = day
      n.practiceDays = (n.practiceDays || 0) + 1
    }
    if (recollectHook) recollectHook(n, k, at)        // 提取即再巩固：想起时那份记忆变得可以改写
  }

  /** 这件经历巩固得怎么样：睡眠里被回放的夜数 + 隔开想起的天数。 */
  function consolidation(n) {
    return Math.max(0, n.replays || 0, n.practiceDays || 0)
  }

  // ---- 想起 ----
  function recall(query, { at = now(), boost = 0.1 } = {}) {
    const q = String(query || '')
    const seeds = nodes.filter((m) => q && !m.copyOf && m.text.includes(q))
    for (const m of seeds) {
      m.keep = Math.min(1, m.keep + boost)
      excite(m, at)
      recollect(m, 1, at)
    }
    return seeds
  }

  // ======== 对齐虚穹枢的内部方法 ========

  /** 隧道磨损（对齐 _wear）：宽度降到底就沉寂。 */
  function _wear(t, lengthen, narrow) {
    t.length = round(clamp(t.length + lengthen))
    t.width = round(clamp(t.width - narrow))
    if (!t.dormant && !t.tentative && t.width <= RULES.minScale + 0.01) {
      t.dormant = true
    }
    return true
  }

  /** 资源竞争（对齐 _compete）：t 变宽，两头本轮没用的隧道均摊着变细。 */
  function _compete(t, wider) {
    if (!wider) return
    for (const end of [t.a, t.b]) {
      const others = tunnels.filter((o) =>
        o !== t && (o.a === end || o.b === end) && !usedTunnels.has(pairKey(o.a, o.b))
      )
      if (!others.length) continue
      const loss = (wider * COMPETE_C.share) / others.length
      for (const o of others) _wear(o, 0, loss)
    }
  }

  /** 用了一次（对齐 _use）：宽度每次升；深度越难想起升得越多。arousal = max(喜怒恐惊)。 */
  function _use(t, base, arousal = 0) {
    if (t.dormant) _revive(t)
    const nowMs = now()
    const span = RULES.maxScale - RULES.minScale
    const access = Math.max(0, (t.width - RULES.minScale) / span)
    const gain = base * (1 + arousal)
    const wider = gain * TUNNEL_C.accessUp * (RULES.maxScale - t.width)
    const deeper = gain * TUNNEL_C.depthUp * (1 - access) * Math.sqrt(Math.max(0, t.length - RULES.minScale) / span)
    t.length = round(clamp(t.length - deeper))
    t.width = round(clamp(t.width + wider))
    t.labileLength = round((t.labileLength || 0) + deeper)
    t.peak = Math.max(t.peak || 0, t.width)
    t.best = Math.min(t.best || RULES.maxScale, t.length)
    t.uses = round((t.uses || 0) + (1 - access) * (1 + arousal))
    t.lastUsed = nowMs
    t.tagged = nowMs
    delete t.tentative
    usedTunnels.add(pairKey(t.a, t.b))
    _compete(t, wider)
  }

  /** 方向调整（对齐 _point）：from → 对端偏 amount。 */
  function _point(t, from, amount) {
    const sign = t.a === from ? 1 : -1
    t.dir = round(Math.max(-1, Math.min(1, (t.dir || 0) + sign * amount)))
  }

  /** 以前连过、沉寂了：照原样快速亮回来（对齐 _revive）。 */
  function _revive(t, from, length, width) {
    if (from === undefined) from = t.a
    if (length === undefined) length = RULES.maxScale
    if (width === undefined) width = RULES.minScale
    const span = RULES.maxScale - RULES.minScale
    const kept = (t.best && t.length >= RULES.maxScale)
      ? RULES.maxScale - (RULES.maxScale - t.best) * TUNNEL_C.regrowShare
      : t.length
    t.length = round(clamp(Math.min(length, kept)))
    const depth = (RULES.maxScale - t.length) / span
    t.width = round(clamp(Math.max(width, RULES.minScale + Math.max(0.5, span * depth * TUNNEL_C.regrowShare))))
    t.uses = round((t.uses || 0) * TUNNEL_C.regrowShare)
    t.settled = true
    delete t.dormant
    delete t.tentative
    const nowMs = now()
    t.grow = { from, start: nowMs, end: nowMs + TUNNEL_C.growMs.regrow }
    return t
  }

  /** 长出一条新隧道（对齐 _grow）：从 from 那头开始伸，要过一会才长到另一头。 */
  function _grow(a, b, length, width, how = 'sprout', from = a) {
    const old = getTunnel(a, b)
    if (old && old.dormant) return _revive(old, from, length, width)
    if (a === b || old) return null
    const nowMs = now()
    const growMs = TUNNEL_C.growMs[how] || TUNNEL_C.growMs.sprout
    const t = {
      a, b,
      length: round(clamp(length)),
      width: round(clamp(width)),
      born: nowMs, lastUsed: null, uses: 0, settled: false,
      labileLength: 0, tagged: nowMs,
      grow: {
        from, start: nowMs,
        end: nowMs + Math.round(growMs * clamp(length) / GROW_REF_LENGTH),
      },
    }
    tunnels.push(t)
    return t
  }

  /** 按真实时间变旧（对齐 _age）：试探的没用上就退，候选深度掉，宽度按深度指数衰减。 */
  function _age(t, hours, nowMs) {
    reachOf(t, nowMs) // 顺便处理 grow 完成
    if (t.tentative && nowMs - (t.tagged ?? t.born ?? nowMs) >= SPROUT_C.pruneDays * DAY) {
      return false // 试探连接一直没用上，退回去
    }
    const labileKeep = 0.5 ** (hours / TUNNEL_C.labileHalfLifeHours)
    const lostLength = (t.labileLength || 0) * (1 - labileKeep)
    t.labileLength = round((t.labileLength || 0) - lostLength)
    const span = RULES.maxScale - RULES.minScale
    const depth = Math.max(0, (RULES.maxScale - t.length) / span)
    const speed = t.decay || 1
    const days = hours / 24
    const half = TUNNEL_C.accessHalfDays * Math.pow(2, TUNNEL_C.depthDoublings * depth) / speed
    const narrow = Math.max(0, t.width - RULES.minScale) * (1 - 0.5 ** (days / half))
    _wear(t, lostLength + TUNNEL_C.shallowPerDay * days * speed, narrow)
    return true
  }

  /** 激活扩散（对齐 _spread）：activeMap 在原地修改，dream 模式多传 2 跳 × 1.5。 */
  function _spread_map(activeMap, { dream = false } = {}) {
    const hops = new Map()
    const via = new Map()
    for (const id of activeMap.keys()) hops.set(id, 0)
    let frontier = [...activeMap.keys()]
    const nowMs = now()
    const regionById = new Map(nodes.map((n) => [n.id, n.region]))
    const adj = buildAdjacency(tunnels, nowMs, (id) => regionById.get(id))
    const maxHops = dream ? SURFACE_C.maxHops + 2 : SURFACE_C.maxHops
    for (let hop = 1; hop <= maxHops && frontier.length; hop++) {
      const next = new Set()
      const reachFactor = (dream && hop > 1) ? 1.5 : 1
      for (const id of frontier) {
        const neighbors = adj.get(id) || []
        for (const e of neighbors) {
          const pass = (activeMap.get(id) || 0) * transmit(e) * (1 + ORDER_C.bias * e.dir) * reachFactor
          if (pass < SURFACE_C.minPass || pass <= (activeMap.get(e.to) || 0)) continue
          activeMap.set(e.to, pass)
          hops.set(e.to, hop)
          via.set(e.to, { from: id, to: e.to, hop, width: e.width })
          next.add(e.to)
        }
      }
      frontier = [...next]
    }
    return { hops, via }
  }

  /** 清空本轮使用记录（每轮对话起始/回放开始时调用）。 */
  function clearUsed() { usedTunnels.clear() }

  /**
   * 突触标记与捕获（对齐 _capture）：来了一件要紧事（多巴胺或去甲肾上腺素明显冒出基线），
   * 前几小时里被用过的隧道，候选深度被定下来；那几小时里记下、想起的事也记得更牢。
   * rise 是这次递质「感受到的水平」实际冒出基线多少（neurochem.bump 的返回值）。
   *   - rise 不到 CAPTURE.at：不算要紧事，什么都不发生
   *   - 标记随时间褪：刚用过的满额，到窗口尽头为零（离那件要紧事越远，分到的越少）
   *   - 捕获靠的蛋白是有限的一份：这几小时里用过的东西越多，每件分到的越少
   * 返回被波及的隧道和神经元个数。
   */
  function capture(rise, { at = now() } = {}) {
    if (!(rise >= CAPTURE_C.at)) return 0
    const window = CAPTURE_C.windowHours * 3600e3
    const k = Math.min(1, rise * CAPTURE_C.share)
    const near = (t) => Math.max(0, 1 - (at - t) / window)
    const tuns = []
    for (const t of tunnels) if (t.tagged != null && near(t.tagged) > 0) tuns.push([t, near(t.tagged)])
    const frags = []
    for (const n of nodes) {
      if (n.copyOf) continue
      if (n.captured && at - n.captured < window) continue          // 刚被捕获过的，不重复分
      const w = near(Math.max(n.at || 0, n.lastUsed || 0))
      if (w > 0) frags.push([n, w])
    }
    const share = (list) => 1 / Math.max(1, list.reduce((sum, [, w]) => sum + w, 0))
    let n = 0
    const tk = k * share(tuns)
    for (const [t, w] of tuns) {
      const got = tk * w
      t.labileLength = round((t.labileLength || 0) * (1 - got))
      if (got >= 0.5) delete t.tentative
      n++
    }
    const fk = k * share(frags)
    for (const [node, w] of frags) {
      const got = fk * w
      node.stability = round(Math.min(STAB.maxStability, node.stability * (1 + got * CAPTURE_C.stability)))
      if (got >= CAPTURE_C.at) node.captured = at                    // 分到的够一次捕获的量，才算被这件事带牢
      n++
    }
    return n
  }

  // ---- 对外的扩散（日常召回，对齐 WANDER）----
  // k：这次算多强的提取（走神是弱提取）；够亮（≥ vivid）的算想起了：兴奋 + 推迟遗忘；不够亮的只是路过：活跃度升一点
  function spread(seeds, { at = now(), arousal = 0, use = WANDER_C.use, k = 1 } = {}) {
    const live = seeds.filter((s) => !s.copyOf)
    const seedIds = new Set(live.map((s) => s.id))

    // 种子间的隧道 use（同时想起两件事→强化连接）
    for (const t of tunnels) {
      if (!t.dormant && seedIds.has(t.a) && seedIds.has(t.b)) {
        _use(t, use, arousal)
      }
    }

    // 越活跃越容易被一句话点亮
    const activeMap = new Map(live.map((s) => [s.id, 1 - VIGOR.seed + VIGOR.seed * vigorOf(s, at)]))
    _spread_map(activeMap, { dream: false })

    // 对新激活的节点：更新节点状态 + use 到达隧道
    const touched = []
    for (const [id, activation] of activeMap) {
      if (seedIds.has(id)) continue
      const nd = getNode(id)
      if (!nd || nd.copyOf) continue            // 沉默的旧份不浮现
      nd.keep = Math.min(1, nd.keep + 0.05)
      if (activation >= SURFACE_C.vivid) {
        excite(nd, at)
        recollect(nd, k, at)
      } else {
        energize(nd, VIGOR.pass, at)
      }
      touched.push(nd)
      // 找到连接 seeds → id 的直接隧道并 use
      for (const sid of seedIds) {
        const t = getTunnel(sid, id)
        if (t && !t.dormant) _use(t, use, arousal)
      }
    }
    return touched
  }

  // ---- 褪色（以 _age 替换旧的简单衰减）----
  function fade(dtMin, { at = now() } = {}) {
    const hours = dtMin / 60
    const days = hours / 24

    // 节点：稳定度越高褪得越慢（杏仁核给要紧的事打的标记）；没有任何连接的褪得快；职责变了留在原处的那份褪得更快
    const linked = new Set()
    for (const t of tunnels) if (!t.dormant) { linked.add(t.a); linked.add(t.b) }
    for (const m of nodes) {
      const speed = (linked.has(m.id) ? 1 : ISOLATED.speed) * (m.copyOf ? REGION.copyFade : 1)
      const halfDays = RULES.fadeDays * ((m.stability ?? STAB.stability) / STAB.stability) / speed
      m.keep = Math.max(0.05, m.keep * Math.pow(0.5, days / halfDays))
    }

    // 隧道：用 _age 替换原来的简单闲置衰减
    const toRemove = []
    for (const t of tunnels) {
      const idleMs = Math.max(0, at - (t.lastUsed != null ? t.lastUsed : at))
      const idleHours = idleMs / 3600e3
      const ageHours = Math.max(hours, idleHours)
      if (ageHours <= 0) continue
      const alive = _age(t, ageHours, at)
      if (!alive) toRemove.push(t)
    }
    for (const t of toRemove) {
      const idx = tunnels.indexOf(t)
      if (idx >= 0) tunnels.splice(idx, 1)
    }
    return nodes.filter((m) => m.keep > 0.05)
  }

  /**
   * 记忆里带的情绪按真实时间自己淡：难受的淡得比好受的快（对齐 _fadeAffect）。
   * isNegative(name)：这种情绪是不是难受的；halfDays 由调用方给（AFFECT.negHalfDays / posHalfDays）。
   */
  function fadeAffect(at = now(), { isNegative = () => false, posHalfDays = 60, negHalfDays = 25, drop = 0.03, settle = null } = {}) {
    let changed = 0
    for (const n of nodes) {
      if (!n.emotion) continue
      const since = n.affectAt ?? n.lastActive ?? at
      const days = (at - since) / DAY
      if (days < 0.25) continue
      const half = isNegative(n.emotion.name) ? negHalfDays : posHalfDays
      const next = n.emotion.value * 0.5 ** (days / half)
      n.affectAt = at
      if (next < drop) delete n.emotion
      else n.emotion = { ...n.emotion, value: Math.round(next * 1000) / 1000 }
      if (settle) settle(n)                      // 淡到几乎没有了的难受，就是放下了
      changed++
    }
    return changed
  }

  // ---- 搬家：内容的职责变了，在该在的脑区长出新的一份；旧的那份留在原处慢慢沉默 ----

  function move(s, region, at = now()) {
    const tokens = tokenize(s.text)
    const kin = nodes
      .filter((x) => x !== s && !x.copyOf && x.region === region)
      .map((x) => ({ x, sim: similarity({ text: s.text }, tokenize(x.text)) + similarity({ text: x.text }, tokens) }))
      .filter((k) => k.sim > 0)
      .sort((a, b) => b.sim - a.sim)
      .slice(0, REGION.neighbors)
    bornRegion(region, kin.map((k) => k.x.id))
    const home = {
      ...s,
      id: `${s.id}>${region}`,
      region,
      keep: s.keep,
      emotion: s.emotion ? { ...s.emotion } : undefined,
    }
    delete home.copyOf
    if (!home.emotion) delete home.emotion
    nodes.push(home)
    s.copyOf = home.id
    s.vigor = 0
    s.vigorAt = at
    // 老路还在：新的那份先和旧的连着一条粗隧道，慢慢不用了才暗下去；和新区里最像的几个连得很近
    _grow(home.id, s.id, REGION.bridgeLength, REGION.bridgeWidth, 'learn', s.id)
    for (const { x } of kin) _grow(home.id, x.id, REGION.bridgeLength, 2, 'learn')
    return home
  }

  /**
   * 睡觉时：加工出来的东西去加工它的地方；海马里巩固够了（回放夜数/隔开想起的天数 ≥ consolidateDays）的经历在皮层长出一份。
   * 够了的这一觉都搬，巩固得多的先搬。皮层里的经历不会再搬回海马。返回 [{ from, to, region, consolidated }]
   */
  function relocate({ limit = Infinity, at = now() } = {}) {
    const queue = []
    for (const n of nodes) {
      if (n.copyOf) continue
      if (!n.region) { n.region = regionFor(n); continue }
      const product = productRegion(n)
      let want = n.region
      let rank = 0
      if (product) { want = product; rank = Infinity } else if (n.region === 'hippocampus') {
        const c = consolidation(n)
        if (c >= CLS.consolidateDays) { want = cortexFor(n); rank = c }
      }
      if (want !== n.region) queue.push({ n, want, rank })
    }
    const moved = []
    for (const { n, want } of queue.sort((a, b) => b.rank - a.rank).slice(0, limit)) {
      const fromHippo = n.region === 'hippocampus'
      const home = move(n, want, at)
      moved.push({ from: n.id, to: home.id, region: want, consolidated: fromHippo })
    }
    return moved
  }

  /** 脑区一览：长出来了没、先后、从哪块旁边长出来、各自多少神经元、平均活跃度。 */
  function regionsView(at = now()) {
    return Object.entries(REGIONS).map(([key, r]) => {
      const dev = development.regions[key] || null
      const live = nodes.filter((n) => n.region === key && !n.copyOf)
      const silent = nodes.filter((n) => n.region === key && n.copyOf)
      const vigor = live.length ? live.reduce((sum, n) => sum + vigorOf(n, at), 0) / live.length : 0
      return {
        key, name: r.name, role: r.role, innate: !!r.innate,
        developed: !!dev, order: dev ? dev.order : null, from: dev ? dev.from : null, at: dev ? dev.at : null,
        // 杏仁核/扣带回不存内容：是标记和信号，不是仓库
        stores: !['amygdala', 'cingulate'].includes(key),
        count: live.length, silent: silent.length, vigor: Math.round(vigor * 100) / 100,
      }
    })
  }

  /**
   * 精神网的轻量摘要（给面板推送用）：计数 + 脑区 + 发育 + 最活跃的几个神经元。
   * 完整节点文本随记忆增长，每秒推一次不现实；要全量用 snapshot()。
   */
  function summary({ hot = 8, at = now() } = {}) {
    const live = nodes.filter((n) => !n.copyOf)
    const top = [...live]
      .map((n) => ({ n, v: vigorOf(n, at) * (0.3 + n.keep) }))
      .sort((a, b) => b.v - a.v)
      .slice(0, hot)
      .map(({ n }) => ({
        id: n.id, text: String(n.text).slice(0, 24), region: n.region,
        vigor: Math.round(vigorOf(n, at) * 100) / 100, emotion: n.emotion ? n.emotion.name : null,
      }))
    return {
      nodes: live.length,
      silent: nodes.length - live.length,
      tunnels: tunnels.filter((t) => !t.dormant).length,
      dormant: tunnels.filter((t) => t.dormant).length,
      regions: regionsView(at),
      development: JSON.parse(JSON.stringify(development.regions)),
      hot: top,
    }
  }

  /** 完整状态（崩溃恢复用）：节点、隧道、脑区发育、最近兴奋的先后。深拷贝，和运行中的对象不共享引用。 */
  function state() {
    return JSON.parse(JSON.stringify({ nodes, tunnels, development: development.regions, firing }))
  }

  /** 恢复。坏数据不崩：缺字段的节点/隧道丢掉，天生的脑区补回来。 */
  function loadState(s) {
    if (!s || !Array.isArray(s.nodes) || !Array.isArray(s.tunnels)) return false
    nodes = s.nodes.filter((n) => n && typeof n.id === 'string' && typeof n.text === 'string')
    const ids = new Set(nodes.map((n) => n.id))
    tunnels = s.tunnels.filter((t) => t && ids.has(t.a) && ids.has(t.b) && Number.isFinite(t.length) && Number.isFinite(t.width))
    for (const k of Object.keys(development.regions)) delete development.regions[k]
    Object.assign(development.regions, s.development && typeof s.development === 'object' ? s.development : {})
    innateRegions()                      // 天生的原型区一定在
    firing = Array.isArray(s.firing) ? s.firing.filter((f) => f && ids.has(f.id)) : []
    usedTunnels = new Set()
    return true
  }

  function snapshot() {
    return {
      nodes: nodes.map((m) => ({
        id: m.id, text: m.text, keep: m.keep,
        region: m.region, copyOf: m.copyOf || null, origin: m.origin,
        vigor: Math.round(vigorOf(m) * 100) / 100, stability: m.stability,
        emotion: m.emotion ? { ...m.emotion } : null,
        replays: m.replays || 0, practiceDays: m.practiceDays || 0,
      })),
      tunnels: tunnels.filter((t) => !t.dormant).map((t) => ({
        a: t.a, b: t.b, length: t.length, width: t.width, uses: t.uses, dir: t.dir,
      })),
      regions: regionsView(),
      development: JSON.parse(JSON.stringify(development.regions)),
    }
  }

  return {
    // 公开接口（backward-compatible）
    plant, recall, spread, fade, snapshot, summary, state, loadState,
    affinity: affinityScore,
    transmit,
    edge: getTunnel,
    node: getNode,
    clearUsed, capture, fadeAffect,
    excite, energize, vigorOf, recollect, onRecollect, consolidation, move, relocate, regionsView, bornRegion,
    get development() { return development },
    RULES, clamp, round,
    // 供 sleep 回放调用的内部方法
    _use, _wear, _point, _age, _revive, _grow,
    _spread_map,
    // 状态访问（供 sleep 回放遍历）
    get tunnels() { return tunnels },
    get nodes() { return nodes },
    get usedTunnels() { return usedTunnels },
  }
}
