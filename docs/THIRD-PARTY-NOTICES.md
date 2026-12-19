# 第三方组件声明（Third-Party Notices）

Kagami Studio 自身以 **GNU AGPL-3.0** 发布（见仓库根目录 `LICENSE`），并提供商业许可作为替代。
本文件列出**随程序一起分发**的第三方组件及其许可证 —— 这部分义务来自各个组件自己的
许可证，和 Kagami Studio 用什么许可证无关。

> 这份清单是按实际打包产物扫出来的（`runtime/Lib/site-packages/*.dist-info/METADATA`
> 的 `License-Expression` / `License` / `Classifier` 字段），不是凭印象写的。
> 依赖升级后应重新生成。

---

## 一、AI 模型

| 模型 | 用途 | 许可证 | 上游 |
|---|---|---|---|
| htdemucs / htdemucs_ft / htdemucs_6s | 分轨 | MIT | https://github.com/adefossez/demucs |
| Beat This! (`beat_final0`) | 节拍 / 小节首拍 | MIT | https://github.com/CPJKU/beat_this |
| CREPE (`crepe_full` / `crepe_tiny`) | 人声音高 | MIT | https://github.com/marl/crepe |
| BTC (`btc_chords`) | 和弦识别 | MIT | https://github.com/jayg996/BTC-ISMIR19 |

**另有内嵌的第三方源码**：`server/app/btc/`（`btc_model.py`、`transformer_modules.py`）
是从 BTC-ISMIR19 直接引用的模型实现，MIT 许可，Copyright (c) 2019 Jonggwon Park。
它在纯 ONNX 模式下不会被 import（只有回退到 PyTorch 时才加载），但仍随源码分发。

模型权重由上述项目训练得到，以 PyTorch 权重形式分发；本程序用
`server/export_onnx*.py` 把它们导出成 ONNX，导出过程只做图结构转换，不改变权重数值。

**四份 MIT 许可证原文随包分发**在 `runtime/third-party-licenses/` 下
（源文件在仓库的 `desktop/third-party/`）：

| 文件 | 对应 |
|---|---|
| `demucs-LICENSE.txt` | Copyright (c) Meta Platforms, Inc. and affiliates. |
| `beat-this-LICENSE.txt` | Copyright (c) 2024 Institute of Computational Perception, JKU Linz, Austria |
| `crepe-LICENSE.txt` | Copyright (c) 2018 Jong Wook Kim |
| `BTC-ISMIR19-LICENSE.txt` | Copyright (c) 2019 Jonggwon Park |

MIT 的义务就是「随副本带上版权声明和许可声明」—— 少了这几份原文，
分发模型权重时是不完整的。加这些文件就是这个原因。

---

## 二、Python 运行时（47 个）

全部随桌面包分发在 `runtime/Lib/site-packages/` 下。

| 组件 | 版本 | 许可证 |
|---|---|---|
| annotated-doc | 0.0.7 | MIT |
| annotated-types | 0.8.0 | MIT |
| anyio | 4.16.0 | MIT |
| certifi | 2026.11.20 | MPL-2.0 |
| cffi | 2.1.1 | MIT-0 |
| charset-normalizer | 3.5.3 | MIT |
| click | 8.5.1 | BSD-3-Clause |
| cloudpickle | 3.1.3 | BSD-3-Clause |
| decorator | 5.3.2 | BSD-2-Clause |
| fastapi | 0.165.2 | MIT |
| flatbuffers | 25.12.19 | Apache-2.0 |
| h11 | 0.16.0 | MIT |
| httptools | 0.9.0 | MIT |
| idna | 3.21 | BSD-3-Clause |
| joblib | 1.6.0 | BSD-3-Clause |
| lazy-loader | 0.6 | BSD-3-Clause |
| librosa | 1.0.1 | ISC |
| llvmlite | 0.50.0 | BSD-2-Clause AND Apache-2.0 WITH LLVM-exception |
| msgpack | 1.2.4 | Apache-2.0 |
| narwhals | 2.30.0 | MIT |
| numba | 0.68.1 | BSD-2-Clause |
| numpy | 2.5.5 | BSD-3-Clause AND 0BSD AND MIT AND Zlib AND CC0-1.0 |
| onnxruntime | 1.32.0 | MIT |
| opentelemetry-api | 1.46.1 | Apache-2.0 |
| packaging | 26.4 | Apache-2.0 OR BSD-2-Clause |
| pip | 26.3 | MIT |
| platformdirs | 4.14.9 | MIT |
| pooch | 1.9.0 | BSD-3-Clause |
| protobuf | 7.36.2 | BSD-3-Clause |
| pycparser | 3.12 | BSD-3-Clause |
| pydantic | 2.14.4 | MIT |
| pydantic-core | 2.50.5 | MIT |
| python-dotenv | 1.2.4 | BSD-3-Clause |
| PyYAML | 6.0.4 | MIT |
| requests | 2.34.2 | Apache-2.0 |
| scikit-learn | 1.9.1 | BSD-3-Clause |
| scipy | 1.18.1 | BSD-3-Clause |
| soundfile | 0.14.0 | BSD-3-Clause |
| **soxr** | 1.2.0 | **LGPL-2.1-or-later** |
| starlette | 1.10.0 | BSD-3-Clause |
| threadpoolctl | 3.8.0 | BSD-3-Clause |
| typing-extensions | 4.16.0 | PSF-2.0 |
| typing-inspection | 0.4.5 | MIT |
| urllib3 | 2.8.0 | MIT |
| uvicorn | 0.55.0 | BSD-3-Clause |
| watchfiles | 1.3.0 | MIT |
| websockets | 17.4 | BSD-3-Clause |

