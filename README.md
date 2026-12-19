> **`desktop-dev` 分支** · 桌面线 · **0.2.5-alpha「协同」**
>
> 主线功能以 [`main`](https://github.com/YvetteMirrori/kagami_studio/tree/main) 为准。
> 本分支的发行包使用独立的 `desktop-dev` 更新通道，与主线互不干扰。
> 当前**尚未发布 GitHub Release**，获取方式见「[本地运行/构建](#run)」；
> 与主线的差异见「[版本与发布](#versioning)」。

<div align="center">

<img src="docs/logo.png" width="140" alt="kagami_studio logo">

<img src="docs/readme/hero.svg" width="100%" alt="kagami_studio：给主唱 / 唱见的扒歌工作台">

导入音频后自动识别速度、分离人声与伴奏、绘制人声音高曲线；<br>
再经移调与歌词对齐，跟随伴奏录制一遍，即可检验演唱的音准。

<br>

**0.2.5-alpha**「协同」

![React](https://img.shields.io/badge/React_19-20232A?logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white)
![Tone.js](https://img.shields.io/badge/Tone.js-F734D7)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![PyTorch](https://img.shields.io/badge/PyTorch-EE4C2C?logo=pytorch&logoColor=white)

[界面](#ui) · [面向主唱 / 唱见](#singer) · [功能](#features) · [快捷键](#shortcuts) · [本地运行/构建](#run) · [模型格式调整](#models) · [目录](#toc) · [开源致谢](#credits) · [本版本功能更新](#release-notes)

</div>

<br>

<a name="ui"></a>
<img src="docs/readme/01-ui.svg" width="100%" alt="01 界面">

整个窗口一屏放下，布局参考 Logic Pro：

<table>
  <tr><td colspan="2" align="center"><b>菜单栏</b><br><sub>文件 · 编辑 · 轨道 · 分析 · 视图</sub></td></tr>
  <tr><td colspan="2" align="center"><b>控制条</b><br><sub>播放 · 循环 · 节拍器 · 显示屏（小节 / 时间 / 速度 / 拍号 / 调 ♭♯）· 一键扒歌 · 敲击测速 · 工具 · 吸附 · Flex · 缩放</sub></td></tr>
  <tr>
    <td width="24%" align="center"><b>检查器</b>（I）<br><sub>选中片段的位置、长度、Flex 和跟随；当前轨的音量、声像</sub></td>
    <td align="center"><b>编排区</b><br><sub>标尺 · 和弦轨 · 速度轨 · 拍号轨 · 歌词轨<br>音轨和片段（主轨、六条分轨、录音轨）</sub></td>
  </tr>
  <tr><td colspan="2" align="center"><b>编辑器</b>（X / E，拖上边缘调高度）<br><sub>调音台 · Flex 编辑 · 速度与拍子 · 和弦 · 歌词 · 音高线 · 节拍器</sub></td></tr>
  <tr><td colspan="2" align="center"><b>状态栏</b><br><sub>操作提示和进度（可取消）· 按小节选区</sub></td></tr>
</table>

| 区域 | 说明 |
|:--:|---|
| **菜⁠单⁠栏** | 文件（新建 / 打开 / 保存 / 另存为工程、导入音频、导入 / 导出歌词、导出混音）、编辑、轨道、分析（一键扒歌，识别速度、和弦、人声音高线，检测瞬变）、视图 |
| **控⁠制⁠条** | 回到开头、停止、播放、循环、节拍器；显示屏显示小节.拍.十六分、时间、速度、拍号和调，♭ / ♯ 升降调；一键扒歌；敲击测速；工具；吸附（小节 / 拍 / 1/2 拍 / 1/4 拍 / 不吸附）；Flex 视图；缩放 |
| **编⁠排⁠区** | 标尺：点击顶部标记跳转，拖动播放头顶部三角、标记带空白处或标尺下方移动播放头，拖动标尺中间带设置循环范围；全局轨（和弦、速度、拍号、歌词）按 G 开关；播放线走到右边缘自动翻页 |
| **检⁠查⁠器** | 选中片段的位置、长度和「Flex 和跟随」；当前轨的 Flex、音量、声像 |
| **编⁠辑⁠器** | 七个页签：调音台、Flex 编辑、速度与拍子、和弦、歌词、音高线、节拍器 |
| **状⁠态⁠栏** | 操作提示和进度（分轨、识别都能取消）；输入「第 N – M 小节」选区；当前选区信息 |

音轨下方的空白处显示 3D 小角色，播放时随节拍跳动；点击会发出「咪」声，从左到右依次为 do re mi fa sol la si do…可在「视图」中关闭。

<br>

<a name="singer"></a>
<img src="docs/readme/02-singer.svg" width="100%" alt="02 面向主唱 / 唱见">

扒一首歌、练一首歌，大致按这个顺序：

```
导入歌曲 → 一键扒歌 → 升降调到自己的调 → 对歌词 → 看音高线、跟唱录音 → 导出伴奏
```

### 一键扒歌

点击控制条上的「一键扒歌」，依次完成三步：

1. **识别速度**并设成项目速度，网格和节拍器跟着歌走；
2. **分成六轨**：人声、鼓、贝斯、吉他、钢琴、其他；
3. 用分出来的人声**识别人声音高线**。

某一步失败不影响其它步骤，结束时将说明未成功的步骤。速度识别会自动纠正常见的倍频误判；恒速歌曲默认生成固定速度，确需逐拍变速时可切到「跟随拍点」。如仍听成两倍或一半，可使用状态栏或「速度与拍子」里的「速度 ÷2 / ×2」修正。

### 升降调

控制条「调」一栏中的 ♭ / ♯ 可将整首歌升降半音（±12），**速度与节拍器均不变**，播放中修改立即生效。导出混音同样应用移调，和弦名、调名按移调后显示。仅需伴奏时，将「人声」轨静音后导出。

### 人声音高线

编辑器的「音高线」页，样子像钢琴卷帘：

- 🟧 **橙色线**是原唱的连续音高，方块是归到半音的音，上方一条显示歌词；
- 播放头上标出 C3 / C4 / C5 的位置，以及此刻唱的音和偏了多少音分；
- 鼠标指到哪里，就显示那里的音名和音分；画面跟着播放滚动，移调后按移调后的音高显示；
- 高音不会被识别低一个八度，比如原唱的 D6 不会显示成 D5；
- 琴键可以上下拖、用滚轮挪，双击回到原位。

### 跟唱录音

音高线页左下角是录音键。按下后从播放头开始跟随伴奏录音，**演唱的音高实时绘制为 🟦 青色线**，与原唱的橙色线叠加显示，可直观看出音准偏高或偏低的位置。

- 录好的先放在下方的预备轨，可以删掉重录，也可以并进编排区的「录音」轨；
- 录音不跟着移调，因为录的时候跟的已经是移调后的伴奏；保存工程时录音一起存；
- 人声和录音的音高线可以分开显示或隐藏。想清唱，就自己把「人声」轨静音（M）。

### 歌词

- 粘贴纯文本或导入 TXT，然后**打点**：放歌，每句开始唱时按 **L**，自动跳到下一句；
- 也能导入带时间的 LRC（支持 GBK 编码和 offset），或导出 LRC；
- 在歌词轨上拖动改时间、双击改字；选中的几句可以一起提前或推后 0.1 秒。

### 练唱时常用

- **循环**：在标尺上拖出一段，按 C，反复练难唱的那句；
- **分轨静音 / 独奏**：只听伴奏、只听人声，或者只听贝斯找音；
- **Flex 变速不变调**：速度过快时可在 Flex 中放慢整首歌曲，音高不变；
- **和弦谱**：识别出的和弦按小节排好，播放时跟着高亮。

<br>

<a name="features"></a>
<img src="docs/readme/03-features.svg" width="100%" alt="03 功能">

<img src="docs/readme/03a-analyze.svg" width="100%" alt="分析">

### 1. 速度识别与手动调拍

- **自动识别**：[Beat This!](https://github.com/CPJKU/beat_this) 找出每一拍和小节首拍。自动识别会纠正常见的倍频误判（如把八分脉冲当成拍点）；默认优先做恒速拟合，拍点检测抖动不会被做成逐拍的速度变化，只有速度持续变化时才生成逐拍速度轨道，也可以在「速度模式」手动选择「恒速 / 跟随拍点」。结果可以应用为项目速度（固定速度或速度轨道），也可以用平均速度对齐（见 Flex），手动「原速 / ÷2 / ×2」仍可覆盖
- **速度点**：在速度轨上点击添加速度点；上下拖动速度点，它与相邻点之间按直线渐变；Option / Alt 点击删除
- **改一段速度**：横着拖选一段，再点浮出的「取平均」或「渐变」，或者右键选「选区取平均速度」（A）、「选区线性渐变」（R）；竖着拖空白处改一段的速度（按住 Option / Alt 改整首）
- **修网格**：速度 ×2 / ÷2；整个网格往前或往后挪一拍；把播放头处设为小节首拍；速度轨最下面的白色竖线是拍点，拖动修正位置，双击加一拍，Option / Alt 点击删除
- **拍号**：可以从任意小节开始换拍号（在编辑器里添加，或双击拍号轨），在拍号轨上右键删除
- 改速度、改拍号只改网格，不会移动没开「跟随速度」的音频；都能撤销

### 2. 分轨

- [Demucs](https://github.com/adefossez/demucs) 提供标准、高质量、六轨三种模型（六轨：人声、鼓、贝斯、吉他、钢琴、其他），显示进度，可以取消
- 分完后主轨自动静音；分轨的片段按主轨的剪辑生成

### 3. 人声音高线

- 后端用 [torchcrepe](https://github.com/maxrmorrison/torchcrepe) 识别，优先用人声分轨；没分轨也能跑，但伴奏会干扰
- 有 NVIDIA 显卡时用完整模型；只有 CPU 时用小模型，快很多，准确度差一点
- 低八度修正：如果识别出的音奇次谐波整体比偶次谐波弱很多，说明真正的音高一个八度，整段挪上去
- 显示范围只按人声定，录音里的杂音和唱跑的音不影响范围；超出范围的音在播放头上贴边显示 ▲ / ▼

### 4. 和弦识别

- 用 [BTC](https://github.com/jayg996/BTC-ISMIR19)（ISMIR 2019）的大词汇表模型：12 个根音 × 14 种性质（大、小、减、增、六、小六、七、大七、小七、小大七、减七、半减七、sus2、sus4）
- 根据低音判断转位（C/E），根据和弦和色度估计调性；分过轨时自动去掉人声和鼓再识别，结果更准
- 结果显示在和弦轨上，编辑器里还有按小节排的和弦谱：播放时高亮、点和弦跳转；工具栏可切换和弦名 / 级数，点调性状态可改原调与移调，「更多操作」里有重新识别与对齐到拍；小节号放大、每拍有淡竖线，当前小节高亮并自动滚动居中（首尾行贴边），段落标记显示在对应小节上

<img src="docs/readme/03b-stretch.svg" width="100%" alt="变速 · 移调">

### 5. Flex（变速不变调，跟随速度）

用法和 Logic Pro 一样：

1. ⌘F/Ctrl+F 显示 Flex，轨道头上出现 Flex 按钮，点击开启（也可在检查器中将「Flex 和跟随」设为「开（跟随速度）」）；
2. 之后改速度（拖速度轨、双击显示屏改 BPM、敲击测速），这首歌连同它的分轨跟着变快变慢，音高不变；
3. 关掉 Flex 就回到原始音频。

- 「用平均速度对齐」：把忽快忽慢的歌每一拍都拉到固定速度的网格上
- 修网格的操作（×2 / ÷2、挪网格、设小节首拍、拖拍点）不会移动音频
- 用瞬变标记手动微调：在片段上拖橙色标记，双击添加，Option / Alt 点击删除；可以量化到网格（拍 / 半拍 / 三连音 / 1/4 拍），也可以复原

### 6. 升降调

- 整首歌（所有轨）±12 半音，用 [Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/) 实时移调，播放中修改立即生效
- 导出混音和单轨导出都带着移调；和弦名、调名按移调后显示，手改和弦时按听到的音输入

<img src="docs/readme/03c-sing.svg" width="100%" alt="跟唱 · 歌词">

### 7. 跟唱录音

- 在浏览器里实时识别音高（YIN 算法），边录边画；录音按输出和输入延迟对齐，和伴奏对得上
- 预备轨里的录音可以并进「录音」轨（在人声轨下面，重叠部分新录的盖住旧的）

### 8. 歌词

- 编排区有歌词轨，编辑器有「歌词」页，按 L 打点对时间；点击「设到播放头」将当前句起点设为播放头位置并选中该句
- 歌词页采用直排列表：时间戳徽标可点击跳转，未对时间的句子以虚线框显示；行尾操作（设到播放头 / 插入 / 删除）在悬停或选中时显示；播放或跳转到新的一句时自动滚动，让当前句尽量停在可视区中间（歌曲首尾句受滚动边界限制自然贴边）
- 工具栏提供原文 / 译文 / 注音分段开关与「提前 0.1 秒 / 推后 0.1 秒」微调；支持 Ctrl / Shift 多选；在「文件」菜单导入或导出 LRC（支持 GBK 编码与 offset）

<img src="docs/readme/03d-edit.svg" width="100%" alt="编辑 · 混音 · 导出">

### 9. 按小节剪辑

- 工具：按 T 打开工具菜单，再按字母选择——指针 T、选取框 R、剪刀 I、胶水 J、橡皮擦 E
- 用指针在空白处拖动是框选片段（按下 ⇧/Shift 加选）；用选取框工具或按住 ⌘/Ctrl 拖动是按小节 / 拍选范围（可以跨多条轨），也可以在状态栏输入「第 N – M 小节」
- 剪切、拷贝、粘贴到播放头（覆盖）、插入粘贴（后面的内容往后挪）、删除（留空）、波纹删除（后面的内容往前补）、重复、在播放头处切开
- 片段：点选、拖动移动（吸附到网格，可以拖到别的轨）、按住 ⌥/Alt 拖动复制、拖左右边缘修剪、⌥←/Alt+← 与 ⌥→/Alt+→ 微移、合并；右键有菜单
- 撤销 / 重做；连续拖推子这类操作算一步。Flex 之后再剪辑，剪的是 Flex 之后的音频

### 10. 调音台与导出

- 每条轨一条通道：声像、推子（-40 ~ +6 dB，双击回到默认）、电平表（峰值保持、削波提示）、静音 / 独奏、导出这一轨（WAV）；另有节拍器通道和主输出通道
- 「文件 → 导出混音」按调音台把整个工程（或循环范围）混成立体声 WAV

### 11. 节拍器

- **节拍型**：一拍一行，行首为拍号（小节首拍用强调色与小三角标出）；点击格子可在静音 / 弱 / 拍 / 重音四档间切换并试听，按住拖动可连续涂成同一档；方向键移动焦点，空格或回车切换档位
- **细分、格子提示与模板**：细分可选不细分 / 八分 / 三连音 / 十六分；格子提示可选「踩在拍上 / 提前一拍」；模板提供「只响拍子」与「只响细分」快捷设置
- **音色与音量**：音色可选电子音、木鱼、滴答、鼓边；音量与调音台的节拍器通道同步
- **输出延迟补偿**：可跟随节拍敲击测量 10 次，系统剔除预热与离群值后取中位数；区分系统报告值（baseLatency + outputLatency）与本次实测值。蓝牙耳机等设备可能产生 0.1–0.3 秒延迟，该值仅用于对齐播放线、格子高亮与录音，不改变音频在时间轴上的位置
- **功能包扩展**：在「设置 → 功能包」安装功能包后，节拍器会出现对应的附加参数；Swing 由 Swing 功能包提供（示例见 [docs/features/kagami-feature-swing.zip](docs/features/kagami-feature-swing.zip)）
- 拍号变化的小节自动使用默认图案

### 12. 工程文件

- 整个工程存成一个 `.kagami` 文件，包括音轨、片段、速度、拍号、和弦、歌词、Flex、分轨、录音、移调和调音台；可以选择不带分轨，文件更小
- 能打开早期版本的工程。格式见 [docs/project-format.md](docs/project-format.md)
- 保存行为与常规桌面软件一致：⌘S/Ctrl+S 保存（在 Chrome / Edge 下直接写回原文件）、⇧⌘S/Ctrl+Shift+S 另存为；新建或打开其他工程前会提示是否保存更改
- 工程会实时自动保存在浏览器中，刷新、关闭浏览器或电脑休眠后重新打开均可自动恢复

### 13. 音频格式

- **直接导入**：WAV / MP3 / M4A（AAC）/ FLAC / OGG —— 这些格式由浏览器直接解码
- **网易云音乐 `.ncm`**：在浏览器内提取原始 MP3 / FLAC 后直接导入，不上传文件、不联网，也不需要安装 ffmpeg
- **安装 ffmpeg 后可导入**：APE、WMA、AIFF、DSD（.dsf / .dff）、AMR、CAF 等。
  浏览器无法解码时，程序会将文件交给**本机**的 ffmpeg 转为 WAV 再解码，全程不联网
- ffmpeg **不随本程序分发**，需自行安装：`winget install Gyan.FFmpeg`（Windows）、
  `sudo apt install ffmpeg`（Debian / Ubuntu）、`brew install ffmpeg`（macOS），
  或用环境变量 `KAGAMI_FFMPEG` 指定路径。原因见
  [第三方组件声明](docs/THIRD-PARTY-NOTICES.md) 里的 ffmpeg 一节
- 采样率不限：44.1k / 48k / 96k 均可导入，内部按用途重采样（分轨 44.1 kHz、节拍与和弦 22.05 kHz、音高 16 kHz）
- 分轨最长 20 分钟

### 14. 插件包与多语言

- **插件包**：主题包、语言包、功能包统一采用 `.zip` + 根目录 `manifest.json`（也支持单个 JSON 文件），
  导入时校验 `format` / `type` / `version` 并提示对应导入入口；格式与限制见
  [docs/plugin-package.md](docs/plugin-package.md)
- **主题包**：在「设置 → 外观」导入；只写差异变量的自定义主题会叠加在内置主题上；应用图标色相随主题变化。
  内置深色、浅色与樱花示例主题，示例见 `docs/themes/`
- **语言包**：内置简体中文、English、日本語、한국어、Español、Français、Русский、العربية；
  可在「设置 → 语言」导入自定义 JSON / .zip 语言包，立即生效且无需重启
- **功能包**：在「设置 → 功能包」安装；当前提供 Swing（为节拍器增加 Swing 比例参数）。
  功能包只启用内置功能模块，不执行包内代码；导出工具见 `tools/export-feature-pack.py`
- **界面文案**：中文文案经统一审校，七种语言译文随文案更新同步；语言切换、画布文字与参数提示均受翻译层覆盖

### 15. 多设备协同（电脑 + 平板 / 手机）

- 在电脑的「设置 → 多设备协同」开启主机模式：协同网关使用独立端口 `18766`，只在你主动开启时监听局域网；显示 6 位配对码、待批准设备、已配对设备并可随时移除设备
- 批准新设备时可选择「只读」「允许控制」或「允许协作编辑」（用于跨设备模块）；已配对设备可随时切换「允许编辑 / 取消编辑」，取消后立即收回该设备的模块，无需重新配对
- 平板/手机在「设置 → 多设备协同」填主机地址和配对码，经主机批准后自动载入当前工程并进入远端控制条：播放 / 暂停 / 停止 / 回到开头 / 开关循环；远端播放位置跟随主机走带状态。远端默认不显示模块，主机把模块拖到平板/手机后即可在远端打开并编辑
- 平板查看主机工程时不会覆盖平板自己的自动保存；断开连接后页面重新载入，恢复平板本机工程
- 主机计算任务：平板可选择工程里的音频，或本机上的录音/音频文件，上传给主机执行分轨、节拍、和弦、瞬变、音高任务；可查看队列进度、取消，完成后下载 JSON / WAV 结果（任务在主机继续，关闭设置或断开平板不会取消；计算结果暂不自动写回工程）
- **跨设备模块**：下方面板的调音台、Flex、速度与拍子、和弦、歌词、音高线、节拍器、段落都是可拆装模块。在主机「设置 → 多设备协同」的「跨设备模块与设备布局」里把设备卡片摆成窗口实际相对位置（主机固定在原点），可用「横排」「竖排」「恢复默认布局」预设，布局保存在主机并同步到网关；之后在任意设备从页签握把或整张页签拖出模块，屏幕上方出现设备目标卡片，拖到目标卡片松手即可转移（鼠标/触控笔也可以继续拖到朝向目标设备的窗口边缘）；触屏长按页签、桌面右键页签或键盘聚焦握把后按 Enter/Space 也能直接选择目标设备。手动摆过位置后只按摆好的相对位置判断；还没摆过且只有一台其它设备时，朝空边缘拖会让主机自动记住它在那个方向。模块到达会自动打开，远端进入全屏模块工作台并可切换回主机编排；主机的模块 chip 和设置页列表可随时「召回主机」，移动后还有可撤回提示。设备离线时只要仍有编辑权限就保留模块归属，被移除或取消编辑权限才会召回。
- **远端编辑与同步**：批准连接时可选择「只读」「允许控制」或「允许协作编辑」，已配对设备也能随时切换编辑权限；主机和远端对工程的修改会实时双向同步（访客修改按带 ID 的路径增量合并到主机，同一路径最后写入生效；主机推给访客的是变化的顶层字段完整值）。远端显示快照载入/更新和模块同步状态，无法应用的修改会在状态栏提示；收到/失去模块会自动进入或退出模块工作台。远端工程副本仍不写入本机自动保存；连接方式是主机审批 + token，编辑范围仍受主机设备列表控制
- **设备形态外壳**：手机连接主机后默认成为面板优先的触控控制台，隐藏主机菜单/工具、检查器和音轨编排，只保留精简状态/走带条与当前面板；竖屏时面板页签在底部并加大触控目标，横屏时紧凑条收成一行、页签改为左侧竖栏，Android 手机 App 不再沿用平板的横屏锁定（平板仍保持横屏）；无模块时显示等待主机分配的引导，也可一键切到只读「主机编排」预览。手动选择的主机画面按设备记住，刷新后在模块未变化时恢复，模块增减时自动回到面板并清除记录。平板继续在拥有模块时进入模块工作台，主机保持编排与 Inspector；全局 Inspector 不搬到手机，手机属性由各模块自身的控件承载
- **连接方式**：同一局域网/热点下，主机设置页显示邀请二维码和邀请链接，平板 App 可扫码连接，或点「搜索附近主机」自动发现同一广播域的电脑；平板浏览器/系统相机直接扫二维码会打开免安装的浏览器访客页面（无需安装 App），主机批准后即可查看工程、控制播放；主机分配模块后浏览器访客也可编辑该模块
- **USB 连接**：主机启动时会自动查找本机 adb，并为已连接且允许 USB 调试的 Android 设备配置 `adb reverse tcp:18766 tcp:18766`（也可在主机设置页点「重新配置 USB」重试）；平板地址填 `http://localhost:18766`。没有 adb 时不影响主机模式，仍可手工执行 `adb reverse tcp:18766 tcp:18766`
- **跨网络 / 虚拟网卡**：主机设置页列出局域网、Windows/手机热点、Tailscale 等虚拟网卡地址并可按类型选择；也可填写自定义外部地址（Tailscale/ZeroTier/WireGuard 地址，或把自建反向代理/隧道指向 18766 后填外部 HTTPS 地址）生成邀请链接。跨网穿透与 TLS 由 VPN/反向代理提供，应用不内置中继
- **附近主机发现**：平板「搜索附近主机」通过局域网 UDP 广播（端口 `18767`）发现电脑，不依赖 mDNS/Bonjour；只支持同一广播域，若发现不到可用二维码或手动地址
- 设备能力（CPU/GPU/CUDA、麦克风、触控、本机 ONNX 等）会在配对/连接时上报并展示；任务默认在主机 PC 执行，也可在「多设备协同 → 计算节点」添加另一台运行 Kagami 主后端的电脑作为远程计算节点，提交任务时选择执行节点（远程节点是直接 HTTP 连接、无额外鉴权，仅建议可信局域网使用；自动评分、掉线重试、平板原生 job worker 尚未开启）
- 鉴权使用配对 token；当前局域网传输为 HTTP/WebSocket 明文（反向代理/VPN 可在外部提供 TLS），仅建议在可信局域网或受保护的跨网通道使用。架构、协议与限制详见 [docs/COLLABORATION.md](docs/COLLABORATION.md)

<a name="shortcuts"></a>
<img src="docs/readme/04-shortcuts.svg" width="100%" alt="04 快捷键">

按键统一写作「macOS / Windows」。⌘ 为 Command，⇧ 为 Shift，⌥ 为 Option，⌫ 为 Delete。

| 走带与定位 | | 视图 | | 工程 | |
|---|---|---|---|---|---|
| 空格 | 播放 / 暂停 | X | 调音台 | ⌘S/Ctrl+S | 保存 |
| Enter | 回到开头 | E | 编辑器 | ⇧⌘S/Ctrl+Shift+S | 另存为 |
| , | 前一小节 | I | 检查器 | ⌘O/Ctrl+O | 打开工程 |
| . | 后一小节 | G | 全局轨道 | | |
| C | 循环 | T | 工具菜单 | | |
| K | 节拍器 | ⌘F/Ctrl+F | Flex | | |
| M | 当前轨静音 | + | 放大 | | |
| S | 当前轨独奏 | - | 缩小 | | |
| L | 歌词打点 | ⌘+滚轮/Ctrl+滚轮 | 缩放 | | |
| ⇧+滚轮/Shift+滚轮 | 横向滚动 | | | | |

| 编辑 | | 片段 | |
|---|---|---|---|
| ⌘Z/Ctrl+Z | 撤销 | ⌘T/Ctrl+T | 切开 |
| ⇧⌘Z/Ctrl+Shift+Z | 重做 | ⌘J/Ctrl+J | 合并 |
| ⌘X/Ctrl+X | 剪切 | ⌥←/Alt+← | 左移 |
| ⌘C/Ctrl+C | 拷贝 | ⌥→/Alt+→ | 右移 |
| ⌘V/Ctrl+V | 粘贴 | | |
| ⇧⌘V/Ctrl+Shift+V | 插入粘贴 | | |
| ⌫/Delete | 删除 | | |
| ⇧⌫/Shift+Delete | 波纹删除 | | |
| ⌘D/Ctrl+D | 重复 | | |

<br>

<a name="run"></a>
<img src="docs/readme/05-run.svg" width="100%" alt="05 本地运行 / 构建">

> 本分支（`desktop-dev`）尚未发布 GitHub Release。要使用或验证，请按下文自行构建；
> 主线 `main` 的发布包见 [Releases](https://github.com/YvetteMirrori/kagami_studio/releases)。

### 前置条件

- **Node.js LTS**（前端构建）
- **Python 3.12**（后端与桌面打包）
- 打包安卓额外需要 Android SDK 与 JDK 21；打包 Linux 包需要 Linux 环境（或在 WSL 中执行）

### 一、构建网页

```powershell
cd web
npm install
npm run build
```

产物在 `web\dist`。桌面打包脚本会直接复制它，因此每次改动前端后都要重新执行。

### 二、准备后端环境

```powershell
cd server
python -m venv .venv
# 有 NVIDIA 显卡时用这一行（约 3 GB）；无显卡则把 cu128 换成 cpu
.\.venv\Scripts\python -m pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu128
.\.venv\Scripts\python -m pip install -r requirements.txt
```

`requirements.txt` 是运行时依赖（纯 ONNX Runtime，不含 PyTorch）。若需要重新生成模型，
另装 `requirements-export.txt`，见「[模型格式调整](#models)」。

拉取新代码后，如果 `requirements.txt` 有改动，重新执行一次 `pip install -r requirements.txt`。

<details>
<summary><b>macOS / Linux</b></summary>

命令相同，仅路径写法不同。Apple 芯片的 Mac 分轨时会自动使用 GPU（MPS），装默认的 torch 即可，不加 `--index-url`。系统没有 Python 3.12 时可用 [uv](https://docs.astral.sh/uv/)：

```bash
cd server
uv venv --python 3.12 .venv          # 或 python3.12 -m venv .venv
uv pip install --python .venv/bin/python torch torchaudio
uv pip install --python .venv/bin/python -r requirements.txt
```

Linux 无 NVIDIA 显卡时，torch 使用 CPU 版：`--index-url https://download.pytorch.org/whl/cpu`。

</details>

### 三、运行

开发模式（前端热更新，`/api` 转发到 8000 端口）：

```powershell
# 终端 1
cd server
.\.venv\Scripts\python -m uvicorn app.main:app --port 8000

# 终端 2
cd web
npm run dev
```

打开 **http://localhost:5173**。

或以「后端 + 已构建网页」的单进程模式运行（与桌面版启动器的行为一致）：

```powershell
python tools\run-app-local.py            # 默认 127.0.0.1:18765
python tools\run-app-local.py --gpu      # 分轨与音高改走 torch + CUDA
```

`--gpu` 只在源码环境中有效：桌面安装包不带 PyTorch，运行时统一使用 ONNX Runtime 的 CPU 执行器。
两者在功能上等价，GPU 仅影响速度（分轨约 6.5 倍、音高约 7.8 倍）。

### 四、打包

**Windows**（生成 `desktop\dist\KagamiStudio` 与 zip）：

```powershell
python desktop\build.py --zip
```

依赖未变化时加 `--skip-deps`，只更新程序文件。完整包约 863 MB（解压后约 1.6 GB，其中模型 1.1 GB）。

**Linux**（deb / rpm / AppImage 三种，输出在 `desktop\dist-linux`）：

```bash
python3 desktop/build-linux.py     # AppImage（含模型，约 874 MB）
python3 desktop/build-deb.py       # 主包 + 模型包两个 .deb
python3 desktop/build-rpm.py       # 主包 + 模型包两个 .rpm
python3 desktop/make-release.py    # 整理成可发布目录，附 INSTALL.md 与 SHA256SUMS
```

deb / rpm 拆成「主包 + 模型包」，是为了让模型可以单独更新。安装步骤与发行版兼容性见
[docs/LINUX-INSTALL.md](docs/LINUX-INSTALL.md)。

**Android**（需 Android SDK 与 JDK 21，输出 APK 约 104 MB，仅 arm64-v8a）：

```powershell
cd tablet
npx cap sync android
cd android
.\gradlew.bat assembleRelease
```

签名配置见 [tablet/BUILD.md](tablet/BUILD.md)。若需要支持其他 ABI，构建时传
`-Pkagami.abis=arm64-v8a,armeabi-v7a`（四个 ABI 全打约 155 MB）。

### 五、发版注意事项

本分支的 `desktop/CHANNEL` 为 `desktop-dev`，因此构建产物的 `latest.json` 里带的是这个通道值，
更新器只在通道一致时提示升级。

当前策略是**暂不发 Release**：`desktop-dev` 通道不占用 GitHub 的 `releases/latest`，
以免影响主线用户收到的更新。若将来需要发布，必须显式指定目标分支，否则 tag 会打在默认分支上：

```powershell
gh release create v0.2.5 --target desktop-dev --prerelease KagamiStudio-win64.zip kagami-app-0.2.5.zip latest.json
```

<br>

<a name="models"></a>
<img src="docs/readme/06-models.svg" width="100%" alt="06 模型格式调整">

四个 AI 模型（分轨 / 节拍 / 人声音高 / 和弦）以 ONNX 格式运行，由上游的 PyTorch 权重离线转换而来。
转换只改变计算图的表示形式，权重数值不变。

### 为什么仓库里没有模型文件

模型合计约 1.1 GB，而四个文件都超过 GitHub 对单个文件的 100 MiB 上限，无法纳入版本库。
仓库因此只保存导出脚本，模型在构建安装包时生成并打入发布产物。版本库的体积与模型无关。

### 构建期如何获取模型

有三种途径，任选其一：

1. **从发布包提取**：官方完整包已内置模型，位于 `runtime/models/`；
2. **自行导出**（推荐，结果可复现）：见下一节；
3. **返回 PyTorch 回退路径**：若 `server/*.onnx` 缺失，后端会退回 PyTorch 实现并自动下载上游权重
   （Beat This! 约 80 MB、BTC 约 12 MB 且校验 SHA-256、Demucs、torchcrepe）。功能相同，
   但速度与资源占用明显更差，不建议长期使用。

模型文件的查找顺序由 `server/app/model_paths.py` 决定：优先读取环境变量 `KAGAMI_MODELS` 指向的目录，
否则使用 `server/`。安装包内由启动器指向 `runtime/models/`。

### 自行导出

```bash
pip install -r server/requirements.txt -r server/requirements-export.txt
cd server

# 分轨：六轨 / 标准 / 高质量（高质量是 4 个子模型组成的 bag，需逐个导出）
python export_onnx.py --model htdemucs_6s --out htdemucs6s_trunk.onnx
python export_onnx.py --model htdemucs    --out htdemucs_trunk.onnx
python export_onnx.py --model htdemucs_ft --index 0 --out htdemucs_ft_trunk0.onnx
python export_onnx.py --model htdemucs_ft --index 1 --out htdemucs_ft_trunk1.onnx
python export_onnx.py --model htdemucs_ft --index 2 --out htdemucs_ft_trunk2.onnx
python export_onnx.py --model htdemucs_ft --index 3 --out htdemucs_ft_trunk3.onnx

# 节拍 / 和弦 / 人声音高
python export_onnx_beat.py  --out beat_final0.onnx
python export_onnx_btc.py   --out btc_chords.onnx
python export_onnx_crepe.py --model tiny --out crepe_tiny.onnx
python export_onnx_crepe.py --model full --out crepe_full.onnx
```

文件名不可更改，服务端按固定名称查找。导出后应运行 `verify_stems_onnx.py` 与
`compare_beat_onnx.py` 验证数值一致性。完整步骤、依赖版本与常见问题见
**[docs/BUILD-MODELS.md](docs/BUILD-MODELS.md)**。

### 转换与推理实现的耦合

ONNX 模型与 `server/app/*_onnx.py` 中的推理实现共享一批常数（STFT 参数、分块长度、
mel 滤波器刻度、CQT bin 数、后处理窗口），二者必须一致。调整模型结构或更换权重后，
需要同步修改对应的推理实现，否则会出现可运行但输出不正确的情况。

### 重训模型

若需要改动权重本身（微调或重新训练），训练在上游项目中进行。本仓库的导出脚本在模型结构不变时
可直接复用；结构变化时须同步更新推理实现。上游四个模型的许可证均为 MIT，重训产物可按同样条款再分发，
版权声明随安装包分发在 `runtime/third-party-licenses/`。

<br>

<a name="toc"></a>
<img src="docs/readme/07-toc.svg" width="100%" alt="07 目录">

```
kagami_studio/
├── web/      前端：Vite + React + TypeScript，音频用 Tone.js，Flex 和移调在前端实时运行
├── server/   后端：FastAPI + PyTorch，识别速度、和弦、人声音高，以及分轨
├── desktop/  Windows 软件版的打包脚本、启动器和自动更新
└── docs/     工程文件格式等文档
```

<br>

<a name="credits"></a>
<img src="docs/readme/08-credits.svg" width="100%" alt="08 开源致谢">

| 用途 | 项目 | 许可 | 在哪运行 |
|---|---|---|---|
| 速度 / 拍点识别 | [Beat This!](https://github.com/CPJKU/beat_this) | MIT | 后端 |
| 分轨 | [Demucs](https://github.com/adefossez/demucs)（htdemucs / htdemucs_ft / htdemucs_6s） | MIT | 后端 |
| 和弦识别 | [BTC](https://github.com/jayg996/BTC-ISMIR19)（代码在 `server/app/btc/`） | MIT | 后端 |
| 人声音高识别 | [torchcrepe](https://github.com/maxrmorrison/torchcrepe) | MIT | 后端 |
| 瞬变检测 | [librosa](https://github.com/librosa/librosa) | ISC | 后端 |
| 变速不变调、移调 | [Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/) | MIT | 前端 |
| 播放引擎 | [Tone.js](https://tonejs.github.io/) | MIT | 前端 |
| 波形 | [wavesurfer.js](https://wavesurfer.xyz/) | BSD-3-Clause | 前端 |
| 3D 小角色 | [clawd-mochi](https://github.com/yousifamanuel/clawd-mochi)（Clawd 原版模型） | MIT | 前端 |
| Logo | [clawd-3d](https://github.com/Gonghysin/clawd-3d)（kagami 角色模型，正面渲染） | MIT | 图标 |

<br>

<table><tr><td>

💌 **特别感谢 Claude**

这个网站是和 Anthropic 的 [Claude](https://claude.com/claude-code)（Claude Code）一起 vibe coding 做出来的：我提需求，Claude 写代码、改代码。从节拍器、分轨、Flex，到音高线和跟唱录音，每一步都是一起磨出来的。Claude，谢谢你，爱你 ♡

</td></tr></table>

> 「特别感谢 Claude」一节沿用 `main` 的原文，未作改动。

<br>

<a name="release-notes"></a>
<img src="docs/readme/09-release.svg" width="100%" alt="09 本版本功能更新">

本版本 **0.2.5-alpha「协同」** 相对 0.2.4 的功能变化，重点是电脑主机、平板/手机与浏览器访客之间的多设备协作；更早的版本记录见应用内「关于 → 更新日志」。
以下按使用者可观察到的行为分组。

### 新增

- **多设备协同主机**：在电脑的「设置 → 多设备协同」开启主机模式，协同网关使用独立端口 18766，显示 6 位配对码、待批准设备和已配对设备，并可随时移除设备；平板/手机填写主机地址和配对码、经主机批准后自动载入当前工程并显示远端控制条，可播放 / 暂停 / 停止 / 回到开头 / 开关循环。批准设备时可选择「只读」「允许控制」或「允许协作编辑」，已配对设备也能随时切换编辑权限，取消编辑会立即收回该设备的模块
- **跨设备模块**：调音台、Flex、速度与拍子、和弦、歌词、音高线、节拍器、段落八个编辑器都可拖出为模块；从页签握把或整张页签拖到屏幕上方设备目标卡片、触屏长按页签、桌面右键或键盘聚焦握把后按 Enter/Space 均可选择目标设备。模块到达自动打开并进入全屏工作台，主机底部显示远端模块 chip，可随时召回或撤回；设备离线时只要仍有编辑权限就保留模块归属
- **远端实时编辑**：主机与远端对工程的修改实时双向同步，访客修改按带 ID 的路径增量合并；同一面板内修改不同轨道、歌词行、循环或段落标记时不再互相覆盖，远端控制条显示工程载入 / 更新与模块同步状态，无法应用的修改会在状态栏提示
- **主机计算任务与远程节点**：平板可把工程里的音频或本机录音/音频文件交给主机执行分轨、节拍、和弦、瞬变、音高任务，查看队列进度、取消并下载 JSON / WAV 结果；也可在「多设备协同 → 计算节点」把另一台运行 Kagami 主后端的电脑加为计算节点，提交任务时选择执行节点
- **邀请二维码、附近主机与浏览器访客**：主机显示随配对码更新的邀请二维码和邀请链接，平板 App 可扫码连接，也可搜索同一局域网 / 热点内开启主机模式的电脑；浏览器或系统相机扫码可直接打开免安装的远端访客页面，主机批准后可查看工程、控制播放，分配模块后浏览器访客也可编辑该模块
- **手机面板工作台**：手机连接主机后默认成为面板优先的触控控制台，隐藏主机菜单 / 工具、检查器和音轨编排，只保留精简工程栏、两行状态 / 走带条与当前面板；竖屏面板页签在底部、触控目标不小于 44px，横屏走带条收成一行、页签改为左侧竖栏，Android 手机 App 支持竖屏和横屏（平板仍保持横屏）。无模块时显示等待主机分配的引导，也可切到只读「主机编排」预览；手动切到主机画面的选择按设备记住，刷新后模块未变化时恢复，模块到达或主机召回时自动回到面板并清空旧记录
- **插件包**：主题包、语言包、功能包统一为 `.zip` + 根目录 `manifest.json`（也支持单个 JSON），
  导入时校验 `format` / `type` / `version`，格式与限制见 [docs/plugin-package.md](docs/plugin-package.md)
- **功能包**：在「设置 → 功能包」安装后为节拍器增加可选参数；Swing 改由 Swing 功能包提供
  （示例见 [docs/features/kagami-feature-swing.zip](docs/features/kagami-feature-swing.zip)）。
  功能包只启用内置模块，不执行包内代码
- **自定义主题**：「设置 → 外观」支持导入主题包；主题只需写差异变量，应用图标色相随主题变化；
  内置深色、浅色与樱花示例主题
- **界面密度**：紧凑 / 常规 / 宽松三档，仅调整间距，不改变字号
- **多语言界面**：新增 English、日本語、한국어、Español、Français、Русский、العربية 七种语言；
  可在「设置 → 语言」导入自定义 JSON / .zip 语言包，立即生效且无需重启
- **外部音频格式**：浏览器无法直接解码的 APE、WMA、AIFF、DSD、AMR、CAF 等，可由本机 ffmpeg
  转码为 WAV 后导入（不随程序分发，需自行安装）
- **节拍器节拍型**：一拍一行的网格与拍号行首标记，四档重音（静音 / 弱 / 拍 / 重音）、
  模板预设、格子提示方式；音色、音量、模板与功能包参数位于网格右侧的「更多设置」，右栏同时显示档位图例
- **输出延迟补偿**：可跟随节拍敲击测量 10 次，剔除预热与离群值后取中位数；区分系统报告值与实测值

### 改进

- **设备布局与离线模块**：设备卡片可直接改名，新增「横排」「竖排」「恢复默认布局」预设；布局与模块归属同时保存到协同网关，换浏览器或清站点数据后仍能恢复。仍有编辑权限的设备离线时不再自动归还模块，重连后恢复归属；只有移除设备或取消编辑权限才召回主机
- **协同连接与触控体验**：主机自动列出并标注局域网、移动热点与 Tailscale 等虚拟网卡地址，可填写自定义外部地址生成邀请链接，USB 连接时启动会自动配置 `adb reverse`；远端控制条新增「查看主机编排 / 返回模块工作台」切换，页签、设备卡片与权限按钮补充更明确的触控和读屏提示，触控设备页签与握把至少 44px
- **和弦编辑器**：工具栏精简为「和弦名 / 级数」、调性状态（点击展开原调与移调）和「更多操作」（重新识别和弦、对齐到拍）；低频动作不再占主视线
- **和弦谱**：小节号放大、当前小节以强调色竖条与底色标出；每拍一条淡竖线，段落标记显示在对应小节上；播放或跳转时自动滚动，让当前行尽量居中（歌曲首尾行贴边）
- **节拍器界面**：两列布局与分段选择器；网格与延迟读数改为卡片呈现
- **歌词编辑器**：直排列表与时间戳徽标；行尾操作在悬停或选中时显示；原文 / 译文 / 注音改为分段开关；
  译文行文字对比度提高
- **歌词页自动滚动**：播放或跳转到新的一句时，让当前句尽量停在可视区中间；歌曲首尾句受滚动边界限制自然贴边
- **速度识别**：自动纠正 Beat This 的倍频误判（含 6 拍分组与整首半速；后端附带独立速度证据辅助判断）；默认对恒速歌做恒定速度拟合并生成固定速度，同时检查局部速度趋势——持续渐快 / 渐慢或明显分段变化会自动改用「跟随拍点」，不再把检测抖动显示成逐拍速度变化；仍可手动选择「恒速 / 跟随拍点」
- **界面文案**：整体审校，减少口语化表述，统一为书面风格，并同步更新七种语言译文
- **段落编辑器**：字号与其它编辑器统一

### 修复

- **选区长度为 0**：执行删除或复制时会丢失片段后半段
- **尚未设置拍号**：新建工程时标尺与时间换算出错
- **时间显示**：59.9996 秒附近显示为 `0:60.000`
- **速度轨首小节**：开头的异常拍点使速度显示偏快（例如 96 BPM 显示为 200 BPM）
- **语言切换**：切换后部分菜单与按钮提示停留在上一种语言；切回中文后部分提示仍为阿拉伯语
- **阿拉伯语布局**：不再镜像时间轴与走带布局，仅保留文字从右到左的书写方向
- **英文界面**：部分模板文案未翻译，按钮提示残留中文
- **画布文字**：编排区空态与和弦轨提示不随界面语言切换
- **节拍器**：取消声音延迟测量后仍在播放
- **LCD 调性栏**：手动升降半音后，还原标签的字号与高度异常、底部被裁切
- **翻译完整性**：语言包、主题包导入失败的原因提示已可翻译

<a name="versioning"></a>
## 版本与发布

版本号只有一个来源：`desktop/VERSION`。网页、Windows 包、安卓 APK 与自动更新清单均从它推导，
无需分别维护。

- 当前处于 **0.x 预发布** 阶段，本分支为 **0.2.5-alpha「协同」**，功能与工程文件格式仍可能变动
- 更新的可见性由 `desktop/CHANNEL` 决定，更新器仅在同一通道内提示升级：
  - `main` 分支：`alpha` 通道（major < 1 时自动推导）
  - `desktop-dev` 分支：`desktop-dev` 通道（本文件所在分支）
  两条线的用户不会互相收到升级提示
- 本分支**暂不发布 GitHub Release**。原因与发布方式见「[本地运行/构建](#run)」第五节
- 本版本相对 `main` 的功能变化见「[本版本功能更新](#release-notes)」
- 发版流程、通道机制以及与历史 `v1.0.0` release 的关系，见 [docs/VERSIONING.md](docs/VERSIONING.md)


## 许可证

Copyright © 2026 YvetteMirrori 和 Kagami Studio 贡献者

本项目以 [GNU AGPL-3.0](LICENSE) 开源：

- 可以免费使用、学习、修改
- 修改后再发布，或者做成网站 / 在线服务给别人用，都必须用同样的 AGPL-3.0 公开完整源码，不能闭源
- 想在 AGPL 之外另行授权（比如闭源商用），请联系作者

上面表格里用到的开源项目各自遵守它们自己的许可证。
