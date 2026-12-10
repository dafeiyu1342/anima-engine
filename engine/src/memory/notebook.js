// src/memory/notebook.js
// 本子 —— 她的记事本（对齐虚穹枢 memory.js 的 notebook）。
//
// 她自己随手记下的话、待办、想法，存在这里，跟「记忆」是两回事：
//   - 记忆：她「经历过、记住」的东西（受治理）
//   - 本子：她「主动写下来」的东西（她想记的，像真的笔记本）
//
// 结构：每条 { id, book, title, text, at, touched }
// 有字数/篇数上限，防无限膨胀。

const LIMIT = {
  pieces: 200,       // 最多篇数
  totalChars: 20000, // 总字数上限
}

export function createNotebook({ now = Date.now, store = null } = {}) {
  let pieces = []     // { id, book, title, text, at, touched }
  let nextId = 1

  function totalChars() {
    return pieces.reduce((sum, p) => sum + String(p.text || '').length, 0)
  }

  function write(text, { book = '默认', title = '' } = {}) {
    const s = String(text || '').trim()
    if (!s) return null
    if (pieces.length >= LIMIT.pieces) return { error: '本子写满了' }
    if (totalChars() + s.length > LIMIT.totalChars) return { error: '本子字数到上限了' }
    const piece = {
      id: `n${nextId++}`,
      book,
      title: title || s.slice(0, 12),
      text: s,
      at: now(),
      touched: now(),
    }
    pieces.push(piece)
    return piece
  }

  function read(id) {
    return pieces.find((p) => p.id === String(id)) || null
  }

  function edit(id, text) {
    const i = pieces.findIndex((p) => p.id === String(id))
    if (i === -1) return null
    const s = String(text || '')
    if (totalChars() - pieces[i].text.length + s.length > LIMIT.totalChars) return { error: '改完超上限' }
    pieces[i].text = s
    pieces[i].touched = now()
    return pieces[i]
  }

  function remove(id) {
    const i = pieces.findIndex((p) => p.id === String(id))
    if (i === -1) return false
    pieces.splice(i, 1)
    return true
  }

  function list() {
    return [...pieces].sort((a, b) => b.touched - a.touched)
      .map(({ id, book, title, text, at, touched }) => ({ id, book, title, text, at, touched }))
  }

  function snapshot() {
    return { pieces: list(), count: pieces.length }
  }

  /** 落快照用：完整内容（顺序即写入顺序），重启后本子不丢。 */
  function state() {
    return { pieces: pieces.map((p) => ({ ...p })), nextId }
  }

  /** 从快照恢复：逐篇校验，坏的丢掉，上限照旧守（不让坏快照撑爆本子）。 */
  function loadState(s) {
    if (!s || typeof s !== 'object' || !Array.isArray(s.pieces)) return false
    const kept = []
    let chars = 0
    for (const p of s.pieces) {
      if (!p || typeof p !== 'object') continue
      const id = typeof p.id === 'string' && /^n\d+$/.test(p.id) ? p.id : null
      const text = typeof p.text === 'string' ? p.text : null
      if (!id || text === null) continue
      if (kept.length >= LIMIT.pieces || chars + text.length > LIMIT.totalChars) break
      if (kept.some((k) => k.id === id)) continue
      const at = Number.isFinite(Number(p.at)) ? Number(p.at) : 0
      const touched = Number.isFinite(Number(p.touched)) ? Number(p.touched) : at
      kept.push({ id, book: String(p.book ?? '默认'), title: String(p.title ?? ''), text, at, touched })
      chars += text.length
    }
    pieces = kept
    const maxId = kept.reduce((m, p) => Math.max(m, Number(p.id.slice(1))), 0)
    nextId = Math.max(maxId + 1, Number.isInteger(s.nextId) ? s.nextId : 1)   // 编号只增不回头，删掉的号不复用
    return true
  }

  return { write, read, edit, remove, list, snapshot, state, loadState }
}
