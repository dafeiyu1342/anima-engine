// src/memory/paintings.js
// 画册 —— 她画的画（配合 tools.paint 使用）。
//
// 她画了一张画，存进画册：{ id, prompt, url?, at, hasImage, ext? }；图片本身（b64）另存。
// 面板展示画册：缩略图网格，点开看大图。没配画图 API 时，画册为空（面板显示「还没画过」）。
//
// 持久化（P2）：给了 dir 就每张画单独存：<id>.json（元数据）+ <id>.<ext>（图片字节）。
// 不走每分钟一次的快照——画一旦画出来就不会再变，而一张图几百 KB 到几 MB。
//
// 图片不放内存（P2）：有 dir 时，b64 写盘后就不再留在内存里，内存里只有元数据；要看图用 image(id) 按需读盘。
// 原来 list() / 内存里一直带着 b64：画册上限 200 张，每张几 MB 的话最坏几百 MB 常驻内存，
// 而且面板每次推送都要把它们过一遍。没给 dir（纯内存模式，测试用）才把 b64 留在内存里。
//
// 写盘失败不影响画册本身（还在内存里），只是这张重启后会丢；不抛错，不拖住画图。

import { mkdirSync, writeFileSync, readFileSync, readdirSync, renameSync, unlinkSync, existsSync } from 'node:fs'
import { join } from 'node:path'

/** 画册最多留这么多张（不设上限会随画的张数无限涨）。 */
export const MAX_PAINTINGS = 200

const ID = /^p(\d+)$/
const EXTS = ['png', 'jpg', 'webp', 'gif']
const normExt = (e) => (EXTS.includes(e) ? e : 'png')

/** 读回一张画的元数据并校验；坏的返回 null。旧格式（b64 直接写在 json 里）也认，返回里带 legacyB64 让调用方迁移。 */
function validMeta(raw) {
  if (!raw || typeof raw !== 'object') return null
  const m = typeof raw.id === 'string' ? ID.exec(raw.id) : null
  if (!m) return null
  const str = (v) => (typeof v === 'string' && v ? v : null)
  const url = str(raw.url)
  const legacyB64 = str(raw.b64)
  const ext = EXTS.includes(raw.ext) ? raw.ext : null
  if (!url && !legacyB64 && !ext) return null                       // 既没有链接也没有图的不算画
  const at = Number(raw.at)
  return { id: raw.id, prompt: String(raw.prompt ?? ''), url, ext, at: Number.isFinite(at) ? at : 0, ...(raw.ephemeral === true ? { ephemeral: true } : {}), legacyB64 }
}

export function createPaintings({ now = Date.now, dir = null } = {}) {
  let paintings = []       // 元数据：{ id, prompt, url, ext, at }；纯内存模式还带 b64
  let nextId = 1

  const metaFile = (id) => join(dir, `${id}.json`)
  const imageFile = (id, ext) => join(dir, `${id}.${ext}`)

  function atomicWrite(file, data) {
    writeFileSync(`${file}.tmp`, data)           // 原子写：先写临时文件再改名
    renameSync(`${file}.tmp`, file)
  }

  /** 存一张画（元数据 + 图片）。 */
  function persist(p, b64) {
    if (!dir) return
    try {
      mkdirSync(dir, { recursive: true })
      if (b64) atomicWrite(imageFile(p.id, p.ext), Buffer.from(b64, 'base64'))
      atomicWrite(metaFile(p.id), JSON.stringify({ id: p.id, prompt: p.prompt, url: p.url, ext: p.ext, at: p.at, ...(p.ephemeral ? { ephemeral: true } : {}) }))
    } catch { /* 存不下就只留在内存里 */ }
  }

  function forget(p) {
    if (!dir) return
    for (const f of [metaFile(p.id), ...EXTS.map((e) => imageFile(p.id, e))]) {
      try { unlinkSync(f) } catch { /* 本来就没有 */ }
    }
  }

  // 启动时读回：按编号排序，坏文件跳过（不删，留着人去看），超出上限的最旧的退掉
  if (dir) {
    let names = []
    try { names = readdirSync(dir).filter((f) => /^p\d+\.json$/.test(f)) } catch { /* 目录还没有 */ }
    const loaded = []
    let maxSeen = 0
    for (const f of names) {
      let raw
      try { raw = JSON.parse(readFileSync(join(dir, f), 'utf8')) } catch { continue }
      const p = validMeta(raw)
      if (!p || `${p.id}.json` !== f) continue
      if (p.legacyB64) {                              // 旧格式：把图拆出来存成文件，元数据里不再带 b64
        p.ext = p.ext || 'png'
        persist(p, p.legacyB64)
      }
      delete p.legacyB64
      // 说有图却没有图片文件（被删了 / 写一半断了）：当没有图；没有链接也就不算画了
      if (p.ext && !existsSync(imageFile(p.id, p.ext))) p.ext = null
      if (!p.url && !p.ext) continue
      loaded.push(p)
      maxSeen = Math.max(maxSeen, Number(ID.exec(p.id)[1]))
    }
    loaded.sort((a, b) => Number(ID.exec(a.id)[1]) - Number(ID.exec(b.id)[1]))
    while (loaded.length > MAX_PAINTINGS) forget(loaded.shift())
    paintings = loaded
    nextId = maxSeen + 1                                // 编号只增不回头，退掉的号不复用
  }

  /**
   * 存一张画。
   * @param {{ prompt: string, url?: string|null, b64?: string|null, ext?: string, ephemeral?: boolean }} p
   *   b64：图片的 base64；ext：png / jpg / webp / gif（默认 png）；
   *   ephemeral：只存了会过期的链接（图没能下载下来，比如通义万相的链接 24 小时有效）
   */
  function add({ prompt, url = null, b64 = null, ext = 'png', ephemeral = false } = {}) {
    const p = { id: `p${nextId++}`, prompt: String(prompt || ''), url: url || null, ext: b64 ? normExt(ext) : null, at: now(), ...(ephemeral && !b64 ? { ephemeral: true } : {}) }
    if (dir) {
      persist(p, b64)
      paintings.push(p)                                 // 有目录：b64 不留在内存里
    } else {
      paintings.push(b64 ? { ...p, b64 } : p)           // 纯内存模式：留着
    }
    while (paintings.length > MAX_PAINTINGS) forget(paintings.shift())   // 最旧的先退
    return view(paintings[paintings.length - 1])
  }

  /** 对外的样子：元数据 + 有没有图。**不带图片本身**（要图用 image(id)）。 */
  function view(p) {
    return { id: p.id, prompt: p.prompt, url: p.url, at: p.at, hasImage: !!(p.url || p.ext), ...(p.ext ? { ext: p.ext } : {}), ...(p.ephemeral ? { ephemeral: true } : {}) }
  }

  function list() {
    return paintings.map(view)
  }

  /** 按需取一张画的图片：{ b64, ext }；没有图（只有链接）或读不出来返回 null。 */
  function image(id) {
    const p = paintings.find((x) => x.id === id)
    if (!p || !p.ext) return null
    if (p.b64) return { b64: p.b64, ext: p.ext }         // 纯内存模式
    try { return { b64: readFileSync(imageFile(p.id, p.ext)).toString('base64'), ext: p.ext } } catch { return null }
  }

  function snapshot() {
    return { paintings: list(), count: paintings.length }
  }

  return { add, list, image, snapshot }
}
