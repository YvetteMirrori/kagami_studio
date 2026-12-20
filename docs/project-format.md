# Kagami 工程文件格式（.kagami）

一个工程保存成一个 `.kagami` 文件，可以导出、换电脑后再打开接着做。「文件 → 保存工程 / 打开工程」，也可以把 `.kagami` 文件直接拖进窗口。

## 文件结构

`.kagami` 就是一个普通的 ZIP 文件（改后缀成 `.zip` 就能用解压软件打开看）：

```
歌名.kagami
├── project.json                  工程描述（必须有）
├── audio/<sourceId>-<原文件名>     每个导入的原始音频，原样保存，不重新编码
└── stems/<sourceId>-<轨名>.wav    分轨结果，16 位 WAV（可选）
```

- 音频和分轨用「存储」方式放进 ZIP（不再压缩），打包和打开都快；`project.json` 用 deflate 压缩。
- 分轨每轨约等于一份原曲长度的 16 位 WAV（4 分钟的歌每轨约 45 MB）。「保存工程（不含分轨）」时文件只剩原始音频那么大，打开后需要重新分轨。
- `<轨名>` 是 `vocals` / `drums` / `bass` / `guitar` / `piano` / `other`。

## project.json（版本 2）

```jsonc
{
  "format": "kagami-project",   // 固定值，用来认出这是 Kagami 工程
  "version": 2,                  // 格式版本，见下面「版本规则」
  "app": "Kagami Studio",
  "savedAt": "2026-12-04T11:29:21.058Z",
  "audio": { "n1": "audio/n1-歌.mp3", "n7": "stems/n7-vocals.wav" },   // 每个音频（source id）在 ZIP 里的路径
  "ui": { "cycle": { "start": 32, "end": 64 }, "cycleOn": false, "snap": "bar", "zoom": 40 },
  "doc": { ... }                 // 工程本身，见下
}
```

### doc

位置的单位：**拍**（0 = 第 1 小节第 1 拍，可以是小数、负数），或**秒**（时间线上的秒）。小节号从 0 起算（0 = 第 1 小节）。

| 字段 | 说明 |
| --- | --- |
| `tempo` | 项目速度。固定：`{ "kind": "fixed", "bpm": 98, "offset": 0.42 }`（bpm 按四分音符计，第 1 小节从 offset 秒开始）；速度轨道：`{ "kind": "track", "beats": [秒, …], "anchor": 3, "average": 97.6, "source": "歌名" }`（beats 是每一拍的时间，`beats[anchor]` 是第 1 小节第 1 拍）。可选 `nodes: [{ "i": 拍点下标, "bpm": 速度 }, …]`：速度轨上的自动化点，按 i 排序，两个相邻点之间按直线渐变；同一个 i 可以有两个点（左边的值、右边的值）表示跳变。速度以 beats 为准，nodes 只用于编辑 |
| `beatUnit` | 以几分音符为一拍（全曲统一） |
| `meters` | 拍号变化 `[{ "bar": 0, "beatsPerBar": 4 }, { "bar": 16, "beatsPerBar": 3 }]`，按 bar 排序，第一个是 bar 0 |
| `subdivision`, `pattern` | 节拍器：每拍几步；第一个拍号下每一步的强度（0 静音 1 弱 2 拍 3 重音）。长度 = `beatsPerBar × subdivision`（一小节）|
| `sources` | 每份音频：`{ id, name, groupId, stem, duration }`。stem 是分轨名，原始文件是 null |
| `groups` | 音频组（一个导入的文件 + 它的分轨，共用 Flex 和分析）：`{ id, name, fileSourceId, flexOn, flex, follow, analysis }` |
| `tracks` | 音轨：`{ id, name, color, sourceId, regions, volume, pan, mute, solo }`；volume 是推子 dB（-40 以下静音），pan -1～1 |
| `tracks[].regions` | 片段：`{ id, sourceId, start, srcStart, srcEnd }`。start 是时间线上的拍；srcStart / srcEnd 是用到的原始音频范围（秒，原始时间） |
| `chords` | 和弦：`{ start, end, label, root, quality, bass }`，start / end 是时间线上的秒；root、bass 是音级 0–11（C=0），label 是 `N` 表示无和弦 |
| `key` | 调：`{ root, mode: "major" \| "minor", name }` |
| `transpose` | 移调（半音，-12 ~ 12，可选，旧工程没有就是 0）：播放和导出的音高都变，节拍器不变。`chords`、`key` 存的是原调 |
| `pitch` | 人声音高线（可选，没有是 `null`）：`{ sourceId, hop, cents }`，从 sourceId 那份音频（人声分轨）识别，每 hop 秒一个值，MIDI 音分（6000 = C4），0 表示不是人声；时间是那份音频自己的秒 |
| `recordings` | 自己录的音的音高（没有是 `{}`）：按 sourceId，`{ hop, cents }`，格式同 `pitch`；录音本身是「录音」轨上的普通音频（每条一个 source，存成 WAV） |
| `lyrics` | 歌词（可选，旧工程没有就是空的）：`[{ id, start, text }]`，按歌里的顺序；start 是时间线上的秒，`null` 表示还没对时间；text 为空表示上一句到这里结束 |
| `click` | 节拍器通道 `{ volume, mute, sound }`：`sound` 是音色（`beep` / `wood` / `tick` / `rim`）。旧工程没有 `sound` 时按 `beep` 处理 |
| `features` | 功能包参数（没有就是 `{}`）：按功能 id 存，例如 `{ "swing": { "amount": 0.5 } }`（amount 0–1）。没安装对应功能包时忽略 |
| `master` | 主通道 `{ volume }` |
| `nextId` | 下一个新 id 的序号 |

