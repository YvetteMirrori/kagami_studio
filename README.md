# kagami_studio

面向主唱的音频处理网站。

## 目录

- `web/`：前端（Vite + React + TypeScript，音频用 [Tone.js](https://tonejs.github.io/)，波形用 [wavesurfer.js](https://wavesurfer.xyz/)）
- `server/`：Python 后端（FastAPI + PyTorch），跑音频分析。速度分析用 [Beat This!](https://github.com/CPJKU/beat_this)（MIT），瞬变分析用 [librosa](https://github.com/librosa/librosa)（ISC），和弦识别用 [BTC](https://github.com/jayg996/BTC-ISMIR19)（MIT，代码在 `server/app/btc/`）

Flex 的变速不变调用 [Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/)（MIT），在浏览器里运行。
分轨用 [Demucs](https://github.com/adefossez/demucs)（MIT）的 htdemucs / htdemucs_ft / htdemucs_6s 模型，在后端运行；第一次使用时会自动从 HuggingFace 下载模型（约 80 MB / 320 MB / 55 MB）。

## 本地运行

需要 Node.js LTS 和 Python 3.12。前端和后端各开一个 PowerShell 窗口。

### 后端（第一次先安装）

```powershell
cd server
python -m venv .venv
# 有 NVIDIA 显卡用这行（约 3GB）；没有的话把 cu128 换成 cpu
.\.venv\Scripts\python -m pip install torch torchaudio torchvision --index-url https://download.pytorch.org/whl/cu128
.\.venv\Scripts\python -m pip install -r requirements.txt
```

启动：

```powershell
cd server
.\.venv\Scripts\python -m uvicorn app.main:app --port 8000
```

第一次分析时会自动下载 Beat This! 的模型文件（约 80MB）。第一次「人声分成主唱 / 和声」时会下载卡拉 OK 模型（约 870MB，放在 `~/.cache/audio-separator-models`）。

#### macOS / Linux

用终端，命令和上面一样，只是路径写法不同。Mac 上装默认的 torch 就行（不要加 `--index-url`），Apple 芯片的 Mac 分轨会自动用 GPU（MPS）。系统里没有 Python 3.12 的话，可以用 [uv](https://docs.astral.sh/uv/) 装：

```bash
cd server
uv venv --python 3.12 .venv          # 或 python3.12 -m venv .venv
uv pip install --python .venv/bin/python torch torchaudio torchvision
uv pip install --python .venv/bin/python -r requirements.txt
# 启动
.venv/bin/python -m uvicorn app.main:app --port 8000
```

Linux 上没有 NVIDIA 显卡时，torch 用 CPU 版：`--index-url https://download.pytorch.org/whl/cpu`。

拉取新代码后如果 `requirements.txt` 有变化（例如新加了 librosa），再运行一次上面的 `pip install -r requirements.txt`。

以前装过、还没有 torchvision 的：先按上面装 torch 的那行（同样的 `--index-url`）装上 `torchvision`，再 `pip install -r requirements.txt`，不然 pip 会把显卡版 torch 换成别的版本。

### 前端

```powershell
cd web
npm install
npm run dev
```

然后打开 http://localhost:5173 。前端会把 `/api` 请求转给 8000 端口的后端。

## 界面

按主流宿主软件（DAW）的布局，整个窗口一屏：

- **菜单栏**：文件（导入音频、打开 / 保存工程、导出混音）、编辑、轨道（分轨）、分析（识别速度、识别和弦、检测瞬变）、视图
- **控制条**：回到开头、停止、播放、循环、节拍器；显示屏（小节.拍.十六分、时间、速度、拍号、调）；敲击测速；指针 / 剪刀工具；吸附（小节 / 拍 / 1/2 拍 / 1/4 拍 / 不吸附）；Flex 视图；缩放
- **编排区**：标尺（上半部分拖出循环范围，下半部分点 / 拖移动播放头）、和弦轨、速度轨、拍号轨，下面是音轨和片段；播放线走到右边缘自动翻页；音轨下面的空白里站着 3D 小角色（Clawd 原版模型来自 [clawd-mochi](https://github.com/yousifamanuel/clawd-mochi)，MIT），播放时跟着拍子跳，可以在「视图」里关掉
- **检查器**（I）：选中片段的位置、长度、「Flex 和跟随」；当前轨的 Flex、音量、声像
- **编辑器**（X 调音台、E 编辑器，上边缘拖动调高度）：调音台、Flex 编辑、速度与拍子、和弦、节拍器
- **状态栏**：操作提示和进度（分轨可以取消）、按小节选区、当前选区信息

## 功能

### 1. 按小节剪辑

- 工具（T 打开工具菜单，再按字母）：指针 T、选取框 R、剪刀 I、胶水 J、橡皮擦 E
- 指针在空白处拖动是框选片段（⇧ 加选）；选取框工具或按住 ⌘ 拖动是按小节 / 拍选范围（跨多条轨），也可以在状态栏输入「第 N – M 小节」；吸附设置决定对齐到小节还是拍
- 剪切 ⌘X、拷贝 ⌘C、粘贴到播放头 ⌘V（覆盖）、插入粘贴 ⇧⌘V（后面的内容往后挪）、删除 ⌫（留空）、波纹删除 ⇧⌫（后面的内容往前补）、重复 ⌘D、在播放头处切开 ⌘T（有选区时按选区两端切）
- 片段：点选（⇧ 多选）、拖动移动（吸附到网格，可以拖到别的轨）、按住 Option / Alt 拖动复制、拖左右边缘修剪、⌥←/→ 微移、⌘J 合并、双击打开编辑器；右键菜单
- 撤销 ⌘Z / 重做 ⇧⌘Z，连续拖推子之类的操作合成一步
- 分轨的片段照着主轨的剪辑生成；Flex 之后再剪辑，剪的是 Flex 之后的音频

### 2. 和弦分析

- 用 [BTC](https://github.com/jayg996/BTC-ISMIR19)（Bi-directional Transformer for Chord recognition，ISMIR 2019，MIT）的大词汇表模型：12 个根音 × 14 种性质（大、小、减、增、六、小六、七、大七、小七、小大七、减七、半减七、sus2、sus4），在后端运行；第一次使用时自动下载模型（约 12 MB，校验 SHA-256）
- 低音判断转位（C/E）；按和弦和色度估计调性
- 分过轨的话自动去掉人声和鼓再识别，更准
- 结果显示在编排区的和弦轨，和编辑器里按小节排的和弦谱（跟着播放高亮、点和弦跳转）；可以切换级数显示、移调显示、手动改调、对齐到拍；双击和弦轨上的和弦手动改

### 3. 调音台

- 每条轨一条通道：声像、推子（-40 ~ +6 dB，双击回到默认）、电平表（带峰值保持、削波提示）、静音 / 独奏、导出这一轨（WAV）；节拍器通道、主输出通道
- 「文件 → 导出混音」把整个工程（或循环范围）按调音台混成立体声 WAV

### 4. Flex（变速，跟随速度）

和 Logic Pro 一样的用法：

1. ⌘F 显示 Flex，轨道头上出现 Flex 按钮；点它打开（或在检查器 I 里把「Flex 和跟随」设为「开（跟随速度）」）
2. 之后改速度：在速度轨上上下拖、显示屏上双击改 BPM、敲击测速，这首歌（连同它的分轨）就跟着变快变慢，音高不变（[Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/)，MIT，在浏览器里运行）
3. Flex 关掉就回到原始音频

- 打开 Flex 时，音频按拍绑定到当前的网格上（先「应用为速度轨道」让网格对上这首歌，效果最好）；×2 / ÷2、挪网格、设小节首拍、拖拍点这类「修网格」的操作不会移动音频
- 「用平均速度对齐」：把忽快忽慢的歌每一拍都拉到固定速度的网格上，并打开跟随
- 瞬变标记用来手动微调：在片段上拖橙色标记、双击加、Option / Alt 点删；可以量化到网格（拍 / 半拍 / 三连音 / 1/4 拍）、复原；「Flex 和跟随」选「开（不跟随，只手动调）」时只用标记

### 5. 速度识别与手动调拍

- 自动：[Beat This!](https://github.com/CPJKU/beat_this)（MIT）检测每一拍和小节首拍；可以应用为速度轨道（网格跟着歌走，音频不动），或用平均速度对齐（见上）
- 手动（应对节拍复杂、模型听错的歌）：
  - 速度 ×2 / ÷2；整个网格往前 / 往后挪一拍；把播放头处设为小节首拍
  - 改速度：速度轨上上下拖（默认改鼠标所在的小节，有选区时改选区，按住 Option / Alt 改整首；固定速度时双击速度轨转成速度轨道）、显示屏上双击改 BPM、敲击测速
  - 修网格：速度轨最下面的白色竖线是拍点，拖动修正某一拍的位置，双击加一拍，Option / Alt 点删掉
  - 拍号：基本拍号和拍号单位；任意小节开始换拍号（编辑器里添加，或拍号轨上双击）；拍号轨上右键删除
  - 改速度、拍号都不会移动没开「跟随速度」的音频，只改网格；都能撤销

### 其他

- 分轨：[Demucs](https://github.com/adefossez/demucs)（MIT）标准 / 高质量 / 六轨模型，显示进度、可取消；分完主轨自动静音
- 节拍器：细分、步进图案（重音 / 拍 / 弱 / 静音）、格子提示方式、声音延迟（可以跟着敲测量）；拍号变化的小节自动用对应的图案
- 工程文件：整个工程（所有音轨、片段、速度、拍号变化、和弦、Flex、分轨、调音台）存成一个 `.kagami` 文件；可选不带分轨。也能打开早期版本的工程。格式见 [docs/project-format.md](docs/project-format.md)
- 快捷键（尽量同 Logic Pro）：空格 播放 / 暂停，Enter 回到开头，, / . 前后一小节，C 循环，K 节拍器，T 工具菜单，X 调音台，E 编辑器，I 检查器，G 全局轨道，⌘F Flex，⌘T 切开，⌘J 合并，⌘D 重复，M / S 当前轨静音 / 独奏，+ / - 缩放，⌘ + 滚轮 缩放，⇧ + 滚轮 横向滚动
