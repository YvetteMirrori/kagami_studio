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

然后在网页「设置 → 多设备协同 → 主机模式」开启主机，在平板填写主机显示的局域网地址 + 配对码。主机模式不需要重启桌面启动器；主后端会启动独立协同网关线程。

USB 连接平板时：

```powershell
adb reverse tcp:18766 tcp:18766
adb reverse tcp:18765 tcp:18765
```

平板地址填 `http://localhost:18766`。注意 `adb reverse` 在重新插拔/重启 adb 后需要重新执行。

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
  supervisor.py   主后端进程内启动/停止独立 uvicorn 网关
  schemas.py      REST 请求模型与权限常量
  serve.py        独立启动网关（开发用，python -m app.collab.serve）

web/src/collab/
  client.ts       HTTP/WebSocket 客户端、地址规范化
  blobs.ts        分块上传/下载
  jobs.ts         PCM 准备、任务 API、结果下载
  protocol.ts     协议类型
  device.ts / capabilities.ts   设备身份、能力采集与摘要
  flags.ts        访客配置与自动保存守卫
  useHostCollab.ts / useGuestCollab.ts  主机/平板业务状态
  CollabProvider.tsx / context.ts
  CollabSettings.tsx / CollabJobs.tsx / RemoteControlBar.tsx
```

## 环境变量

| 变量 | 作用 |
|---|---|
| `KAGAMI_COLLAB_DATA` | 网关数据目录（设备/token 哈希、blob）；默认 `~/.kagami-studio/collab` |
| `KAGAMI_COLLAB_PORT` | 网关端口，默认 18766 |
| `KAGAMI_COLLAB_BIND` | 网关绑定地址，默认 `0.0.0.0` |
| `KAGAMI_BACKEND_URL` | 任务执行器访问主分析后端的地址，默认 `http://127.0.0.1:18765` |
| `KAGAMI_COLLAB_ORIGIN_REGEX` | 网关 CORS 允许的来源正则，默认允许本机常见端口与 `https://localhost` |

## 当前限制与后续

1. 传输是局域网明文 HTTP/WebSocket，只有 bearer token 鉴权；需要跨不可信网络时应加 TLS/证书指纹固定和/或中继。
2. 平板看到的是主机工程快照（只读副本）；双向编辑操作同步尚未实现。主机重新发布快照会替换平板副本并打断平板当前播放。
3. 计算结果以文件形式下载，尚未自动合并进平板或主机工程（分轨/分析仍通过现有单机流程应用）。
4. 任务队列支持主机本地执行器和手动添加的远程 Kagami 主后端节点，但仍是各自串行的 `JobManager`；任务记录/内存状态不跨主后端重启持久化，没有节点自动选择、节点掉线重试/任务迁移或分片并行；远程节点接口也没有额外鉴权。
5. 远端视图下界面仍显示完整编辑器，但编辑快捷操作被拦截、自动保存被禁用；当前定位是查看/跟练/远端走带，不是协作编辑。
6. 配对码会在主机界面显示时自动轮换；不在主机界面轮询时配对码不会主动刷新（仍按过期规则失效）。
7. 容器/防火墙环境需要放行 18766 端口，或使用 USB `adb reverse` 回退。
