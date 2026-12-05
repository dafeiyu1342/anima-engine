// test/mini-react.mjs
// 一个极小的 React 替身，用来在没有 react 的环境里验证面板组件的逻辑。
//
// 不装 react（用户明确说「不需要装」），所以这里自己实现：
//   - createElement：产出普通对象树
//   - hooks：useState / useEffect / useCallback / useRef 的最小语义
//   - renderToMarkup：把元素树序列化成 HTML 字符串
//
// 关键：hook 状态按「树路径」记，不按组件函数记。
// 真实的 React 里，同一个组件的两个实例各自有独立状态；
// 早先按组件函数记状态，会让两个 <NumberRow> 共用一份 state，
// 把真 bug 藏起来。现在每个实例按它在树里的位置（父路径 + 序号）拿状态。
//
// 目的不是模拟 React，而是把 client.js 的组件真正跑一遍，
// 核对它渲染出来的结构、情绪排序、安全规则是对的。

/** 正在渲染的组件实例（hooks 往它上面挂）。 */
let currentInstance = null
/** 本轮渲染收集到的 effects。 */
let pendingEffects = []

/**
 * 创建元素。
 * @param {string | Function} type - 标签名或组件。
 * @param {object | null} props - 属性。
 * @param {...any} children - 子元素。
 * @returns {object} 元素节点。
 */
export function createElement(type, props, ...children) {
  const flat = children
    .flat(Infinity)
    .filter((child) => child !== null && child !== undefined && child !== false)
  // 真 React 会把子节点放进 props.children（单个给节点本身，多个给数组）；
  // 函数组件靠它拿到被包住的内容（比如 Fold）。DOM 标签不需要，序列化时也不能把它当属性打出来。
  if (typeof type === 'function') {
    const children2 = flat.length === 0 ? undefined : flat.length === 1 ? flat[0] : flat
    return { type, props: { ...(props ?? {}), ...(children2 === undefined ? {} : { children: children2 }) }, children: flat }
  }
  return { type, props: props ?? {}, children: flat }
}

/** 极简 useState：状态存在实例上，按 hook 序号取。 */
export function useState(initial) {
  const instance = requireInstance('useState')
  const index = instance.hookIndex++
  if (instance.hooks.length <= index) {
    instance.hooks[index] = {
      kind: 'state',
      value: typeof initial === 'function' ? initial() : initial,
    }
  }
  const slot = instance.hooks[index]
  const setState = (next) => {
    slot.value = typeof next === 'function' ? next(slot.value) : next
  }
  return [slot.value, setState]
}

/** 极简 useRef。 */
export function useRef(initial) {
  const instance = requireInstance('useRef')
  const index = instance.hookIndex++
  if (instance.hooks.length <= index) {
    instance.hooks[index] = { kind: 'ref', value: { current: initial } }
  }
  return instance.hooks[index].value
}

/**
 * 极简 useCallback。
 *
 * 必须占用一个 hook 槽位：真实 React 的 useCallback 会存一个 hook，
 * 后续的 useEffect / useState 靠「槽位序号」对齐。替身要是直接返回函数
 * 不占槽，槽位就会错位——后面的 setState 会写进别人的槽里，
 * 表现为「状态改了但界面没变」。
 *
 * 还要按依赖重建：真实 React 在依赖变了之后返回新的闭包。
 * 替身早先永远返回第一次那个闭包，于是它读到的 state 永远是初始值——
 * 点按钮等于点了个空函数。
 *
 * @param {Function} fn - 要记住的函数。
 * @param {unknown[]} [deps] - 依赖。
 * @returns {Function} 记住的函数。
 */
export function useCallback(fn, deps) {
  const instance = requireInstance('useCallback')
  const index = instance.hookIndex++
  const slot = instance.hooks[index] ?? (instance.hooks[index] = { kind: 'callback', deps: undefined, value: undefined })
  const changed = slot.deps === undefined
    || deps === undefined
    || deps.length !== slot.deps.length
    || deps.some((dep, i) => dep !== slot.deps[i])
  if (changed) {
    slot.deps = deps
    slot.value = fn
  }
  return slot.value
}

/** 极简 useEffect：依赖变了就收集起来，渲染后由 runner 执行。 */
export function useEffect(fn, deps) {
  const instance = requireInstance('useEffect')
  const index = instance.hookIndex++
  if (instance.hooks.length <= index) {
    instance.hooks[index] = { kind: 'effect', deps: undefined, cleanup: undefined }
  }
  const slot = instance.hooks[index]
  const changed = slot.deps === undefined
    || deps === undefined
    || deps.length !== slot.deps.length
    || deps.some((dep, i) => dep !== slot.deps[i])
  if (changed) {
    slot.deps = deps
    pendingEffects.push({ slot, fn })
  }
}

function requireInstance(hook) {
  if (currentInstance === null) throw new Error(`${hook} 只能在组件渲染时调用`)
  return currentInstance
}

// ---------- 序列化 ----------

