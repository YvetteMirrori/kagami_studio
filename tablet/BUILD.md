# 构建与打包

当前版本：**0.1.0-alpha.1**（versionCode 4）

改完 `web/src` 下的 UI 之后，跑这一条命令就能重新打包：

```powershell
cd tablet
.\build.ps1            # 只打包（debug）
.\build.ps1 -Install   # 打包 + 安装到连接的平板 + 启动
.\build.ps1 -Clean     # 清理后重新打包（改过依赖时用）
```

脚本做三件事：`npm run build` → `cap sync android` → `gradlew assembleDebug`。
大约 10 秒（增量）到 45 秒（clean）。

### 出正式包（release）

```powershell
cd tablet\android
gradlew.bat assembleRelease
# 产物：app\build\outputs\apk\release\app-release.apk
```

release 包用 `android/kagami-release.keystore` 签名，凭据在 `android/keystore.properties`：

| 项 | 值 |
|---|---|
| 密钥库 | `android/kagami-release.keystore` |
| 别名 | `kagami` |
| 库口令 / 密钥口令 | `kagami2024` |

> ⚠️ **重新打包必须用同一个密钥**，否则覆盖安装会失败（签名不一致）。
> 换机器前记得备份这两个文件。
>
> ⚠️ debug 包和 release 包**签名不同，不能互相覆盖**。从 debug 换到 release 时
> 必须先 `adb uninstall studio.kagami.tablet`。卸载会清掉 App 私有目录里解出来的模型，
> 但下次启动分轨时会自己从 assets 再解一次（约 1.4 秒），不用管。

**如果 `build.ps1` 跑不了**，通常是 PowerShell 执行策略的问题：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tablet\build.ps1
```

也可以用 `cmd`：

```
cd tablet
npm --prefix ..\web run build
npx cap sync android
cd android && gradlew.bat assembleDebug
```

---

## 产物

| 文件 | 说明 |
|---|---|
| `Kagami-Studio-0.1.0-alpha.1-arm64.apk` | **当前发布包**（104 MB，已签名，含内置模型） |
| `tablet\android\app\build\outputs\apk\release\app-release.apk` | release 构建输出 |
| `tablet\android\app\build\outputs\apk\debug\app-debug.apk` | debug 构建输出 |

APK 只含 **arm64-v8a**（小米平板 2405CRPFDC、红米 K70 Ultra 都是这个 ABI）。
如果要兼容 32 位设备，把 `tablet/android/app/build.gradle` 里的
`abiFilters 'arm64-v8a'` 删掉或加上 `'armeabi-v7a'`，体积会再大 ~40 MB。

### 模型已经内置

`android/app/src/main/assets/htdemucs6s_trunk.onnx`（109 MB 原始，APK 里压缩后约 62 MB）
被打进 APK，**不需要再手动 push**。

首次运行分轨时，原生侧会把模型解到 App 私有目录（约 1.4 秒），之后直接用。

| 行为 | 说明 |
|---|---|
| 正常情况 | 用解出来的那份（`/data/data/…/files/htdemucs6s_trunk.onnx`） |
| 想换模型调试 | 往外部目录 push 一份同名文件，会**优先用它** |

外置路径：`/sdcard/Android/data/studio.kagami.tablet/files/htdemucs6s_trunk.onnx`

**安装时如果报 `INSTALL_FAILED_USER_RESTRICTED`**：MIUI/HyperOS 的 USB 安装限制，
平板上会弹「USB 文件传输提示」，点掉「我知道了」再重装一次就行。

---

## 改 UI 时可能碰到的

**后端地址是编译期写死的**

`build.ps1` 用 `-Api` 参数注入，默认 `http://localhost:18765`（配合
`adb reverse tcp:18765 tcp:18765`）。换后端地址：

```powershell
.\build.ps1 -Api 'http://192.168.1.104:18765' -Install
```

**Capacitor 的静态资源在 `android/app/src/main/assets/public/`**

这个目录是 `cap sync` 生成的，不要手改，下次构建会被覆盖。改东西一律改 `web/src`。

**原生代码在 `tablet/android/app/src/main/java/studio/kagami/tablet/`**

| 文件 | 职责 |
|---|---|
| `MainActivity.java` | 注册插件、申请通知权限、装 COOP/COEP 客户端 |
| `OnnxBenchPlugin.java` | 插件入口：`benchmark` / `separate` / `cancel` / `debug` |
| `SeparationService.java` | 分轨前台服务 + 进度通知 |
| `Separator.java` | 分段流水线（滑动窗口 + 重叠相加 + 原子落盘） |
| `DemucsDsp.java` | STFT / iSTFT，和 demucs 逐位对齐 |
| `WavIo.java` | WAV 读写（PCM16/24、float32） |
| `CoopCoepWebViewClient.java` | 跨源隔离响应头（等 WebView 152 生效） |