#### Flex

- `group.flexOn`：Flex 开关（Logic 轨道头上的 Flex）。关着时 flex 和 follow 都不起作用，播原始音频。
- `group.flex`：瞬变标记（手动微调）`{ "threshold": 0.2, "markers": [{ "id": 0, "src": 1.23, "dst": 1.25, "strength": 0.8 }] }`。src 是标记在原始音频里的秒，dst 是挪过之后的「本地位置」；strength 是瞬变强度（手动加的是 Infinity，删掉的检测标记是 -1）。
- `group.follow`：Flex 和跟随（跟随速度）`{ "anchors": [{ "pos": 0.52, "beat": -3 }, …] }`，把本地位置绑定到拍上（一般每拍一个）。最终位置 = `timeOf(这个位置插值出的拍) − timeOf(本地 0 秒插值出的拍)`，所以项目速度变了音频就跟着伸缩。不跟随时是 null。
- 播放片段时：原始时间 →（瞬变标记）本地位置 →（跟随锚点）最终位置，用最终位置在渲染后的音频里取 `[srcStart, srcEnd)` 对应的一段，放到时间线上 `start` 拍对应的时间。

JSON 不能表示无穷大，所以非有限数写成 `{"$num": "Infinity"}`。

自动保存：工程一有改动就按同样的结构存进浏览器的 IndexedDB（库名 `kagami-autosave`：`meta` 里存 project.json 的文字、文件名和有没有没保存的更改，`blobs` 里按工程文件里的路径存每份音频），打开网页时自动恢复。这份是浏览器里的「实时文件」，和用户保存的 .kagami 文件分开。

不属于工程、不存进文件的东西：声音延迟、格子提示方式、编辑器高度、小角色开关（这些是本机设置，存在浏览器里），以及播放位置、选区、撤销历史。

## 版本规则

- 新增**可选**字段不改版本号；读的时候没有这个字段就用默认值。旧版本的程序会忽略不认识的字段。
- 只有不兼容的改动（改名、改含义、删字段）才把 `version` 加 1，并在读取代码里兼容旧版本。
- 打开 `version` 比程序支持的更新的文件时，会提示先更新 Kagami Studio，不会勉强打开。
- 版本 1（只有一个片段的早期工程：`clip`、`tempo`、`meter`、`pattern`、`analysis`、`flex`、`stems`、`mixer`）打开时自动转换成版本 2。

实现见 `web/src/project/projectFile.ts`。
