# 多设备协同

本文件说明 Kagami Studio 的多设备协同实现（电脑主机 + 平板/浏览器远端）。当前是面向局域网/可信网络的开发版本，主要流程已经可用，但仍有明确限制（见文末）。

## 已实现

### M0：协同网关基础

- `server/app/collab/` 是独立于主分析后端的 FastAPI 协同网关，默认端口 `18766`：
  - 由主后端的 `POST /api/collab/host/start` 启动，主后端本身仍只监听 `127.0.0.1:18765`
  - 网关默认绑定 `0.0.0.0:18766`，只应在用户主动开启主机模式时运行
  - 支持停止主机模式；主后端退出时自动停止
- 配对流程：主机生成 6 位一次性配对码（120 秒有效）→ 平板提交配对请求 → 主机界面批准 → 平板获得设备 token。token 只保存哈希；设备权限存 `view/control/upload/edit/compute`，可在主机端撤销（当前只授予非 edit 权限）
- WebSocket `/ws`：首条消息 `hello` 鉴权；支持重连、ping/pong；主机权威的会话/走带广播和命令转发
- 主机管理 REST（需要 host token）：
  - `GET /api/collab/host/state`：配对码、待批准请求、设备列表、能力、会话/走带状态
  - `POST /api/collab/host/pairing/rotate`
  - `POST /api/collab/host/pair/{requestId}/approve|deny`
  - `DELETE /api/collab/host/devices/{deviceId}`
- 主机 token 只在主后端的 `GET /api/collab/host/status` / `POST /api/collab/host/start`（仅本机回环）返回，平板不需要也不应该知道 host token

### M1：主机/平板连接与走带同步

- 前端 `web/src/collab/`：
  - 主机模式启停与自动恢复（`kagami.collab.host`）、平板配置持久化（`kagami.collab.guest`）
  - 手动地址 + 配对码连接；等待主机批准；错误提示；取消配对
  - 平板自动连接、重新配对/吊销后的错误状态；连接恢复后自动重连
  - 主机工程以 `.kagami` 快照发布：平板加入、主机工程或音频变化（防抖）时上传；平板按 blob 哈希下载并载入只读副本；重复快照跳过
  - 远端控制条（替换平板本机控制条）：播放/暂停/停止/回到开头/开关循环；平板本地播放跟随主机状态（播放/暂停/定位约 0.8 秒内校正）
  - 平板查看远端工程时不恢复/不写入本机自动保存；断开时清配置并刷新页面，恢复本机工程
- 真机验证：在 Redmi Pad Pro（`studio.kagami.tablet.dev`）上完成配对、载入主机工程、远端播放/暂停；平板不存在时主机仍可单机使用

### M2：内容寻址媒体与主机计算任务

- Blob：`server/app/collab/blobs.py` 按 SHA-256 内容寻址、默认 4 MiB 分块；`complete` 时服务端拼接并校验整体哈希；下载支持 Range；
  - 上传先 HEAD，已有则跳过；未完成时查询已收分块序号并跳过，从而重试可断点续传
  - 相关接口：`HEAD/GET /api/collab/blobs/{sha}`、`GET /api/collab/blobs/{sha}/chunks`、`PUT .../chunks/{index}`、`POST .../complete`
- 任务队列 `server/app/collab/jobs.py`：
  - 一个后台工作线程串行执行重任务，支持排队、进度、错误、取消和结果 blob
  - 当前任务：`analyze.beats`、`analyze.chords`、`analyze.onsets`、`analyze.pitch`、`separate`
  - 执行器调用现有主后端 HTTP 分析/分轨接口，不复制模型代码；分析结果 JSON、分轨 WAV 结果写入 blob，前端可下载
  - 平板端的「主机计算任务」面板可从当前工程音频或本机音频/录音文件选择输入，上传 PCM 并提交任务；轮询任务列表，取消，下载结果 JSON/WAV
  - 任务在网关继续运行，关闭设置或断开平板不会取消；网关/主后端进程重启会丢失内存中的任务
- 已验证：通过真实网关任务完成 `analyze.onsets` 和 `htdemucs` 分轨（RTX 4070，4 秒双声道输入→4 个 stem blob）；真机 Redmi Pad Pro 在任务面板提交工程音频的 `analyze.onsets`，并在重建 APK 后完成远程节点任务；上传、任务进度/完成、结果 blob 大小与下载按钮均正常

