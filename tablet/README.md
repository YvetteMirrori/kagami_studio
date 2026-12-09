# kagami_studio · 平板端（Capacitor）

把 `web/` 装进一个 Android WebView，算力仍然走 PC 上的 `server/`。

定位是 **PC 扒歌 → 平板练唱**：PC 上完成导入、识别、分轨、定调、歌词打点，平板上播放、降调、跟唱、看音高线。

---

## 1. 结构

```
tablet/
├── capacitor.config.json   appId、webDir、https://localhost + 允许明文
├── www/index.html          能力探针页（当前 webDir 指向它）
├── probe-server.py         探针用的最小后端（只用标准库）
└── android/                Capacitor 生成的原生工程
```

`www/` 只是探针。接入真正界面时把 `webDir` 改成 `../web/dist`，先构建 `web/`：

```powershell
cd web
npm install
$env:VITE_KAGAMI_API = "http://192.168.1.104:18765"   # PC 的地址，见下
npm run build
cd ../tablet
npx cap sync android
```

`VITE_KAGAMI_API` 为空时前端用相对路径，桌面版和 `vite dev` 的行为完全不变。

## 2. 构建

本机 PATH 上的 `java` 是 26、Studio 自带的是 25，AGP 8.7 / Gradle 8.11 都不支持，所以
`android/gradle.properties` 里固定了 JDK 21。命令行构建：

```powershell
$env:JAVA_HOME = 'C:\Program Files\Java\jdk-21.0.12.1'
cd tablet/android
.\gradlew.bat assembleDebug
```

产物：`tablet/android/app/build/outputs/apk/debug/app-debug.apk`

## 3. 连接平板

**USB**（本项目用这个）

1. 平板：设置 → 关于平板电脑 → 连点「版本号」7 次
2. 开发者选项 → 打开「USB 调试」
3. 插线，平板上弹「允许 USB 调试吗」→ 勾选「始终允许」→ 允许
4. `adb devices` 里状态从 `unauthorized` 变成 `device` 就成功

Android Studio 里：运行配置的设备下拉里会直接出现 `Redmi Pad Pro`；看不到就用
`Tools → Troubleshoot Device Connections`。

**无线**（Android 11+）

开发者选项 → 无线调试 → 使用配对码配对设备，然后：

```powershell
adb pair <平板IP>:<配对端口>      # 输入平板上显示的 6 位码
adb connect <平板IP>:5555
```

## 4. 平板怎么访问 PC 的后端

**注意**：这台平板的 WiFi 是 `10.103.152.x`，PC 是 `192.168.1.x`，**不同网段，ping 不通**。
所以先走 USB 隧道，不依赖网络环境：

```powershell
adb reverse tcp:18765 tcp:18765
```

之后平板访问 `http://localhost:18765` 就转发到 PC 的 `localhost:18765`。
探针页的地址框已经默认填了这个。

要让 WiFi 直连也能用，需要把 PC 和平板放到同一个网段。

启动探针后端（不需要 torch / fastapi）：

```powershell
python tablet/probe-server.py --port 18765
```

## 5. 探针实测结果

设备：**Redmi Pad Pro（2405CRPFDC）**，Android 16 / SDK 36，arm64-v8a，5.6 GB 内存，
1600×2560 屏（≈1280×800 dp），WebView 151.0.7922.199。

| 项目 | 结果 | 含义 |
|---|---|---|
| `isSecureContext` | **是** | Capacitor 的 `https://localhost` 提供安全上下文 |
| **AudioWorklet** | **可用**，`addModule` 成功 | Flex 变速不变调、跟唱录音的前提成立 |
| AudioContext | 48000 Hz，baseLatency 3.0 ms | 低延迟够用 |
| 麦克风 | 授权成功，48 kHz 单声道 | 跟唱录音可用 |
| 后端连通（USB 隧道） | 18 ms | — |
| 上传吞吐 | **24.9 MB/s**（8 MB / 0.32 s） | 分轨上传 85 MB ≈ 3.4 s，下载 254 MB ≈ 10.2 s |
| JS 堆上限 | **1459 MB** | — |
| 内存压测 | 连续分配 **1020 MB 无 OOM** | 6 轨 4 分钟歌需 508 MB，余量充足 |