---

## 当前功能状态

### 已验证可用

| 功能 | 说明 |
|---|---|
| 导入音频、播放、七个编辑器页 | 沿用原有能力 |
| 一键扒歌（走 PC 后端） | 需要 PC 后端在跑 |
| **本机分轨（端侧）** | 分析菜单 →「本机分轨」，六轨，前台服务，可取消 |
| 性能基准 | 分析菜单 →「性能基准」，比较本机推理和 PC 后端 |
| 保存工程（**不含分轨**） | 文件 →「另存为（不含分轨，文件小）」 |
| 自动存档/恢复 | 崩溃或重启后自动恢复上次工程 |
| 导出混音 / 导出分轨 | 调音台每个通道的「导出」 |
| 录音、导入导出歌词 | 沿用原有能力 |
| **测试模式（后台记录日志）** | 个性化 → 测试，见下一节 |
| **明暗主题** | 个性化 → 主题 |
| **快速功能区** | 菜单栏竖线右侧，可在个性化里自选（默认撤销/重做） |

### 测试模式（alpha_0.0.1 新增）

入口：**Kagami/Studio → 个性化 → 测试 → 测试模式**

打开后：

- 接管 `console.log / info / warn / error`
- 监听未捕获异常（`error`）和未处理的 Promise（`unhandledrejection`）
- 记录写入 `localStorage`（键 `kagami.testLogs`），**App 被系统杀掉后重启仍在**
- 环形缓冲 400 条，满了丢最旧的

查看：**个性化 → 查看日志**。面板里有：

| 按钮 | 作用 |
|---|---|
| 全部 / 只看错误 | 过滤 |
| 复制全部 | 复制到剪贴板（贴到聊天里最快） |
| 导出文件 | 存成 `.txt`（WebView 里可能被拦，优先用复制） |
| 清空 | 清掉所有记录 |

关闭测试模式后立即解除 console 接管，开销归零；**已记录的内容不会被清除**。

### 已知限制

| 问题 | 影响 | 规避 |
|---|---|---|
| **保存含分轨的工程会 OOM** | 7 条 60 秒轨道就爆（渲染进程要同时在内存里编码 WAV + 打 ZIP） | 用「另存为（不含分轨）」 |
| 导出峰值削波 | 16-bit 输出峰值到 1.0000 | 调低主输出音量再导出 |
| 端侧分轨较慢 | 285 秒歌约 15 分钟（设备内存紧张时更慢） | 属正常，可切后台 |
| WebView 无 SharedArrayBuffer | 影响 bench 页里的 WASM 多线程（本机分轨走原生，不受影响） | 等 WebView 152 或不用 |

### 端侧分轨的实测数据

| 项目 | 结果 |
|---|---|
| 模型 | htdemucs_6s，109 MB ONNX |
| 优化线程数 | **4**（8 线程反而慢 2 倍，这颗 SoC 是 4×A78 + 4×A55） |
| 单段推理（7.8 秒音频） | 约 6 秒 |
| 完整流程 | 285 秒歌约 15 分钟；60 秒歌约 2 分钟 |
| 数值正确性 | 与 PC 的 PyTorch 实现相关系数 0.9998–0.99997 |
| 人声串音 | 1.88%（项目原模型 1.72%，UVR 28MB 是 4.42%） |

模型已内置在 APK 里，装到任何设备都能直接用「本机分轨」，不需要额外推文件。

需要临时换一个模型时，往外部目录放同名文件即可（会优先于内置的）：

```
adb push 你的模型.onnx /sdcard/Android/data/studio.kagami.tablet/files/htdemucs6s_trunk.onnx
```

---

## 后台与调试

**启动 PC 后端**

```powershell
cd server
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 18765
```

**把后端端口映射到平板**（USB）

```powershell
adb reverse tcp:18765 tcp:18765
```

**驱动平板 App 里的 WebView**（自动化测试用）

```powershell
adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>
.\cdp.ps1 -Expr "document.title"
.\inject-file.ps1 -Path "/sdcard/.../song.wav"   # 给 <input type=file> 塞文件
```

socket 名用 `adb shell cat /proc/net/unix | grep webview_devtools` 查。

**注意**：`build.ps1` 和 `inject-file.ps1` 必须保持**纯 ASCII**。
PowerShell 5.1 按 ANSI 读 .ps1，中文注释会让解析器报奇怪的语法错误。