外加 Python 解释器本身（**PSF-2.0**，`runtime/python312.dll` 等）。

### 许可证原文

其中 **42 个**组件自带完整原文，位于：

```
runtime/Lib/site-packages/<包名>-<版本>.dist-info/licenses/
```

**以下 6 份是补发的**（wheel 里就没放 LICENSE），原文已放在仓库 `desktop/third-party/`，
打包时会复制到 `runtime/third-party-licenses/`：

| 组件 | 许可证 | 版权声明 |
|---|---|---|
| flatbuffers | Apache-2.0 | Google Inc. |
| onnxruntime | MIT | Microsoft Corporation |
| protobuf | BSD-3-Clause | 2008 Google Inc. |
| scipy | BSD-3-Clause | 2003, SciPy Developers |
| soundfile | BSD-3-Clause | 2013, Bastian Bechtold |
| BTC-ISMIR19（模型代码与权重） | MIT | 2019, Jonggwon Park |

---

## 三、前端运行时

打进 `web/dist` 的只有下面三个，其余（Vite / TypeScript / Rollup 等）**仅在构建期使用，
不随包分发**，不需要列。

| 组件 | 版本 | 许可证 |
|---|---|---|
| react | 19.3.1 | MIT |
| react-dom | 19.3.1 | MIT |
| tone | 15.1.22 | MIT |
| @capacitor/core | 7.6.11 | MIT |

（`@capacitor/core` 只在安卓包里出现。）

