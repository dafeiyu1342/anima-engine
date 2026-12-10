// src/engine.js
// 引擎宿主 —— 在 DSH 进程里把鲢汐跑起来，并把它的能力收敛成一份
// 「面板可以调用」的窄接口。
//
// 分工（刻意不把引擎对象整个交出去）：
//   - 状态面板只读：只有 status() 一条路，读的是内存快照，不碰磁盘。
//   - 设置面板写：只有 saveConfig(patch) 一条路，走引擎自己的
//     saveConfig()（精确字段合并，绝不整段重写）。
//   - 密钥：只暴露「配没配」和掩码，不回显明文；明文走单独一条写入口。
//
// 引擎代码不在本包里，本包用动态 import 从 engineRoot 加载，装它的目录
// （装法见 docs/DETAIL.md）。加载失败时引擎保持 null，面板照常渲染，
// 只是每块都显示「引擎未加载」，不会把整个面板打成白屏。

import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

/** 引擎入口文件的相对路径。 */
const ENGINE_ENTRY = 'src/index.js'

/** 本面板包的目录（src/ 的上一层）。 */
const PACKAGE_DIR = dirname(dirname(fileURLToPath(import.meta.url)))

/**
 * 没有显式配置引擎目录时去哪里找。按顺序，第一个里面有 src/index.js 的就用：
 *   1. 面板包内的 engine/    —— 对外发布的形态：引擎内嵌在面板包里（panel/engine/），装完即用
 *   2. 面板包同级的 engine/   —— 本仓库的布局（engine/ 和 panel/ 并列）
 *   3. 面板包同级的 repo/     —— 开发工作区的布局
 *   4. <工作目录>/lianxi-engine-src —— 旧约定：把引擎拷到 DSH 启动目录下
 * 都没有就回到第 4 项（加载时会给出「引擎目录里没有 src/index.js：<路径>」，路径里能看出找的是哪儿）。
 * 装到 DSH 里后「工作目录」不可控，所以不能只靠第 4 项。
 *
 * @param {{ cwd?: string, packageDir?: string }} [options] packageDir 只给测试用：假装面板装在别处
 * @returns {string}
 */
export function defaultEngineRoot({ cwd = process.cwd(), packageDir = PACKAGE_DIR } = {}) {
  const candidates = [
    join(packageDir, 'engine'),
    join(packageDir, '..', 'engine'),
    join(packageDir, '..', 'repo'),
    join(cwd, 'lianxi-engine-src'),
  ]
  return candidates.find((dir) => existsSync(join(dir, ENGINE_ENTRY))) ?? candidates[candidates.length - 1]
}

/**
 * 引擎宿主。
 *
 * 只做三件事：加载引擎、驱动主循环、提供窄接口。引擎自己怎么实现情绪、
 * 记忆、治理，本包一概不碰——面板看到的是引擎给的状态，不是一份复刻。
 */
export class EngineHost {
  /**
   * @param {object} options
   * @param {string} [options.engineRoot] - 引擎源码目录。
   * @param {string} [options.dataRoot] - 引擎数据目录（配置/记忆/审计）。
   * @param {number} [options.tickMs] - 主循环周期。
   */
  constructor({ engineRoot = defaultEngineRoot(), dataRoot, tickMs = 1000 } = {}) {
    this.engineRoot = engineRoot
    this.dataRoot = dataRoot
    this.tickMs = tickMs
    /** @type {any} 引擎模块；加载成功前为 null。 */
    this.engineModule = null
    /** @type {any} brain 实例；加载成功前为 null。 */
    this.brain = null
    /** @type {any} 神经路由模块（引擎的 nerve-route.js）；没有就 null（旧引擎）。 */
    this.nerveRoute = null
    /** @type {Error | null} 加载或运行失败的原因。 */
    this.error = null
    /** @type {NodeJS.Timeout | null} */
    this.timer = null
    /** 密钥掩码缓存：明文只在写入时经过这里，读取时只给出掩码。 */
    this.secretMask = null
  }

  /** 引擎目录看起来像一份可用的引擎吗？ */
  get enginePresent() {
    return existsSync(join(this.engineRoot, ENGINE_ENTRY))
  }