### M3：能力上报、任务路由与远程计算节点

- 设备连接时上报能力：CPU 核数、浏览器估计内存、是否有麦克风/触控、是否为 Capacitor 原生 App、是否具备本机 ONNX 分轨、应用版本；PC 主机额外上报主后端健康信息（CUDA/GPU/后端）
- 主机状态和设备列表展示设备能力摘要；主机的「计算节点」区域列出本地主机与已添加的远程节点（含 URL、任务种类、能力摘要）
- **远程计算节点（第一版）**：另一台电脑只需运行 Kagami 主后端，并把地址加到主机：
  - 在主机「多设备协同 → 计算节点」填节点地址（如 `http://192.168.1.50:18765`）。添加时网关会探测 `/api/ping` 与 `/api/health`，校验 `app == "kagami_studio"`，保存健康能力后生成 `node-xxxxxxxx` id；节点列表持久化到网关数据目录的 `nodes.json`，主后端重启后自动恢复
  - 那台电脑启动后端示例：`uvicorn app.main:app --host 0.0.0.0 --port 18765`（仅绑定到局域网可达地址；该后端的分析接口没有额外鉴权，必须只在可信网络/防火墙后使用）
  - 主机/平板提交任务时的「执行节点」选择器可用：默认/主机任务由本地 PC 执行；选远程节点则任务记录 `deviceId` 为该节点，网关通过 HTTP 调用远端主后端的分析/分轨接口，输入 PCM 从网关 blob 发出，结果 blob 仍保存回主机网关，平板与主机在同一个任务列表里查看/取消/下载
  - 每台节点在网关里有自己的 `JobManager`（独立队列与工作线程），本地与远端节点可并行；关闭设置、断开平板或主机网页刷新不影响正在执行的任务
  - 主机 REST：`POST /api/collab/host/nodes`（`{name,url}`）、`DELETE /api/collab/host/nodes/{nodeId}`；任意已鉴权设备可 `GET /api/collab/nodes` 查看可用节点。指定不存在的节点会被拒绝
  - 真实联调：同一台电脑另起一个主后端监听 `127.0.0.1:18775` 作为远程节点，注册后由主机任务面板选择该节点执行 `analyze.onsets`，结果返回主机任务列表，任务记录执行节点为 `node-...`；重新构建的平板 debug 包（Redmi Pad Pro）在任务面板选择该远程节点提交 `analyze.onsets` 成功，卡片显示远程节点与其结果大小
- 长任务在主机后台运行，平板断开/重连后可继续看到状态；平板离线时保留已加载工程副本并可本地播放
- 尚未实现：自动按电量/负载/GPU 选节点（当前默认主机或手动选择）、节点掉线感知/自动重试/任务迁移、节点 token 鉴权、跨设备分片并行；平板原生计算仍通过单机界面的本机分轨/离线工具使用，尚未作为网关任务 worker

### 连接方式扩展：二维码、局域网发现、浏览器访客、外部地址与 USB

**邀请二维码 / 邀请链接**

- 主机设置页生成 `http://<所选地址>:18766/guest/#c=<当前配对码>` 形式的邀请链接和二维码；配对码过期或点击「换一个配对码」后二维码自动更新。
- 平板 App 的「扫码连接」用摄像头 + jsQR 解码；识别出 `/guest/` 邀请链接后自动填主机地址和配对码，再走原有配对与主机批准流程。
- 平板浏览器或系统相机扫同一个二维码，会直接打开网关托管的 `/guest/` 页面，不需要安装 App；配对码兑换成功后地址栏里的 `#c=` 会被清掉，避免刷新/断开后重复自动配对。
- 邀请链接不会绕过 120 秒配对码有效期与主机批准；只持有当前二维码的设备仍需主机在设置页点「允许连接」。

**浏览器免安装访客**

