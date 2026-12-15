# 多平台可行性验证

这个仓库的版本名是「多平台」，本文记录**实际验证过什么、怎么验证的、还差什么**。
所有结论都对应一次可复现的命令，不是「应该可以」。

## 结论

| 平台 | 状态 | 依据 | 缺口 |
|---|---|---|---|
| **Windows x64** | ✅ 已验证 | 0.2.3 安装包构建成功并跑过冒烟测试：节拍 92 拍、分轨 6 轨（bass/drums/guitar/other/piano/vocals）14.9 s | 0.2.5 的包尚未重打 |
| **Linux x86_64** | ✅ 脚本与关键代码已验证 | 9 个脚本在 Ubuntu 22.04 / Python 3.10 下编译通过；`memory.py`、`launch_io.py` 实跑通过；0.2.3 的 deb / rpm / AppImage 产物齐全 | 0.2.5 包未构建；GUI 运行未在本机验证 |
| **Android arm64** | ✅ 真实构建通过 | `gradlew assembleDebug` → `app-debug.apk` 44.0 MB | release 需签名；debug 包不含 109 MB 模型，本机分轨不可用 |
| **macOS** | ❌ 不支持 | `desktop/` 下只有 `build.py`（Windows）、`build-linux.py`、`build-deb.py`、`build-rpm.py` | 没有任何 macOS 打包脚本 |
| **浏览器** | ✅ | 日常开发与全部界面功能都在浏览器里验证 | — |

## Linux

### 验证环境

WSL2 里的 **Ubuntu 22.04.5 / Python 3.10.12**。同一台机器上还装了 Debian、
AlmaLinux 8/9/10、Fedora 44/45、openSUSE Leap 16.1 / Tumbleweed —— 与
[`LINUX-INSTALL.md`](LINUX-INSTALL.md) 里列的发行版矩阵对得上。

### 1. 构建与启动脚本可编译

```
python3 -m py_compile desktop/{build-linux,build-deb,build-rpm,linux_common,make-release,launch_io,launcher,updater}.py tools/run-app-local.py
```

九个全部 OK，没有 Windows-only 的语法或导入。

### 2. 内存墙在 Linux 上真跑

`server/app/memory.py` 只用标准库，可以直接在 Linux 上跑：

```
platform      : linux 3.10.12
system_memory : (total 15859 MB, avail 14928 MB)     ← /proc/meminfo 的 MemAvailable
self_rss      : 11.9 MB                              ← /proc/<pid>/statm
pid rss       : 11.86 MB
dead pid rss  : None                                 ← 取不到返回 None，不抛异常
footprint     : 11.9 MB（死子进程已自动清理: True）
snapshot keys : ['available_mb', 'children', 'footprint_mb', 'self_mb', 'total_mb', 'wall']
wall          : enabled=False limit=0.0 recommended=7930
check_once    : 占用 500 MB 超过上限 100 MB，已取消 1 个分轨任务
```

推荐值 7930 MB = min(12288, 15859 / 2)，符合设计。

### 3. 启动器的数据目录

```
IS_WIN/IS_LINUX/IS_MAC : False True False
data_dir (默认)        : /home/ynr/.local/share/KagamiStudio   ← XDG 规范
data_dir (覆盖)        : /tmp/kagami-x                          ← KAGAMI_DATA_DIR
data_dir (XDG)         : /tmp/xdg/KagamiStudio                  ← XDG_DATA_HOME
```

### 4. 已发布的 Linux 产物（0.2.3）

| 文件 | 大小 |
|---|---|
| `kagami-studio_0.2.3-1_amd64.deb` | 126.3 MB |
| `kagami-studio-models_0.2.3-1_amd64.deb` | 563.4 MB |
| `kagami-studio-0.2.3-1.x86_64.rpm` | 142.2 MB |
| `kagami-studio-models-0.2.3-1.x86_64.rpm` | 592.2 MB |
| `KagamiStudio-0.2.3-x86_64.AppImage` | 873.9 MB |

## Android

### 环境