结论：之前担心的两个硬点都过了。

- AudioWorklet 需要的安全上下文 —— Capacitor 默认就满足，不用额外折腾。
- 分轨的 508 MB 内存 —— 实测能到 1020 MB，不是瓶颈。

### 5.1 真实界面端到端验证

`webDir` 指向 `../web/dist` 之后，整套界面在平板上跑通：

| 环节 | 结果 |
|---|---|
| 界面渲染 | 菜单栏 / 控制条 / 检查器 / 编排区 / 全局轨 / 七个编辑器页签 / 调音台 全部在 1280×800 内放下 |
| edge-to-edge | **踩坑并修复**：Capacitor 7 的 `adjustMarginsForEdgeToEdge` 默认 `disable`，菜单栏会钻到状态栏下面；设成 `force` 后正常 |
| 上下白条 | **踩坑并修复**：内缩后露出的窗口背景是主题默认的白色；主题里显式给深色后正常（见 5.1.1） |
| 文件选择器 | `com.android.documentsui.picker.PickActivity` 正常调起，`content://` URI 能读 |
| 导入音频 | `已导入「test-tone.wav」（6.0 秒）`，检查器显示长度 `6.00 秒 · 约 3 小节`，轨道、调音台通道、编排区片段都建立 |
| 播放 | 时间从 `0:00.000` 走到 `0:02.988`，播放头移动，调音台和主输出电平表有信号 |
| 运行时 | 无崩溃、无 JS 异常；Tone.js v15.1.22 正常初始化 |
| API 链路 | 探针后端收到 `GET /api/ping`、`OPTIONS + POST /api/analyze/beats`、`OPTIONS + POST /api/separate` —— 说明 `apiUrl()`、CORS 预检、USB 隧道、二进制 POST 全通 |
| 失败处理 | 端点不存在时状态栏正确显示 `一键扒歌没有成功。没成功：识别速度：not found；分轨：not found` |

### 5.1.1 上下两条白杠

`adjustMarginsForEdgeToEdge=force` 让 WebView 内缩一圈，状态栏和底部导航栏那两条露出的是**窗口背景**。
`AppTheme.NoActionBar` 继承 `Theme.AppCompat.DayNight.NoActionBar`，系统在亮色模式下这个背景是白的，
于是上下各多出一条 `#FAFAFA`。

修法是给主题显式定深色（取界面里菜单栏的 `#1F2024`）：

- `res/values/colors.xml` 新增 `kagami_bg = #1F2024`
- `AppTheme.NoActionBar` 加 `android:windowBackground`、`statusBarColor`、`navigationBarColor`，
  并把 `windowLightStatusBar`、`windowLightNavigationBar` 设为 `false`（深底浅图标）
- 顺手把启动画面从 `@drawable/splash`（纯白 480×320 PNG）换成同色背景，避免启动闪白

修复后像素取样确认：顶部 `y=0..60`、底部 `y=1570..1599`、四角全部 `#1F2024`。

## 5.2 真实后端与 GPU

本机显卡 **NVIDIA GeForce RTX 4070 Laptop**（8 GB，compute capability 8.9，驱动 621.40）。

### 5.2.1 装环境

系统上只有 Python 3.14，torch 装不了，用新版 `py` 安装管理器补 3.12：

```powershell
py install 3.12
cd server
py -3.12 -m venv .venv
.venv\Scripts\python.exe -m pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu128
.venv\Scripts\python.exe -m pip install -r requirements.txt
```

