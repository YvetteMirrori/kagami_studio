# 多设备协同

本文件说明 Kagami Studio 的多设备协同实现（电脑主机 + 平板/浏览器远端）。当前是面向局域网/可信网络的开发版本，主要流程已经可用，但仍有明确限制（见文末）。

## 已实现

### M0：协同网关基础

- `server/app/collab/` 是独立于主分析后端的 FastAPI 协同网关，默认端口 `18766`：
  - 由主后端的 `POST /api/collab/host/start` 启动，主后端本身仍只监听 `127.0.0.1:18765`
  - 网关默认绑定 `0.0.0.0:18766`，只应在用户主动开启主机模式时运行
  - 支持停止主机模式；主后端退出时自动停止
- 配对流程：主机生成 6 位一次性配对码（120 秒有效）→ 平板提交配对请求 → 主机界面批准 → 平板获得设备 token。token 只保存哈希；设备权限存 `view/control/upload/edit/compute`，批准时默认全部授予（`edit` 供跨设备模块编辑使用），可在主机端移除设备/撤销 token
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
  - 主机工程以 `.kagami` 快照发布：访客加入/重连、在线访客数量变化、主机音频内容变化时上传；平板按 blob 哈希下载并载入工程副本；重复快照跳过。纯文档编辑（含远端模块编辑）走实时字段补丁，不再每次重发整份快照（见「跨设备模块与双向文档同步」）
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
- 前端检测到 `/guest/` 路径后进入浏览器访客流程：读取 URL 中的配对码 → 请求配对 → 等待主机批准 → 用设备 token 连接 WebSocket、下载工程快照并显示 `RemoteControlBar`。没有配置时显示配对入口（可手动输入 6 位配对码）；主机暂时离线时等待自动重连并提示。浏览器访客默认没有模块；主机把模块拖给它后，访客可以在浏览器里打开并编辑这些模块。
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

### 跨设备模块与双向文档同步（当前实现）

**模块注册表**

- 下方面板的八个编辑器已注册为模块：调音台、Flex 编辑、速度与拍子、和弦、歌词、音高线、节拍器、段落。`web/src/workspace/moduleIds.ts` 保存 id/标签/顺序，`modules.ts` 把 id 映射到原生 React 组件；`EditorPane` 按下发的模块 id 渲染，`Dock` 在页签旁提供 ⠿ 拖拽握把。
- 模块和标签/顺序是集中登记的：以后新面板只要在 `moduleIds.ts` 与 `MODULE_REGISTRY` 登记，就会自动获得分配、拖拽、设备布局和生命周期支持。当前 Inspector、编排区、控制条和计算任务面板尚未模块化。

**工作区模型与设备布局**

