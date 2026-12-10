// test/engine-root.mjs
// 面板没配引擎目录时去哪里找：面板包内 engine/ → 同级 engine/ → 同级 repo/ → <工作目录>/lianxi-engine-src。
// 装到 DSH 里后工作目录不可控，所以默认值不能只依赖工作目录。
// 用临时目录搭出各种布局，不依赖本机上的真实目录。
// 跑法：node test/engine-root.mjs

import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const PANEL_ROOT = join(import.meta.dirname, '..')
let passed = 0
let failed = 0
function check(name, condition, detail = '') {
  if (condition) { passed++; console.log(`  ok   ${name}`) } else { failed++; console.log(`  FAIL ${name}${detail === '' ? '' : ` — ${detail}`}`) }
}

const { defaultEngineRoot, EngineHost } = await import(pathToFileURL(join(PANEL_ROOT, 'src/engine.js')).href)

/** 在 dir 下放一个「看起来像引擎」的目录（有 src/index.js）。 */
function makeEngine(dir) {
  mkdirSync(join(dir, 'src'), { recursive: true })
  writeFileSync(join(dir, 'src/index.js'), 'export const boot = () => ({})\n')
  return dir
}

/** 搭一个临时布局：<tmp>/panel（面板包）、<tmp>/cwd（工作目录）。 */
function layout() {
  const tmp = mkdtempSync(join(tmpdir(), 'engine-root-'))
  const packageDir = join(tmp, 'panel')
  const cwd = join(tmp, 'cwd')
  mkdirSync(packageDir, { recursive: true })
  mkdirSync(cwd, { recursive: true })
  return { tmp, packageDir, cwd, sibling: (name) => join(tmp, name), cwdEngine: join(cwd, 'lianxi-engine-src'), internal: (name) => join(packageDir, name) }
}

console.log('\n[1] 默认引擎目录的查找顺序')
{
  const L = layout()
  check('什么都没有：回到旧约定的路径（错误信息里能看出找的是哪儿）', defaultEngineRoot({ cwd: L.cwd, packageDir: L.packageDir }) === L.cwdEngine)
  makeEngine(L.cwdEngine)
  check('只有工作目录里有引擎：用它（旧约定仍然可用）', defaultEngineRoot({ cwd: L.cwd, packageDir: L.packageDir }) === L.cwdEngine)
  makeEngine(L.sibling('repo'))
  check('同级 repo/ 有引擎：优先于工作目录', defaultEngineRoot({ cwd: L.cwd, packageDir: L.packageDir }) === L.sibling('repo'))
  makeEngine(L.sibling('engine'))
  check('同级 engine/ 有引擎：优先于 repo/ 和工作目录', defaultEngineRoot({ cwd: L.cwd, packageDir: L.packageDir }) === L.sibling('engine'))
  makeEngine(L.internal('engine'))
  check('面板包内的 engine/ 优先级最高（对外发布的内嵌形态）', defaultEngineRoot({ cwd: L.cwd, packageDir: L.packageDir }) === L.internal('engine'))
  rmSync(L.tmp, { recursive: true, force: true })
}
{
  const L = layout()
  mkdirSync(L.internal('engine'), { recursive: true })                  // 内嵌 engine/ 在，但是空的（没有 src/index.js）
  mkdirSync(L.sibling('engine'), { recursive: true })
  check('内嵌 engine/ 是空目录：不算引擎，退回下级候选', defaultEngineRoot({ cwd: L.cwd, packageDir: L.packageDir }) === L.cwdEngine)
  rmSync(L.tmp, { recursive: true, force: true })
}
{
  const L = layout()
  makeEngine(L.sibling('engine'))
  const elsewhere = mkdtempSync(join(tmpdir(), 'engine-root-cwd2-'))
  check('不管工作目录在哪，同级的引擎都找得到（装到 DSH 里工作目录不可控）', defaultEngineRoot({ cwd: elsewhere, packageDir: L.packageDir }) === L.sibling('engine'))
  rmSync(L.tmp, { recursive: true, force: true })
  rmSync(elsewhere, { recursive: true, force: true })
}

console.log('\n[2] EngineHost：没传 engineRoot 用默认值；显式传的不被覆盖；找不到不抛错')
{
  const tmp = mkdtempSync(join(tmpdir(), 'engine-root-host-'))
  const dflt = new EngineHost({ dataRoot: join(tmp, 'data') })
  check('默认值 = defaultEngineRoot()', dflt.engineRoot === defaultEngineRoot())
  const explicit = new EngineHost({ engineRoot: join(tmp, 'nope'), dataRoot: join(tmp, 'data') })
  check('显式传的引擎目录不被覆盖', explicit.engineRoot === join(tmp, 'nope'))
  check('找不到引擎：enginePresent 为 false', explicit.enginePresent === false)
  await explicit.start()
  check('找不到引擎：不抛错，error 里写明找的是哪个路径', explicit.error !== null && String(explicit.error.message).includes(join(tmp, 'nope')), String(explicit.error))
  check('找不到引擎：brain 保持 null（面板照常渲染「引擎未加载」）', explicit.brain === null)
  rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n结果：${passed} 通过，${failed} 失败`)
process.exit(failed === 0 ? 0 : 1)