装完 `torch 2.11.0+cu128 / torchaudio 2.11.0+cu128`，CUDA 12.8，site-packages 约 4.35 GB。

### 5.2.2 起后端

```powershell
cd server
.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 18765
```

`--host 0.0.0.0` 让平板既能走 `adb reverse` 的 `localhost:18765`，也能直接走局域网 `192.168.1.104:18765`。

自测脚本（只用标准库 + numpy）：

```powershell
.venv\Scripts\python.exe test-backend.py --wav 某首歌.wav --seconds 60 --only beats,chords,onsets,pitch
.venv\Scripts\python.exe test-backend.py --wav 某首歌.wav --seconds 0 --only separate --model htdemucs_6s
```

### 5.2.3 GPU 实测（60 秒音频，热态）

| 端点 | 后端耗时 | device | 结果 |
|---|---|---|---|
| `/api/analyze/beats` | **2.25 s** | **cuda** | 79 拍 / 28 小节首拍 |
| `/api/analyze/chords` | **0.28 s** | CPU | 22 段和弦，识别为 Gm |
| `/api/analyze/onsets` | **0.43 s** | CPU | 149 个瞬变 |
| `/api/analyze/pitch` | 35.1 s | **cuda** | 6001 帧（10 ms 帧率） |

注意 `chords` 首次调用是 **85 s**，第二次 **0.28 s** —— 差在 numba 的 JIT 编译，不是模型慢。

### 5.2.4 分轨实测（4 分 19 秒的歌）

| 项目 | 结果 |
|---|---|
| 上传 | 87.2 MB / 0.23 s（本机回环） |
| 分轨 | **187.47 s**，`device=cuda` |
| 输出 | 6 轨：drums / bass / other / vocals / guitar / piano |
| 下载单轨 | 43.6 MB / 0.07 s |

**约 0.72× 实时**。期间 GPU 利用率只有 **39%**、功耗 22 W，说明显存和算力都还有余量，
瓶颈更可能在 `apply_model` 的 CPU↔GPU 搬运（`split=True, overlap=0.25`）或 CPU 侧的预处理。

### 5.2.5 平板端到端

点「一键扒歌」后，后端收到完整体请求序列并全部 200：

```
POST /api/analyze/beats?sr=44100     200
POST /api/analyze/chords?sr=44100    200
POST /api/analyze/onsets?sr=44100    200
POST /api/analyze/pitch?sr=44100     200
POST /api/separate?model=htdemucs_6s 200
```

平板上状态栏显示「一键扒歌完成：已分成六轨（主轨已静音）；人声音高线已识别」，
调音台出现 7 条通道（原曲 + 六轨 + 主输出）。

唯一没成功的是「应用速度（拍点太少）」—— 当时测的是 6 秒正弦扫频，本来就没有鼓点。

### 5.2.6 性能优化（最终实测）

跑基准时发现，之前那几个「慢」的结论**大部分不是推理慢，是加载慢**：

| 问题 | 实测 | 根因 |
|---|---|---|
| 分轨端点 187 s | 推理只占 **8.56 s** | `get_model()` 里 HuggingFace 检查连不上的话要重试 5 次到 socket 超时，**161 s** |
| 和弦端点 85 s | 第二次 **0.28 s** | numba 首次 JIT 编译 |
| 音高端点 35 s | 跑热后 **4.92 s / 60 秒音频** | torchcrepe 首次加载 + CUDA 上下文 |

改动：

1. **`separate.get_model` 改成离线优先**：先按 `HF_HUB_OFFLINE=1` 加载（模型已缓存时 2.5 s），
   失败再加回联网，让第一次使用仍能正常下载。161 s → **2.5 s**。
2. **分轨开 `cudnn.benchmark` + `overlap` 0.25 → 0.10**：259 秒整曲 8.56 s → **6.51 s**（1.31×）。
   和原结果的 RMS 差约 **-41 dB**，比 `overlap=0` 安全得多（后者会在段间留接缝）。