function escapeText(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escapeAttr(value) {
  return escapeText(value).replace(/"/g, '&quot;')
}

/**
 * 哪些属性在值为 false 时仍然要写出来。
 *
 * React 的规则：
 *   - `aria-*` 属性：boolean 会被序列化成字符串 "true" / "false"，两个都写
 *   - `data-*` 属性：同上
 *   - 其它属性（disabled、hidden…）：false 等于「不写」
 *
 * 替身早先一律丢掉 false，于是 aria-checked="false" 整个消失了——
 * 开关关掉时读屏软件就再也读不出状态。真实 React 不会这样，
 * 这里补上，免得替身把真问题盖住。
 */
function keepsFalseValue(key) {
  return key.startsWith('aria-') || key.startsWith('data-')
}

function renderAttrs(props) {
  return Object.entries(props)
    .filter(([key, value]) => {
      if (key === 'children' || typeof value === 'function') return false
      if (value === undefined || value === null) return false
      // false 只对 aria-* / data-* 保留。
      if (value === false) return keepsFalseValue(key)
      return true
    })
    .map(([key, value]) => {
      if (key === 'className') return ` class="${escapeAttr(value)}"`
      if (key === 'htmlFor') return ` for="${escapeAttr(value)}"`
      if (key === 'style' && typeof value === 'object') {
        const style = Object.entries(value)
          .map(([name, v]) => `${name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}:${v}`)
          .join(';')
        return ` style="${escapeAttr(style)}"`
      }
      // aria-* / data-* 的 boolean 序列化成字符串，和 React 一致。
      const text = typeof value === 'boolean' ? String(value) : value
      return ` ${key}="${escapeAttr(text)}"`
    })
    .join('')
}

// ---------- 实例池：按树路径记 ----------

/** 路径 → 实例。 */
const instances = new Map()

/**
 * 取（或建）某个路径上的实例。
 * @param {string} path - 树路径。
 * @returns {object} 实例。
 */
function instanceAt(path) {
  let instance = instances.get(path)
  if (instance === undefined) {
    instance = { path, hooks: [], hookIndex: 0 }
    instances.set(path, instance)
  }
  return instance
}

/**
 * 渲染一个函数组件，跑它的 hooks 和 effects。
 * @param {Function} Component - 组件。
 * @param {object} props - 属性。
 * @param {string} path - 这棵子树里它的路径。
 * @returns {object} 渲染出的元素。
 */
function renderComponent(Component, props, path) {
  const instance = instanceAt(path)
  const previous = currentInstance
  const savedEffects = pendingEffects
  pendingEffects = []
  instance.hookIndex = 0
  currentInstance = instance
  let element
  try {
    element = Component(props)
  } finally {
    currentInstance = previous
  }
  const effects = pendingEffects
  pendingEffects = savedEffects
  // 跑这一层的 effects（先清旧的）。
  for (const { slot, fn } of effects) {
    if (typeof slot.cleanup === 'function') slot.cleanup()
    slot.cleanup = fn()
  }
  return element
}

/**
 * 序列化一棵元素树。
 * @param {any} node - 节点。
 * @param {string} path - 它在树里的路径。
 * @returns {string} HTML。
 */
function serialize(node, path) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return escapeText(node)
  if (Array.isArray(node)) return node.map((child, i) => serialize(child, `${path}.${i}`)).join('')

  const { type, props, children } = node
  if (typeof type === 'function') {
    const rendered = renderComponent(type, props, `${path}/${type.name || 'anon'}`)
    return serialize(rendered, path)
  }
  const inner = children.map((child, i) => serialize(child, `${path}.${i}`)).join('')
  return `<${type}${renderAttrs(props)}>${inner}</${type}>`
}

/**
 * 渲染一个组件树（带 hook 状态），返回 HTML。
 *
 * 组件挂载后会把 effects 跑一遍；因为面板组件用 useEffect 拉数据，
 * 调用方需要多渲染几次让状态落地。
 *
 * @param {Function} Component - 根组件。
 * @param {object} props - 根组件属性。
 * @returns {string} HTML。
 */
export function renderToMarkup(Component, props) {
  const root = `root/${Component.name || 'anon'}`
  const element = renderComponent(Component, props, root)
  return serialize(element, root)
}

/**
 * 渲染一个组件树（带 hook 状态），返回元素树本身。
 *
 * 交互测试用它来点按钮：HTML 里的 onClick 没法点，元素树里可以。
 *
 * @param {Function} Component - 根组件。
 * @param {object} props - 根组件属性。
 * @returns {any} 元素树（子组件已展开）。
 */
export function renderToTree(Component, props) {
  const root = `root/${Component.name || 'anon'}`
  const element = renderComponent(Component, props, root)
  return expand(element, root)
}

/**
 * 把树里的函数组件展开成它们渲染出的元素，便于按属性找节点。
 *
 * 路径必须跟着树的位置走（父路径 + 子序号 + 组件名），
 * 否则同一个组件的两个实例会拿到同一份 hook 状态。
 *
 * @param {any} node - 节点。
 * @param {string} path - 它在树里的路径。
 * @returns {any} 展开后的节点。
 */
function expand(node, path) {
  if (node === null || node === undefined || typeof node !== 'object') return node
  if (Array.isArray(node)) return node.map((child, i) => expand(child, `${path}.${i}`))

  const { type, props, children } = node
  if (typeof type === 'function') {
    const rendered = renderComponent(type, props, `${path}/${type.name || 'anon'}`)
    return expand(rendered, path)
  }
  const expandedChildren = (children ?? []).map((child, i) => expand(child, `${path}.${i}`))
  return { type, props, children: expandedChildren }
}

/**
 * 丢掉所有实例（测试之间重置用）。
 * 先卸载：把还活着的实例的 effect 清理跑一遍。真 React 丢掉组件时就是这么做的；
 * 不跑的话，共用订阅里会残留上一个测试的监听者和缓存帧，污染下一个测试。
 */
export function resetInstances() {
  unmountAll()
}

/** 调试用：看当前所有实例的槽位。 */
export function __debugInstances() {
  return [...instances.entries()]
}

/** 把所有实例的 cleanup 跑一遍（模拟卸载）。 */
export function unmountAll() {
  for (const instance of instances.values()) {
    for (const slot of instance.hooks) {
      if (slot.kind === 'effect' && typeof slot.cleanup === 'function') slot.cleanup()
    }
  }
  instances.clear()
}
