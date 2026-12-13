> **这是 `desktop-dev` 分支** —— 桌面线，当前 **`0.2.4-alpha`**。
> 主线功能以 [`main`](https://github.com/YvetteMirrori/kagami_studio/tree/main) 为准；
> 本分支的发行包走独立的 **`desktop-dev`** 更新通道，和主线的更新互不干扰。
> 这个分支相比主线改了些什么，见文末「[版本与发布](#版本与发布)」。

<div align="center">

<img src="docs/logo.png" width="140" alt="kagami_studio logo">

<img src="docs/readme/hero.svg" width="100%" alt="kagami_studio：给主唱 / 唱见的扒歌工作台">

导入一首歌，自动识别速度、分出人声和伴奏、画出人声音高线；<br>
再升降调、对歌词，跟着伴奏录一遍，看看自己唱得准不准。

![React](https://img.shields.io/badge/React_19-20232A?logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white)
![Tone.js](https://img.shields.io/badge/Tone.js-F734D7)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![PyTorch](https://img.shields.io/badge/PyTorch-EE4C2C?logo=pytorch&logoColor=white)

[界面](#ui) · [面向主唱 / 唱见](#singer) · [功能](#features) · [快捷键](#shortcuts) · [本地运行](#run) · [开源致谢](#credits)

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
| **编⁠排⁠区** | 标尺上半部分拖出循环范围，下半部分点击或拖动移动播放头；全局轨（和弦、速度、拍号、歌词）按 G 开关；播放线走到右边缘自动翻页 |
| **检⁠查⁠器** | 选中片段的位置、长度和「Flex 和跟随」；当前轨的 Flex、音量、声像 |
| **编⁠辑⁠器** | 七个页签：调音台、Flex 编辑、速度与拍子、和弦、歌词、音高线、节拍器 |
| **状⁠态⁠栏** | 操作提示和进度（分轨、识别都能取消）；输入「第 N – M 小节」选区；当前选区信息 |

音轨下面的空白处站着 3D 小角色，播放时跟着拍子跳；点一下会「咪」一声，从左到右依次是 do re mi fa sol la si do…不想要可以在「视图」里关掉。

<br>

<a name="singer"></a>
<img src="docs/readme/02-singer.svg" width="100%" alt="02 面向主唱 / 唱见">

扒一首歌、练一首歌，大致按这个顺序：

```
导入歌曲 → 一键扒歌 → 升降调到自己的调 → 对歌词 → 看音高线、跟唱录音 → 导出伴奏
```

### 一键扒歌

点控制条上的「一键扒歌」，依次完成三步：

1. **识别速度**并设成项目速度，网格和节拍器跟着歌走；
2. **分成六轨**：人声、鼓、贝斯、吉他、钢琴、其他；
3. 用分出来的人声**识别人声音高线**。

某一步失败不影响其他步骤，结束时会说明哪步没成功。速度识别成快一倍或慢一倍时，点状态栏上的「速度 ÷2 / ×2」就能改回来。

### 升降调

控制条「调」那格的 ♭ / ♯ 把整首歌升降半音（±12），**速度和节拍器都不变**，播放中改了马上能听到。导出混音也带着移调，和弦名、调名按移调后显示。只要伴奏的话，把「人声」轨静音再导出。

### 人声音高线

编辑器的「音高线」页，样子像钢琴卷帘：

- 🟧 **橙色线**是原唱的连续音高，方块是归到半音的音，上方一条显示歌词；
- 播放头上标出 C3 / C4 / C5 的位置，以及此刻唱的音和偏了多少音分；
- 鼠标指到哪里，就显示那里的音名和音分；画面跟着播放滚动，移调后按移调后的音高显示；
- 高音不会被识别低一个八度，比如原唱的 D6 不会显示成 D5；
- 琴键可以上下拖、用滚轮挪，双击回到原位。

### 跟唱录音

音高线页左下角是录音键。按下后从播放头开始跟着伴奏录，**你唱的音高实时画成 🟦 青色线**，和原唱的橙色线叠在一起，哪里唱高、哪里唱低一眼就能看出来。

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
- **Flex 变速不变调**：嫌太快就整首放慢练，音高不变；
- **和弦谱**：识别出的和弦按小节排好，播放时跟着高亮。

<br>

<a name="features"></a>
<img src="docs/readme/03-features.svg" width="100%" alt="03 功能">

<img src="docs/readme/03a-analyze.svg" width="100%" alt="分析">

### 1. 速度识别与手动调拍

- **自动识别**：[Beat This!](https://github.com/CPJKU/beat_this) 找出每一拍和小节首拍。结果可以应用为速度轨道（网格跟着歌走，音频不动），也可以用平均速度对齐（见 Flex）
- **速度点**：在速度轨上点一下加一个速度点；上下拖点，它和相邻点之间按直线渐变；Option / Alt 点一下删掉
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
- 结果显示在和弦轨上，编辑器里还有按小节排的和弦谱（播放时高亮，点和弦跳转）；可以切换级数显示、手动改调、对齐到拍，双击和弦手动修改

<img src="docs/readme/03b-stretch.svg" width="100%" alt="变速 · 移调">

### 5. Flex（变速不变调，跟随速度）

用法和 Logic Pro 一样：

1. ⌘F 显示 Flex，轨道头上出现 Flex 按钮，点它打开（也可以在检查器里把「Flex 和跟随」设为「开（跟随速度）」）；
2. 之后改速度（拖速度轨、双击显示屏改 BPM、敲击测速），这首歌连同它的分轨跟着变快变慢，音高不变；
3. 关掉 Flex 就回到原始音频。

- 「用平均速度对齐」：把忽快忽慢的歌每一拍都拉到固定速度的网格上
- 修网格的操作（×2 / ÷2、挪网格、设小节首拍、拖拍点）不会移动音频
- 用瞬变标记手动微调：在片段上拖橙色标记，双击添加，Option / Alt 点击删除；可以量化到网格（拍 / 半拍 / 三连音 / 1/4 拍），也可以复原

### 6. 升降调

- 整首歌（所有轨）±12 半音，用 [Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/) 实时移调，播放中改了马上生效
- 导出混音和单轨导出都带着移调；和弦名、调名按移调后显示，手改和弦时按听到的音输入

<img src="docs/readme/03c-sing.svg" width="100%" alt="跟唱 · 歌词">

### 7. 跟唱录音

- 在浏览器里实时识别音高（YIN 算法），边录边画；录音按输出和输入延迟对齐，和伴奏对得上
- 预备轨里的录音可以并进「录音」轨（在人声轨下面，重叠部分新录的盖住旧的）

### 8. 歌词

- 编排区有歌词轨，编辑器有「歌词」页，按 L 打点对时间；点「设到播放头」把这句设到当前位置，同时选中它
- 在「文件」菜单导入或导出 LRC；像在文件夹里一样多选（Ctrl / Shift），只挪动选中的句子

<img src="docs/readme/03d-edit.svg" width="100%" alt="编辑 · 混音 · 导出">

### 9. 按小节剪辑

- 工具：按 T 打开工具菜单，再按字母选择——指针 T、选取框 R、剪刀 I、胶水 J、橡皮擦 E
- 用指针在空白处拖动是框选片段（⇧ 加选）；用选取框工具或按住 ⌘ 拖动是按小节 / 拍选范围（可以跨多条轨），也可以在状态栏输入「第 N – M 小节」
- 剪切、拷贝、粘贴到播放头（覆盖）、插入粘贴（后面的内容往后挪）、删除（留空）、波纹删除（后面的内容往前补）、重复、在播放头处切开
- 片段：点选、拖动移动（吸附到网格，可以拖到别的轨）、Option / Alt 拖动复制、拖左右边缘修剪、⌥← / ⌥→ 微移、合并；右键有菜单
- 撤销 / 重做；连续拖推子这类操作算一步。Flex 之后再剪辑，剪的是 Flex 之后的音频

### 10. 调音台与导出

- 每条轨一条通道：声像、推子（-40 ~ +6 dB，双击回到默认）、电平表（峰值保持、削波提示）、静音 / 独奏、导出这一轨（WAV）；另有节拍器通道和主输出通道
- 「文件 → 导出混音」按调音台把整个工程（或循环范围）混成立体声 WAV

### 11. 节拍器

- 可以设细分、步进图案（重音 / 拍 / 弱 / 静音）、格子提示方式、声音延迟（可以跟着敲来测量）
- 拍号变化的小节自动用对应的图案

### 12. 工程文件

- 整个工程存成一个 `.kagami` 文件，包括音轨、片段、速度、拍号、和弦、歌词、Flex、分轨、录音、移调和调音台；可以选择不带分轨，文件更小
- 能打开早期版本的工程。格式见 [docs/project-format.md](docs/project-format.md)
- 像 Office 一样保存：⌘S 保存（Chrome / Edge 直接写回原文件）、⇧⌘S 另存为；新建、打开别的工程前会问要不要保存更改
- 工程随时自动存在浏览器里，刷新、关掉浏览器、电脑休眠后再打开都会自动恢复，不怕丢

<br>

<a name="shortcuts"></a>
<img src="docs/readme/04-shortcuts.svg" width="100%" alt="04 快捷键">

Windows 上 ⌘ 换成 Ctrl，⌥ 换成 Alt。

| 播放 | | 视图 | | 编辑 | |
|---|---|---|---|---|---|
| 空格 | 播放 / 暂停 | X | 调音台 | ⌘Z / ⇧⌘Z | 撤销 / 重做 |
| Enter | 回到开头 | E | 编辑器 | ⌘X / ⌘C / ⌘V | 剪切 / 拷贝 / 粘贴 |
| , / . | 前 / 后一小节 | I | 检查器 | ⇧⌘V | 插入粘贴 |
| C | 循环 | G | 全局轨道 | ⌫ / ⇧⌫ | 删除 / 波纹删除 |
| K | 节拍器 | ⌘F | Flex | ⌘D | 重复 |
| M / S | 当前轨静音 / 独奏 | + / - | 缩放 | ⌘T / ⌘J | 切开 / 合并 |
| L | 歌词打点 | ⌘ + 滚轮 | 缩放 | T | 工具菜单 |
| ⌘S / ⇧⌘S | 保存 / 另存为 | ⇧ + 滚轮 | 横向滚动 | ⌥← / ⌥→ | 微移片段 |
| ⌘O | 打开工程 | | | | |

<br>

<a name="run"></a>
<img src="docs/readme/05-run.svg" width="100%" alt="05 本地运行">

### Windows 软件版（不用装任何东西）

解压 `KagamiStudio-win64.zip`，双击里面的 **Kagami Studio.exe** 就会打开一个独立窗口，关掉窗口程序就退出。

- 默认用 CPU，没有显卡的电脑也能用；有 NVIDIA 显卡的话，运行一次文件夹里的「启用显卡加速.bat」，分轨会快很多
- AI 模型第一次用到时自动下载（需要联网）
- 自动保存的工程、模型和日志放在 `%LOCALAPPDATA%\KagamiStudio`
- 自动更新：打开时检查 GitHub Releases 上的新版本，状态栏问要不要更新，下载完点「现在重启」就换上；新版本打不开会自动换回旧版

> 目前只有 Windows 版。在线许愿好心人把源码拉下来，编译 Mac / Linux 等其他系统的版本 🙏

自己打包：装好 Node.js 和 Python 3.12 后，在仓库根目录运行下面的命令，会生成 `desktop\dist\KagamiStudio` 文件夹和 zip。改了代码后加 `--skip-deps` 只更新程序文件，几十秒就好。

```powershell
python desktop\build.py --zip
```

发新版：先改 `desktop\VERSION` 里的版本号，再运行下面的命令，会把完整包、小更新包和 `latest.json` 发到 GitHub Releases。Python / PyTorch 等依赖没变的话，老用户只下载几 MB 的小包。

```powershell
python desktop\build.py --skip-deps --release --notes "这一版更新了什么"
```

### 开发环境

需要 **Node.js LTS** 和 **Python 3.12**。前端、后端各开一个 PowerShell 窗口。

### 后端

第一次先安装：

```powershell
cd server
python -m venv .venv
# 有 NVIDIA 显卡用这行（约 3GB）；没有的话把 cu128 换成 cpu
.\.venv\Scripts\python -m pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu128
.\.venv\Scripts\python -m pip install -r requirements.txt
```

启动：

```powershell
cd server
.\.venv\Scripts\python -m uvicorn app.main:app --port 8000
```

各个模型在第一次用到时自动下载：Beat This!（约 80 MB）、BTC（约 12 MB，会校验 SHA-256）、Demucs（标准约 80 MB / 高质量约 320 MB / 六轨约 55 MB）、torchcrepe。

拉取新代码后，如果 `requirements.txt` 有变化，再运行一次上面的 `pip install -r requirements.txt`。

<details>
<summary><b>macOS / Linux</b></summary>

在终端里运行，命令和上面一样，只是路径写法不同。Mac 上装默认的 torch 就行（不加 `--index-url`），Apple 芯片的 Mac 分轨时自动用 GPU（MPS）。系统里没有 Python 3.12 的话，可以用 [uv](https://docs.astral.sh/uv/) 装：

```bash
cd server
uv venv --python 3.12 .venv          # 或 python3.12 -m venv .venv
uv pip install --python .venv/bin/python torch torchaudio
uv pip install --python .venv/bin/python -r requirements.txt
# 启动
.venv/bin/python -m uvicorn app.main:app --port 8000
```

Linux 上没有 NVIDIA 显卡时，torch 用 CPU 版：`--index-url https://download.pytorch.org/whl/cpu`。

</details>

### 前端

```powershell
cd web
npm install
npm run dev
```

然后打开 **http://localhost:5173** 。前端会把 `/api` 请求转给 8000 端口的后端。

<br>

<a name="credits"></a>
<img src="docs/readme/06-credits.svg" width="100%" alt="06 目录与开源致谢">

```
kagami_studio/
├── web/      前端：Vite + React + TypeScript，音频用 Tone.js，Flex 和移调在前端实时运行
├── server/   后端：FastAPI + PyTorch，识别速度、和弦、人声音高，以及分轨
├── desktop/  Windows 软件版的打包脚本、启动器和自动更新
└── docs/     工程文件格式等文档
```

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

## 版本与发布

版本号只有一个来源：`desktop/VERSION`。网页、Windows 包、安卓 APK、自动更新清单
都从它推导，不需要分别维护。

- 当前处于 **0.x 预发布** 阶段（本分支 **0.2.4-alpha**），功能与工程文件格式仍可能变动
- 更新的可见性由 `desktop/CHANNEL` 决定，更新器只在**同一通道内**提示升级：
  - `main` 分支：`alpha` 通道（major < 1 时自动推导）
  - `desktop-dev` 分支：`desktop-dev` 通道（本文件所在分支）
  两条线的用户不会互相被提示升级
- 发版流程、通道机制、以及与历史 `v1.0.0` release 的关系，见 [docs/VERSIONING.md](docs/VERSIONING.md)

### 这个分支（`desktop-dev`）是什么

从 `main` 分出来的**桌面线**，主要改 Windows / Linux 桌面包和本机后端，主线功能照常同步。
相比 `main` 的用户可观察变化：

- **新增** 歌词注音（振假名）：在汉字后用括号写假名，会画到字上方，可开关
- **新增** 歌词显示原文 / 译文 / 注音三个开关：双语 LRC 里同一时间戳的原文和译文可以分开显示
- **新增** GPU 加速开关：分轨和音高改走 torch + CUDA，实测分轨 6.5×、音高 7.8×
- **新增** 「查看运行日志」：重接口打请求日志和内存增量，排查内存问题用
- **改进** 音高识别改分批推理：长歌的内存占用从 GB 级降到几百 MB
- **改进** 分轨改子进程：跑完进程退出，内存整块还给系统
- **改进** 深色主题下片段底色按对比度自适应，蓝 / 紫 / 粉不再糊成一片
- **修复** 波形被画成纯蓝（`#fff` 被解析成 `0x0fff`）
- **修复** 走带、移调、「关于」等图标改用内联 SVG —— 原来用 Unicode 字符，
  Ubuntu 上「回到开头」直接显示成缺字方块
- **修复** 打包版分轨起不来（embeddable Python 的 `._pth` 让 `-m` 找不到包）


## 模型（ONNX）

四个 AI 模型（分轨 / 节拍 / 音高 / 和弦）以 ONNX 形式随安装包分发，**不进仓库**
（约 1.1 GB，`.gitignore` 里排除）。这样仓库克隆是 18 MB，而不是 1.1 GB。

如果你拿不到发布的包，或者想自己重训 / 改模型，可以从上游的 PyTorch 权重重新导出 ——
导出只做图结构转换、不改变权重数值。工具都在 `server/` 下，步骤见
**[docs/BUILD-MODELS.md](docs/BUILD-MODELS.md)**：

```bash
pip install -r server/requirements.txt -r server/requirements-export.txt
cd server
python export_onnx.py --model htdemucs_6s --out htdemucs6s_trunk.onnx
python export_onnx_beat.py  --out beat_final0.onnx
python export_onnx_btc.py   --out btc_chords.onnx
python export_onnx_crepe.py --model full --out crepe_full.onnx
```

四个模型的许可证都是 MIT，版权声明随包分发在 `runtime/third-party-licenses/`。


## 许可证

Copyright © 2026 YvetteMirrori 和 Kagami Studio 贡献者

本项目以 [GNU AGPL-3.0](LICENSE) 开源：

- 可以免费使用、学习、修改
- 修改后再发布，或者做成网站 / 在线服务给别人用，都必须用同样的 AGPL-3.0 公开完整源码，不能闭源
- 想在 AGPL 之外另行授权（比如闭源商用），请联系作者

上面表格里用到的开源项目各自遵守它们自己的许可证。