3. **新增 `app/warmup.py`，服务启动时后台预热**：CUDA 上下文、librosa/numba、和弦 BTC 模型、
   CREPE、Beat This!、demucs 全部提前跑热。用户点「一键扒歌」时不再等下载和 JIT。
   设 `KAGAMI_WARMUP=0` 可关闭（不想让服务常驻显存时有用）。

`overlap=0` 虽然能到 1.88×，但差异升到 -41.8 dB 且会产生段间接缝，没有采用。
`fp16` 和 `segment` 参数在这个版本的 demucs 上都不可用（前者报 dtype 不匹配，后者报形状错误）。

#### 关于 `cudnn.benchmark`：开了反而更慢

一开始为了分轨快 7% 打开了 `torch.backends.cudnn.benchmark = True`，结果**音高端点第一次请求
从 3 秒变成 44 秒**。原因是 cuDNN 的算法搜索按**输入形状**缓存，而 CREPE 的批次大小随歌曲
长度变化 —— 换一首不同长度的歌就要重新搜索 40 秒以上。分轨的段长是固定的，所以只有它受益。

结论：**不开**。7% 不值得换来每首新歌 40 秒的停顿。这一条也写进了 `separate.py` 的注释。

另外，预热**必须真跑一次推理**，只加载模型不够 —— 只加载的话，cuDNN / CUDA kernel 的首次
初始化仍然算在用户第一次点击上（实测预热耗时从 6.9 秒变成 57.4 秒，但用户侧从 44 秒变成 3 秒）。

#### 最终数据（GPU 空闲、预热完成后，259 秒整曲）

| 端点 | 优化前 | **现在** | 倍数 |
|---|---|---|---|
| `beats` | 581 s | **0.77 s** | 754× |
| `chords` | 85 s | **0.81 s** | 105× |
| `onsets` | 5.06 s | **1.16 s** | 4.4× |
| `pitch` | 35 s | **13.2 s** | 2.7× |
| `separate` | 187 s | **5.46 s** | 34× |

- 启动预热：**7.1 s**，之后常驻显存 **2535 MiB**（CUDA 上下文 + CREPE + Beat This!）
- 预热后的**第一次**请求（60 秒音频）：beats 0.37 s / chords 0.23 s / onsets 0.33 s / **pitch 3.18 s**
- 平板上点「一键扒歌」（6 秒素材、含全部分轨回传）：**13.2 s** 走完全流程

## 5.3 平板端功能测试（逐项实测）

用 Chrome DevTools 协议（`cdp.ps1`）在 WebView 里直接操作 DOM，比屏幕坐标可靠
——`adb shell input tap` 的坐标要换算状态栏偏移，菜单项经常点不中。

| 功能 | 结果 | 说明 |
|---|---|---|
| 导入音频 | ✅ | `<input type=file>` → `documentsui` 选择器 → 解码 |
| 播放 / 传输栏 | ✅ | 电平表有信号 |
| 一键扒歌（真实 GPU 后端） | ✅ | 13.2 秒完成六轨 + 音高线 |
| **保存工程（含分轨）** | ✅ | 7,973,691 B → `/sdcard/Documents/test-tone.kagami`，文件头 `PK\x03\x04` |
| **另存为（不含分轨）** | ✅ | 1,060,339 B |
| **导出混音（WAV）** | ✅ | 1,152,044 B → `test-tone - 混音.wav` |
| 打开工程 | ✅ | 系统文件选择器正常弹出 |
| 导出歌词（LRC） | ⚠️ | 按钮 `disabled`——当前工程没有歌词，是**正确行为** |
| 编辑器七个页签 | ✅ | 逐个点击截图哈希互不相同，均正常渲染 |
| 麦克风 | ✅ | 48 kHz 单声道 `live` |
| 五个菜单 | ✅ | 文件 / 编辑 / 轨道 / 分析 / 视图 的功能项与桌面版一致 |

