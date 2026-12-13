# 版本方案

## 一句话

**版本号只有一个来源：仓库根目录的 `desktop/VERSION`。**
网页、Windows 包、安卓 APK、「关于」窗口、自动更新清单，全部从它推导出来。

---

## 版本号规则

采用 `主版本.次版本.修订号`，但**当前处于 0.x 预发布阶段**：

| 范围 | 含义 | 稳定性承诺 |
|---|---|---|
| `0.x.y` | alpha，内部测试 | **无**。功能、数据格式、工程文件结构都可能变 |
| `1.0.0` 起 | 正式版 | 工程文件向后兼容，除非在更新日志里明确说明 |

**1.0 之前不做兼容承诺。** 更新日志里每个版本都会写明是否影响已有工程。

---

## 发布通道（channel）

`latest.json` 和 `app/version.json` 里都有一个 `channel` 字段：

```json
{ "version": "0.2.3", "channel": "alpha", "deps": "..." }
```

规则：**只有通道一致时，更新器才会考虑升级。**

```
0.x  → channel = "alpha"
1.x+ → channel = "stable"
```

这个字段由 `desktop/build.py` 根据版本号自动算出来，不需要手工维护。

**分支可以覆盖它**：`desktop/CHANNEL` 存在（一行纯文本）就以它为准。
`desktop-dev` 分支就是靠这个把自己和主线隔开的：

```
main          → channel = "alpha"        （按 major < 1 自动推导）
desktop-dev   → channel = "desktop-dev"  （desktop/CHANNEL 指定）
```

两条线的用户只会看到自己通道内的更新，不会互相被提示升级。
前端「关于」里的通道标签也从同一个文件注入（`vite.config.ts` → `__APP_CHANNEL__`）。

### 为什么要有这个字段

2026-12-06 曾发布过一个标着 **`v1.0.0`** 的 GitHub Release。
后来版本方案改回 `0.x`，于是当前开发线（`0.2.x`）和那个 release 之间出现了
**版本号倒挂**：`(1,0,0) > (0,2,3)`，更新器会把 1.0.0 当作「新版本」推给 0.2.x 的用户，
实质上是一次**降级**。

`channel` 字段解决了这个问题：

- 那个 `v1.0.0` release 的 `latest.json` 里**没有** `channel` 字段 → 读出来是 `""`
- 当前版本的 `channel` 是 `"alpha"`
- 两者不一致 → 更新器直接忽略，不会提示更新

**这条隔离是双向的**：旧版本的客户端读不到新版本的 `latest.json`（它没这个字段），
新版本的客户端也读不到旧版本（通道不符）。两条线互不可见。

---

## 与历史 `v1.0.0` 的关系

**明确声明：**

- 当前的 `0.x` 开发线与那个 `v1.0.0` release **没有版本继承关系**。
  不是「从 1.0 退回到 0.x」，而是两条独立的发布线。
- 那个 release 及 tag **暂不删除**（会伤害已经下载过的用户），但**不再维护**，
  也不作为任何代码、文档、更新判断的依据。
- 与相关方协商一致后，大概率会把 `v1.0.0` 的 release 和 tag 一并下架。
  届时 `channel` 机制继续保留，用来隔离以后可能出现的 beta / stable。

代码里唯一「知道」这段历史的地方是 `desktop/updater.py` 的一段注释和
`server/tests/test_updater.py` 里的 `test_legacy_release_without_channel_is_ignored`。
**删掉它们之前请先读完这一节。**

---

## 发版流程

```bash
# 1. 改版本号（唯一来源）
echo 0.2.4 > desktop/VERSION

# 2. 在 web/src/changelog.ts 里加一条（「关于」窗口会显示它）
#    写的是用户能观察到的行为，不写实现细节

# 3. 跑一遍检查
cd server && pytest && ruff check .
cd ../web && npm run build && npm run lint

# 4. 打包（生成完整包 + 小更新包 + latest.json）
cd .. && python desktop/build.py --zip

# 5. 打 tag 并推送
git tag "v$(cat desktop/VERSION)"
git push origin main --tags

# 6. 在 GitHub 上创建 Release，上传 dist/ 下的三个产物
#    KagamiStudio-win64.zip
#    kagami-app-<版本>.zip
#    latest.json
```

⚠️ **第 6 步必须把 `latest.json` 作为 release 资产上传** ——
更新器读的是 `releases/latest/download/latest.json`，没有这个文件就不会提示更新。

---

## 安卓包的版本号

`tablet/android/app/build.gradle` 在构建时读同一个 `desktop/VERSION`：

```groovy
versionName = kagamiVersion                                  // 0.2.3
versionCode = major*10000 + minor*100 + patch                // 203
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
| `web/vite.config.ts` | 构建时注入 `__APP_VERSION__`（「关于」显示它） |
| `tablet/android/app/build.gradle` | 构建时读 VERSION 生成 versionName / versionCode |
| `desktop/updater.py` | 读远端 `latest.json`，比对版本和通道 |
| `web/src/changelog.ts` | 更新日志（App 内显示） |