- 协同网关托管构建好的前端：`GET /guest/` 返回 `index.html`，同时挂载 `/assets` 与 `/guest/` 下的相对资源（如 `./logo.png`）；`GET /` 与 `/guest` 重定向到 `/guest/`。
- 前端检测到 `/guest/` 路径后进入浏览器访客流程：读取 URL 中的配对码 → 请求配对 → 等待主机批准 → 用设备 token 连接 WebSocket、下载只读工程快照并显示 `RemoteControlBar`。没有配置时显示配对入口（可手动输入 6 位配对码）；主机暂时离线时等待自动重连并提示。
- 浏览器访客不启动本机主机模式、不恢复/写入本机自动保存（`isGuestActive()` 对 `/guest/` 始终为 true），断开后重新进入配对入口。
- 网关只提供静态前端与 `/api/collab` 接口；浏览器访客不会接触主分析后端接口。访客完成后端任务/上传等能力仍由主机批准的 guest 权限控制。
- 前端目录查找顺序：显式 `create_collab_app(..., web_dir=...)`、`KAGAMI_WEB_DIST`/`KAGAMI_WEB_DIR`、仓库布局 `<repo>/web/dist`、桌面打包布局 `<app>/web`、当前目录 `web/dist`。开发时先 `npm run build` 才能在浏览器里使用 `/guest/`；桌面版打包自带 `app/web`。
- 自建反向代理/隧道（frp、Cloudflare Tunnel、SSH 反向转发等）只需把外部 HTTPS/WSS 地址转发到网关 `18766` 端口，并在主机设置页选择「自定义外部地址」；平板 App 或浏览器访客都可使用该外部地址。应用不内置中继服务器，也不替代 TLS/隧道配置。

**局域网附近主机发现（UDP 广播，不依赖 mDNS）**

- 主机网关开启后在 UDP `18767`（`KAGAMI_COLLAB_DISCOVERY_PORT` 可改）监听探测：平板发送 `{"kagami":"collab.discover","v":1}`，网关回复 `{"kagami":"collab.host","v":1,"id":...,"name":...,"port":18766}`；网关也周期性向本机网段广播主机公告。
- 平板原生插件 `LanDiscoveryPlugin`（`@CapacitorPlugin(name="LanDiscovery")`）向各网卡子网广播地址和 `255.255.255.255` 发探测，收集回复并去重；设置页「搜索附近主机」列出结果，点击填入主机地址。
- 之所以不用 mDNS/Bonjour：需要在 Windows 移动热点、手机热点、普通家用路由器以及 Android 上都尽量稳定，且两端都由本项目控制；普通多播在某些 Windows/路由器环境更容易被防火墙或服务占用。代价是只能在**同一广播域**发现；跨子网、Tailscale 等场景使用二维码、手动地址或外部地址。
- 主机设置页显示「附近发现」是否已开启（UDP 端口）；没有收到回复时平板给出确认主机模式与网络的提示，不影响手动连接。

**地址识别、热点、Tailscale 与外部地址**

- 主机 IP 发现综合 hostname 解析、UDP 默认出口探测，以及系统接口枚举（Windows PowerShell `Get-NetIPAddress`、Linux `ip addr`）补充热点/虚拟网卡地址；按启发式标注：
  - `192.168.137.*` 或 `172.20.10.*` → 移动热点
  - `100.64.0.0/10` → Tailscale / 虚拟局域网
  - 私有地址 → 局域网；其余 → 其它网络
- 主机设置页的「邀请平板连接」提供地址下拉：可选各检测到的地址或「自定义外部地址」；选择保存在主机浏览器本地。二维码与邀请链接始终按当前选择生成；配对码轮换时自动刷新。
- PC 开启移动热点后，如被识别为热点地址可直接在设置页选择并让平板扫码连接（也建议在电脑上把平板连到该热点）。ZeroTier/WireGuard 等不一定能自动分类，可在自定义外部地址中直接填写对应 `http://`/`https://` 地址。
- 平板的主机地址输入与 `wsEndpoint()` 支持 `http://` 和 `https://`（自动使用 `ws://`/`wss://`）；外部反向代理/隧道需转发 `/guest/`、`/assets/`、`/api/` 与 `/ws`。若前端和 API 分离部署，需要配置 `KAGAMI_COLLAB_ORIGIN_REGEX` 允许对应来源；同源反向代理无需额外配置。

**USB 自动 adb reverse**

- 主机启动时（`CollabSupervisor.start`）会调用 `configure_usb_reverse`：依次尝试 `KAGAMI_ADB`、`PATH`、`ANDROID_HOME`/`ANDROID_SDK_ROOT`、各平台常见 Android SDK 路径查找 adb；执行 `adb devices`，对每个 `device` 状态的设备执行 `adb -s <serial> reverse tcp:18766 tcp:18766`。
- 结果写入 `HostStartInfo.usb`（是否找到 adb、路径、每台设备是否配置成功、失败原因），主机设置页显示「USB 自动转发」摘要；「重新配置 USB」会通过主后端 `POST /api/collab/host/usb/configure` 重新尝试。
- 未安装 adb 或无 USB 设备不影响主机模式启动；`unauthorized` 设备会提示在平板上允许 USB 调试。自动步骤只转发协同端口 `18766`（旧文里的 `18765` 可手工执行，用于需要直接访问主分析后端的旧场景）。
- 这项能力在真实环境验证：平板通过 USB 连接且允许调试，主机启动结果中 `usb.devices[0].reversed == true`，平板重启 App 后可自动连接。

