// src/core/bedtime.js
// 道晚安检测 —— 判断用户这句话是不是「要睡了」。
//
// 为什么单独一层：用户要睡，鲢汐要同步睡。但「晚安」和「我昨晚没睡好」
// 长得像，纯规则很容易误判（用户随口提一句，鲢汐就睡了）。
// 所以这里**宁可漏判，不误判**：只认非常明确的道晚安信号，其它一律不动。

/**
 * @param {string} text 用户这句话
 * @returns {boolean} 是否该让鲢汐同步入睡
 */
export function detectBedtime(text) {
  const s = String(text ?? '').trim()
  if (!s || s.length > 24) return false          // 太长的句子多半不是单纯道晚安

  // 否定 / 无关先排除：提到「睡」但不等于现在要睡
  if (/(?:还没|没睡|没睡好|睡不好|睡不着|不睡|别睡|不想睡|睡醒|醒|不困|昨晚|昨晚没|昨儿)/.test(s)) return false

  // 问句排除：睡了吗 / 怎么还不睡 之类，是关心/查问，不是道晚安
  // 中文问句不一定带问号，常见「吗」「呢」；「晚安」之前先看是不是在问
  if (/[?？]|吗|呢/.test(s)) return false

  // 明确道晚安信号
  if (/晚安/.test(s)) return true
  return /(?:我去睡|我先睡|去睡了|睡觉了|睡了|要睡|先睡|睡觉)/.test(s)
}
