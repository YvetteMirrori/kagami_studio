<div align="center">

# 🪞 kagami_studio

**给主唱 / 唱见的扒歌工作台**

扔进一首歌：自动识别速度、分出人声和伴奏、画出人声音高线，<br>
再升降调、对歌词、跟着伴奏录一遍，看看自己唱得准不准。

![React](https://img.shields.io/badge/React_19-20232A?logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white)
![Tone.js](https://img.shields.io/badge/Tone.js-F734D7)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![PyTorch](https://img.shields.io/badge/PyTorch-EE4C2C?logo=pytorch&logoColor=white)

[界面](#️-界面) · [面向主唱 / 唱见](#-面向主唱--唱见) · [功能](#-功能) · [快捷键](#️-快捷键) · [本地运行](#-本地运行) · [开源致谢](#-开源致谢)

</div>

---

## 🖥️ 界面

按主流宿主软件（DAW，参考 Logic Pro）的布局，整个窗口一屏放下：

<table>
  <tr><td colspan="2" align="center"><b>菜单栏</b> · 文件 / 编辑 / 轨道 / 分析 / 视图</td></tr>
  <tr><td colspan="2" align="center"><b>控制条</b> · 播放 · 循环 · 节拍器 · 显示屏（小节 / 时间 / 速度 / 拍号 / 调 ♭♯）· <b>一键扒歌</b> · 敲击测速 · 工具 · 吸附 · Flex · 缩放</td></tr>
  <tr>
    <td width="22%" align="center"><b>检查器</b>（I）<br><sub>选中片段的位置、长度、Flex 和跟随；当前轨的音量、声像</sub></td>
    <td align="center"><b>编排区</b><br><sub>标尺 · 和弦轨 · 速度轨 · 拍号轨 · 歌词轨<br>音轨和片段（主轨、六条分轨、录音轨）</sub></td>
  </tr>
  <tr><td colspan="2" align="center"><b>编辑器</b>（X / E，上边缘拖动调高度）<br>调音台 · Flex 编辑 · 速度与拍子 · 和弦 · 歌词 · <b>音高线</b> · 节拍器</td></tr>
  <tr><td colspan="2" align="center"><b>状态栏</b> · 操作提示和进度（可取消）· 按小节选区</td></tr>
</table>

| 区域 | 说明 |
|---|---|
| **菜单栏** | 文件（导入音频、导入 / 导出歌词、打开 / 保存工程、导出混音）、编辑、轨道、分析（一键扒歌、识别速度 / 和弦 / 人声音高线、检测瞬变）、视图 |
| **控制条** | 回到开头、停止、播放、循环、节拍器；显示屏（小节.拍.十六分、时间、速度、拍号、调和 ♭ / ♯ 升降调）；一键扒歌；敲击测速；工具；吸附（小节 / 拍 / 1/2 拍 / 1/4 拍 / 不吸附）；Flex 视图；缩放 |
| **编排区** | 标尺上半部分拖出循环范围，下半部分点 / 拖移动播放头；全局轨（和弦、速度、拍号、歌词，G 开关）；播放线走到右边缘自动翻页 |
| **检查器** | 选中片段的位置、长度、「Flex 和跟随」；当前轨的 Flex、音量、声像 |
| **编辑器** | 七个页签：调音台、Flex 编辑、速度与拍子、和弦、歌词、音高线、节拍器 |
| **状态栏** | 操作提示和进度（分轨、识别都可以取消）、输入「第 N – M 小节」选区、当前选区信息 |

> 🐾 音轨下面的空白里站着 3D 小角色，播放时跟着拍子跳，可以在「视图」里关掉。

---

## 🎤 面向主唱 / 唱见

不用懂编曲、不用会 DAW，扒一首歌、练一首歌大概是这样：

```
导入歌曲 ──▶ 一键扒歌 ──▶ 升降调到自己的调 ──▶ 对歌词 ──▶ 看音高线 / 跟唱录音 ──▶ 导出伴奏
```

### ⚡ 一键扒歌

控制条上一个按钮，自动做完三件事：

1. **识别速度**，设成项目速度：网格、节拍器都跟着歌走；
2. **分成六轨**：人声、鼓、贝斯、吉他、钢琴、其他；
3. **用分出来的人声识别人声音高线**。

某一步失败不影响其他步骤，最后会说明哪步没成功；识别成快一倍 / 慢一倍时，状态栏上点「速度 ÷2 / ×2」就能改。

### 🎼 升降调

控制条「调」那格的 ♭ / ♯：整首歌升 / 降半音（±12），**速度不变、节拍器不变**，播放中改了马上听到。
导出混音也带上移调，和弦名、调名都按移调后显示。只要伴奏？把「人声」轨静音再导出就行。

### 📈 人声音高线

编辑器「音高线」页，钢琴卷帘的样子：

- 🟧 **橙色线**是原唱的连续音高，方块是按半音归好的音，上面一条显示歌词；
- 播放头上标出 C3 / C4 / C5 在哪，以及此刻唱的是什么音、偏了多少音分；
- 鼠标指着任何地方都显示音名和音分；跟着播放滚动，移调后按移调后的音高显示；
- 高音不会被识别低八度（比如原唱 D6 不会变成 D5）；
- 琴键可以上下拖、滚轮挪，双击回原位。

### 🎙️ 跟唱录音

音高线页左下角的录音键：从播放头开始跟着伴奏录，**边唱边用 🟦 青色线画出你自己的音高**，和原唱的橙色线叠在一起，哪里唱高了、唱低了一眼就看到。

- 录好的先放在下面一条预备轨，可以删掉重来，也可以并进编排区的「录音」轨；
- 录音不跟着移调（录的时候已经是跟着移调后的伴奏唱的），保存工程时一起存；
- 人声、录音的音高线可以分开显示 / 隐藏。想清唱就自己把「人声」轨静音（M）。

### 📝 歌词

- 粘贴纯文本 / 导入 TXT，然后**打点**：放歌，每句开始唱时按 **L**，自动跳到下一句；
- 也能导入带时间的 LRC（支持 GBK 编码、offset），导出 LRC；
- 歌词轨上拖动改时间、双击改字；选中的句子可以一起提前 / 推后 0.1 秒。

### 🔁 练唱小帮手

- **循环**：标尺上拖出一段，按 C 反复练难的那句；
- **分轨静音 / 独奏**：只听伴奏、只听人声、只听贝斯找音都行；
- **Flex 变速不变调**：觉得太快就整体放慢练，音高不变；
- **和弦谱**：识别出的和弦按小节排好，跟着播放高亮。

---

## 🧰 功能

### 🔍 分析

#### 1. 速度识别与手动调拍

- **自动**：[Beat This!](https://github.com/CPJKU/beat_this) 检测每一拍和小节首拍；可以应用为速度轨道（网格跟着歌走，音频不动），或用平均速度对齐（见 Flex）
- **速度点**（速度轨上）：点一下加速度点；上下拖点，它和相邻的点之间按直线渐变；Option / Alt 点一下删掉
- **改一段**：横着拖选一段，再点浮出来的「取平均」/「渐变」，或右键「选区取平均速度」（A）、「选区线性渐变」（R）；竖着拖空白处改一段的速度（Option / Alt 改整首）
- **修网格**：速度 ×2 / ÷2；整个网格往前 / 往后挪一拍；把播放头处设为小节首拍；速度轨最下面的白色竖线是拍点，拖动修正、双击加一拍、Option / Alt 点删掉
- **拍号**：任意小节开始换拍号（编辑器里添加，或拍号轨上双击），拍号轨上右键删除
- 改速度、拍号都不会移动没开「跟随速度」的音频，只改网格；都能撤销

#### 2. 分轨

- [Demucs](https://github.com/adefossez/demucs) 标准 / 高质量 / 六轨模型（人声、鼓、贝斯、吉他、钢琴、其他），显示进度、可取消
- 分完主轨自动静音；分轨的片段照着主轨的剪辑生成

#### 3. 人声音高线

- 后端用 [torchcrepe](https://github.com/maxrmorrison/torchcrepe) 识别，优先用人声分轨；没分轨也能跑，但伴奏会干扰
- 有 NVIDIA 显卡用完整模型，只有 CPU 时用小模型（快很多，准确度差一点）
- 低八度修正：识别出的音奇次谐波整体比偶次谐波弱很多时，就是高一个八度，整段挪回去
- 显示范围只按人声定，录音里的杂音、唱跑的音不影响范围；超出范围的音在播放头上贴边显示 ▲ / ▼

#### 4. 和弦识别

- [BTC](https://github.com/jayg996/BTC-ISMIR19)（ISMIR 2019）大词汇表模型：12 个根音 × 14 种性质（大、小、减、增、六、小六、七、大七、小七、小大七、减七、半减七、sus2、sus4）
- 低音判断转位（C/E）；按和弦和色度估计调性；分过轨的话自动去掉人声和鼓再识别，更准
- 显示在和弦轨，以及编辑器里按小节排的和弦谱（跟着播放高亮、点和弦跳转）；可以切换级数显示、手动改调、对齐到拍；双击和弦手动改

### 🎚️ 变速 · 移调

#### 5. Flex（变速不变调，跟随速度）

和 Logic Pro 一样的用法：

1. ⌘F 显示 Flex，轨道头上出现 Flex 按钮，点它打开（或在检查器里把「Flex 和跟随」设为「开（跟随速度）」）；
2. 之后改速度（拖速度轨、双击显示屏改 BPM、敲击测速），这首歌连同它的分轨就跟着变快变慢，音高不变；
3. Flex 关掉就回到原始音频。

- 「用平均速度对齐」：把忽快忽慢的歌每一拍都拉到固定速度的网格上
- 修网格的操作（×2 / ÷2、挪网格、设小节首拍、拖拍点）不会移动音频
- 瞬变标记手动微调：在片段上拖橙色标记、双击加、Option / Alt 点删；可以量化到网格（拍 / 半拍 / 三连音 / 1/4 拍）、复原

#### 6. 升降调

- 整首歌（所有轨）±12 半音，用 [Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/) 实时移调，播放中改马上生效
- 导出混音、单轨导出都带上移调；和弦名、调名按移调后显示，手改和弦按听到的输入

### 🎙️ 跟唱 · 歌词

#### 7. 跟唱录音

- 浏览器里实时识别音高（YIN 算法），边录边画；按输出 / 输入延迟对齐，录下来的和伴奏对得上
- 预备轨 → 并进「录音」轨（在人声轨下面，重叠的部分新的盖旧的）

#### 8. 歌词

- 歌词轨 + 编辑器「歌词」页，打点（L）对时间；点「设到播放头」把这句设到当前位置并选中它
- LRC 导入 / 导出（「文件」菜单）；像文件夹一样多选（Ctrl / Shift），只挪选中的句子

### ✂️ 编辑 · 混音 · 导出

#### 9. 按小节剪辑

- 工具（T 打开工具菜单，再按字母）：指针 T、选取框 R、剪刀 I、胶水 J、橡皮擦 E
- 指针在空白处拖动是框选片段（⇧ 加选）；选取框工具或按住 ⌘ 拖动是按小节 / 拍选范围（跨多条轨），也可以在状态栏输入「第 N – M 小节」
- 剪切、拷贝、粘贴到播放头（覆盖）、插入粘贴（后面的内容往后挪）、删除（留空）、波纹删除（后面的内容往前补）、重复、在播放头处切开
- 片段：点选、拖动移动（吸附到网格，可以拖到别的轨）、Option / Alt 拖动复制、拖左右边缘修剪、⌥←/→ 微移、合并；右键菜单
- 撤销 / 重做，连续拖推子之类的操作合成一步；Flex 之后再剪辑，剪的是 Flex 之后的音频

#### 10. 调音台与导出

- 每条轨一条通道：声像、推子（-40 ~ +6 dB，双击回到默认）、电平表（峰值保持、削波提示）、静音 / 独奏、导出这一轨（WAV）；节拍器通道、主输出通道
- 「文件 → 导出混音」把整个工程（或循环范围）按调音台混成立体声 WAV

#### 11. 节拍器

- 细分、步进图案（重音 / 拍 / 弱 / 静音）、格子提示方式、声音延迟（可以跟着敲测量）
- 拍号变化的小节自动用对应的图案

#### 12. 工程文件

- 整个工程（音轨、片段、速度、拍号、和弦、歌词、Flex、分轨、录音、移调、调音台）存成一个 `.kagami` 文件；可选不带分轨（文件小）
- 也能打开早期版本的工程。格式见 [docs/project-format.md](docs/project-format.md)

---

## ⌨️ 快捷键

尽量和 Logic Pro 一样。Windows 上 ⌘ 换成 Ctrl、⌥ 换成 Alt。

| 播放 | | 视图 | | 编辑 | |
|---|---|---|---|---|---|
| 空格 | 播放 / 暂停 | X | 调音台 | ⌘Z / ⇧⌘Z | 撤销 / 重做 |
| Enter | 回到开头 | E | 编辑器 | ⌘X / ⌘C / ⌘V | 剪切 / 拷贝 / 粘贴 |
| , / . | 前 / 后一小节 | I | 检查器 | ⇧⌘V | 插入粘贴 |
| C | 循环 | G | 全局轨道 | ⌫ / ⇧⌫ | 删除 / 波纹删除 |
| K | 节拍器 | ⌘F | Flex | ⌘D | 重复 |
| M / S | 当前轨静音 / 独奏 | + / - | 缩放 | ⌘T / ⌘J | 切开 / 合并 |
| L | 歌词打点 | ⌘ + 滚轮 | 缩放 | T | 工具菜单 |
| | | ⇧ + 滚轮 | 横向滚动 | ⌥← / ⌥→ | 微移片段 |

---

## 🚀 本地运行

需要 **Node.js LTS** 和 **Python 3.12**。前端和后端各开一个 PowerShell 窗口。

### 后端（第一次先安装）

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

各个模型第一次用到时自动下载：Beat This!（约 80 MB）、BTC（约 12 MB，校验 SHA-256）、Demucs（标准约 80 MB / 高质量约 320 MB / 六轨约 55 MB）、torchcrepe。

拉取新代码后如果 `requirements.txt` 有变化，再运行一次上面的 `pip install -r requirements.txt`。

<details>
<summary><b>macOS / Linux</b></summary>

用终端，命令和上面一样，只是路径写法不同。Mac 上装默认的 torch 就行（不要加 `--index-url`），Apple 芯片的 Mac 分轨会自动用 GPU（MPS）。系统里没有 Python 3.12 的话，可以用 [uv](https://docs.astral.sh/uv/) 装：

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

---

## 📁 目录

```
kagami_studio/
├── web/      前端：Vite + React + TypeScript，音频用 Tone.js，Flex / 移调在浏览器里实时运行
├── server/   后端：FastAPI + PyTorch，跑速度、和弦、分轨、音高识别
└── docs/     工程文件格式等文档
```

## 🙏 开源致谢

| 用途 | 项目 | 许可 | 在哪运行 |
|---|---|---|---|
| 速度 / 拍点识别 | [Beat This!](https://github.com/CPJKU/beat_this) | MIT | 后端 |
| 分轨 | [Demucs](https://github.com/adefossez/demucs)（htdemucs / htdemucs_ft / htdemucs_6s） | MIT | 后端 |
| 和弦识别 | [BTC](https://github.com/jayg996/BTC-ISMIR19)（代码在 `server/app/btc/`） | MIT | 后端 |
| 人声音高识别 | [torchcrepe](https://github.com/maxrmorrison/torchcrepe) | MIT | 后端 |
| 瞬变检测 | [librosa](https://github.com/librosa/librosa) | ISC | 后端 |
| 变速不变调、移调 | [Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/) | MIT | 浏览器 |
| 播放引擎 | [Tone.js](https://tonejs.github.io/) | MIT | 浏览器 |
| 波形 | [wavesurfer.js](https://wavesurfer.xyz/) | BSD-3-Clause | 浏览器 |
| 3D 小角色 | [clawd-mochi](https://github.com/yousifamanuel/clawd-mochi)（Clawd 原版模型） | MIT | 浏览器 |