## 开发运行

主后端（默认端口 18765）：

```powershell
cd server
.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 18765
```

网页开发服务器（Vite 将 `/api` 代理到 18765）：

```powershell
cd web
npm run dev -- --host 127.0.0.1 --port 5173
```

然后在网页「设置 → 多设备协同 → 主机模式」开启主机。平板 App 可用「扫码连接」「搜索附近主机」或手动地址 + 配对码；浏览器访客直接打开 `http://<主机地址>:18766/guest/#c=<配对码>`（或扫描设置页二维码）。主机模式不需要重启桌面启动器；主后端会启动独立协同网关线程。

浏览器访客使用网关托管的构建产物，开发时先构建网页：

```powershell
cd web
npm run build
```

USB 连接平板时，主机开启时会自动查找 adb 并为已连接的设备执行 `adb reverse tcp:18766 tcp:18766`；如果自动配置未成功，可在主机设置页点「重新配置 USB」，或手工执行：

```powershell
adb reverse tcp:18766 tcp:18766
```

平板 App 地址填 `http://localhost:18766`。`adb reverse` 在重新插拔/重启 adb 后会失效，重新执行或在主机页重试即可；只有需要直接访问主分析后端 18765 端口时才需要额外 `adb reverse tcp:18765 tcp:18765`。

### Android 调试包与正式版共存

平板上已有的 release 签名正式版无法被 debug 包直接覆盖。开发/测试时给 debug 包加应用 ID 后缀，与正式版共存：

```powershell
cd web
npm run build
cd ..\tablet
npx cap sync android
cd android
$env:JAVA_HOME = 'C:\Program Files\Java\jdk-21.0.12.1'
.\gradlew.bat assembleDebug -Pkagami.debugSuffix=.dev
adb install -r app\build\outputs\apk\debug\app-debug.apk
```

应用 ID 变为 `studio.kagami.tablet.dev`，不会清掉正式版 `studio.kagami.tablet` 的本地数据。不传 `-Pkagami.debugSuffix=.dev` 时构建行为不变。

## 结构

```
server/app/collab/
  app.py          FastAPI 路由 + WebSocket 入口
  runtime.py      鉴权、配对请求、连接注册、消息处理、走带/会话广播、本地/远端计算节点与任务聚合
  store.py        主机身份、设备/token 哈希持久化
  blobs.py        内容寻址分块存储与 Range 下载
  jobs.py         任务队列、本地主后端执行器
  supervisor.py   主后端进程内启动/停止独立 uvicorn 网关、地址列表、USB 配置结果
  net.py          本机 IPv4 发现（含热点/虚拟网卡补充）与地址分类
  usb.py          查找 adb 并为 USB 设备执行 reverse
  discovery.py    局域网 UDP 主机发现应答器（18767）
  schemas.py      REST 请求模型与权限常量
  serve.py        独立启动网关（开发用，python -m app.collab.serve）

tablet/android/app/src/main/java/studio/kagami/tablet/
  LanDiscoveryPlugin.java   平板原生附近主机搜索（UDP 广播 + JSON）

web/src/collab/
  client.ts       HTTP/WebSocket 客户端、地址规范化
  blobs.ts        分块上传/下载
  jobs.ts         PCM 准备、任务 API、结果下载
  protocol.ts     协议类型
  device.ts / capabilities.ts   设备身份、能力采集与摘要
  invite.ts       邀请链接生成/解析、配对码提取
  discovery.ts    附近主机搜索的原生插件桥接
  QrScannerOverlay.tsx  应用内摄像头扫码（getUserMedia + jsQR）
  BrowserGuestGate.tsx  浏览器访客配对/等待/载入层
  flags.ts        访客配置、浏览器访客路径与自动保存守卫
  useHostCollab.ts / useGuestCollab.ts  主机/平板业务状态
  CollabProvider.tsx / context.ts
  CollabSettings.tsx  主机/平板设置、邀请二维码、扫码与附近主机 UI
  CollabJobs.tsx / RemoteControlBar.tsx
```