### 5.3.1 修掉的根因：WebView 里 `showSaveFilePicker` 会挂住

「保存」在平板上表现为**点了什么都不发生**。原因不是权限：

- Chrome 151 的 Android WebView **实现了** `showSaveFilePicker` / `showOpenFilePicker` / `showDirectoryPicker`
- `saveAs()` 看到这个函数存在，就 `await` 它去选保存位置
- 但 WebView 弹不出这个选择框，Promise **永远悬着**
- `writeProject()` 在这之后才执行，所以连「正在保存工程…」都不会出现

修法：原生环境直接跳过 File System Access API，走 Capacitor Filesystem 写盘
（`document.ts` 里两处加 `&& !isNativeApp()`）。

配套：
- `web/src/platform/saveFile.ts`：真写盘，分块转 base64（导出混音可能上百 MB）
- `AndroidManifest.xml`：`MANAGE_EXTERNAL_STORAGE` —— 写公共「文档」目录需要它
- 授予方式：设置 → 应用 → Kagami Studio → 权限 → 所有文件访问权限
  （或 `adb shell appops set studio.kagami.tablet MANAGE_EXTERNAL_STORAGE allow`）

## 5.4 与桌面版的差异

平板跑的就是同一份 `web/` 构建产物，所以功能本身没有缺失。真正的差异在**输入方式**：

| 差异 | 影响 |
|---|---|
| 没有物理键盘 | `⌘S` / `L` / `X` / `E` / `A` / `R` / `C` 等快捷键用不了（菜单项里显示的 `⌘` 符号在 Android 上也没意义） |
| 没有 hover | 悬停提示、拖动前的预览不可用 |
| 没有右键 | 右键菜单（速度点、拍号轨等）不可用，需要长按替代 |
| 没有 `Alt` / `Option` 修饰键 | 「Alt 点击删除」「Alt 拖动改整首」这类操作不可用 |
| 拖动精度 | 触摸拖动没有像素级精度，片段边缘的微调会很难 |
| 没有拖放 | 「拖入窗口」导入不可用，只能走菜单 |

这些是**交互层**的问题，不是功能缺失。要真正"把桌面版搬到平板"，下一步应该做的是：
把高频操作（播放/循环/降调/跟唱/看音高线）做成大按钮，把编辑类操作收进长按菜单。

## 5.5 端侧推理实测（A2：onnxruntime-web / WASM）

把 `htdemucs_6s` 的实数主体导出成 ONNX 后，在平板浏览器里用 onnxruntime-web 实测。

**怎么导出**（`server/export_onnx.py`）——要绕三关：

1. **STFT 的复数**：ONNX 没有复数类型，`torch.stft(return_complex=True)` 导出即失败。
   解法是只导出中间的实数网络（输入 `mix` + `mag`，输出实/虚谱 + 时域分支），
   STFT/iSTFT 留在模型外面。
2. **`aten::_native_multi_head_attention` 不支持**：加 `torch.backends.mha.set_fastpath_enabled(False)`。
3. **实/虚通道顺序**：`_magnitude` 的 cac 分支是 `view_as_real().permute()` 得到的
   **按声道交错** `[ch0_re, ch0_im, ch1_re, ch1_im]`，写成 `cat([real, imag])` 会得到
   `[ch0_re, ch1_re, ch0_im, ch1_im]`，数值全错（相对偏差 0.955）。修正后逐比特一致。

**导出结果**：`server/htdemucs6s_trunk.onnx`，109.3 MB，与 PyTorch 相对误差 **4.1e-04**。
int8 动态量化不可用（慢 2.5×，误差涨到 0.235）。

**平板实测**（Redmi Pad Pro，Edge，8 核，SharedArrayBuffer 可用，WASM SIMD 支持，numThreads=4）：