- `WorkspaceState`（`web/src/workspace/workspace.ts`）包含：`revision`、`devices`（每台设备一张虚拟桌面卡片：`x/y/w/h`、在线、`canEdit`、`canReceive`、`nameCustom` 等）、`modules`（模块 id → 归属设备 id）、`layoutManual`。
- 主机是工作区唯一权威：布局会写入主机浏览器 `localStorage` 的 `kagami.collab.workspace`，同时主机每次广播 `workspace.state` 时，网关会持久保存最新工作区；主机启动时优先恢复网关中比本地缓存 revision 更高的状态，所以换浏览器或清站点数据后仍能恢复已配对设备的模块归属和布局。访客通过 `workspace.request` 主动拉取，网关转发主机广播。设备列表来自主机的已配对设备；新设备默认排在已有设备右边。
- 离线保留：设备离线时只要仍保留 `edit` 权限，模块归属会保留并等待重连；设备被移除或失去 `edit` 权限时，模块才归还主机。设备名可在布局编辑器里直接改名，之后不会被设备上报的通用名称覆盖。
- 主机设置「跨设备模块与设备布局」用 `DeviceLayoutEditor` 把设备卡片摆到虚拟桌面：拖动 guest/其它设备卡片即手动布局（`layoutManual = true`），主机卡片固定原点。另有「横排」「竖排」「恢复默认布局」三个预设（只移动卡片，不改模块归属；恢复默认会解除手动布局标记）。
- **模块转移**：
  - 每个模块页签有固定握把。鼠标/触控笔从握把或整张页签拖出时，屏幕上方出现**设备目标卡片**；把模块拖到目标卡片松手即可转移。鼠标/触控笔仍可拖到窗口边缘，由 `directionCandidate` 按虚拟布局判断目标，兼容原用法；触屏不依赖难以判断的窗口边缘，只用目标卡片。
  - 触屏长按页签约 450 ms、桌面右键页签，或键盘聚焦握把后按 Enter/Space，都会打开「移动…」菜单，直接选择在线且可接收的设备。页签可拖动、右键和长按互不冲突；打开时实时提示当前目标。
  - 目标不在线、无编辑权限或方向没有邻居时不转移并在浮层/菜单提示；主机本地移动直接调用 `moveModule`，访客请求 `workspace.move` 需有 `control` 权限，主机校验发送者确实持有该模块、目标在线且可编辑后更新并广播。
  - 手动摆过布局后，边缘方向只按摆好的相对位置找目标；还没手动摆过且只有一台其它设备时，朝没有邻居的边缘拖拽仍会触发首次自动推断（目标若为主机，则把发起拖拽的 guest 搬到主机相反一侧，主机保持原点）。
  - 主机底部始终显示其它设备上的模块 chip（带设备名和离线状态），点击可打开模块菜单并「召回主机」。模块到达/移出会显示提示并提供「撤回」：发起主机移出时可撤回；接收方若来源设备仍在线且可接收，可把模块退回。访客收到/首次载入分配给自己的模块会自动打开，并进入全屏的「远端模块工作台」；可通过远端控制条「查看主机编排」切回主机编排，收到或失去模块后自动回到工作台。
  - 页面内拖拽完全在窗口坐标中完成，不需要（也不支持）真正的操作系统光标跨窗口。目标设备窗口的物理位置不是从系统读取的，而是主机设置里的虚拟布局。

**工程实时同步：路径级增量**