  /**
   * 加载引擎并启动主循环。重复调用是安全的：已经加载就直接返回。
   * @returns {Promise<void>}
   */
  async start() {
    if (this.brain !== null) return
    if (!this.enginePresent) {
      this.error = new Error(`引擎目录里没有 ${ENGINE_ENTRY}：${this.engineRoot}`)
      return
    }
    try {
      // 动态 import：引擎路径是配置项，不是打包期依赖。
      const url = new URL(`file://${join(this.engineRoot, ENGINE_ENTRY)}`).href
      this.engineModule = await import(url)
      const boot = this.engineModule.boot
      if (typeof boot !== 'function') {
        throw new Error('引擎模块没有导出 boot()')
      }
      const instance = boot(this.dataRoot === undefined ? {} : { dataRoot: this.dataRoot })
      this.brain = instance.brain
      // 引擎自己的 1 秒心跳已经在 src/index.js 里跑着了；这里不再重复驱动，
      // 避免两个循环把情绪回落和内循环各推两倍。
      // 但 boot() 只返回 stop()，心跳在 index.js 内部启动，插件卸载时需要它停。
      this.stopEngine = instance.stop

      // 引擎的 boot() 只导出 boot/createBrain，saveConfig 住在
      // src/core/config.js 里。直接用引擎自己的那个模块写配置——它才是
      // 「精确字段合并，绝不整段重写」那条规则的实现处。
      const configUrl = new URL(`file://${join(this.engineRoot, 'src/core/config.js')}`).href
      this.configModule = await import(configUrl)

      // 神经路由（可选，规格 v1.3 G3/G5）：旧引擎没有 nerve-route.js 时跳过，神经接线不启用。
      try {
        const routeUrl = new URL(`file://${join(this.engineRoot, 'src/core/nerve-route.js')}`).href
        this.nerveRoute = await import(routeUrl)
      } catch {
        this.nerveRoute = null
      }
    } catch (cause) {
      this.error = cause instanceof Error ? cause : new Error(String(cause))
      this.brain = null
    }
  }

  /** 停掉引擎主循环。 */
  stop() {
    if (this.timer !== null) {
      clearInterval(this.timer)
      this.timer = null
    }
    if (typeof this.stopEngine === 'function') {
      try {
        this.stopEngine()
      } catch {
        // 停不掉也不能让插件卸载失败。
      }
      this.stopEngine = undefined
    }
  }

  /**
   * 引擎状态的只读快照。这正是 docs/panel-spec.md 里约定的唯一数据源。
   * @returns {any | null} 引擎没加载时返回 null。
   */
  status() {
    if (this.brain === null) return null
    // 优先用引擎给面板准备的轻量版 view()：精神网只给摘要，不带全部节点文本，
    // 否则帧会随记忆增长、每次变化都推一大坨。老引擎没有 view() 就退回 status()。
    return typeof this.brain.view === 'function' ? this.brain.view() : this.brain.status()
  }

