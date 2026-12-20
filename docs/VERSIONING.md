# 版本方案

## 一句话

**版本号只有一个来源：仓库根目录的 `desktop/VERSION`。**
网页、Windows 包、安卓 APK、「关于」窗口、自动更新清单，全部从它推导出来。

---

## 版本号规则

采用 `主版本.次版本.修订号`：

| 范围 | 含义 | 稳定性承诺 |
|---|---|---|
| `0.x.y` | 内部预发布（历史） | **无**。功能、数据格式、工程文件结构都可能变 |
| `1.x.y` | 正式版 | 工程文件向后兼容，除非在更新日志里明确说明 |

当前版本为 **1.1.0**。`1.0.0` 是主线的上一个正式版，`1.1.0` 合并了 `desktop-dev`
开发线并延续 `1.x` 正式版本号；`0.x` 阶段只保留为历史记录。

---

## 发布通道（channel）

`latest.json` 和 `app/version.json` 里都有一个 `channel` 字段：

```json
{ "version": "1.1.0", "channel": "stable", "deps": "..." }
```

规则：**只有通道一致时，更新器才会考虑升级。**

```
0.x  → channel = "alpha"    （历史预发布）
1.x+ → channel = "stable"   （正式版）
```

这个字段由 `desktop/build.py` 根据版本号自动算出来，不需要手工维护。

**分支可以覆盖它**：`desktop/CHANNEL` 存在（一行纯文本）就以它为准。
`desktop-dev` 分支此前用这个文件把测试版更新隔离到 `desktop-dev` 通道：

```
main（1.1.0 起）→ channel = "stable"          （按 major >= 1 自动推导）
desktop-dev     → channel = "desktop-dev"    （历史上由 desktop/CHANNEL 指定）
```

1.1.0 合并到 `main` 时移除了 `desktop/CHANNEL` 的临时覆盖，因此现在基于 `main`
的构建会自动得到 `stable` 通道。以后若再开独立开发分支，仍可放入一行纯文本的
`desktop/CHANNEL` 来隔离通道。前端「关于」里的通道标签也从同一个文件注入
（`vite.config.ts` → `__APP_CHANNEL__`）。

### 为什么要有这个字段

2026-12-06 曾发布过一个标着 **`v1.0.0`** 的 GitHub Release。
之后 `desktop-dev` 开发线改回 `0.x` 预发布，于是开发线和那个 release 之间出现了
**版本号倒挂**：`(1,0,0) > (0,2,3)`，更新器会把 1.0.0 当作「新版本」推给 0.2.x 的用户，
实质上是一次**降级**。

`channel` 字段解决了这个问题：

- 那个 `v1.0.0` release 的 `latest.json` 里**没有** `channel` 字段 → 读出来是 `""`
- 当时 `0.x` 构建的 `channel` 是 `"alpha"`
- 两者不一致 → 更新器直接忽略，不会提示更新

1.1.0 回到 `1.x` 正式线后，`channel` 机制继续保留，用来区分历史预发布与
`stable` 正式版，以及以后可能出现的 beta / 独立开发通道。

> 注意：旧 `v1.0.0` 发行包本身也不带 `channel` 字段，更新器按通道不一致处理，
> 不会自动把它升级到 1.1.0。若要给仍在使用 1.0.0 的用户推送自动升级，需要单独
> 兼容旧通道，不能只依赖本节的通道规则。

**这条隔离是双向的**：没有 `channel` 的旧客户端看到带 `channel` 的新清单时因不一致而忽略；
新客户端看到没有 `channel` 的远端清单时同样忽略。

---

## 与历史 `v1.0.0` 的关系

- `desktop-dev` 线从 `main` 的 `v1.0.0` 分出，在 `0.x` 预发布版本上继续开发；
  **1.1.0 是它合并回 `main` 后的第一个正式版**，版本号延续 `1.0.0` 主线，
  不是从 1.0 退回 0.x，也不是另一条互不相关的发布线。
- 旧的 `v1.0.0` release 和 tag 保留在历史里，不再单独维护；它的
  `latest.json` 没有 `channel` 字段这一事实仍由 `desktop/updater.py` 兼容
  （对应的 `test_legacy_release_without_channel_is_ignored` 回归测试保留）。
- 删除相关测试或兼容注释前请先读完这一节。

---

## 发版流程

```bash
# 1. 改版本号（唯一来源；main 不保留 desktop/CHANNEL 覆盖文件）
echo 1.1.0 > desktop/VERSION

# 2. 在 web/src/changelog.ts 里维护最新一条（「关于」窗口会显示它）
#    写的是用户能观察到的行为，不写实现细节；version 与 desktop/VERSION 一致

# 3. 跑一遍检查
cd server && pytest && ruff check .
cd ../web && npm run build && npm run lint

# 4. 打包（生成完整包 + 小更新包 + latest.json）
cd .. && python desktop/build.py --zip

# 5. 打 tag 并推送（版本号为 1.1.0 时）
git tag "v$(cat desktop/VERSION)"
git push origin main --tags

# 6. 在 GitHub 上基于 main 创建 Release，上传 dist/ 下的三个产物
#    KagamiStudio-win64.zip
#    kagami-app-1.1.0.zip
#    latest.json
```

⚠️ **第 6 步必须把 `latest.json` 作为 release 资产上传** ——
更新器读的是 `releases/latest/download/latest.json`，没有这个文件就不会提示更新。
正式版 Release 不要勾选 prerelease。

---

## 安卓包的版本号

`tablet/android/app/build.gradle` 在构建时读同一个 `desktop/VERSION`：

```groovy
versionName = kagamiVersion                                  // 1.1.0
versionCode = major*10000 + minor*100 + patch                // 10100
```

**不要**在这里硬编码版本号。历史上它曾经是写死的 `0.1.0-alpha.2`，
和桌面版完全对不上。

`versionCode` 由版本号算出来，保证单调递增，不会出现「装不上去，因为版本比已装的低」。

---

## 相关文件

| 文件 | 作用 |
|---|---|
| `desktop/VERSION` | 版本号唯一来源 |
| `desktop/build.py` | 由 VERSION 推导 CHANNEL，写进 `version.json` / `latest.json` |
| `desktop/CHANNEL` | 可选的分支通道覆盖；1.1.0 合并到 main 时已移除 |
| `web/vite.config.ts` | 构建时注入 `__APP_VERSION__`（「关于」显示它） |
| `tablet/android/app/build.gradle` | 构建时读 VERSION 生成 versionName / versionCode |
| `desktop/updater.py` | 读远端 `latest.json`，比对版本和通道 |
| `web/src/changelog.ts` | 更新日志（App 内显示） |
