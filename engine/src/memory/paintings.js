// src/memory/paintings.js
// 画册 —— 她画的画（配合 tools.paint 使用）。
//
// 她画了一张画，存进画册：{ id, prompt, url|b64, at }
// 面板展示画册：缩略图网格，点开看大图。
// 没配画图 API 时，画册为空（面板显示「还没画过」）。

/** 画册最多留这么多张（只在内存里，不设上限会随画的张数无限涨；b64 一张几百 KB）。 */
export const MAX_PAINTINGS = 200

export function createPaintings({ now = Date.now } = {}) {
  let paintings = []
  let nextId = 1

  function add({ prompt, url = null, b64 = null } = {}) {
    const p = { id: `p${nextId++}`, prompt: String(prompt || ''), url, b64, at: now() }
    paintings.push(p)
    if (paintings.length > MAX_PAINTINGS) paintings.splice(0, paintings.length - MAX_PAINTINGS)   // 最旧的先退
    return p
  }

  function list() {
    return paintings.map((p) => ({ ...p }))
  }

  function snapshot() {
    return { paintings: list(), count: paintings.length }
  }

  return { add, list, snapshot }
}
