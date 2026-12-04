# kagami_studio

面向主唱的音频处理网站。

## 目录

- `web/`：前端（Vite + React + TypeScript，音频用 [Tone.js](https://tonejs.github.io/)，波形用 [wavesurfer.js](https://wavesurfer.xyz/)）

## 本地运行

需要 Node.js LTS。

```powershell
cd web
npm install
npm run dev
```

然后打开 http://localhost:5173 。

## 已有功能

- 节拍器：项目速度（BPM，四分音符计）、敲击测速、拍号、细分（八分 / 三连音 / 十六分）、步进音序器（每一步可设重音 / 拍 / 弱 / 静音）、空格键开始停止
- 音频导入与波形：拖入或选择音频文件（WAV / MP3 / M4A / FLAC / OGG），显示波形和按项目速度画的小节标尺，可播放、拖动定位、缩放，显示 分:秒 和 小节.拍
