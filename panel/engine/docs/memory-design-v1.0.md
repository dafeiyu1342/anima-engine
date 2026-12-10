# 鲢汐记忆双层设计 v1.0（Hindsight 学习闭环 + 灵枢治理，全本地）

> 2026-12-05 · 用户拍板：不采用影子实验云端，把记忆学习闭环适配进引擎，走本地
> 状态：方案定稿，待确认后动代码

---

## 0. 一句话

**记忆 = 学习层（Hindsight 式 retain/recall/reflect，本地 bge 嵌入）+ 治理层（灵枢式审批/裁决/审计/写闸）。**

- 学习层回答「她记住了什么、怎么想起来、怎么从经历长见识」
- 治理层回答「她记的东西受不受审、能不能回滚、会不会失控」
- 两层互补，不冲突。

---

## 1. 学习层（本地，不依赖云端）

### retain —— 记住（写入口）
- 从对话里抽「值得记的碎片」，不是什么都存
- 碎片 = { 原文, 时间, 窗口, 情绪快照 }
- 存进 **jot 层**（思绪缓存，暂不治理，像海马体）

### recall —— 召回（读出口）
- **本地语义嵌入**：bge-small-zh-v1.5（24MB，int8，@huggingface/transformers）
- 关键词（字面）+ 语义（向量）双路融合
- 装不上 → 自动退回纯字面检索（fail-open，不崩）
- 向量存本地 sqlite（int8 量化，体积是 float32 的 1/4）

### reflect —— 反思（升华）
- 夜间（睡眠窗口）把 jot 里的碎片**升华成「心智模型」**
- 心智模型 = 从多次经历里总结出的「信念/规则/对某人的认识」
- **关键：reflect 产物是写入，必须过治理闸（reflect+verify+human 复核）**
- 产物存 knowledge/self 层，碎片标记已消化

### 心智模型（mental model）存哪
- 新增记忆类型：`mental_model`，挂在 knowledge 层
- 结构：{ 模型内容, 支撑碎片引用, 置信度, 生成时间, 验证状态 }

---

## 2. 治理层（已有，复用）

| 治理能力 | 对应学习层动作 |
|---|---|
| 写闸分层 | retain 进 jot 不需闸；reflect 产物进 knowledge/self 必须过闸 |
| 审核队列 | reflect 产物出单待裁决（human 复核） |
| 审计链 | 每次 reflect 写入留 HMAC 记录 |
| 遗忘四态 | 心智模型可被 falsified（证伪）进 rejected |
| 沉寂/复燃 | 碎片被 recall 复燃，不删 |

---

## 3. 数据流（完整生命周期）

```
对话 → retain → jot 层（碎片，未治理）
                    ↓ 夜间 reflect（过治理闸）
              心智模型（knowledge 层，受审计）
                    ↓ falsified（被证伪）
              rejected 层（负记忆，留档不删）

recall：查询 → 本地 bge 向量 + 字面 → 融合排序 → 返回 top 记忆
```

---

## 4. 本地嵌入的技术方案（明确）

- **模型**：`Xenova/bge-small-zh-v1.5`（24MB，int8，512维）
- **运行时**：`@huggingface/transformers`（npm 包，纯本地，不联网推理）
- **存储**：向量 int8 量化存 sqlite，附 scale 因子
- **降级**：模型装不上 → 退回字面检索（关键词匹配），不崩
- **来源**：虚穹枢 `tools/embed`（MIT），与引擎同源

---

## 5. 与现有代码的关系（改动边界）

| 现有模块 | 改动 |
|---|---|
| `memory.js` | 加 jot 层 + mental_model 类型 + 向量字段 |
| `tunnel.js` | 改造：plant=retain 碎片，recall 接语义向量，fade=遗忘 |
| `sleep.js` | consolidate/reflect 接 Hindsight reflect，产物过闸 |
| 新增 `embed.js` | 本地 bge 嵌入（从虚穹枢 tools/embed 适配） |
| `governance/*` | 复用，不改 |

---

## 6. 验收口径

| 项 | 验收 |
|---|---|
| 本地嵌入可用 | 装上 bge 后 recall 能按语义找到意思相近的记忆 |
| 降级可用 | 不装 bge 时 recall 退回字面检索，不崩 |
| reflect 受治理 | 心智模型写入前必须过审核队列，能裁决 |
| 不失控 | 心智模型可被证伪进 rejected，审计链可验 |
| 全本地 | 无云端 API 依赖，断网也能 recall（字面）+ reflect（本地 LLM 或留接口） |

---

## 7. 待用户确认

~~1. 本地嵌入选虚穹枢方案还是鱼鱼方案？~~
~~2. reflect 的"升华"用哪个模型？~~
~~3. 心智模型可证伪语义对吗？~~

**✅ 已确认（2026-12-05）：**
1. **本地嵌入**：走虚穹枢方案（`Xenova/bge-small-zh-v1.5`，24MB，int8，`@huggingface/transformers`，纯本地不联网，装不上退回字面检索）
2. **reflect 升华**：先规则、后模型；模型超时回退成规则（fail-open，不因模型不可用而停摆）
3. **心智模型可证伪**：被证伪 → 进 rejected 层**留档不删**（可追溯、防重复犯错、成长史留痕）

---

*方案已落地（2026-12-06）：学习层 learn.js、本地嵌入 embed.js、心智模型过闸、jot→reflect 全链已实现并接进 brain 主循环；因果学习 cause.js 按本方案的 Hindsight 式蒸馏同步落地（证据→夜间多次印证提边→治理闸）。*
