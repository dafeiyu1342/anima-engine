// scripts/bump-version.mjs
// 一次改全所有地方的版本号，免得漏改：
//   根/engine/panel 的 package.json、README.md 和 docs/INSTALL.md 的 <!--v--> 标记，
//   CHANGELOG.md 在最前面加一节（已经有就不动）。
// 用法：node scripts/bump-version.mjs 0.3.0 [仓库根目录]
// 改完会自己跑一遍一致性检查。

import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { SEMVER, MARKED_FILES, checkVersions } from './check-version.mjs'

/** 今天的日期（本地时区）：发版日期按人所在时区，不用 UTC（UTC 会差一天）。 */
export function todayLocal(d = new Date()) {
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
}

export function bump(root, next, { date = todayLocal() } = {}) {
  if (!SEMVER.test(next)) throw new Error(`版本号必须是 x.y.z（可带 -预发布后缀）：${next}`)
  for (const rel of ['package.json', 'engine/package.json', 'panel/package.json']) {
    const p = join(root, rel)
    const j = JSON.parse(readFileSync(p, 'utf8'))
    j.version = next
    writeFileSync(p, JSON.stringify(j, null, 2) + '\n')
  }
  for (const rel of MARKED_FILES) {
    const p = join(root, rel)
    if (!existsSync(p)) continue
    writeFileSync(p, readFileSync(p, 'utf8').replace(/<!--v-->[^<]*<!--\/v-->/g, `<!--v-->${next}<!--/v-->`))
  }
  const cl = join(root, 'CHANGELOG.md')
  if (existsSync(cl)) {
    const text = readFileSync(cl, 'utf8')
    if (!text.includes(`## [${next}]`)) {
      const section = `## [${next}] - ${date}\n\n- （待填写：这一版改了什么）\n\n`
      const at = text.search(/^## \[/m)
      writeFileSync(cl, at === -1 ? `${text.trimEnd()}\n\n${section}` : text.slice(0, at) + section + text.slice(at))
    }
  }
  return checkVersions(root)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const next = process.argv[2]
  const root = resolve(process.argv[3] ?? join(import.meta.dirname, '..'))
  if (!next) { console.error('用法：node scripts/bump-version.mjs <x.y.z> [仓库根目录]'); process.exit(2) }
  try {
    const r = bump(root, next)
    if (!r.ok) { console.error('改完仍不一致：\n  ' + r.problems.join('\n  ')); process.exit(1) }
    console.log(`版本已改为 ${next}。记得补全 CHANGELOG.md 里这一节，然后：git commit && git tag v${next}`)
  } catch (e) { console.error(e.message); process.exit(2) }
}
