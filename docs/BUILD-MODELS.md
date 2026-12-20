# 自己生成 ONNX 模型

仓库里**不含**模型文件（约 1.1 GB，见 `.gitignore` 里的 `*.onnx`）。
官方发布的安装包、Release asset 里带了模型；如果你拿不到它们，或者想自己重训 / 改动，
按这份文档从上游的 PyTorch 权重重新导出即可。

导出过程**只做图结构转换，不改变权重数值** —— 拿不到我导出的那份，用同样的上游权重
自己导一遍，结果是一样的（ONNX opset 和算子融合设置要与这里一致，见下文）。

---

## 一、需要什么

### 依赖

```bash
cd kagami_studio
python -m venv .venv
.venv\Scripts\pip install -r server\requirements.txt -r server\requirements-export.txt
```

`requirements-export.txt` 里是导出专用的依赖（torch / demucs / beat_this / torchcrepe /
onnx 等）。**运行时不需要它们**，程序只跑 onnxruntime。

### 上游权重

四个模型的 PyTorch 权重都会**自动下载**到本地缓存，不需要手动找：

| 模型 | 权重来源 | 缓存位置 |
|---|---|---|
| htdemucs / htdemucs_6s / htdemucs_ft | `demucs.pretrained.get_model()` 从 Meta CDN 拉 | `TORCH_HOME`（默认 `~/.cache/torch`） |
| Beat This! | `beat_this.inference.load_model()` 从 CPJKU CDN 拉（约 77 MB） | 同上 |
| CREPE | `torchcrepe.load.model()` 拉 | 同上 |
| BTC 和弦 | 代码里写死了 URL 和 SHA256（`server/app/chords.py` 的 `WEIGHTS_URL`） | `KAGAMI_CACHE` |

> 离线环境：把上面几个文件提前放到对应缓存目录即可，下载函数发现文件已存在会跳过。
> BTC 那份会校验 SHA256，校验不过会重下。

---

## 二、导出命令

都在 `server/` 目录下执行。

```bash
cd server
```

### 分轨（6 个文件）

```bash
# 六轨模型（多吉他、钢琴）—— 一键扒歌用的就是它
.venv\Scripts\python.exe export_onnx.py --model htdemucs_6s --out htdemucs6s_trunk.onnx

# 标准模型（4 轨）
.venv\Scripts\python.exe export_onnx.py --model htdemucs --out htdemucs_trunk.onnx

# 高质量模型：它是 4 个微调模型的 bag，每个负责一个源，要导出 4 次
.venv\Scripts\python.exe export_onnx.py --model htdemucs_ft --index 0 --out htdemucs_ft_trunk0.onnx
.venv\Scripts\python.exe export_onnx.py --model htdemucs_ft --index 1 --out htdemucs_ft_trunk1.onnx
.venv\Scripts\python.exe export_onnx.py --model htdemucs_ft --index 2 --out htdemucs_ft_trunk2.onnx
.venv\Scripts\python.exe export_onnx.py --model htdemucs_ft --index 3 --out htdemucs_ft_trunk3.onnx
```

### 节拍 / 和弦 / 音高（4 个文件）

```bash
.venv\Scripts\python.exe export_onnx_beat.py  --out beat_final0.onnx
.venv\Scripts\python.exe export_onnx_btc.py   --out btc_chords.onnx
.venv\Scripts\python.exe export_onnx_crepe.py --model tiny --out crepe_tiny.onnx
.venv\Scripts\python.exe export_onnx_crepe.py --model full --out crepe_full.onnx
```

> 三个脚本都支持 `--check-only`：只做数值校验、不写文件，改完代码先跑它更快。

### 文件名不能改

服务端按固定名字找模型（`server/app/model_paths.py`）：

| 文件名 | 用途 |
|---|---|
| `htdemucs6s_trunk.onnx` | 六轨分轨（一键扒歌） |
| `htdemucs_trunk.onnx` | 标准分轨 |
| `htdemucs_ft_trunk0..3.onnx` | 高质量分轨（4 个 bag） |
| `beat_final0.onnx` | 节拍 / 小节首拍 |
| `crepe_full.onnx` / `crepe_tiny.onnx` | 人声音高 |
| `btc_chords.onnx` | 和弦识别 |

从源码跑时放在 `server/` 下；打包后由启动器用 `KAGAMI_MODELS` 指向
`<安装根>/runtime/models/`。

---

## 三、验证

导出完跑这两个（都在 `server/` 下）：

```bash
# 分轨：和 torch 版逐位对比，要求误差在 1e-6 量级
.venv\Scripts\python.exe verify_stems_onnx.py

# 节拍：和 torch 版对比，实测差异应为 0.0 ms
.venv\Scripts\python.exe compare_beat_onnx.py
```

另外两个（音高、和弦）的对比脚本：

```bash
.venv\Scripts\python.exe compare_pitch_onnx.py
.venv\Scripts\python.exe compare_btc_versions.py
```

最后跑一遍后端测试，确认四个模型都能被找到并跑通：

```bash
cd server && .venv\Scripts\python.exe -m pytest tests -q
```

---

## 四、几个容易踩的点

1. **`htdemucs_ft` 是 bag，不是单个模型。** 忘了加 `--index` 只会导出第 0 个，
   另外三个源会静默回退到别的模型。四个都要导。

2. **export_onnx.py 里关了 MHA 融合**（`torch.backends.mha.set_fastpath_enabled(False)`）。
   PyTorch 会把 MultiheadAttention 融合成 `aten::_native_multi_head_attention`，
   这个算子在 ONNX opset 17 里没有对应实现，不关掉导出会失败。

3. **opset 不要随手改。** 默认值（分轨 17，其余 18）是导出并验证过的。
   改大改小都可能改变算子融合方式，导致和 `server/app/*_onnx.py` 里的推理实现对不上。

4. **转换过程会影响推理参数。** 比如 BEAT 模型的 CQT / mel 参数、CREPE 的分帧方式、
   BTC 的 144 帧窗口，都是和导出时一致的常数，写在
   `server/app/beat_onnx.py` / `pitch_onnx.py` / `chords.py` 里。
   重训模型（而不只是重新导出）之后，这些常数要跟着改。

技术细节（为什么这么切块、为什么 iSTFT 要补边、逐位对齐踩了哪些坑）见
[`docs/onnx-migration.md`](onnx-migration.md)。

---

## 五、重训模型（而不是重新导出）

上面的流程是「同样权重、重新转换」。如果你要**改模型本身**（微调、换数据重训）：

1. 训练在上游项目里做（demucs / beat_this / crepe / BTC），它们的训练脚本各自独立；
2. 训完只要模型结构不变，本仓库的 `export_onnx*.py` 仍然可用（改一下加载路径）；
3. 结构变了就要同步改 `server/app/demucs_onnx.py` / `beat_onnx.py` /
   `pitch_onnx.py` / `chords.py` 里的 STFT、分块、后处理常数 —— 这些是和 PyTorch 实现
   逐位对齐过的，改不好会出现「能跑但声音不对」；
4. 改完务必跑第三节的验证脚本。

> 上游权重都是 MIT，重训产物同样可以按 MIT 再分发（保留版权声明，见
> [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md)）。