| 项 | 值 |
|---|---|
| Android SDK | `%LOCALAPPDATA%\Android\Sdk`（platforms: android-35、android-37.0；build-tools 34.0.0 / 36.0.0） |
| Gradle | 8.11.1（已缓存），AGP 8.7.2 |
| compileSdk / targetSdk / minSdk | 35 / 35 / 24 |
| JDK | 21（见下面「修掉的问题」） |

### 构建过程

```bash
cd tablet
npx cap sync android          # 从 web/dist 生成 assets，识别到 @capacitor/filesystem@7.1.9
cd android
./gradlew assembleDebug
```

结果：**BUILD SUCCESSFUL**，`app/build/outputs/apk/debug/app-debug.apk` **44.0 MB**。

包内实测：

- `lib/arm64-v8a/libonnxruntime.so` 34.6 MB、`libonnxruntime4j_jni.so` 0.1 MB
- `assets/public/index.html`（网页已同步进去）
- **没有 `.onnx` 模型** —— 所以这个 debug 包能启动界面，但「本机分轨」不可用

## 修掉的问题：Android 构建被硬编码的 JDK 路径锁死

`tablet/android/gradle.properties` 里原本有一行：

```
org.gradle.java.home=C:/Program Files/Java/jdk-21.0.12.1
```

这是**被跟踪的文件**，换一台机器、CI、macOS、Linux 上该路径都不存在，Gradle 会直接报错
「Java home supplied is invalid」。也就是这条配置让安卓构建只能在这一台机器上成立。

实测这句话不是可有可无的：本机 PATH 上是 **JDK 26**，去掉后构建立刻失败：

```
Execution failed for task ':capacitor-android:compileDebugJavaWithJavac'.
> Could not resolve all files for configuration ':capacitor-android:androidJdkImage'.
  > Error while executing process C:\Program Files\Java\jdk-26.0.2.1\bin\jlink.exe ...
```

AGP 8.7.2 在 `jlink` 阶段处理 `core-for-system-modules.jar` 时与 JDK 26 不兼容。

**解决办法**：把这条设置从仓库移到用户级 `~/.gradle/gradle.properties`，
仓库里只留注释说明要求。现在重新 `assembleDebug` 仍然 `BUILD SUCCESSFUL`。

> 换机器时：默认 JDK 若是 24 以上，在自己家目录的 `.gradle/gradle.properties` 里补一行
> `org.gradle.java.home=<JDK 17–23 的路径>` 即可，不影响仓库。

## 代码层面的平台分支

| 位置 | 平台差异 | 验证情况 |
|---|---|---|
| `server/app/memory.py` | Windows 用 `GlobalMemoryStatusEx` / `psapi`；Linux 读 `/proc`；macOS 调 `sysctl`/`vm_stat` | Windows ✅、Linux ✅、macOS 未验证 |
| `desktop/launch_io.py` | 数据目录：`%LOCALAPPDATA%` vs `XDG_DATA_HOME`；弹窗：MessageBoxW vs zenity/kdialog/xmessage | Linux ✅、Windows ✅ |
| `server/app/separate.py` | 子进程用 `sys.executable` + 脚本绝对路径，不依赖 shell | 平台无关，Windows 实测 |
| `server/app/model_paths.py` | 模型目录：`KAGAMI_MODELS` 或 `server/` | 平台无关 |
| 前端 | 纯 Web；Capacitor 插件只用于平板文件系统 | 浏览器 ✅ |

## 还没验证的部分（风险清单）

1. **macOS 完全没有打包**。前端在 Safari 里能用，但没有 `.app` / `.dmg` 产出。
2. **Linux GUI 运行未在本机验证**。AppImage 需要 FUSE 与桌面环境；本机只有 WSL 命令行，
   只能验证脚本与纯 Python 逻辑。0.2.3 的包在真实发行版上装过（见 `LINUX-INSTALL.md`），
   但那是上一版的结论。
3. **Android release 包未验证**。`assembleRelease` 需要 keystore（按设计不入库），
   本次只打了 debug 包。
4. **平板的「本机分轨」未验证**。它需要 109 MB 的 `htdemucs6s_trunk.onnx` 进 assets，
   gitignore 排除了，本次构建没有放进去。
5. **0.2.5 的 Windows 与 Linux 包都还没重打**。当前 `desktop/dist` 是 0.2.3 的产物。
