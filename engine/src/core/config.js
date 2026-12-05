// src/core/config.js
// 配置模块（U1 铁律：配置与代码分离）
//
// 规则：
//   1. 配置存在 <dataRoot>/config.json，代码升级永不覆盖它
//   2. 缺配置项时用 DEFAULT 补齐，但不写回覆盖用户已有值
//   3. 精确字段合并（浅合并），绝不做「整段截断重写」
//   4. 敏感值（密钥）只存凭据库，不进 config.json

import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'

export const DEFAULT_CONFIG = {
  engineEnabled: true,
  museEnabled: true,
  speakEnabled: true,
  sleepEnabled: true,
  feelEnabled: true,
  stateInjectEnabled: true,
  selfEvolutionEnabled: false,   // 持续进化：默认关，需用户拍板（高危）
  quietStart: '22:00',
  quietEnd: '07:00',
  speakStart: '12:00',
  speakEnd: '19:00',
  deepTidyHour: 4,
  dailyLimit: 30,               // 预算双闸总闸
  bucketShares: { muse: 0.4, speak: 0.2, sleep: 0.2, feel: 0.2 },
  embedMode: 'cloud',           // cloud | local
  timezone: null,               // null = 系统时区；IANA 名覆盖
  writeGate: 'warn',            // warn | enforce | off
  reviewEnabled: true,
  auditEnabled: true,
  encryptionEnabled: true,
  // 日志清理：实时显示、主循环每秒写审计，长期会让数据库膨胀。每类单独设保留天数，0 = 这一类永不清理。
  // 审计链是「压缩」不是删除（先追加已签名的检查点再删前缀，链不断）；知识层/自我层/锚点层/结构层一律不碰。
  retentionEnabled: true,
  retentionDays: { events: 30, evidence: 30, review: 90, audit: 180, contextual: 90 },
  // 画图：API 空 → 默认不画（fail-open）。协议用 OpenAI 兼容的 /images/generations
  // （OpenAI / 硅基流动 / 智谱 / 通义等多数都兼容）。API 密钥不在这里：存凭据库（secret:image）
  imageEnabled: true,
  imageProvider: 'openai',      // openai | custom（都走 OpenAI 兼容协议，custom 只是换个名字标记）
  imageApiEndpoint: '',
  imageModel: '',
  // 搜索：优先 Tavily；API 空 → 降级免费（返回空结果，不报错）。独立配置，不跟主对话模型共用密钥
  searchProvider: 'tavily',     // tavily | free
  searchApiEndpoint: '',
}

export function defaultDataRoot() {
  // 数据根目录：与代码目录分离（U2 铁律：数据与代码分离）
  // 优先环境变量，否则 ~/.anima-engine
  return process.env.ANIMA_DATA_ROOT || join(homedirSafe(), '.anima-engine')
}

function homedirSafe() {
  return process.env.HOME || process.env.USERPROFILE || '/tmp'
}

export function loadConfig(dataRoot = defaultDataRoot()) {
  const file = join(dataRoot, 'config.json')
  if (!existsSync(file)) {
    // 首次运行：写出默认配置（只写一次，此后永不覆盖）
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(DEFAULT_CONFIG, null, 2))
    return { ...DEFAULT_CONFIG }
  }
  let user = {}
  try {
    user = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    // 配置损坏：不覆盖、不崩溃，用默认兜底并告警
    console.error(`[config] 配置损坏（${file}），用默认值兜底，不覆盖原文件`)
    return { ...DEFAULT_CONFIG }
  }
  // 浅合并：用户值优先，缺失项用默认补（但绝不写回）
  return { ...DEFAULT_CONFIG, ...user }
}

export function saveConfig(patch, dataRoot = defaultDataRoot()) {
  // 精确字段合并，绝不整段重写（U1 铁律的落地）
  const file = join(dataRoot, 'config.json')
  const current = loadConfig(dataRoot)
  const next = { ...current, ...patch }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(next, null, 2))
  return next
}
