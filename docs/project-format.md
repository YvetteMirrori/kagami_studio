# Kagami 工程文件格式（.kagami）

一个工程保存成一个 `.kagami` 文件，可以导出、换电脑后再导入接着做。打开 / 保存在页面右上角；也可以把 `.kagami` 文件直接拖进「音频片段」区域打开。

## 文件结构

`.kagami` 就是一个普通的 ZIP 文件（改后缀成 `.zip` 就能用解压软件打开看）：

```
歌名.kagami
├── project.json          工程描述（必须有）
├── audio/<原文件名>       导入的原始音频，原样保存，不重新编码
└── stems/<轨名>.wav       分轨结果，16 位 WAV（可选）
```

- 音频和分轨用「存储」方式放进 ZIP（不再压缩），打包和打开都快；`project.json` 用 deflate 压缩。
- 分轨每轨约等于一份原曲长度的 16 位 WAV（4 分钟的歌每轨约 45 MB）。保存时可以取消「含分轨」，文件只剩原始音频那么大，打开后需要重新分轨。
- `<轨名>` 是 `vocals` / `drums` / `bass` / `guitar` / `piano` / `other`。

## project.json

```jsonc
{
  "format": "kagami-project",       // 固定值，用来认出这是 Kagami 工程
  "version": 1,                      // 格式版本，见下面「版本规则」
  "app": "Kagami Studio",
  "savedAt": "2026-12-04T11:29:21.058Z",

  // 导入的音频；没有导入音频时是 null
  "clip": {
    "name": "fripSide - only my railgun.mp3",
    "path": "audio/fripSide - only my railgun.mp3",   // ZIP 里的路径
    "type": "audio/mpeg",
    "duration": 257.09, "sampleRate": 48000, "channels": 2   // 仅供参考，打开时以解码结果为准
  },

  // 项目速度：固定速度，或跟随片段的速度轨道（beats 是每一拍的秒数，beats[anchor] 是第 1 小节第 1 拍）
  "tempo": { "kind": "fixed", "bpm": 143, "offset": 0.42 },
  // 或 { "kind": "track", "beats": [...], "anchor": 2, "average": 143.0, "source": "xxx.mp3" }

  "meter": { "beatsPerBar": 4, "beatUnit": 4, "subdivision": 1 },
  "pattern": [3, 2, 2, 2],           // 节拍器步进图案，长度 = beatsPerBar × subdivision；0 静音 1 弱 2 拍 3 重音

  "analysis": {                      // 速度分析（Beat This!）结果；没分析过是 null
    "beats": [...], "downbeats": [...], "duration": 257.09, "device": "cpu", "elapsed": 2.8
  },

  "flex": {                          // Flex
    "on": true,
    "state": { "threshold": 0.2, "markers": [{ "id": 0, "src": 1.23, "dst": 1.25, "strength": 0.8 }] }
  },

  "beforeAverage": null,             // 「用平均速度替代」之前的状态（model / meter / flex / flexOn / applied），用来撤销

  "stems": [{ "id": "vocals", "path": "stems/vocals.wav" }],   // 没带分轨时是 null

  "mixer": {                         // 调音台：每一轨的开关和推子位置（dB）；click 是节拍器，mix 是主音轨
    "trackOn": { "click": true, "mix": false, "vocals": true },
    "trackDb": { "vocals": -10 }
  }
}
```

JSON 不能表示无穷大，所以非有限数写成 `{"$num": "Infinity"}`（例如手动加的 Flex 标记强度是 `Infinity`）。

不属于工程、不存进文件的东西：声音延迟、格子提示方式、分轨模型选择、背景动效开关（这些是本机设置，存在浏览器里），以及播放位置、缩放、速度分析面板里的平滑 / 倍数选择。

## 版本规则

- 新增**可选**字段不改版本号；读的时候没有这个字段就用默认值。旧版本的程序会忽略不认识的字段。
- 只有不兼容的改动（改名、改含义、删字段）才把 `version` 加 1，并在读取代码里兼容旧版本。
- 打开 `version` 比程序支持的更新的文件时，会提示先更新 Kagami Studio，不会勉强打开。

实现见 `web/src/project/projectFile.ts`。