`web/src/audio/ncm.ts` 的 NCM 解密逻辑参考 [taurusxin/ncmdump](https://github.com/taurusxin/ncmdump)（MIT），
为独立 TypeScript 实现，不随包分发原 C++ 二进制；真实样本测试使用其
`test/test.ncm`，许可原文见 `web/src/audio/__fixtures__/ncmdump-test.LICENSE.txt`。

---

## 四、需要特别注意的两点

### 1. `soxr` 是 LGPL-2.1-or-later

它是本项目里**唯一一个弱著佐权（weak copyleft）**依赖，用在重采样上。

按 LGPL 分发的要求：

- 必须声明它是 LGPL 并提供许可证原文（上面已列）
- 必须允许用户替换这个库 —— 本项目通过 Python 扩展（`soxr*.pyd`）**动态加载**，
  没有静态链接、没有修改源码，满足「可替换」要求
- 若修改过 soxr 的源码，需公开修改部分（本项目未修改）

`soxr` 的 `LGPL-2.1-or-later` 与项目的 AGPL-3.0 是兼容的：两者都属 GPL 家族，
LGPL-2.1-or-later 可升到 LGPL-3.0 后与 AGPL-3.0 组合。

### 2. Apache-2.0 组件的 NOTICE 要求

`flatbuffers`、`msgpack`、`opentelemetry-api`、`packaging`、`requests` 是 Apache-2.0。
Apache-2.0 第 4(d) 条要求：**若组件自带 NOTICE 文件，分发时必须原样保留**。

实测这 5 个包在 `dist-info/licenses/` 里都只有 `LICENSE`，没有 `NOTICE`，
所以暂时不需要额外处理。**但升级这些包时要重新检查这个目录。**

---

## 五、ffmpeg（可选，**不随包分发**）

「文件 → 导入音频」支持 WAV / MP3 / M4A / FLAC / OGG 以外的格式（APE、WMA、AIFF、
DSD 等）时，会调用本机的 ffmpeg 转成 WAV 再解码。**ffmpeg 不在本项目的仓库里，也不在
发行包里** —— 程序只调用用户自己安装的那一份（`KAGAMI_FFMPEG` → 打包目录 `runtime/`
→ `PATH`）。这是有意为之，原因见下。

### 为什么不打包

ffmpeg 的许可证取决于**编译开关**，不是单一许可证：

| 编译方式 | 结果许可证 | 能否随闭源商业许可分发 |
|---|---|---|
| 默认（不加开关） | **LGPL-2.1-or-later** | 可以，需履行 LGPL 义务 |
| `--enable-gpl` | **GPL-2.0-or-later** | 不可以（会拖进 GPL） |
| `--enable-gpl --enable-version3` | **GPLv3** | 不可以 |
| `--enable-nonfree` | 不可再分发 | 绝对不可以 |

Windows 上最常见的一体化构建（如 gyan.dev 的 `full_build`、BtbN 的 static）都是
**`--enable-gpl --enable-version3` → GPLv3**。开发者本机装的多半就是这种。

本项目是 **AGPL-3.0 + 另有商业许可**的双轨授权。AGPLv3 与 GPLv3 在代码上兼容，
所以「把 GPLv3 的 ffmpeg 和 AGPL 版一起发」在开源轨道上是允许的；但一旦把 GPLv3 的
ffmpeg 放进发行包，**那个包就不能再作为闭源商业许可的一部分发出**（GPL 不允许附加限制）。
为了保住商业授权这条路，发行包默认不包含 ffmpeg。

另外：程序用**独立进程**调用 ffmpeg（`subprocess`），不与它链接，这一点在判断「是否构成
衍生作品」时对我们有利；但**分发**行为本身仍然产生义务 —— 所以关键还是「不打进包」。

### 如果以后决定打包

必须同时满足：

1. 只用 **LGPL 构建**（`--disable-gpl`，当前版本是 `--enable-lgpl`）。
2. 随包放 **LGPL-2.1 全文**，并写明所用的确切版本与编译参数。
3. 提供**该构建对应的完整源码**（或有效的书面要约）。
4. 保持**可替换**：不要把 ffmpeg 静态合并进自己的二进制，`runtime/ffmpeg(.exe)`
   保持为独立可执行文件，用户能自己换掉。
5. 加一条第三方声明（本文件的这一节）。

### 用户怎么装

| 平台 | 命令 |
|---|---|
| Windows | `winget install Gyan.FFmpeg` 或 `scoop install ffmpeg` |
| Debian / Ubuntu | `sudo apt install ffmpeg` |
| Fedora / RHEL | `sudo dnf install ffmpeg`（需 RPM Fusion） |
| openSUSE | `sudo zypper install ffmpeg`（需 Packman） |
| macOS | `brew install ffmpeg` |

也可以把 ffmpeg 放到任意位置，用环境变量 `KAGAMI_FFMPEG=/path/to/ffmpeg` 指定。

### 怎么自查

```bash
curl http://127.0.0.1:18765/api/decode/info
```

```json
{"available": true, "path": "...", "version": "ffmpeg version 9.0.1-...", "license": "GPLv3"}
```

`license` 字段直接从 `ffmpeg -version` 的编译配置里判出来：`LGPL` / `GPLv2` / `GPLv3` /
`nonfree`。**打包发行前要确认不是 GPL 与 nonfree。**

---

## 六、这份清单的法律地位

- 本文件是**技术性清单**，不构成法律意见。
- AGPL-3.0 的源码提供义务：本项目源码在 https://github.com/YvetteMirrori/kagami_studio 公开。
  若以商业许可分发二进制，则不受 AGPL 该条款约束。