| 项目 | 实测 |
|---|---|
| 模型加载 | 10.1 s |
| 单段（7.8 秒音频） | 73.72 / 41.09 / 38.97 / 22.15 / 26.99 s |
| 中位 | 38.97 s |
| **推算整曲（285 秒）** | **23.7 分钟** |

**手机实测**（Redmi K70 Ultra，**Snapdragon 8 Gen 3 / SM8650**，15.4 GB 内存，Edge）：

| 轮次 | 耗时 |
|---|---|
| 1（预热） | 14.93 s |
| 2–10 | 7.89 / 7.26 / 6.79 / 8.70 / 7.48 / 8.53 / 8.56 / 9.44 / 8.52 s |
| **中位（后 4 轮）** | **8.56 s** |
| 最快 | 6.79 s |
| 模型加载 | 7.8 s |
| **推算整曲（285 秒）** | **5.2 分钟**（按最快 4.1 分钟） |

温度从 28℃ 升到 **37.9℃**，CPU 550% 用户态——这次是真的在满载计算。

### 测试页的两个坑

1. **主线程被阻塞**：ORT 的 WASM 推理默认占住主线程，页面完全冻结、计时器不跳。
   解法：`ort.env.wasm.proxy = true`，把推理放进 Web Worker。
2. **proxy 模式下缓冲区被转移**：`ArrayBuffer` 在 `postMessage` 时会 detach，
   同一个 Tensor 不能用第二次（报 `An ArrayBuffer is detached`）。
   解法：每轮用 `mixSrc.slice()` 重新创建 Tensor。

### 端侧结论

**能跑，但要看设备。** 旗舰手机 5.2 分钟尚可接受（适合"放着跑"），中端平板 23.7 分钟不可用。

对照：同一个模型 PC GPU **9 秒**、PC CPU（ORT 原生）2.6 分钟。

## 5.6 还没验证的

- **真实歌曲在平板上跑完整流程**：PC 侧已用一首 4 分 19 秒的歌验证过四个分析端点和六轨分轨，
  平板侧是用 6 秒正弦扫频验证的（所以「应用速度」这一步因为没鼓点而失败）。
- **`pitch` 的性能**：60 秒音频要 35 s，比实时慢。用的是 CREPE `full` 模型，
  CUDA 上也是逐帧推理 + 后处理里有逐帧 Python 循环，是下一个该优化的点。
- **CPU 分轨耗时**：还没测（现在固定走 CUDA）。
- **启动时的音频告警**：logcat 里出现过 `SyncReader::Read timed out, audio glitch count=20`，
  播放期间没再出现，但值得留意。

剩下最实际的两个问题：

1. **分轨 0.72× 实时**，而 GPU 只跑到 39% —— 有优化空间，方向是减少
   `apply_model` 的 CPU↔GPU 搬运，或者换 `htdemucs`（四轨）换速度。
2. **触摸操作与原界面不匹配**（鼠标 hover、右键、`Alt` 修饰键、`L`/`X`/`E` 快捷键）。

## 6. 已经改动的文件

- `server/app/main.py`：加 `CORSMiddleware`（平板页面是 `https://localhost`，接口跨域），
  加 `POST /api/probe/echo`（只量吞吐，不加载模型）
- `server/test-backend.py`：新增，后端自测脚本（标准库 + numpy，不引入额外依赖）
- `web/src/apiBase.ts`：新增，后端基址可配置，默认空串 = 保持相对路径
- `web/src/audio/api.ts`、`web/src/audio/stems.ts`：`fetch` 走 `apiUrl()`
- `tablet/android/app/src/main/res/values/colors.xml`：新增 `kagami_bg`
- `tablet/android/app/src/main/res/values/styles.xml`：深色窗口背景、状态栏/导航栏配色、启动画面改深色

`desktop/` 和现有构建流程没有改动，`VITE_KAGAMI_API` 不设时行为与之前一致。