- 目标：让任意编辑器（包含使用 `update.fn`、`tempo.after` 等闭包的动作）在远端原生渲染并可编辑，而不需要为每个编辑器动作写序列化器。
- 前端在 `SessionProvider` 内同步提交历史并派发 `subscribeDocChanges(prev, next)`；`workspace/sessionSync.ts` 比较前后 `Doc` 的变化。访客侧把每个变化的顶层字段转换成 `ValueDelta`：普通对象按键递归；对象数组（`tracks`、`regions`、`groups`、歌词、循环、段落标记等）如果每个元素带字符串 `id` 且前后顺序不变，就按 id 只更新发生变化的元素；无 id 或顺序变化的数组（和弦、节拍型等）回退为整体替换。
- 访客编辑是乐观的：本机立即应用编辑器动作，每个变化的顶层字段生成带递增版本的 pending 增量并进入队列，30 ms 合并后发送 `session.doc.patch`（`delta: {字段: [增量...]}` + `versions`）。主机用 `sanitizeDocDeltaOps` 校验后，把每个增量按顺序应用到**当前工程**上，所以访客编辑某条轨的推子不会覆盖主机同时拖动另一条轨的片段；主机随后以 `origin = 访客设备 id`、本次 `versions` 回显受影响的顶层字段（即使值相同也回显确认），让源设备清除版本不超过确认版本的 pending。
- 主机回显时，如果源访客同一字段还有更新的 pending，就保留本地乐观值；否则采用主机的完整字段值（其中已合并主机并发修改和本次访客修改）。主机/其它设备的字段广播遇到本地仍有 pending 的同名字段时只保留本地值，等主机确认后再吸收，避免输入或拖动过程中被瞬间回滚。访客用 `applyRemoteDocPatch` 静默应用，不触发本地回传；`openProjectFile` 快照载入用 `applyingRemoteRef` 屏蔽回传并清空 pending。
- 主机本地编辑或主机应用访客补丁后，主机监听器都会广播变化的顶层字段完整值（`fields` + `origin` + 可选 `versions`/`conflicts`）；也就是说**访客 → 主机**是路径级增量，**主机 → 访客**目前仍携带顶层字段完整值。无法应用的部分（例如目标 id 已被删除）会在 `conflicts` 中回显，源访客状态栏会提示部分修改未应用。
- 网关层：`session.doc.patch` 要求设备拥有 `edit` 权限（否则 `E_FORBIDDEN`）；`workspace.move` 要求 `control`。`workspace.state`、`session.doc.patch` 由主机广播，`workspace.request`、`workspace.move`、访客 `session.doc.patch` 由网关转发给主机并附带发送设备 id。网关持久保存最新工作区，但不保存工程快照/增量历史；重连后靠主机重新发布快照和 socket 重发未确认增量恢复。
- 并发语义是**同一路径最后写入生效**：同一 id 的同一字段在两台设备并发编辑时，最后到达主机的写入生效；同一 id 数组里的不同元素、不同顶层字段互不覆盖。插入/删除/重排整个数组会退化成整体替换，仍可能覆盖该数组内的并发修改；不做字符级 CRDT 或 3-way merge。主机重发工程快照（访客加入/重连、访客数变化、音频 buffer 变化时防抖发布）会让访客重新载入完整工程、打断访客当前播放并清空未确认增量。
- 撤销/重做：访客把主机广播/回显静默应用到本地时会清空本地历史，所以访客撤销只对**尚未被主机确认**的本机修改有效（这些修改会作为增量回传主机）；主机把访客补丁作为 `remoteDoc` 动作进入主机历史，可撤销主机历史。远端访问不恢复/不写入本机自动保存。
- 状态显示：访客控制条会显示「正在载入/更新主机工程…」「正在同步模块修改…」或「已同步」；远端模块工作台和主机底部远端模块 chip 可直接查看模块在谁那里、是否离线。

**权限角色与设备编辑开关**

- 批准新设备时主机可选「只读」（`view`）、「允许控制」（`view + control + upload + compute`）或「允许协作编辑」（再加 `edit`）。旧设备/已配对设备可随时在设备列表里切换「允许编辑 / 取消编辑」，不需要移除后重新配对。
- 主机通过 `PATCH /api/collab/host/devices/{device_id}` 更新权限；网关把新权限立即应用到在线访客连接、向访客推送 `permissions.state`，并广播 peer 状态。取消 `edit` 后该设备失去编辑能力，主机工作区合并会把它的模块召回主机；重新允许 `edit` 后可继续接收模块。
- 访客失去 `edit` 后不再发送文档增量，控制条提示只读跟随；`permissions.state` 到来后界面会即时更新可控制/可编辑提示。

### 已验证（浏览器端到端）

- Edge 主机（Vite 开发服务器）+ 网关托管的浏览器访客（生产构建 `/guest/#c=<code>`）实际连接后验证：
  - 主机鼠标从整张「歌词」页签拖到设备目标卡片：主机页签消失、出现带设备名的远端 chip；访客收到自动打开歌词面板并进入全屏模块工作台；点击「撤回」后主机恢复页签、访客页签与工作台收起。
  - 右键页签→「移动到…」菜单转移；点击主机远端模块 chip→「召回主机」转移；访客离线后主机仍保留模块归属并显示离线 chip，访客重开后自动重连并恢复模块，归属不丢失。
  - 访客修改第一行歌词的同时主机修改第二行歌词：主机保留双方修改，访客本地输入与主机最终工程一致（路径级增量与 pending 确认）。
  - 主机设置权限从允许编辑切换为只读后在线访客即时失去 `edit`、模块被召回、工作台收起；重新允许编辑后可再次接收模块，无需重新配对。
  - 关闭主机浏览器后，用全新浏览器配置打开主机即使本地没有 `localStorage`，也能从网关恢复「竖排」布局、模块归属和修订号；布局预设「横排/竖排/恢复默认布局」已通过单元测试与浏览器操作验证。
  - 以上为浏览器端到端结果；真机结果见文末验证记录。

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

