# 发布流程与版本号

版本 <!--v-->0.2.0<!--/v-->

## 版本号只有一个来源

根目录 `package.json` 的 `version`。下面这些地方必须与它一致，由脚本检查：

| 地方 | 怎么保证一致 |
|---|---|
| `engine/package.json`、`panel/package.json` | `bump-version` 一起改 |
| `CHANGELOG.md` 最新一节标题 `## [x.y.z]` | `bump-version` 自动加一节（**内容要你自己补**） |
| `README.md`、`docs/INSTALL.md`、本文件里的 `<!--v-->x.y.z<!--/v-->` 标记 | `bump-version` 一起改（本文件不在检查范围内，所以发版时顺手看一眼） |
| git 标签 `vX.Y.Z` | 手动打，见下 |

```bash
node scripts/check-version.mjs          # 检查，不一致退出码 1（CI 里也会跑）
node scripts/bump-version.mjs 0.3.0     # 一次改全
```

版本规则：`x.y.z`，0.x 是预发布（接口和数据格式可能变）。**在真实环境装机运行验证过之前，不要升到 1.0.0。**

## 发一版

1. 改代码，补测试。
2. `node scripts/bump-version.mjs <x.y.z>`，**补全 `CHANGELOG.md` 新增的那一节**（写清楚改了什么、已知问题、**还有哪些没验证**）。
3. 如果这一版的验证范围变了（比如终于真装机跑过了），**同步改 README 的“状态声明”和“验证了什么、没验证什么”表**——别让声明落后于事实。
4. `npm test`（含版本一致性 + 敏感信息扫描）全部通过。
5. 提交，打带注释的标签，推送：
   ```bash
   git commit -am "release: vX.Y.Z"
   git tag -a vX.Y.Z -m "vX.Y.Z"
   git push && git push --tags
   ```
6. 需要源码包时：`git archive --format=tar.gz --prefix=anima-engine-X.Y.Z/ -o anima-engine-X.Y.Z.tar.gz vX.Y.Z`。

## 提交前的敏感信息检查

`node scripts/check-sensitive.mjs` 查通用模式（密钥、私钥、个人目录绝对路径、邮箱、内网 IP）。**个人 / 项目专属的字样**（人名、内部称呼）不要写进公开仓库：放进一个私有文件，每行一个正则，用 `SENSITIVE_DENYLIST=/path/to/file` 指给脚本。`.sensitive-denylist` 已在 `.gitignore` 里。

## 回滚一个有问题的发布

不要改写已推送的标签。发一个修复版（`x.y.z+1`），在 CHANGELOG 里写明；确实有害的版本在 GitHub 上标成 pre-release / 在说明里加警告。
