# kagami_studio

面向主唱的音频处理网站。

## 目录

- `web/`：前端（Vite + React + TypeScript，音频用 [Tone.js](https://tonejs.github.io/)，波形用 [wavesurfer.js](https://wavesurfer.xyz/)）
- `server/`：Python 后端（FastAPI + PyTorch），跑需要模型的分析。速度分析用 [Beat This!](https://github.com/CPJKU/beat_this)（MIT）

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

### 前端

```powershell
cd web
npm install
npm run dev
```

然后打开 http://localhost:5173 。前端会把 `/api` 请求转给 8000 端口的后端。

## 已有功能

- 播放栏：页面顶部，片段和节拍器一起开始 / 停止（空格键），显示 小节.拍、分:秒、当前速度和拍号，可单独关掉节拍器声音
- 节拍器：项目速度（BPM，四分音符计）、敲击测速、拍号、细分（八分 / 三连音 / 十六分）、步进音序器（每一步可设重音 / 拍 / 弱 / 静音）
- 音频导入与波形：拖入或选择音频文件（WAV / MP3 / M4A / FLAC / OGG），显示波形和按项目速度画的小节标尺，点击跳转、缩放、片段音量
- 速度分析：用 Beat This! 检测每一拍和小节首拍，得到随时间变化的速度曲线；可调平滑程度、修正 ×2 / ÷2；显示平均速度、速度范围、估计拍号、每小节速度；拍点标在波形上，点击曲线或表格可跳转
- 应用片段速度到项目：项目速度改成跟随片段的速度轨道（可变速度），小节线和节拍器对齐到检测到的拍点，拍号按检测结果自动调整；可一键改回固定速度（用平均速度）
