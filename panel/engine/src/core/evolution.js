// src/core/evolution.js
// 持续进化（高危，需用户拍板）—— 自我改代码/自我升级的入口。
//
// 安全铁律（CHANGE-MATRIX 第十节）：
//   1. 默认关，必须用户显式拍板才启用
//   2. 每次进化动作必须走审批裁决（不自批自改）
//   3. 每次改动留审计链 + 前像（可回滚）
//   4. 只允许改能力/技能/配置层，禁止改治理层/自我核心/三条铁律
//   5. 频率受预算闸限制
//
// 本模块只做「受控入口 + 边界判定」，不真正执行代码改写（改写动作
// 必须由审核队列裁决通过后才执行）。

export const FORBIDDEN_TARGETS = [
  'governance',   // 治理层：审批/裁决/审计/写闸 —— 免疫系统，不可自改
  'core/brain',   // 单实例大脑核心
  'core/config',  // 配置模块（配置本身可改，但配置模块代码不可自改）
  'memory/schema', // 记忆分层结构
  'emotion/emotion', // 情绪天性（NATURE/DAMPEN）
]

export const ALLOWED_TARGETS = [
  'skills',       // 能力/技能层
  'panel',        // 面板
  'retrieval',    // 检索策略
]

export function createEvolution({ config, review, audit }) {
  function isEnabled() {
    return config.selfEvolutionEnabled === true
  }

  function proposeEvolution({ target, description, patch }) {
    if (!isEnabled()) {
      throw new Error('持续进化未启用（需用户拍板开启 selfEvolutionEnabled）')
    }
    // 边界判定：禁止改治理层/自我核心/三条铁律
    if (FORBIDDEN_TARGETS.some((t) => target.startsWith(t))) {
      const r = audit.record('evolution_blocked', { payload: { target, reason: 'forbidden_target' } })
      return { allowed: false, reason: `禁止自改目标：${target}`, recordHash: r.recordHash }
    }
    if (!ALLOWED_TARGETS.some((t) => target.startsWith(t))) {
      const r = audit.record('evolution_blocked', { payload: { target, reason: 'unknown_target' } })
      return { allowed: false, reason: `未授权目标：${target}`, recordHash: r.recordHash }
    }
    // 必须走审批裁决（不自批自改）
    const pid = review.propose({
      nodeId: null,
      kind: 'evolution',
      content: `${target}: ${description}`,
    })
    audit.record('evolution_proposed', { payload: { target, pid } })
    return { allowed: true, pid, pending: true, note: '待裁决（不自批自改）' }
  }

  return { isEnabled, proposeEvolution }
}
