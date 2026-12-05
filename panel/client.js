// client.js
// 浏览器半边 —— 注册两个平级、独立的右侧 Sidebar 入口：
//
//   侧边栏
//   ├── 【伴侣 · 状态】   实时可视化（只读）
//   └── 【伴侣 · 设置】   配置管理（写配置）
//
// 两个入口平级，不是「设置页里嵌套可视化」——这是面板规格 §0 的明确要求。
// 脑图不做。
//
// 数据通路：同源 fetch → Host 的 /api/anima/* 路由 → 引擎的 brain.status()
//           与 saveConfig(patch)。面板不碰 sqlite，不碰配置文件。
//
// 这个包不构建、不打包，所以：
//   - 组件用 React.createElement，不写 JSX（没人编译）
//   - 样式是字符串，运行时挂 <style>，不用 CSS module 工具链
//   - 依赖只有 react（宿主提供，不要自己装）

window.__ModuleLoader__.load({
  id: '@local/anima-panel',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    // React hooks 从 React 里取；宿主不把 react 当独立模块发。
    const { useCallback, useEffect, useState } = React

    // ---- 文案 ----
    // 命名空间 key 集以 zh 为准，en 是必备的第二语言。
    const NS = 'animaPanel'

    const zh = {
      'type.status.label': '伴侣 · 状态',
      'type.settings.label': '伴侣 · 设置',
      'guide.status.title': '伴侣状态',
      'guide.status.description': '实时看她的情绪与心境、身体、想要的、脑区、性格、自我，以及本子和画册',
      'guide.settings.title': '伴侣设置',
      'guide.settings.description': '开关功能、改时段和预算、配画图和搜索、管密钥',

      'status.loading': '正在读取引擎状态…',
      'status.unavailable': '引擎未加载，面板暂时读不到状态。',
      'status.face.calm': '平静',
      'status.face.dominant': '现在是 {dim}（{value}）',
      'status.emotion.title': '情绪',
      'status.emotion.none': '此刻没有明显的情绪波动。',
      'status.clock.title': '身体时钟',
      'status.clock.phase.dawn': '清晨',
      'status.clock.phase.morning': '上午',
      'status.clock.phase.noon': '中午',
      'status.clock.phase.afternoon': '下午',
      'status.clock.phase.evening': '傍晚',
      'status.clock.phase.night': '深夜',
      'status.clock.tired': '困意',
      'status.clock.fatigue': '疲劳',
      'status.clock.gap': '距上次见面',
      'status.loop.title': '内循环',
      'status.loop.resting': '休息中',
      'status.loop.awake': '清醒',
      'status.loop.urge': '冲动',
      'status.loop.stage': '舞台排队',
      'status.loop.nextWake': '下次醒来',
      'status.memory.title': '记忆 & 治理',
      'status.memory.nodes': '记忆节点',
      'status.memory.review': '待裁决',
      'status.memory.audit': '审计记录',

      'status.emotion.mood': '心境',
      'status.emotion.blends': '混在一起的感受',
      'status.emotion.pent': '压着、没流露的',
      'status.emotion.rumination': '总忍不住想起「{text}」',
      'status.emotion.ruminationUnknown': '总忍不住想起一件难受的事',
      'status.clock.asleep': '睡着了',
      'status.clock.awakeNow': '醒着',
      'status.clock.sleepy': '该睡了',
      'status.clock.pressure': '困意',
      'status.clock.strain': '脑力疲劳',
      'status.clock.focus': '注意力',
      'status.clock.awakeFor': '醒了',
      'status.clock.debt': '欠觉（急债）',
      'status.clock.slow': '欠觉（慢债）',
      'status.clock.feel': '身体的感觉',
      'status.neuro.title': '神经化学',
      'status.neuro.da': '多巴胺',
      'status.neuro.ne': '去甲肾上腺素',
      'status.neuro.ach': '乙酰胆碱',
      'status.neuro.ht': '血清素',
      'status.neuro.cortisol': '皮质醇',
      'status.neuro.oxytocin': '催产素',
      'status.neuro.transmitters': '递质（快）',
      'status.neuro.hormones': '激素（慢）',
      'status.loop.desires': '想要的',
      'status.loop.desiresNone': '心里没有特别想要的事。',
      'status.loop.boredom': '无聊',
      'status.regions.title': '脑区',
      'status.regions.summary': '{nodes} 个神经元 · {tunnels} 条隧道',
      'status.regions.undeveloped': '还没长出来',
      'status.regions.innate': '天生',
      'status.regions.from': '从{from}旁边长出来',
      'status.regions.silent': '沉默的旧份 {n}',
      'status.regions.noStore': '不存内容，只打标记',
      'status.regions.hot': '最活跃的',
      'status.recall.title': '浮现',
      'status.recall.context': '当下情境 {n}',
      'status.recall.context.hint': '最近兴奋过的事；记下新事时会带着它',
      'status.recall.compete': '竞争压住 {n}',
      'status.recall.compete.hint': '同时被勾起的相似记忆里，最亮的压住其余的',
      'status.recall.correct': '纠正压住 {n}',
      'status.recall.correct.hint': '被指出弄错之后，补上的那件压住当时弄错的那件',
      'status.recall.tips': '话到嘴边 {n}',
      'status.recall.tips.hint': '有点印象却想不起来，过一阵会自己冒出来',
      'status.psyche.reframe': '换个角度想的本事',
      'status.regions.name.hippocampus': '海马',
      'status.regions.name.temporal': '颞叶',
      'status.regions.name.occipital': '腹侧视觉区',
      'status.regions.name.amygdala': '杏仁核',
      'status.regions.name.striatum': '纹状体',
      'status.regions.name.prefrontal': '前额叶',
      'status.regions.name.cingulate': '扣带回',
      'status.regions.name.medial': '内侧前额叶',
      'status.psyche.title': '性格',
      'status.psyche.note': '没有预设的性格轴：她是什么样的人，看她在乎什么、常怎么做。',
      'status.psyche.closeness': '和你',
      'status.psyche.cares': '在乎的事',
      'status.psyche.caresNone': '还没有特别在乎的事。',
      'status.psyche.good': '多半让她好受',
      'status.psyche.bad': '多半让她难受',
      'status.psyche.mixed': '好受难受都有过',
      'status.psyche.habits': '常用的做法',
      'status.psyche.habitsNone': '还没形成习惯。',
      'status.self.title': '我',
      'status.self.prompt': '她眼里的自己',
      'status.self.agency': '做得到什么',
      'status.self.agencyNone': '还没试过，不知道自己能影响什么。',
      'status.self.needs': '缺什么、满什么',
      'status.self.needsNone': '没有察觉到缺或满。',
      'status.self.need.contact': '和人说话',
      'status.self.need.novelty': '新东西',
      'status.self.need.understood': '被接住',
      'status.self.know': '知不知道',
      'status.self.knowLine': '觉得自己知道的时候，{right}/{n} 回是对的',
      'status.self.knowNone': '还没核对过。',
      'status.self.conflicts': '不对劲',
      'status.self.conflictsNone': '没有不对劲。',
      'status.self.novelty': '新奇感',

      'settings.loading': '正在读取配置…',
      'settings.unavailable': '引擎未加载，面板暂时读不到配置。',
      'settings.saved': '已保存。',
      'settings.features.title': '功能开关',
      'settings.features.engine': '引擎总开关',
      'settings.features.muse': '内循环（自主醒来）',
      'settings.features.speak': '主动说话',
      'settings.features.sleep': '睡眠整理',
      'settings.features.feel': '情绪感受',
      'settings.features.inject': '状态注入会话',
      'settings.features.evolution': '持续进化',
      'settings.features.evolution.hint': '高危：开启后她可以修改自己的代码',
      'settings.windows.title': '时段',
      'settings.windows.quiet': '免打扰',
      'settings.windows.speak': '可说话',
      'settings.windows.deepTidy': '深度整理时刻',
      'settings.budget.title': '预算',
      'settings.budget.dailyLimit': '每日调用上限',
      'settings.budget.writeGate': '写闸',
      'settings.governance.title': '治理',
      'settings.governance.review': '审批裁决',
      'settings.governance.audit': '审计链',
      'settings.governance.encryption': '加密',
      'settings.secret.title': '密钥',
      'settings.secret.label': 'API 密钥',
      'settings.secret.configured': '已配置',
      'settings.secret.missing': '未配置',
      'settings.secret.masked': '当前值',
      'settings.secret.placeholder': '粘贴密钥',
      'settings.secret.submit': '保存',
      'settings.secret.saved': '密钥已保存。',
      'status.notebook.title': '本子',
      'status.notebook.none': '（还没写过）',
      'status.notebook.chars': '{n} 字',
      'status.paintings.title': '画册',
      'status.paintings.none': '（还没画过）',
      'status.paintings.noPreview': '图片数据在引擎里，面板暂不预览',
      'status.tools.title': '工具',
      'status.tools.image': '画图',
      'status.tools.search': '搜索',
      'status.tools.imageReady': '已就绪',
      'status.tools.imageOff': '开关关着',
      'status.tools.imageMissing': '没配好，默认不画',
      'status.tools.searchTavily': 'Tavily',
      'status.tools.searchFree': '免费（空结果）',

      'status.retention.title': '日志清理',
      'status.retention.on': '已开启',
      'status.retention.off': '已关闭',
      'status.retention.last': '上次清理',
      'status.retention.never': '还没跑过',
      'status.retention.ago': '{t}前',
      'status.retention.purged': '清掉 {n} 条',
      'status.retention.nothing': '没有可清的',
      'status.retention.size': '数据库',
      'status.retention.snapshots': '快照',
      'status.retention.keep': '保留 {d} 天',
      'status.retention.forever': '永不清理',
      'status.retention.kind.events': '事件流水',
      'status.retention.kind.evidence': '因果证据（已消化）',
      'status.retention.kind.review': '审核单（已裁决）',
      'status.retention.kind.audit': '审计链（压缩，不删）',
      'status.retention.kind.contextual': '情景记录（已沉淀）',

      'settings.retention.title': '日志清理',
      'settings.retention.enabled': '定期清理',
      'settings.retention.hint': '每天最多一次；只清已消化 / 已沉寂的，知识层、自我层不碰；审计链是压缩不是删除；天数填 0 = 这一类永不清理',
      'settings.retention.days': '{kind}（天）',

      'settings.image.title': '画图',
      'settings.image.enabled': '允许画图',
      'settings.image.hint': 'API 没配好就默认不画，不报错',
      'settings.image.provider': '服务',
      'settings.image.endpoint': 'API 地址',
      'settings.image.endpointPlaceholder': 'https://…/v1',
      'settings.image.model': '模型',
      'settings.image.key': '画图密钥',
      'settings.search.title': '搜索',
      'settings.search.hint': '没配密钥就降级免费（空结果），不报错；密钥独立，不跟主对话共用',
      'settings.search.provider': '服务',
      'settings.search.endpoint': 'API 地址（留空用默认）',
      'settings.search.key': '搜索密钥',
      'settings.field.save': '保存',
      'settings.confirm.accept': '我确认',
      'settings.confirm.cancel': '取消',
      'settings.confirm.selfEvolutionEnabled.title': '开启持续进化？',
      'settings.confirm.selfEvolutionEnabled.body': '开启后她将获得自我修改代码的能力，改动受审批与审计约束，但风险实实在在。你确认要开吗？',
      'settings.confirm.reviewEnabled.title': '关闭审批裁决？',
      'settings.confirm.reviewEnabled.body': '关掉后，记忆写入不再经过复核，治理链会变弱。确认关闭？',
      'settings.confirm.auditEnabled.title': '关闭审计链？',
      'settings.confirm.auditEnabled.body': '关掉后，变更不再留下可验签的记录，出问题无法回溯。确认关闭？',
    }

    const en = {
      'type.status.label': 'Anima · Status',
      'type.settings.label': 'Anima · Settings',
      'guide.status.title': 'Anima status',
      'guide.status.description': 'Live view of her emotions and mood, body, wants, brain regions, character, self, notebook and paintings',
      'guide.settings.title': 'Anima settings',
      'guide.settings.description': 'Toggle features, set windows and budget, set up drawing and search, manage keys',

      'status.loading': 'Reading engine status…',
      'status.unavailable': 'The engine is not loaded, so there is no status to show.',
      'status.face.calm': 'Calm',
      'status.face.dominant': 'Now {dim} ({value})',
      'status.emotion.title': 'Emotion',
      'status.emotion.none': 'No notable emotional movement right now.',
      'status.clock.title': 'Body clock',
      'status.clock.phase.dawn': 'Dawn',
      'status.clock.phase.morning': 'Morning',
      'status.clock.phase.noon': 'Noon',
      'status.clock.phase.afternoon': 'Afternoon',
      'status.clock.phase.evening': 'Evening',
      'status.clock.phase.night': 'Night',
      'status.clock.tired': 'Sleepy',
      'status.clock.fatigue': 'Fatigue',
      'status.clock.gap': 'Since last meeting',
      'status.loop.title': 'Inner loop',
      'status.loop.resting': 'Resting',
      'status.loop.awake': 'Awake',
      'status.loop.urge': 'Urge',
      'status.loop.stage': 'Stage queue',
      'status.loop.nextWake': 'Next wake',
      'status.memory.title': 'Memory & governance',
      'status.memory.nodes': 'Nodes',
      'status.memory.review': 'Pending review',
      'status.memory.audit': 'Audit records',

      'status.emotion.mood': 'Mood',
      'status.emotion.blends': 'Mixed feelings',
      'status.emotion.pent': 'Held back',
      'status.emotion.rumination': 'Keeps coming back to "{text}"',
      'status.emotion.ruminationUnknown': 'Keeps coming back to something painful',
      'status.clock.asleep': 'Asleep',
      'status.clock.awakeNow': 'Awake',
      'status.clock.sleepy': 'Time to sleep',
      'status.clock.pressure': 'Sleepiness',
      'status.clock.strain': 'Mental strain',
      'status.clock.focus': 'Focus',
      'status.clock.awakeFor': 'Awake for',
      'status.clock.debt': 'Sleep debt (acute)',
      'status.clock.slow': 'Sleep debt (chronic)',
      'status.clock.feel': 'Body feels',
      'status.neuro.title': 'Neurochemistry',
      'status.neuro.da': 'Dopamine',
      'status.neuro.ne': 'Norepinephrine',
      'status.neuro.ach': 'Acetylcholine',
      'status.neuro.ht': 'Serotonin',
      'status.neuro.cortisol': 'Cortisol',
      'status.neuro.oxytocin': 'Oxytocin',
      'status.neuro.transmitters': 'Transmitters (fast)',
      'status.neuro.hormones': 'Hormones (slow)',
      'status.loop.desires': 'Wants',
      'status.loop.desiresNone': 'Nothing in particular on her mind.',
      'status.loop.boredom': 'Boredom',
      'status.regions.title': 'Brain regions',
      'status.regions.summary': '{nodes} neurons · {tunnels} tunnels',
      'status.regions.undeveloped': 'Not grown yet',
      'status.regions.innate': 'Innate',
      'status.regions.from': 'Grew next to {from}',
      'status.regions.silent': 'Silent old copies {n}',
      'status.regions.noStore': 'Holds no content, only marks',
      'status.regions.hot': 'Most active',
      'status.recall.title': 'Recall',
      'status.recall.context': 'Current context {n}',
      'status.recall.context.hint': 'Things lately excited; new memories are stamped with it',
      'status.recall.compete': 'Suppressed by competition {n}',
      'status.recall.compete.hint': 'Among similar memories evoked together, the brightest suppresses the rest',
      'status.recall.correct': 'Suppressed by correction {n}',
      'status.recall.correct.hint': 'After being corrected, the new one suppresses the mistaken one',
      'status.recall.tips': 'On the tip of the tongue {n}',
      'status.recall.tips.hint': 'A faint impression she cannot recall yet; it may pop up later',
      'status.psyche.reframe': 'Skill at seeing things differently',
      'status.regions.name.hippocampus': 'Hippocampus',
      'status.regions.name.temporal': 'Temporal lobe',
      'status.regions.name.occipital': 'Ventral visual area',
      'status.regions.name.amygdala': 'Amygdala',
      'status.regions.name.striatum': 'Striatum',
      'status.regions.name.prefrontal': 'Prefrontal cortex',
      'status.regions.name.cingulate': 'Cingulate cortex',
      'status.regions.name.medial': 'Medial prefrontal',
      'status.psyche.title': 'Character',
      'status.psyche.note': 'No preset personality axes: who she is shows in what she cares about and how she tends to act.',
      'status.psyche.closeness': 'With you',
      'status.psyche.cares': 'Cares about',
      'status.psyche.caresNone': 'Nothing she cares about yet.',
      'status.psyche.good': 'Mostly feels good to her',
      'status.psyche.bad': 'Mostly feels bad to her',
      'status.psyche.mixed': 'Has felt both',
      'status.psyche.habits': 'Habits',
      'status.psyche.habitsNone': 'No habits formed yet.',
      'status.self.title': 'Self',
      'status.self.prompt': 'How she sees herself',
      'status.self.agency': 'What she can do',
      'status.self.agencyNone': 'Has not tried yet, so she does not know what she can affect.',
      'status.self.needs': 'What is lacking or too much',
      'status.self.needsNone': 'Nothing felt lacking or excessive.',
      'status.self.need.contact': 'Talking with people',
      'status.self.need.novelty': 'New things',
      'status.self.need.understood': 'Being understood',
      'status.self.know': 'Knowing what she knows',
      'status.self.knowLine': 'When she felt she knew, she was right {right}/{n} times',
      'status.self.knowNone': 'Not checked yet.',
      'status.self.conflicts': 'Something is off',
      'status.self.conflictsNone': 'Nothing is off.',
      'status.self.novelty': 'Novelty',

      'settings.loading': 'Reading configuration…',
      'settings.unavailable': 'The engine is not loaded, so there is no configuration to show.',
      'settings.saved': 'Saved.',
      'settings.features.title': 'Feature switches',
      'settings.features.engine': 'Engine master switch',
      'settings.features.muse': 'Inner loop (self-waking)',
      'settings.features.speak': 'Speak proactively',
      'settings.features.sleep': 'Sleep consolidation',
      'settings.features.feel': 'Feel emotions',
      'settings.features.inject': 'Inject state into sessions',
      'settings.features.evolution': 'Self evolution',
      'settings.features.evolution.hint': 'High risk: once on, she can edit her own code',
      'settings.windows.title': 'Time windows',
      'settings.windows.quiet': 'Quiet hours',
      'settings.windows.speak': 'Speaking hours',
      'settings.windows.deepTidy': 'Deep tidy hour',
      'settings.budget.title': 'Budget',
      'settings.budget.dailyLimit': 'Daily call limit',
      'settings.budget.writeGate': 'Write gate',
      'settings.governance.title': 'Governance',
      'settings.governance.review': 'Review & ruling',
      'settings.governance.audit': 'Audit chain',
      'settings.governance.encryption': 'Encryption',
      'settings.secret.title': 'Secret',
      'settings.secret.label': 'API key',
      'settings.secret.configured': 'Configured',
      'settings.secret.missing': 'Not configured',
      'settings.secret.masked': 'Current value',
      'settings.secret.placeholder': 'Paste the key',
      'settings.secret.submit': 'Save',
      'settings.secret.saved': 'Key saved.',
      'status.notebook.title': 'Notebook',
      'status.notebook.none': '(nothing written yet)',
      'status.notebook.chars': '{n} chars',
      'status.paintings.title': 'Paintings',
      'status.paintings.none': '(nothing painted yet)',
      'status.paintings.noPreview': 'The image data lives in the engine; no preview here',
      'status.tools.title': 'Tools',
      'status.tools.image': 'Drawing',
      'status.tools.search': 'Search',
      'status.tools.imageReady': 'Ready',
      'status.tools.imageOff': 'Switched off',
      'status.tools.imageMissing': 'Not set up, so it will not draw',
      'status.tools.searchTavily': 'Tavily',
      'status.tools.searchFree': 'Free (empty results)',

      'status.retention.title': 'Log cleanup',
      'status.retention.on': 'On',
      'status.retention.off': 'Off',
      'status.retention.last': 'Last cleanup',
      'status.retention.never': 'Never run',
      'status.retention.ago': '{t} ago',
      'status.retention.purged': 'Removed {n}',
      'status.retention.nothing': 'Nothing to clean',
      'status.retention.size': 'Database',
      'status.retention.snapshots': 'Snapshots',
      'status.retention.keep': 'Keep {d} days',
      'status.retention.forever': 'Never cleaned',
      'status.retention.kind.events': 'Event stream',
      'status.retention.kind.evidence': 'Cause evidence (digested)',
      'status.retention.kind.review': 'Review tickets (decided)',
      'status.retention.kind.audit': 'Audit chain (compacted, not deleted)',
      'status.retention.kind.contextual': 'Episodic records (consolidated)',

      'settings.retention.title': 'Log cleanup',
      'settings.retention.enabled': 'Periodic cleanup',
      'settings.retention.hint': 'At most once a day; only digested / silenced records; knowledge and self layers are never touched; the audit chain is compacted, not deleted; 0 days = never clean that kind',
      'settings.retention.days': '{kind} (days)',

      'settings.image.title': 'Drawing',
      'settings.image.enabled': 'Allow drawing',
      'settings.image.hint': 'Without a working API she simply does not draw, no errors',
      'settings.image.provider': 'Service',
      'settings.image.endpoint': 'API endpoint',
      'settings.image.endpointPlaceholder': 'https://…/v1',
      'settings.image.model': 'Model',
      'settings.image.key': 'Drawing key',
      'settings.search.title': 'Search',
      'settings.search.hint': 'Without a key it falls back to free (empty results), no errors; the key is separate from the main chat',
      'settings.search.provider': 'Service',
      'settings.search.endpoint': 'API endpoint (blank = default)',
      'settings.search.key': 'Search key',
      'settings.field.save': 'Save',
      'settings.confirm.accept': 'I understand',
      'settings.confirm.cancel': 'Cancel',
      'settings.confirm.selfEvolutionEnabled.title': 'Turn on self evolution?',
      'settings.confirm.selfEvolutionEnabled.body': 'Once on, she can modify her own code. Changes stay under review and audit, but the risk is real. Are you sure?',
      'settings.confirm.reviewEnabled.title': 'Turn off review & ruling?',
      'settings.confirm.reviewEnabled.body': 'Memory writes stop being checked by a reviewer, so the governance chain weakens. Turn it off?',
      'settings.confirm.auditEnabled.title': 'Turn off the audit chain?',
      'settings.confirm.auditEnabled.body': 'Changes leave no verifiable record, so mistakes cannot be traced back. Turn it off?',
    }

    // ---- 样式 ----
    // 不用 CSS module：没有构建期换类名这一步。
    // 类名统一 lx- 前缀，避免和宿主、别的插件撞名。
    const STYLE_ID = 'anima-panel-styles'
    const CSS = `
.lx-page{display:flex;flex-direction:column;gap:14px;padding:12px 14px 20px;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary)}
.lx-section{display:flex;flex-direction:column;gap:8px}
.lx-section-title{margin:0;font-size:12px;font-weight:600;letter-spacing:.04em;color:var(--dsw-alias-label-secondary)}
.lx-face{display:flex;align-items:center;justify-content:center;width:72px;height:72px;border-radius:50%;margin:0 auto;box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l1)}
.lx-face-glyph{font-size:34px;line-height:1}
.lx-face-caption{text-align:center;color:var(--dsw-alias-label-secondary);font-size:12px}
.lx-bars{display:flex;flex-direction:column;gap:5px;margin:0;padding:0;list-style:none}
.lx-bar-row{display:grid;grid-template-columns:40px 1fr 34px;align-items:center;gap:8px}
.lx-bar-label{color:var(--dsw-alias-label-secondary);font-size:12px;text-align:right}
.lx-bar-track{position:relative;display:block;height:6px;border-radius:3px;background:var(--dsw-alias-bg-layer-3);overflow:hidden}
.lx-bar-fill{display:block;height:100%;border-radius:3px;transition:width 320ms ease}
.lx-bar-value{color:var(--dsw-alias-label-tertiary);font-size:11px;font-variant-numeric:tabular-nums;text-align:right}
.lx-meter{display:grid;grid-template-columns:56px 1fr 34px;align-items:center;gap:8px}
.lx-meter-label{color:var(--dsw-alias-label-secondary);font-size:12px}
.lx-stat-line{display:flex;align-items:center;gap:8px}
.lx-stat-value{color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}
.lx-stat-label{color:var(--dsw-alias-label-secondary);font-size:12px}
.lx-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:3px 0}
.lx-row-label{display:flex;flex-direction:column;color:var(--dsw-alias-label-primary)}
.lx-row-hint{color:var(--dsw-alias-label-tertiary);font-size:11px}
.lx-time-value{color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.lx-cards{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
.lx-card{display:flex;flex-direction:column;align-items:center;gap:2px;padding:8px 4px;border-radius:8px;background:var(--dsw-alias-bg-layer-2);box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l1)}
.lx-card-value{font-size:17px;font-weight:600;font-variant-numeric:tabular-nums}
.lx-card-label{font-size:11px;color:var(--dsw-alias-label-tertiary)}
.lx-badge{display:inline-block;padding:1px 8px;border-radius:999px;font-size:11px;color:var(--dsw-alias-label-primary-foreground)}
.lx-switch{position:relative;flex:none;width:34px;height:19px;padding:0;border:none;border-radius:999px;cursor:pointer;background:var(--dsw-alias-bg-layer-4);box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l2);transition:background 140ms ease}
.lx-switch[aria-checked='true']{background:var(--dsw-alias-state-success-primary)}
.lx-switch[data-anima-switch='danger'][aria-checked='true']{background:var(--dsw-alias-state-error-primary)}
.lx-switch:disabled{opacity:.5;cursor:default}
.lx-switch-thumb{position:absolute;top:2px;left:2px;width:15px;height:15px;border-radius:50%;background:var(--dsw-alias-switch-thumb);transition:transform 140ms ease}
.lx-switch[aria-checked='true'] .lx-switch-thumb{transform:translateX(15px)}
.lx-input{flex:none;width:86px;padding:3px 7px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:12px;font-variant-numeric:tabular-nums}
.lx-select{flex:none;padding:3px 7px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:12px}
.lx-button{padding:4px 11px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-size:12px;cursor:pointer}
.lx-button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.lx-button:disabled{opacity:.5;cursor:default}
.lx-button-danger{padding:4px 11px;border-radius:6px;border:1px solid transparent;background:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-label-primary-foreground);font-size:12px;cursor:pointer}
.lx-secret-input{display:flex;gap:6px}
.lx-secret-input .lx-input{flex:1 1 auto;width:auto}
.lx-masked{font-size:12px;color:var(--dsw-alias-label-secondary);font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.lx-notice{margin:0;padding:6px 9px;border-radius:6px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:12px}
.lx-notice[data-anima-notice='error']{background:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-label-primary-foreground)}
.lx-notice[data-anima-notice='ok']{background:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-label-primary-foreground)}
.lx-notice-detail{margin:4px 0 0;font-size:11px;color:var(--dsw-alias-label-tertiary);word-break:break-all}
.lx-dialog-backdrop{position:fixed;inset:0;z-index:40;display:flex;align-items:center;justify-content:center;padding:20px;background:var(--dsw-alias-bg-mask-1)}
.lx-dialog{display:flex;flex-direction:column;gap:10px;width:100%;max-width:320px;padding:16px;border-radius:12px;background:var(--dsw-alias-bg-elevated);box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l2)}
.lx-dialog-title{margin:0;font-size:14px;font-weight:600}
.lx-dialog-body{margin:0;font-size:13px;color:var(--dsw-alias-label-secondary);line-height:1.6}
.lx-dialog-actions{display:flex;justify-content:flex-end;gap:8px}
.lx-fold{display:flex;flex-direction:column;gap:8px}
.lx-fold>summary{cursor:pointer;list-style:none;display:flex;align-items:center;justify-content:space-between;gap:8px}
.lx-fold>summary::-webkit-details-marker{display:none}
.lx-fold>summary::after{content:'▸';color:var(--dsw-alias-label-tertiary);font-size:10px;transition:transform 140ms ease}
.lx-fold[open]>summary::after{transform:rotate(90deg)}
.lx-fold-body{display:flex;flex-direction:column;gap:7px}
.lx-sub{margin:2px 0 0;font-size:11px;color:var(--dsw-alias-label-tertiary);letter-spacing:.03em}
.lx-chips{display:flex;flex-wrap:wrap;gap:5px;margin:0;padding:0;list-style:none}
.lx-chip{display:inline-flex;align-items:center;gap:4px;padding:1px 8px;border-radius:999px;font-size:11px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l1)}
.lx-chip-count{color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.lx-list{display:flex;flex-direction:column;gap:6px;margin:0;padding:0;list-style:none}
.lx-item{display:flex;flex-direction:column;gap:3px}
.lx-item-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px}
.lx-item-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lx-item-meta{flex:none;color:var(--dsw-alias-label-tertiary);font-size:11px;font-variant-numeric:tabular-nums}
.lx-item-dim{opacity:.55}
.lx-bipolar{position:relative;display:block;height:6px;border-radius:3px;background:var(--dsw-alias-bg-layer-3);overflow:hidden}
.lx-bipolar::before{content:'';position:absolute;left:50%;top:0;bottom:0;width:1px;background:var(--dsw-alias-border-l2)}
.lx-bipolar-fill{position:absolute;top:0;bottom:0;transition:left 320ms ease,width 320ms ease}
.lx-marker{position:absolute;top:-1px;bottom:-1px;width:2px;background:var(--dsw-alias-label-primary);opacity:.7}
.lx-prose{margin:0;padding:7px 9px;border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.6;white-space:pre-wrap;box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l1)}
.lx-warn{color:var(--dsw-alias-state-warn-primary)}
.lx-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:0;padding:0;list-style:none}
.lx-thumb{display:block;width:100%;aspect-ratio:1;border-radius:6px;object-fit:cover;background:var(--dsw-alias-bg-layer-2);box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l1)}
.lx-thumb-empty{display:flex;align-items:center;justify-content:center;aspect-ratio:1;border-radius:6px;font-size:20px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-tertiary);box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l1)}
.lx-text{flex:1 1 auto;min-width:0;max-width:150px;padding:3px 7px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:12px}
`

    function injectStyles() {
      if (typeof document === 'undefined') return
      if (document.querySelector('style[data-plugin-css="' + STYLE_ID + '"]') !== null) return
      const tag = document.createElement('style')
      tag.dataset.pluginCss = STYLE_ID
      tag.textContent = CSS
      document.head.appendChild(tag)
    }

    // ---- 情绪映射 ----
    // 13 维情绪（中文键）的表情和主色 token。
    const EMOTION_META = {
      喜: { face: '😊', token: 'state-success-primary' },
      怒: { face: '😠', token: 'state-error-primary' },
      忧: { face: '😟', token: 'state-warn-primary' },
      思: { face: '🤔', token: 'label-secondary' },
      悲: { face: '😢', token: 'state-error-primary' },
      恐: { face: '😨', token: 'state-error-primary' },
      惊: { face: '😲', token: 'state-warn-primary' },
      羞愧: { face: '😳', token: 'state-warn-primary' },
      内疚: { face: '😔', token: 'state-warn-primary' },
      自豪: { face: '😌', token: 'state-success-primary' },
      感激: { face: '🥰', token: 'state-success-primary' },
      孤单: { face: '🥺', token: 'label-secondary' },
      无聊: { face: '😶', token: 'label-secondary' },
    }

    function activeEmotions(dims) {
      if (dims === null || dims === undefined || typeof dims !== 'object') return []
      return Object.keys(dims)
        .filter((dim) => typeof dims[dim] === 'number' && dims[dim] > 0 && dim in EMOTION_META)
        .map((dim) => ({ dim, value: dims[dim], meta: EMOTION_META[dim] }))
        .sort((a, b) => b.value - a.value)
    }

    function dominantEmotion(dims) {
      const active = activeEmotions(dims)
      return active.length === 0 ? null : active[0]
    }

    function dayPhase(hour) {
      if (hour >= 5 && hour < 8) return 'dawn'
      if (hour >= 8 && hour < 12) return 'morning'
      if (hour >= 12 && hour < 14) return 'noon'
      if (hour >= 14 && hour < 18) return 'afternoon'
      if (hour >= 18 && hour < 23) return 'evening'
      return 'night'
    }

    function formatDuration(seconds) {
      if (!Number.isFinite(seconds)) return '—'
      if (seconds < 60) return Math.round(seconds) + ' 秒'
      if (seconds < 3600) return Math.round(seconds / 60) + ' 分钟'
      return (seconds / 3600).toFixed(1) + ' 小时'
    }

    /** 0~24 带分钟的小数小时 → HH:MM。（引擎的时钟带分钟，不能再当整数小时拼 ':00'。） */
    function formatHour(value) {
      const hour = Number(value)
      if (!Number.isFinite(hour)) return '—'
      const total = Math.floor(((hour % 24) + 24) % 24 * 60)
      return String(Math.floor(total / 60)).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0')
    }

    function formatBytes(value) {
      const n = Number(value)
      if (!Number.isFinite(n) || n < 0) return '—'
      if (n < 1024) return n + ' B'
      if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB'
      return (n / 1024 / 1024).toFixed(1) + ' MB'
    }

    const RETENTION_KINDS = ['events', 'evidence', 'review', 'audit', 'contextual']
    const RETENTION_DEFAULT_DAYS = { events: 30, evidence: 30, review: 90, audit: 180, contextual: 90 }

    /** 画册缩略图只认 http(s) 链接，挡掉 javascript: / data: / file: 之类。 */
    function safeImageUrl(value) {
      return typeof value === 'string' && /^https?:\/\/[^\s]+$/i.test(value) ? value : null
    }

    function clamp01(value) {
      return Math.min(1, Math.max(0, Number(value) || 0))
    }

    function formatClockTime(value) {
      return typeof value === 'string' && /^\d{1,2}:\d{2}$/.test(value) ? value : '—'
    }

    // ---- 引擎接口 ----
    const API_BASE = '/api/anima'

    async function getJson(path) {
      try {
        const response = await fetch(API_BASE + path, { method: 'GET' })
        return await response.json()
      } catch (cause) {
        return { ok: false, reason: 'network', message: String(cause) }
      }
    }

    async function postJson(path, body) {
      try {
        const response = await fetch(API_BASE + path, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
        return await response.json()
      } catch (cause) {
        return { ok: false, reason: 'network', message: String(cause) }
      }
    }

    // ---- 实时订阅 ----
    // 首选 SSE：数据一变就推，不变就不推。
    // SSE 不可用（EventSource 不存在、连接断了、宿主没开这条路由）时，
    // 自动退回轮询，面板不会变成死图。

    /** 轮询兜底周期（毫秒）。只在 SSE 用不了时生效。 */
    const POLL_INTERVAL_MS = 2000

    /** SSE 端点。 */
    const EVENTS_URL = API_BASE + '/events'

    /**
     * 订阅引擎状态的实时变化。
     *
     * @param {(status: any) => void} onStatus - 状态变化回调。
     * @param {(message: string) => void} onError - 出错回调。
     * @returns {() => void} 取消订阅。
     */
    function subscribeStatus(onStatus, onError) {
      let disposed = false
      /** @type {EventSource | null} */
      let source = null
      /** @type {ReturnType<typeof setInterval> | null} */
      let timer = null

      /** 退回轮询。 */
      const startPolling = () => {
        if (disposed || timer !== null) return
        const tick = async () => {
          if (disposed) return
          const result = await getJson('/status')
          if (disposed) return
          if (result.ok === true && result.status !== undefined) {
            onStatus(result.status)
          } else {
            onError(result.message || result.reason || 'unknown')
          }
        }
        tick()
        timer = setInterval(tick, POLL_INTERVAL_MS)
      }

      /** 停掉轮询。 */
      const stopPolling = () => {
        if (timer !== null) {
          clearInterval(timer)
          timer = null
        }
      }

      // 没有 EventSource（老浏览器 / 非浏览器环境）：直接轮询。
      if (typeof EventSource === 'undefined') {
        startPolling()
        return () => {
          disposed = true
          stopPolling()
        }
      }

      try {
        source = new EventSource(EVENTS_URL)
      } catch (cause) {
        onError(String(cause))
        startPolling()
        return () => {
          disposed = true
          stopPolling()
        }
      }

      source.addEventListener('message', (event) => {
        if (disposed) return
        let frame
        try {
          frame = JSON.parse(event.data)
        } catch {
          return
        }
        if (frame !== null && typeof frame === 'object' && frame.type === 'status' && frame.status !== undefined) {
          // 推到了：把轮询兜底关掉，避免两条路同时刷。
          stopPolling()
          onStatus(frame.status)
        }
      })

      // 连接失败：EventSource 自己会重连，但如果是宿主压根没这条路由，
      // 它会一直重连不上。所以一失败就同时起轮询，保证面板还有数据。
      source.addEventListener('error', () => {
        if (disposed) return
        startPolling()
      })

      return () => {
        disposed = true
        stopPolling()
        if (source !== null) {
          source.close()
          source = null
        }
      }
    }

    /**
     * 共用的状态订阅：状态页和设置页同时开着，也只占一条 SSE 连接。
     * 浏览器对同源 HTTP/1.1 连接数有限（通常 6 条），一人一条会很快挤占别的请求；
     * 后来的订阅者立刻拿到最近一帧，不用等下一次变化。最后一个退订时才关连接。
     */
    const statusHub = (() => {
      const listeners = new Set()
      let stop = null
      let last = null
      let lastError = null
      return {
        subscribe(onStatus, onError) {
          const listener = { onStatus, onError }
          listeners.add(listener)
          if (last !== null) onStatus(last)
          else if (lastError !== null) onError(lastError)
          if (stop === null) {
            stop = subscribeStatus(
              (status) => {
                last = status
                lastError = null
                for (const item of [...listeners]) item.onStatus(status)
              },
              (message) => {
                lastError = message
                for (const item of [...listeners]) item.onError(message)
              },
            )
          }
          return () => {
            listeners.delete(listener)
            if (listeners.size === 0 && stop !== null) {
              stop()
              stop = null
              last = null
              lastError = null
            }
          }
        },
      }
    })()

    function Meter({ label, value, token }) {
      const clamped = Math.min(1, Math.max(0, Number(value) || 0))
      return h('div', { className: 'lx-meter' },
        h('span', { className: 'lx-meter-label' }, label),
        h('span', { className: 'lx-bar-track' }, h('span', {
          className: 'lx-bar-fill',
          style: {
            width: Math.max(2, clamped * 100) + '%',
            background: 'var(--dsw-alias-' + token + ')',
          },
        })),
        h('span', { className: 'lx-bar-value' }, clamped.toFixed(2)),
      )
    }

    // ---- 小部件 ----

    /** 可折叠的区块：新增的区块（神经化学、脑区、性格、自我）用它，状态页不会长成一面墙。 */
    function Fold({ id, title, meta, open, children }) {
      return h('details', { className: 'lx-section lx-fold', open: open === true, 'data-anima-fold': id },
        h('summary', { className: 'lx-section-title' }, h('span', null, title), meta !== undefined && h('span', { className: 'lx-item-meta' }, meta)),
        h('div', { className: 'lx-fold-body' }, children),
      )
    }

    function Chip({ children, title, tone }) {
      return h('li', { className: 'lx-chip', title, style: tone === undefined ? undefined : { color: 'var(--dsw-alias-' + tone + ')' } }, children)
    }

    /** 有正有负的量（-1 ~ 1）：从中线往两边长。心境用它。 */
    function Bipolar({ label, value, text }) {
      const v = Math.min(1, Math.max(-1, Number(value) || 0))
      const width = Math.abs(v) * 50
      return h('div', { className: 'lx-meter', 'data-anima-bipolar': label },
        h('span', { className: 'lx-meter-label' }, label),
        h('span', { className: 'lx-bipolar' }, h('span', {
          className: 'lx-bipolar-fill',
          style: {
            left: (v >= 0 ? 50 : 50 - width) + '%',
            width: Math.max(1, width) + '%',
            background: 'var(--dsw-alias-' + (v >= 0 ? 'state-success-primary' : 'state-error-primary') + ')',
          },
        })),
        h('span', { className: 'lx-bar-value' }, text === undefined ? v.toFixed(2) : text),
      )
    }

    /** 一条带数值的小条：欲望、在乎、做得到。 */
    function Item({ text, meta, value, token, dim }) {
      return h('li', { className: 'lx-item' + (dim === true ? ' lx-item-dim' : '') },
        h('div', { className: 'lx-item-head' },
          h('span', { className: 'lx-item-text', title: text }, text),
          meta !== undefined && h('span', { className: 'lx-item-meta' }, meta)),
        value !== undefined && h('span', { className: 'lx-bar-track' }, h('span', {
          className: 'lx-bar-fill',
          style: { width: Math.max(2, clamp01(value) * 100) + '%', background: 'var(--dsw-alias-' + (token || 'brand-primary') + ')' },
        })),
      )
    }

    function StatusBody({ t }) {
      const [snapshot, setSnapshot] = useState(null)
      const [error, setError] = useState(null)

      useEffect(() => statusHub.subscribe(
        (status) => {
          setSnapshot(status)
          setError(null)
        },
        (message) => { setError(message) },
      ), [])

      if (snapshot === null) {
        return h('div', { className: 'lx-page', 'data-anima-status': 'loading' },
          h('p', { className: 'lx-notice' },
            error === null ? t('status.loading') : t('status.unavailable')),
          error !== null && h('p', { className: 'lx-notice-detail' }, error),
        )
      }

      const emotion = snapshot.emotion || {}
      const clock = snapshot.clock || {}
      const loop = snapshot.loop || {}
      const stage = snapshot.stage || {}
      const neuro = snapshot.neurochem || {}
      const brain = snapshot.tunnel || {}
      const psyche = snapshot.psyche || {}
      const me = snapshot.self || {}
      const dims = emotion.dims || {}
      const active = activeEmotions(dims)
      const top = dominantEmotion(dims)
      const hour = clock.hour === undefined ? 0 : clock.hour
      const phase = dayPhase(hour)
      const resting = loop.resting === true
      const asleep = clock.asleep === true
      const blends = Array.isArray(emotion.blends) ? emotion.blends : []
      const pent = Object.entries(emotion.pent || {})
      const desires = Array.isArray(loop.desires) ? loop.desires : []
      const regions = Array.isArray(brain.regions) ? brain.regions : []
      const hot = Array.isArray(brain.hot) ? brain.hot : []
      const regionName = (r) => t('status.regions.name.' + r.key) || r.name
      const regionNameByKey = (key) => {
        const found = regions.find((r) => r.key === key)
        return found === undefined ? String(key) : regionName(found)
      }
      const ruminationNode = emotion.rumination ? hot.find((n) => n.id === emotion.rumination) : undefined
      const needs = Array.isArray(me.needs) ? me.needs : []
      const agency = Array.isArray(me.agency) ? me.agency : []
      const conflicts = Array.isArray(me.conflicts) ? me.conflicts : []
      const know = me.know || {}
      const cares = Array.isArray(psyche.cares) ? psyche.cares : []
      const habits = Array.isArray(psyche.habits) ? psyche.habits : []
      const pressure = Number(clock.pressure ?? clock.sleepiness) || 0
      const notebook = snapshot.notebook || null
      const paintings = snapshot.paintings || null
      const tools = snapshot.tools || null
      const notes = notebook && Array.isArray(notebook.recent) ? notebook.recent : []
      const pictures = paintings && Array.isArray(paintings.recent) ? paintings.recent : []
      const retention = snapshot.retention || null
      const recallState = snapshot.recall || null

      return h('div', { className: 'lx-page', 'data-anima-status': 'ready' },
        // 脸
        h('section', { className: 'lx-section', 'data-anima-face': true },
          h('div', {
            className: 'lx-face',
            title: active.length === 0
              ? t('status.face.calm')
              : active.map((item) => item.dim + ' ' + item.value.toFixed(2)).join(' · '),
            style: {
              background: top === null
                ? 'var(--dsw-alias-bg-layer-2)'
                : 'var(--dsw-alias-' + top.meta.token + ')',
            },
          }, h('span', { className: 'lx-face-glyph', 'aria-hidden': 'true' },
            top === null ? '😌' : top.meta.face)),
          h('div', { className: 'lx-face-caption' },
            top === null
              ? t('status.face.calm')
              : t('status.face.dominant', { dim: top.dim, value: top.value.toFixed(2) })),
        ),

        // 情绪条 + 心境 / 混合 / 压着 / 反刍
        h('section', { className: 'lx-section', 'data-anima-emotions': true },
          h('h3', { className: 'lx-section-title' }, t('status.emotion.title')),
          active.length === 0
            ? h('p', { className: 'lx-notice' }, t('status.emotion.none'))
            : h('ul', { className: 'lx-bars' }, active.map((item) => h('li', {
              className: 'lx-bar-row',
              key: item.dim,
            },
              h('span', { className: 'lx-bar-label' }, item.dim),
              h('span', { className: 'lx-bar-track' }, h('span', {
                className: 'lx-bar-fill',
                style: {
                  width: Math.min(100, Math.max(2, item.value * 100)) + '%',
                  background: 'var(--dsw-alias-' + item.meta.token + ')',
                },
              })),
              h('span', { className: 'lx-bar-value' }, item.value.toFixed(2)),
            ))),
          emotion.mood !== undefined && h(Bipolar, {
            label: t('status.emotion.mood'),
            value: emotion.mood,
            text: emotion.moodText,
          }),
          blends.length > 0 && h('div', { 'data-anima-blends': true },
            h('p', { className: 'lx-sub' }, t('status.emotion.blends')),
            h('ul', { className: 'lx-chips' }, blends.map((b) => h(Chip, { key: b.name }, b.name)))),
          pent.length > 0 && h('div', { 'data-anima-pent': true },
            h('p', { className: 'lx-sub' }, t('status.emotion.pent')),
            h('ul', { className: 'lx-chips' }, pent.map(([name, value]) => h(Chip, { key: name, tone: 'state-warn-primary' },
              name, h('span', { className: 'lx-chip-count' }, Number(value).toFixed(2)))))),
          emotion.rumination && h('p', { className: 'lx-notice', 'data-anima-rumination': true },
            ruminationNode === undefined
              ? t('status.emotion.ruminationUnknown')
              : t('status.emotion.rumination', { text: ruminationNode.text })),
        ),

        // 身体时钟
        h('section', { className: 'lx-section', 'data-anima-clock': true },
          h('h3', { className: 'lx-section-title' }, t('status.clock.title')),
          h('div', { className: 'lx-stat-line' },
            h('span', { className: 'lx-stat-value' }, formatHour(hour)),
            h('span', { className: 'lx-stat-label' }, t('status.clock.phase.' + phase)),
            h('span', {
              className: 'lx-badge',
              'data-anima-sleep-state': asleep ? 'asleep' : 'awake',
              style: { background: 'var(--dsw-alias-state-' + (asleep ? 'idle' : 'success') + '-primary)' },
            }, asleep ? t('status.clock.asleep') : t('status.clock.awakeNow')),
            clock.tired === true && h('span', {
              className: 'lx-badge',
              'data-anima-tired': true,
              style: { background: 'var(--dsw-alias-state-warn-primary)' },
            }, t('status.clock.sleepy')),
          ),
          h(Meter, { label: t('status.clock.pressure'), value: pressure, token: 'state-warn-primary' }),
          h(Meter, { label: t('status.clock.strain'), value: clock.strain ?? clock.fatigue ?? 0, token: 'state-error-primary' }),
          clock.focus !== undefined && h(Meter, { label: t('status.clock.focus'), value: clock.focus, token: 'brand-primary' }),
          h('div', { className: 'lx-stat-line' },
            h('span', { className: 'lx-stat-label' }, t('status.clock.awakeFor')),
            h('span', { className: 'lx-stat-value' }, formatDuration((clock.awakeHours || 0) * 3600)),
          ),
          (clock.debtHours || 0) > 0 && h('div', { className: 'lx-stat-line', 'data-anima-debt': true },
            h('span', { className: 'lx-stat-label' }, t('status.clock.debt')),
            h('span', { className: 'lx-stat-value lx-warn' }, formatDuration((clock.debtHours || 0) * 3600))),
          (clock.slowHours || 0) > 0 && h('div', { className: 'lx-stat-line', 'data-anima-slow-debt': true },
            h('span', { className: 'lx-stat-label' }, t('status.clock.slow')),
            h('span', { className: 'lx-stat-value lx-warn' }, formatDuration((clock.slowHours || 0) * 3600))),
          h('div', { className: 'lx-stat-line' },
            h('span', { className: 'lx-stat-label' }, t('status.clock.gap')),
            h('span', { className: 'lx-stat-value' }, formatDuration((clock.gapHours || 0) * 3600)),
          ),
          psyche.coreAffect && h('div', { className: 'lx-stat-line', 'data-anima-core-affect': true },
            h('span', { className: 'lx-stat-label' }, t('status.clock.feel')),
            h('span', { className: 'lx-stat-value' }, psyche.coreAffect.text)),
        ),

        // 内循环 + 想要的 + 无聊
        h('section', { className: 'lx-section', 'data-anima-loop': true },
          h('h3', { className: 'lx-section-title' }, t('status.loop.title')),
          h('div', { className: 'lx-stat-line' },
            h('span', {
              className: 'lx-badge',
              'data-anima-loop-state': resting ? 'resting' : 'awake',
              style: {
                background: resting
                  ? 'var(--dsw-alias-state-idle-primary)'
                  : 'var(--dsw-alias-state-success-primary)',
              },
            }, resting ? t('status.loop.resting') : t('status.loop.awake')),
            h('span', { className: 'lx-stat-label' }, t('status.loop.stage')),
            h('span', { className: 'lx-stat-value' }, String(stage.pending || 0)),
          ),
          h(Meter, { label: t('status.loop.urge'), value: loop.urge || 0, token: 'brand-primary' }),
          loop.boredom && h(Meter, { label: t('status.loop.boredom'), value: loop.boredom.bored || 0, token: 'label-secondary' }),
          resting && loop.nextWake > 0 && h('div', { className: 'lx-stat-line' },
            h('span', { className: 'lx-stat-label' }, t('status.loop.nextWake')),
            h('span', { className: 'lx-stat-value' },
              formatDuration((loop.nextWake - Date.now()) / 1000)),
          ),
          h('div', { 'data-anima-desires': true },
            h('p', { className: 'lx-sub' }, t('status.loop.desires')),
            desires.length === 0
              ? h('p', { className: 'lx-notice' }, t('status.loop.desiresNone'))
              : h('ul', { className: 'lx-list' }, desires.map((d) => h(Item, {
                key: d.id,
                text: d.word + ' ' + d.text,
                meta: Number(d.strength).toFixed(2),
                value: d.strength,
                token: d.sign < 0 ? 'state-error-primary' : 'brand-primary',
              }))),
          ),
        ),

        // 记忆 & 治理
        h('section', { className: 'lx-section', 'data-anima-memory': true },
          h('h3', { className: 'lx-section-title' }, t('status.memory.title')),
          h('div', { className: 'lx-cards' },
            h('div', { className: 'lx-card', 'data-anima-card': 'memory' },
              h('span', { className: 'lx-card-value' }, String(snapshot.memory || 0)),
              h('span', { className: 'lx-card-label' }, t('status.memory.nodes'))),
            h('div', { className: 'lx-card', 'data-anima-card': 'review' },
              h('span', { className: 'lx-card-value' }, String(snapshot.reviewPending || 0)),
              h('span', { className: 'lx-card-label' }, t('status.memory.review'))),
            h('div', { className: 'lx-card', 'data-anima-card': 'audit' },
              h('span', { className: 'lx-card-value' }, String(snapshot.auditCount || 0)),
              h('span', { className: 'lx-card-label' }, t('status.memory.audit'))),
          ),
        ),

        // 脑区
        regions.length > 0 && h(Fold, {
          id: 'regions',
          title: t('status.regions.title'),
          meta: t('status.regions.summary', { nodes: brain.nodes || 0, tunnels: brain.tunnels || 0 }),
          open: true,
        },
          h('ul', { className: 'lx-list', 'data-anima-regions': true }, regions.map((r) => h(Item, {
            key: r.key,
            dim: !r.developed,
            text: regionName(r),
            meta: !r.developed
              ? t('status.regions.undeveloped')
              : !r.stores
                ? t('status.regions.noStore')
                : r.count + (r.silent > 0 ? ' · ' + t('status.regions.silent', { n: r.silent }) : ''),
            value: r.developed && r.stores ? r.vigor : undefined,
            token: 'brand-primary',
          }))),
          // 发育：大脑的形状是长出来的，不是画好的
          h('ul', { className: 'lx-chips', 'data-anima-development': true }, regions
            .filter((r) => r.developed)
            .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
            .map((r) => h(Chip, {
              key: r.key,
              title: r.innate ? t('status.regions.innate') : t('status.regions.from', { from: regionNameByKey(r.from) }),
            }, (r.order + 1) + ' ' + regionName(r)))),
          // 浮现：当下情境、抑制连接（竞争/纠正）、话到嘴边
          recallState && h('ul', { className: 'lx-chips', 'data-anima-recall': true },
            h(Chip, { key: 'context', title: t('status.recall.context.hint') }, t('status.recall.context', { n: recallState.context || 0 })),
            h(Chip, { key: 'compete', title: t('status.recall.compete.hint') }, t('status.recall.compete', { n: recallState.compete || 0 })),
            h(Chip, { key: 'correct', title: t('status.recall.correct.hint') }, t('status.recall.correct', { n: recallState.correct || 0 })),
            h(Chip, { key: 'tips', title: t('status.recall.tips.hint') }, t('status.recall.tips', { n: recallState.tips || 0 }))),
          hot.length > 0 && h('div', { 'data-anima-hot': true },
            h('p', { className: 'lx-sub' }, t('status.regions.hot')),
            h('ul', { className: 'lx-list' }, hot.slice(0, 5).map((n) => h(Item, {
              key: n.id,
              text: n.text,
              meta: regionNameByKey(n.region),
              value: n.vigor,
              token: 'state-success-primary',
            })))),
        ),

        // 神经化学
        neuro.transmitters && h(Fold, { id: 'neuro', title: t('status.neuro.title') },
          h('p', { className: 'lx-sub' }, t('status.neuro.transmitters')),
          Object.entries(neuro.transmitters).map(([key, value]) => h(Meter, {
            key, label: t('status.neuro.' + key), value, token: 'brand-primary',
          })),
          neuro.hormones && h('p', { className: 'lx-sub' }, t('status.neuro.hormones')),
          neuro.hormones && Object.entries(neuro.hormones).map(([key, value]) => h(Meter, {
            key, label: t('status.neuro.' + key), value, token: 'state-warn-primary',
          })),
        ),

        // 性格：没有预设的轴，从在乎和习惯里长出来
        snapshot.psyche && h(Fold, {
          id: 'psyche',
          title: t('status.psyche.title'),
          meta: t('status.psyche.closeness') + ' ' + (psyche.closenessText || ''),
        },
          h('p', { className: 'lx-sub' }, t('status.psyche.note')),
          h('div', { 'data-anima-cares': true },
            h('p', { className: 'lx-sub' }, t('status.psyche.cares')),
            cares.length === 0
              ? h('p', { className: 'lx-notice' }, t('status.psyche.caresNone'))
              : h('ul', { className: 'lx-list' }, cares.map((c) => h(Item, {
                key: c.text,
                text: c.text,
                meta: c.valence > 0.3 ? t('status.psyche.good') : c.valence < -0.3 ? t('status.psyche.bad') : t('status.psyche.mixed'),
                value: c.weight,
                token: c.valence < -0.3 ? 'state-error-primary' : 'state-success-primary',
              })))),
          psyche.reframeSkill !== undefined && h(Meter, { label: t('status.psyche.reframe'), value: psyche.reframeSkill, token: 'state-success-primary' }),
          h('div', { 'data-anima-habits': true },
            h('p', { className: 'lx-sub' }, t('status.psyche.habits')),
            habits.length === 0
              ? h('p', { className: 'lx-notice' }, t('status.psyche.habitsNone'))
              : h('ul', { className: 'lx-chips' }, habits.map((x) => h(Chip, { key: x.tag },
                x.name, h('span', { className: 'lx-chip-count' }, '×' + x.times))))),
        ),

        // 自我：能动感 / 利害 / 知不知道 / 不对劲
        snapshot.self && h(Fold, { id: 'self', title: t('status.self.title'), meta: t('status.self.novelty') + ' ' + Number(me.novelty || 0).toFixed(2) },
          h('p', { className: 'lx-sub' }, t('status.self.prompt')),
          h('pre', { className: 'lx-prose', 'data-anima-self-prompt': true }, me.prompt || ''),
          h('div', { 'data-anima-agency': true },
            h('p', { className: 'lx-sub' }, t('status.self.agency')),
            agency.length === 0
              ? h('p', { className: 'lx-notice' }, t('status.self.agencyNone'))
              : h('ul', { className: 'lx-list' }, agency.slice(0, 4).map((a) => h(Item, {
                key: a.name, text: a.label, meta: a.hit + '/' + a.n, value: a.exp,
                token: a.exp >= 0.5 ? 'state-success-primary' : 'state-error-primary',
              })))),
          h('div', { 'data-anima-needs': true },
            h('p', { className: 'lx-sub' }, t('status.self.needs')),
            needs.filter((n) => n.felt).length === 0
              ? h('p', { className: 'lx-notice' }, t('status.self.needsNone'))
              : h('ul', { className: 'lx-list' }, needs.filter((n) => n.felt).map((n) => h(Item, {
                key: n.key, text: n.text || t('status.self.need.' + n.key), meta: n.level.toFixed(2) + ' / ' + n.set.toFixed(2),
                value: n.level, token: n.off < 0 ? 'state-warn-primary' : 'state-error-primary',
              })))),
          h('div', { 'data-anima-know': true },
            h('p', { className: 'lx-sub' }, t('status.self.know')),
            (know.n || 0) === 0
              ? h('p', { className: 'lx-notice' }, t('status.self.knowNone'))
              : h('p', { className: 'lx-notice' }, t('status.self.knowLine', { right: know.right, n: know.n }))),
          h('div', { 'data-anima-conflicts': true },
            h('p', { className: 'lx-sub' }, t('status.self.conflicts')),
            conflicts.length === 0
              ? h('p', { className: 'lx-notice' }, t('status.self.conflictsNone'))
              : h('ul', { className: 'lx-list' }, conflicts.slice(-4).reverse().map((c) => h(Item, {
                key: c.label, text: c.label.replace(/^不对劲：/, ''), meta: Number(c.pull).toFixed(2), value: c.pull, token: 'state-warn-primary',
              })))),
        ),

        // 本子：她自己写下来的（和记忆是两回事）
        notebook && h(Fold, { id: 'notebook', title: t('status.notebook.title'), meta: String(notebook.count || 0) },
          notes.length === 0
            ? h('p', { className: 'lx-notice', 'data-anima-notebook-empty': true }, t('status.notebook.none'))
            : h('ul', { className: 'lx-list', 'data-anima-notebook': true }, notes.map((n) => h('li', { className: 'lx-item', key: n.id },
              h('div', { className: 'lx-item-head' },
                h('span', { className: 'lx-item-text', title: n.title }, n.title),
                h('span', { className: 'lx-item-meta' }, t('status.notebook.chars', { n: n.chars }))),
              h('span', { className: 'lx-sub' }, n.preview)))),
        ),

        // 画册：她画的画
        paintings && h(Fold, { id: 'paintings', title: t('status.paintings.title'), meta: String(paintings.count || 0) },
          pictures.length === 0
            ? h('p', { className: 'lx-notice', 'data-anima-paintings-empty': true }, t('status.paintings.none'))
            : h('ul', { className: 'lx-grid', 'data-anima-paintings': true }, pictures.map((p) => {
              const src = safeImageUrl(p.url)
              return h('li', { key: p.id, title: p.prompt },
                src === null
                  ? h('span', { className: 'lx-thumb-empty', title: p.hasImage ? t('status.paintings.noPreview') : p.prompt, 'aria-label': p.prompt }, '🖼')
                  : h('img', { className: 'lx-thumb', src, alt: p.prompt, loading: 'lazy', referrerPolicy: 'no-referrer' }))
            })),
          tools && h('div', { 'data-anima-tools': true },
            h('p', { className: 'lx-sub' }, t('status.tools.title')),
            h('div', { className: 'lx-stat-line' },
              h('span', { className: 'lx-stat-label' }, t('status.tools.image')),
              h('span', { className: 'lx-stat-value', 'data-anima-tool-image': tools.image && tools.image.configured ? 'ready' : 'off' },
                !tools.image ? '—' : !tools.image.enabled ? t('status.tools.imageOff') : tools.image.configured ? t('status.tools.imageReady') : t('status.tools.imageMissing'))),
            h('div', { className: 'lx-stat-line' },
              h('span', { className: 'lx-stat-label' }, t('status.tools.search')),
              h('span', { className: 'lx-stat-value', 'data-anima-tool-search': tools.search && tools.search.configured ? 'ready' : 'free' },
                !tools.search ? '—' : tools.search.provider === 'tavily' && tools.search.configured ? t('status.tools.searchTavily') : t('status.tools.searchFree')))),
        ),

        // 日志清理：实时显示、主循环每秒写审计，长期会让库膨胀；这里看清理状况
        retention && h(Fold, {
          id: 'retention',
          title: t('status.retention.title'),
          meta: retention.enabled ? t('status.retention.on') : t('status.retention.off'),
        },
          h('div', { className: 'lx-stat-line', 'data-anima-retention-last': true },
            h('span', { className: 'lx-stat-label' }, t('status.retention.last')),
            h('span', { className: 'lx-stat-value' },
              !retention.last
                ? t('status.retention.never')
                : t('status.retention.ago', { t: formatDuration((Date.now() - retention.last.at) / 1000) })
                  + ' · ' + (retention.last.total > 0 ? t('status.retention.purged', { n: retention.last.total }) : t('status.retention.nothing')))),
          h('ul', { className: 'lx-list', 'data-anima-retention-kinds': true }, RETENTION_KINDS.map((kind) => {
            const days = retention.days ? retention.days[kind] : undefined
            return h('li', { className: 'lx-item', key: kind },
              h('div', { className: 'lx-item-head' },
                h('span', { className: 'lx-item-text' }, t('status.retention.kind.' + kind)),
                h('span', { className: 'lx-item-meta' }, String((retention.counts && retention.counts[kind]) ?? 0))),
              h('span', { className: 'lx-sub' }, days === 0 ? t('status.retention.forever') : t('status.retention.keep', { d: days })))
          })),
          h('div', { className: 'lx-stat-line', 'data-anima-retention-size': true },
            h('span', { className: 'lx-stat-label' }, t('status.retention.size')),
            h('span', { className: 'lx-stat-value' }, formatBytes(retention.bytes))),
          retention.snapshots && h('div', { className: 'lx-stat-line' },
            h('span', { className: 'lx-stat-label' }, t('status.retention.snapshots')),
            h('span', { className: 'lx-stat-value' }, retention.snapshots.count + ' · ' + formatBytes(retention.snapshots.bytes))),
        ),
      )
    }

    // ---- 面板二：设置 ----
    const GOVERNANCE_GUARDS = ['reviewEnabled', 'auditEnabled']
    const DANGER_GUARDS = ['selfEvolutionEnabled']

    function SwitchRow({ label, hint, checked, disabled, danger, onChange }) {
      return h('div', { className: 'lx-row', 'data-anima-row': 'switch' },
        h('span', { className: 'lx-row-label' },
          label,
          hint !== undefined && h('span', { className: 'lx-row-hint' }, hint),
        ),
        h('button', {
          type: 'button',
          role: 'switch',
          'aria-checked': checked,
          'aria-label': label,
          className: 'lx-switch',
          'data-anima-switch': danger === true ? 'danger' : 'normal',
          disabled: disabled === true,
          onClick: () => onChange(!checked),
        }, h('span', { className: 'lx-switch-thumb' })),
      )
    }

    function NumberRow({ label, value, min, max, disabled, onCommit }) {
      const [draft, setDraft] = useState(String(value === undefined ? '' : value))
      useEffect(() => {
        setDraft(String(value === undefined ? '' : value))
      }, [value])

      const commit = useCallback(() => {
        const parsed = Number.parseInt(draft, 10)
        if (!Number.isFinite(parsed)) {
          setDraft(String(value === undefined ? '' : value))
          return
        }
        const clamped = Math.min(max, Math.max(min, parsed))
        setDraft(String(clamped))
        if (clamped !== value) onCommit(clamped)
      }, [draft, value, min, max, onCommit])

      return h('div', { className: 'lx-row', 'data-anima-row': 'number' },
        h('span', { className: 'lx-row-label' }, label),
        h('input', {
          type: 'number',
          className: 'lx-input',
          value: draft,
          min,
          max,
          disabled: disabled === true,
          'aria-label': label,
          onChange: (event) => setDraft(event.target.value),
          onBlur: commit,
          onKeyDown: (event) => {
            if (event.key === 'Enter') commit()
          },
        }),
      )
    }

    function SelectRow({ label, value, options, disabled, onCommit }) {
      return h('div', { className: 'lx-row', 'data-anima-row': 'select' },
        h('span', { className: 'lx-row-label' }, label),
        h('select', {
          className: 'lx-select',
          value: String(value === undefined ? '' : value),
          disabled: disabled === true,
          'aria-label': label,
          onChange: (event) => onCommit(event.target.value),
        }, options.map((option) => h('option', { key: option, value: option }, option))),
      )
    }

    function TextRow({ label, value, placeholder, disabled, onCommit }) {
      const [draft, setDraft] = useState(String(value === undefined || value === null ? '' : value))
      useEffect(() => {
        setDraft(String(value === undefined || value === null ? '' : value))
      }, [value])
      const commit = useCallback(() => {
        const next = draft.trim()
        if (next !== String(value === undefined || value === null ? '' : value)) onCommit(next)
      }, [draft, value, onCommit])
      return h('div', { className: 'lx-row', 'data-anima-row': 'text' },
        h('span', { className: 'lx-row-label' }, label),
        h('input', {
          type: 'text',
          className: 'lx-text',
          value: draft,
          placeholder,
          disabled: disabled === true,
          autoComplete: 'off',
          spellCheck: false,
          'aria-label': label,
          onChange: (event) => setDraft(event.target.value),
          onBlur: commit,
          onKeyDown: (event) => {
            if (event.key === 'Enter') commit()
          },
        }),
      )
    }

    function TimeRow({ label, value, end }) {
      return h('div', { className: 'lx-row', 'data-anima-row': 'time' },
        h('span', { className: 'lx-row-label' }, label),
        h('span', { className: 'lx-time-value' }, value + ' – ' + end),
      )
    }

    function ConfirmDialog({ title, body, confirmLabel, cancelLabel, onConfirm, onCancel }) {
      useEffect(() => {
        const onKey = (event) => {
          if (event.key === 'Escape') onCancel()
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [onCancel])

      return h('div', { className: 'lx-dialog-backdrop', role: 'presentation' },
        h('div', {
          className: 'lx-dialog',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': title,
          'data-anima-dialog': 'confirm',
        },
          h('h4', { className: 'lx-dialog-title' }, title),
          h('p', { className: 'lx-dialog-body' }, body),
          h('div', { className: 'lx-dialog-actions' },
            h('button', {
              type: 'button',
              className: 'lx-button',
              'data-anima-confirm': 'cancel',
              onClick: onCancel,
            }, cancelLabel),
            h('button', {
              type: 'button',
              className: 'lx-button-danger',
              'data-anima-confirm': 'accept',
              onClick: onConfirm,
            }, confirmLabel),
          ),
        ),
      )
    }

    function SecretBlock({ secret, t, name, title, label, onSaved }) {
      const [value, setValue] = useState('')
      const [busy, setBusy] = useState(false)
      const [result, setResult] = useState(null)
      const configured = secret !== null && secret !== undefined && secret.configured === true

      const submit = useCallback(async () => {
        if (value.trim().length === 0) return
        setBusy(true)
        setResult(null)
        const answer = await postJson('/secret', name === undefined ? { value } : { name, value })
        setBusy(false)
        if (answer.ok === true) {
          setValue('')
          setResult({ kind: 'ok', text: t('settings.secret.saved') })
          // 保存成功：把新的「已配置 + 掩码」交回上层，徽标立刻跟着变（不用刷新）
          if (typeof onSaved === 'function' && answer.secret !== undefined) onSaved(name === undefined ? 'main' : name, answer.secret)
        } else {
          setResult({ kind: 'error', text: answer.message || answer.reason || 'unknown' })
        }
      }, [value, t, name, onSaved])

      return h('section', { className: 'lx-section', 'data-anima-group': name === undefined ? 'secret' : 'secret-' + name },
        h('h3', { className: 'lx-section-title' }, title === undefined ? t('settings.secret.title') : title),
        h('div', { className: 'lx-stat-line' },
          h('span', { className: 'lx-stat-label' }, label === undefined ? t('settings.secret.label') : label),
          h('span', {
            className: 'lx-badge',
            'data-anima-secret-state': configured ? 'configured' : 'missing',
            style: {
              background: configured
                ? 'var(--dsw-alias-state-success-primary)'
                : 'var(--dsw-alias-state-warn-primary)',
            },
          }, configured ? t('settings.secret.configured') : t('settings.secret.missing')),
        ),
        configured && secret.masked && h('div', { className: 'lx-stat-line' },
          h('span', { className: 'lx-stat-label' }, t('settings.secret.masked')),
          h('code', { className: 'lx-masked' }, secret.masked),
        ),
        h('div', { className: 'lx-secret-input' },
          h('input', {
            type: 'password',
            className: 'lx-input',
            value,
            placeholder: t('settings.secret.placeholder'),
            autoComplete: 'off',
            'data-anima-secret-input': true,
            onChange: (event) => setValue(event.target.value),
          }),
          h('button', {
            type: 'button',
            className: 'lx-button',
            disabled: busy || value.trim().length === 0,
            'data-anima-secret-submit': true,
            onClick: submit,
          }, t('settings.secret.submit')),
        ),
        result !== null && h('p', {
          className: 'lx-notice',
          'data-anima-notice': result.kind,
        }, result.text),
      )
    }

    function SettingsBody({ t }) {
      const [config, setConfig] = useState(null)
      const [secret, setSecret] = useState(null)
      const [secrets, setSecrets] = useState({})
      const [notice, setNotice] = useState(null)
      const [pending, setPending] = useState(false)
      const [confirming, setConfirming] = useState(null)

      const load = useCallback(async () => {
        const result = await getJson('/config')
        if (result.ok === true) {
          setConfig(result.config === undefined ? null : result.config)
          setSecret(result.secret === undefined ? null : result.secret)
          setSecrets(result.secrets === undefined || result.secrets === null ? {} : result.secrets)
        } else {
          setNotice({ kind: 'error', text: result.message || result.reason || 'unknown' })
        }
      }, [])

      useEffect(() => {
        load()
      }, [load])

      // 配置被别人改了（比如直接编辑 config.json、另一个窗口的设置面板）时，
      // 这里的开关跟着变，不用刷新页面。
      // 只在用户没在提交时才覆盖，免得把刚点的开关弹回去。
      useEffect(() => statusHub.subscribe(
        (status) => {
          if (status === null || status === undefined || status.config === undefined) return
          setConfig((previous) => {
            if (previous === null) return status.config
            // 逐字段比：真变了才换引用，避免无谓重渲染。
            let changed = false
            for (const key of Object.keys(status.config)) {
              if (previous[key] !== status.config[key]) {
                changed = true
                break
              }
            }
            return changed ? status.config : previous
          })
        },
        () => {
          // 设置面板已经有 load() 自己拉，出错不额外提示。
        },
      ), [])

      const apply = useCallback(async (patch) => {
        setPending(true)
        setNotice(null)
        const result = await postJson('/config', { patch })
        setPending(false)
        if (result.ok === true) {
          setConfig(result.config === undefined ? null : result.config)
          setNotice({ kind: 'ok', text: t('settings.saved') })
        } else {
          setNotice({ kind: 'error', text: result.message || result.reason || 'unknown' })
        }
      }, [t])

      const toggle = useCallback((key, next) => {
        const guarded = (DANGER_GUARDS.indexOf(key) >= 0 && next === true)
          || (GOVERNANCE_GUARDS.indexOf(key) >= 0 && next === false)
        if (guarded) {
          setConfirming({ key, next })
          return
        }
        apply({ [key]: next })
      }, [apply])

      // 密钥保存成功：上层的「已配置 / 掩码」立刻更新
      const secretSaved = useCallback((name, state) => {
        if (name === 'main') setSecret(state)
        setSecrets((previous) => ({ ...previous, [name]: state }))
      }, [])

      const confirmYes = useCallback(() => {
        if (confirming === null) return
        const target = confirming
        setConfirming(null)
        apply({ [target.key]: target.next })
      }, [confirming, apply])

      if (config === null) {
        return h('div', { className: 'lx-page', 'data-anima-settings': 'loading' },
          h('p', { className: 'lx-notice' },
            notice === null ? t('settings.loading') : t('settings.unavailable')),
        )
      }

      return h('div', { className: 'lx-page', 'data-anima-settings': 'ready' },
        confirming !== null && h(ConfirmDialog, {
          key: confirming.key,
          title: t('settings.confirm.' + confirming.key + '.title'),
          body: t('settings.confirm.' + confirming.key + '.body'),
          confirmLabel: t('settings.confirm.accept'),
          cancelLabel: t('settings.confirm.cancel'),
          onConfirm: confirmYes,
          onCancel: () => setConfirming(null),
        }),

        notice !== null && h('p', {
          className: 'lx-notice',
          'data-anima-notice': notice.kind,
        }, notice.text),

        // 功能开关
        h('section', { className: 'lx-section', 'data-anima-group': 'features' },
          h('h3', { className: 'lx-section-title' }, t('settings.features.title')),
          h(SwitchRow, {
            label: t('settings.features.engine'),
            checked: config.engineEnabled === true,
            disabled: pending,
            onChange: (next) => toggle('engineEnabled', next),
          }),
          h(SwitchRow, {
            label: t('settings.features.muse'),
            checked: config.museEnabled === true,
            disabled: pending,
            onChange: (next) => toggle('museEnabled', next),
          }),
          h(SwitchRow, {
            label: t('settings.features.speak'),
            checked: config.speakEnabled === true,
            disabled: pending,
            onChange: (next) => toggle('speakEnabled', next),
          }),
          h(SwitchRow, {
            label: t('settings.features.sleep'),
            checked: config.sleepEnabled === true,
            disabled: pending,
            onChange: (next) => toggle('sleepEnabled', next),
          }),
          h(SwitchRow, {
            label: t('settings.features.feel'),
            checked: config.feelEnabled === true,
            disabled: pending,
            onChange: (next) => toggle('feelEnabled', next),
          }),
          h(SwitchRow, {
            label: t('settings.features.inject'),
            checked: config.stateInjectEnabled === true,
            disabled: pending,
            onChange: (next) => toggle('stateInjectEnabled', next),
          }),
          h(SwitchRow, {
            label: t('settings.features.evolution'),
            hint: t('settings.features.evolution.hint'),
            danger: true,
            checked: config.selfEvolutionEnabled === true,
            disabled: pending,
            onChange: (next) => toggle('selfEvolutionEnabled', next),
          }),
        ),

        // 时段
        h('section', { className: 'lx-section', 'data-anima-group': 'windows' },
          h('h3', { className: 'lx-section-title' }, t('settings.windows.title')),
          h(TimeRow, {
            label: t('settings.windows.quiet'),
            value: formatClockTime(config.quietStart),
            end: formatClockTime(config.quietEnd),
          }),
          h(TimeRow, {
            label: t('settings.windows.speak'),
            value: formatClockTime(config.speakStart),
            end: formatClockTime(config.speakEnd),
          }),
          h(NumberRow, {
            label: t('settings.windows.deepTidy'),
            value: config.deepTidyHour,
            min: 0,
            max: 23,
            disabled: pending,
            onCommit: (next) => apply({ deepTidyHour: next }),
          }),
        ),

        // 预算
        h('section', { className: 'lx-section', 'data-anima-group': 'budget' },
          h('h3', { className: 'lx-section-title' }, t('settings.budget.title')),
          h(NumberRow, {
            label: t('settings.budget.dailyLimit'),
            value: config.dailyLimit,
            min: 1,
            max: 999,
            disabled: pending,
            onCommit: (next) => apply({ dailyLimit: next }),
          }),
          h(SelectRow, {
            label: t('settings.budget.writeGate'),
            value: config.writeGate,
            options: ['warn', 'enforce', 'off'],
            disabled: pending,
            onCommit: (next) => apply({ writeGate: next }),
          }),
        ),

        // 治理
        h('section', { className: 'lx-section', 'data-anima-group': 'governance' },
          h('h3', { className: 'lx-section-title' }, t('settings.governance.title')),
          h(SwitchRow, {
            label: t('settings.governance.review'),
            checked: config.reviewEnabled === true,
            disabled: pending,
            onChange: (next) => toggle('reviewEnabled', next),
          }),
          h(SwitchRow, {
            label: t('settings.governance.audit'),
            checked: config.auditEnabled === true,
            disabled: pending,
            onChange: (next) => toggle('auditEnabled', next),
          }),
          h(SwitchRow, {
            label: t('settings.governance.encryption'),
            checked: config.encryptionEnabled === true,
            disabled: pending,
            onChange: (next) => toggle('encryptionEnabled', next),
          }),
        ),

        // 日志清理：每类单独设保留天数，0 = 这一类永不清理
        h('section', { className: 'lx-section', 'data-anima-group': 'retention' },
          h('h3', { className: 'lx-section-title' }, t('settings.retention.title')),
          h('p', { className: 'lx-sub' }, t('settings.retention.hint')),
          h(SwitchRow, {
            label: t('settings.retention.enabled'),
            checked: config.retentionEnabled === true,
            disabled: pending,
            onChange: (next) => toggle('retentionEnabled', next),
          }),
          RETENTION_KINDS.map((kind) => h(NumberRow, {
            key: kind,
            label: t('settings.retention.days', { kind: t('status.retention.kind.' + kind) }),
            value: (config.retentionDays && config.retentionDays[kind]) ?? RETENTION_DEFAULT_DAYS[kind],
            min: 0,
            max: 3650,
            disabled: pending || config.retentionEnabled !== true,
            // 配置是浅合并：要带上整个对象，不然别的类别会丢
            onCommit: (next) => apply({ retentionDays: { ...RETENTION_DEFAULT_DAYS, ...(config.retentionDays || {}), [kind]: next } }),
          })),
        ),

        // 画图：API 没配好就默认不画
        h('section', { className: 'lx-section', 'data-anima-group': 'image' },
          h('h3', { className: 'lx-section-title' }, t('settings.image.title')),
          h(SwitchRow, {
            label: t('settings.image.enabled'),
            hint: t('settings.image.hint'),
            checked: config.imageEnabled === true,
            disabled: pending,
            onChange: (next) => toggle('imageEnabled', next),
          }),
          h(SelectRow, {
            label: t('settings.image.provider'),
            value: config.imageProvider,
            options: ['openai', 'custom'],
            disabled: pending,
            onCommit: (next) => apply({ imageProvider: next }),
          }),
          h(TextRow, {
            label: t('settings.image.endpoint'),
            value: config.imageApiEndpoint,
            placeholder: t('settings.image.endpointPlaceholder'),
            disabled: pending,
            onCommit: (next) => apply({ imageApiEndpoint: next }),
          }),
          h(TextRow, {
            label: t('settings.image.model'),
            value: config.imageModel,
            disabled: pending,
            onCommit: (next) => apply({ imageModel: next }),
          }),
        ),
        h(SecretBlock, { secret: secrets.image, t, name: 'image', title: t('settings.image.key'), label: t('settings.image.key'), onSaved: secretSaved }),

        // 搜索：没配密钥就降级免费
        h('section', { className: 'lx-section', 'data-anima-group': 'search' },
          h('h3', { className: 'lx-section-title' }, t('settings.search.title')),
          h('p', { className: 'lx-sub' }, t('settings.search.hint')),
          h(SelectRow, {
            label: t('settings.search.provider'),
            value: config.searchProvider,
            options: ['tavily', 'free'],
            disabled: pending,
            onCommit: (next) => apply({ searchProvider: next }),
          }),
          h(TextRow, {
            label: t('settings.search.endpoint'),
            value: config.searchApiEndpoint,
            disabled: pending,
            onCommit: (next) => apply({ searchApiEndpoint: next }),
          }),
        ),
        h(SecretBlock, { secret: secrets.search, t, name: 'search', title: t('settings.search.key'), label: t('settings.search.key'), onSaved: secretSaved }),

        h(SecretBlock, { secret, t, onSaved: secretSaved }),
      )
    }

    // ---- 注册 ----
    const PACKAGE_ID = '@local/anima-panel'
    const STATUS_KIND = 'anima-status'
    const SETTINGS_KIND = 'anima-settings'

    return {
      inject: ['slots', 'sidebarRightTabs', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)

        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'anima-panel: dictionaries')
        ctx.effect(() => injectStyles(), 'anima-panel: styles')

        // 状态页：只读可视化。
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: PACKAGE_ID + '#status',
          kind: STATUS_KIND,
          priority: 'extension',
          title: () => t('type.status.label'),
          guide: [{
            id: 'status',
            order: 20,
            title: () => t('guide.status.title'),
            description: () => t('guide.status.description'),
          }],
        }), 'anima-panel: 状态页类型')

        // 设置页：配置管理。
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: PACKAGE_ID + '#settings',
          kind: SETTINGS_KIND,
          priority: 'extension',
          title: () => t('type.settings.label'),
          guide: [{
            id: 'settings',
            order: 21,
            title: () => t('guide.settings.title'),
            description: () => t('guide.settings.description'),
          }],
        }), 'anima-panel: 设置页类型')

        // 两个正文各自注册在 sidebar.right.pane.tab 席位下。
        // key 是 tab 定义的 id，extension 与 builtin 各占一个格位。
        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
          { name: 'sidebar.right.pane.tab', key: PACKAGE_ID + '#status', locale: NS },
          StatusBody,
        )), 'anima-panel: 状态页正文')

        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
          { name: 'sidebar.right.pane.tab', key: PACKAGE_ID + '#settings', locale: NS },
          SettingsBody,
        )), 'anima-panel: 设置页正文')
      },
    }
  },
})