web/src/workspace/
  moduleIds.ts      模块 id / 标签 / 顺序（纯数据）
  modules.ts        模块组件注册表
  workspace.ts      工作区模型、方向候选、首次推断、设备合并与 localStorage 规范化（纯函数）
  sessionSync.ts    Doc 顶层字段差异/校验/应用
  useModuleWorkspace.ts  把主机/访客工作区映射成本机可见模块与移动动作
  useModuleDrag.ts 按住页签握把拖到窗口边缘的手势与目标计算
  ModuleDragOverlay.tsx  拖拽浮层/目标提示
  DeviceLayoutEditor.tsx 主机设置里的虚拟设备卡片布局与模块归属/召回 UI
  workspace.css / workspace.test.ts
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
2. 主机与远端之间的文档同步使用路径级增量：访客 → 主机只发送带 id 的路径变化；主机 → 访客仍发送变化的顶层字段完整值，因此大工程下主机推给多台访客的带宽还不是增量级别的。同一路径并发编辑时最后到达主机的写入生效；同一 id 数组的插入/删除/重排会整体替换，不做字符级 CRDT 或 3-way merge。音频 buffer / 源文件内容仍靠主机发布完整 `.kagami` 快照同步（访客加入/重连、在线访客数变化、主机音频变化时防抖发布）；重发快照会替换访客工程副本并打断访客当前播放，也清空访客未确认的增量。
3. 计算结果以文件形式下载，尚未自动合并进平板或主机工程（分轨/分析仍通过现有单机流程应用）。
4. 任务队列支持主机本地执行器和手动添加的远程 Kagami 主后端节点，但仍是各自串行的 `JobManager`；任务记录/内存状态不跨主后端重启持久化，没有节点自动选择、节点掉线重试/任务迁移或分片并行；远程节点接口也没有额外鉴权。
5. 远端默认进入自己的模块全屏工作台，也可切回主机编排/检查器/菜单副本界面；只有主机分配到的模块可编辑，远端在模块之外的非模块编辑操作（编排、检查器、键盘快捷键等）仍被拦截，自动保存仍被禁用。模块注册表目前只包含下方面板的八个编辑器；Inspector、Arrange、控制条、计算任务面板等尚未模块化。
6. 配对码会在主机界面显示时自动轮换；不在主机界面轮询时配对码不会主动刷新（仍按过期规则失效）。
7. 容器/防火墙环境需要放行 18766 端口，或使用 USB `adb reverse` 回退；USB 自动转发需要本机有 adb 且平板已允许 USB 调试，不会自动安装 adb。
8. 局域网附近发现使用 UDP 广播，只能发现同一广播域内的主机；跨子网、Tailscale/ZeroTier/WireGuard 或反向代理场景请用邀请二维码、手动地址或自定义外部地址。应用不内置 NAT 穿透/中继/TLS 终止，需使用外部 VPN 或反向代理/隧道。
9. 平板 App 内扫码需要相机权限（Manifest 已声明，首次使用时由系统询问）；浏览器访客直接扫邀请二维码时不需要 Kagami App。应用内扫码与浏览器访客都仍需主机批准，配对码仍按 120 秒过期。
10. 真机验证（同一局域网）：平板与电脑接入同一 WLAN 后，平板「搜索附近主机」发现 Windows 主机（`http://192.168.1.103:18766`），点击结果自动填入地址；用配对码经主机批准后成功通过该局域网地址连接，主机状态显示设备在线，平板设置页显示地址 `http://192.168.1.103:18766`、延迟约 40 ms 且「已连接，工程已载入」。平板相机扫码入口在真机打开了 1280×800 摄像头预览并可正常关闭（未用真实二维码对准扫描）。独立 Edge 配置的浏览器访客流程、主机邀请二维码（含自定义 HTTPS 地址）与 USB 自动 reverse 已实测通过。
11. `index.html`/访客页面由网关直接托管时没有额外的独立登录页，访客通过配对码 + 主机批准拿到设备 token；共享主机 token 不会出现在访客前端中。请勿把主分析后端（18765）直接暴露到不可信网络。
12. 工作区/设备布局同时保存在主机 localStorage（`kagami.collab.workspace`）和网关数据目录的 settings 中；主机启动时会用 revision 更高的那一份恢复，所以换浏览器/清站点数据后可恢复布局与模块归属。网关里的工作区是最后广播的版本；若主机离线期间在本地改了布局，重连后由本地更高 revision 覆盖网关。手动摆过设备卡片后，朝没有设备的边缘拖拽不会自动移动设备；首次自动推断只在尚未手动布局且只有一台其它设备时生效。
13. 模块拖拽只支持在本应用窗口内拖到设备目标卡片或窗口边缘，不支持把系统光标真正跨出窗口拖到另一块屏幕/任务栏，也不会读取操作系统真实窗口坐标；设备相对位置来自主机设置里的虚拟布局。触屏长按页签会打开移动菜单，鼠标/触控笔仍可用边缘拖拽。本轮新增的主要标签（布局预设、权限角色、工作台切换、同步状态、模块归属等）已补入七种语言包；带设备名/模块名的动态提示和部分新提示仍以中文原文为源，未翻译的词条按现有机制回落中文。
14. 远端编辑需要 `edit` 权限；批准时主机可选「只读」「允许控制」「允许协作编辑」，已配对设备可随时切换「允许编辑 / 取消编辑」，取消后立即收回模块，无需重新配对。工作区消息 `workspace.move` 需要 `control` 权限。
15. 本次新增的真实验证记录：
   - 浏览器端到端（当前实现）：主机 Edge（Vite 开发服务器）+ 网关托管浏览器访客（生产构建 `/guest/#c=<code>`）。验证了整张「歌词」页签拖到设备目标卡片后转移并自动打开、提示「撤回」后恢复、右键菜单移动到设备、主机远端模块 chip 召回；访客离线后主机保留归属和离线 chip，重开后恢复且不丢模块。访客修改第一行歌词、主机同时修改第二行时，主机最终保留双方修改，访客输入同步为双方结果。取消/恢复 `edit` 权限即时生效并自动收回/重新接收模块；全屏模块工作台与「查看主机编排」可来回切换。关闭主机浏览器后用全新浏览器配置打开主机，网关恢复「竖排」布局、模块归属和修订号，与关闭前一致。
   - 真机端到端（当前实现）：Redmi Pad Pro（debug 包 `studio.kagami.tablet.dev`，最新 web 构建，USB + `adb reverse tcp:18766`，通过 WebView 调试注入触摸事件）。主机与平板经网关配对后，主机把「节拍器」移到平板，平板自动进入全屏模块工作台并显示页签；从握把按下并拖动时出现设备目标卡片，手指移到「Windows 主机」卡片并松手后主机 `metronome` 归属恢复为主机、平板页签与工作台收起；主机再移回平板后，长按页签约 650 ms 打开「移动到…」菜单，菜单列出「Windows 主机」与浏览器访客目标，点击主机目标后归属回到主机、工作台再次收起；主机最后移回平板，工作台恢复。平板 guest 配置在验证后清除、App 停止、adb forward/reverse 移除，恢复本机使用。