## 环境变量

| 变量 | 作用 |
|---|---|
| `KAGAMI_COLLAB_DATA` | 网关数据目录（设备/token 哈希、blob）；默认 `~/.kagami-studio/collab` |
| `KAGAMI_COLLAB_PORT` | 网关端口，默认 18766 |
| `KAGAMI_COLLAB_BIND` | 网关绑定地址，默认 `0.0.0.0` |
| `KAGAMI_BACKEND_URL` | 任务执行器访问主分析后端的地址，默认 `http://127.0.0.1:18765` |
| `KAGAMI_COLLAB_ORIGIN_REGEX` | 网关 CORS 允许的来源正则，默认允许本机常见端口与 `https://localhost` |
| `KAGAMI_COLLAB_DISCOVERY_PORT` | 局域网 UDP 发现端口，默认 `18767` |
| `KAGAMI_ADB` | 指定 adb 可执行文件路径；不设时自动查 PATH 与常见 Android SDK 目录 |
| `KAGAMI_WEB_DIST` / `KAGAMI_WEB_DIR` | 网关托管浏览器访客前端使用的 `index.html` 所在目录；不设时按仓库/桌面打包布局自动查找 |

> 浏览器访客相关接口/页面：`GET /guest/`（及 `/guest` → `/guest/` 重定向）、`/guest/*` 相对资源、`/assets/*`；`GET /` 也重定向到 `/guest/`。网关 `/api` 与 `/ws` 仍保持原行为。

## 当前限制与后续

1. 传输是局域网明文 HTTP/WebSocket，只有 bearer token 鉴权；需要跨不可信网络时应加 TLS/证书指纹固定和/或中继。
2. 平板看到的是主机工程快照（只读副本）；双向编辑操作同步尚未实现。主机重新发布快照会替换平板副本并打断平板当前播放。
3. 计算结果以文件形式下载，尚未自动合并进平板或主机工程（分轨/分析仍通过现有单机流程应用）。
4. 任务队列支持主机本地执行器和手动添加的远程 Kagami 主后端节点，但仍是各自串行的 `JobManager`；任务记录/内存状态不跨主后端重启持久化，没有节点自动选择、节点掉线重试/任务迁移或分片并行；远程节点接口也没有额外鉴权。
5. 远端视图下界面仍显示完整编辑器，但编辑快捷操作被拦截、自动保存被禁用；当前定位是查看/跟练/远端走带，不是协作编辑。
6. 配对码会在主机界面显示时自动轮换；不在主机界面轮询时配对码不会主动刷新（仍按过期规则失效）。
7. 容器/防火墙环境需要放行 18766 端口，或使用 USB `adb reverse` 回退；USB 自动转发需要本机有 adb 且平板已允许 USB 调试，不会自动安装 adb。
8. 局域网附近发现使用 UDP 广播，只能发现同一广播域内的主机；跨子网、Tailscale/ZeroTier/WireGuard 或反向代理场景请用邀请二维码、手动地址或自定义外部地址。应用不内置 NAT 穿透/中继/TLS 终止，需使用外部 VPN 或反向代理/隧道。
9. 平板 App 内扫码需要相机权限（Manifest 已声明，首次使用时由系统询问）；浏览器访客直接扫邀请二维码时不需要 Kagami App。应用内扫码与浏览器访客都仍需主机批准，配对码仍按 120 秒过期。
10. 真机验证（同一局域网）：平板与电脑接入同一 WLAN 后，平板「搜索附近主机」发现 Windows 主机（`http://192.168.1.103:18766`），点击结果自动填入地址；用配对码经主机批准后成功通过该局域网地址连接，主机状态显示设备在线，平板设置页显示地址 `http://192.168.1.103:18766`、延迟约 40 ms 且「已连接，工程已载入」。平板相机扫码入口在真机打开了 1280×800 摄像头预览并可正常关闭（未用真实二维码对准扫描）。独立 Edge 配置的浏览器访客流程、主机邀请二维码（含自定义 HTTPS 地址）与 USB 自动 reverse 已实测通过。
11. `index.html`/访客页面由网关直接托管时没有额外的独立登录页，访客通过配对码 + 主机批准拿到设备 token；共享主机 token 不会出现在访客前端中。请勿把主分析后端（18765）直接暴露到不可信网络。