  /**
   * 写配置：精确字段合并。
   *
   * 走引擎自己的 saveConfig(patch, dataRoot)——它才是「浅合并、绝不整段重写」
   * 那条规则的实现处。写完把 brain 手里的配置对象就地更新，这样
   * brain.status() 立刻反映新值，不用等引擎重启。
   *
   * @param {Record<string, unknown>} patch - 只包含要改的字段。
   * @returns {any} 合并后的完整配置。
   */
  saveConfig(patch) {
    if (this.brain === null) throw new Error('引擎未加载')
    const wasWorkMode = this.brain.config?.workModeEnabled === true
    const write = this.configModule?.saveConfig
    let next
    if (typeof write === 'function') {
      next = write(patch, this.dataRoot)
    } else {
      // 引擎没提供 config 模块（改了目录结构？）：退回到等价的浅合并，
      // 并自己落盘，仍然是精确合并、绝不整段重写。
      next = { ...this.brain.config, ...patch }
      const file = join(this.dataRoot ?? '', 'config.json')
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, JSON.stringify(next, null, 2))
    }
    // 就地更新 brain 手里的那份，让 status() 立刻看到新值。
    const live = this.brain.config
    if (live !== null && typeof live === 'object') {
      for (const key of Object.keys(live)) delete live[key]
      Object.assign(live, next)
    }
    // 工作模式联动：开 → 强制入睡（听不到，睡够也不自己醒）；关 → 叫醒恢复普通。
    if (patch && typeof patch === 'object' && Object.prototype.hasOwnProperty.call(patch, 'workModeEnabled')) {
      const isWork = (live ?? next)?.workModeEnabled === true
      if (isWork && !wasWorkMode) void this.brain.goToSleep?.()
      else if (!isWork && wasWorkMode) this.brain.wakeUp?.()
    }
    return live ?? next
  }

  /**
   * 小助手的运行状态 + 账本（只读）。旧引擎没有小助手时返回 null。
   * @param {number} [limit] 账本最近几条。
   * @returns {any}
   */
  assistantView(limit = 12) {
    if (this.brain === null) return null
    const a = this.brain.assistant
    if (!a || typeof a.view !== 'function') return null
    try { return a.view({ limit }) } catch { return null }
  }

  /**
   * 手动入睡 / 叫醒。用户说晚安，她同步睡；用户起来了，她不用再睡。
   * @param {boolean} [asleep=true] true=入睡（整理完保持睡着）；false=叫醒。
   * @returns {Promise<any>} 入睡/叫醒后的状态快照。
   */
  sleep(asleep = true) {
    if (this.brain === null) throw new Error('引擎未加载')
    if (asleep) {
      const p = typeof this.brain.goToSleep === 'function'
        ? this.brain.goToSleep()
        : Promise.resolve(false)
      return p.then(() => this.status())
    }
    if (typeof this.brain.wakeUp === 'function') this.brain.wakeUp()
    return Promise.resolve(this.status())
  }

  /**
   * 具名密钥（主对话 / 画图 / 搜索）：都存引擎的凭据库（meta 表），不进 config.json、不进推送帧。
   * 模型密钥（secret:main）也从这里读——所以主密钥和画图/搜索走同一条路，不再分叉。
   * @param {string} name - 'main' | 'image' | 'search'。
   * @returns {{ configured: boolean, masked: string | null }}
   */
  namedSecretState(name) {
    if (this.brain === null) return { configured: false, masked: null }
    return this.brain.secretState(name)
  }

  /**
   * 写具名密钥。明文只往里走，出来的是掩码。
   * @param {string} name - 'main' | 'image' | 'search'。
   * @param {string} value - 明文。
   * @returns {{ configured: boolean, masked: string | null }}
   */
  writeNamedSecret(name, value) {
    if (this.brain === null) throw new Error('引擎未加载')
    return this.brain.saveSecret(name, value)
  }

  // ---- 下面是旧的「主密钥存 secret.key 文件」那套，现已不用 ----
  // 模型接入后，主密钥统一走凭据库（namedSecretState/writeNamedSecret 的 'main'），
  // 下面的 secretState / writeSecret / readSecret 是遗留，index.js 不再调用。
  // 保留是为了不破坏任何仍指向它们的旧代码；新的都别再用。

  /**
   * 密钥状态：只回「配没配」和掩码，绝不回显明文。
   * @returns {{ configured: boolean, masked: string | null }}
   */
  secretState() {
    const raw = this.readSecret()
    if (raw === null || raw.length === 0) {
      return { configured: false, masked: null }
    }
    if (this.secretMask === null) {
      // 掩码：只留头尾，中间固定长度星号，长度信息也不泄露。
      const head = raw.slice(0, 3)
      const tail = raw.slice(-2)
      this.secretMask = `${head}${'*'.repeat(8)}${tail}`
    }
    return { configured: true, masked: this.secretMask }
  }

  /**
   * 写密钥：明文落进引擎的数据目录（不写进 config.json）。
   * @param {string} value - 明文。
   * @returns {{ configured: boolean, masked: string | null }}
   */
  writeSecret(value) {
    if (this.brain === null) throw new Error('引擎未加载')
    const secretPath = join(this.dataRoot ?? '', 'secret.key')
    // 目录不存在时先建；权限 0700，只有本人可读。
    mkdirSync(dirname(secretPath), { recursive: true, mode: 0o700 })
    writeFileSync(secretPath, value, { encoding: 'utf8', mode: 0o600 })
    this.secretMask = null
    return this.secretState()
  }

  /**
   * 读密钥明文（仅供引擎自身使用；面板的 HTTP 接口永远不会调用它）。
   * @returns {string | null}
   */
  readSecret() {
    if (this.brain === null) return null
    const path = join(this.dataRoot ?? '', 'secret.key')
    if (!existsSync(path)) return null
    try {
      return readFileSync(path, 'utf8')
    } catch {
      return null
    }
  }
}
