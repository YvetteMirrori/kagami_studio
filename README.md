# kagami_studio

面向主唱的音频处理网站。

## 目录

- `web/`：前端（Vite + React + TypeScript，音频用 [Tone.js](https://tonejs.github.io/)，波形用 [wavesurfer.js](https://wavesurfer.xyz/)）
- `server/`：Python 后端（FastAPI + PyTorch），跑音频分析。速度分析用 [Beat This!](https://github.com/CPJKU/beat_this)（MIT），瞬变分析用 [librosa](https://github.com/librosa/librosa)（ISC）

Flex 的变速不变调用 [Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/)（MIT），在浏览器里运行。
分轨用 [Demucs](https://github.com/adefossez/demucs)（MIT）的 htdemucs / htdemucs_ft / htdemucs_6s 模型，在后端运行；第一次使用时会自动从 HuggingFace 下载模型（约 80 MB / 320 MB / 55 MB）。

## 本地运行

需要 Node.js LTS 和 Python 3.12。前端和后端各开一个 PowerShell 窗口。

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

第一次分析时会自动下载 Beat This! 的模型文件（约 80MB）。

#### macOS / Linux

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

拉取新代码后如果 `requirements.txt` 有变化（例如新加了 librosa），再运行一次上面的 `pip install -r requirements.txt`。

### 前端

```powershell
cd web
npm install
npm run dev
```

然后打开 http://localhost:5173 。前端会把 `/api` 请求转给 8000 端口的后端。

## 已有功能

- 播放栏：页面顶部，片段和节拍器一起开始 / 停止（空格键），显示 小节.拍、分:秒、当前速度和拍号，可单独关掉节拍器声音（和节拍器轨道、调音台上的开关是同一个）
- 节拍器：项目速度（BPM，四分音符计）、敲击测速、拍号、细分（八分 / 三连音 / 十六分）、步进音序器（每一步可设重音 / 拍 / 弱 / 静音）；格子提示可选「踩在拍上」（听到哪一下，那一格亮着）或「提前一拍」（听到这一下时下一格就亮着预告）；「声音延迟」可手动调或跟着拍子敲 10 下自动测量（蓝牙耳机延迟大，需要测一下），格子和播放线都按它对齐到听到的声音
- 音频导入与波形：拖入或选择音频文件（WAV / MP3 / M4A / FLAC / OGG），多轨显示：最上面是节拍器轨（按速度和步进图案画出每一下），中间是主音轨，分轨后各轨显示在下面，所有轨一起滚动、缩放、显示播放线，点任意一轨跳转，点左边的轨名开关这一轨；按项目速度画小节标尺；「跟随」按 Logic Pro 的 Catch 规则：默认播放线走到右边缘时翻页，勾选「居中滚动」则播放线停在中间、波形往后滚；播放中手动拖动 / 滚动波形会暂时停止跟随，下次播放、点击波形或点「跟随」时恢复
- 速度分析：用 Beat This! 检测每一拍和小节首拍，得到随时间变化的速度曲线；可调平滑程度、修正 ×2 / ÷2；显示平均速度、速度范围、估计拍号、每小节速度；拍点标在波形上，点击曲线或表格可跳转
- 应用片段速度到项目：项目速度改成跟随片段的速度轨道（可变速度），小节线和节拍器对齐到检测到的拍点，拍号按检测结果自动调整；可一键改回固定速度（用平均速度）
- Flex（瞬变分析）：用 librosa 检测片段里的瞬变，作为标记显示在波形上；拖动标记移动瞬变，两边的音频变速不变调地拉伸或压缩；可调灵敏度、双击加 / 删标记、按项目速度的网格量化（拍 / 半拍 / 三连音 / 1/4 拍，可调强度）、一键复原；关掉 Flex 播放原始音频，标记保留
- 用平均速度替代：项目速度改成固定的平均速度（可取整），第 1 小节从片段的第一个小节首拍开始；片段的每一拍自动变成 Flex 标记，拉伸到这个速度的网格上（变速不变调）；可一键撤销。拍点来自 Beat This!，片段开头 / 结尾的检测偶尔不准，可以手动拖动那几个 Flex 标记修正
- 分轨：用 Demucs 把片段分成 人声 / 鼓 / 贝斯 / 其他（可选标准、高质量模型，或多分出 吉他 / 钢琴 的六轨模型；显示进度、可取消）；分完默认听分轨（主音轨关掉），各轨波形显示在主音轨下面；和 Flex 一起用时，每一轨按同样的 Flex 对齐
- 工程文件：右上角「保存工程」把整个工程（原始音频、速度、拍号、节拍器图案、速度分析、Flex、分轨、调音台）存成一个 `.kagami` 文件，「打开工程」或把它拖进音频区域就能接着做；可选不带分轨，文件小很多。格式见 [docs/project-format.md](docs/project-format.md)
- 背景动效：页面两边的 3D 小角色（Clawd 原版模型来自 [clawd-mochi](https://github.com/yousifamanuel/clawd-mochi)，MIT），会眨眼、看鼠标，播放时跟着拍子跳，点它们会跳一下；右上角可以关掉，系统开了「减少动态效果」时只显示静止画面
- 调音台：音频分区下面，每一轨（节拍器、主音轨、各分轨）一条竖着的推子（-40 ~ +6 dB，推到底静音，双击回到默认），轨名按钮开关；分轨后有预设「原始」「全部分轨」「只听人声」「伴奏（去人声）」；可下载每一轨或伴奏（16 位 WAV，Flex 打开时是对齐之后的）
