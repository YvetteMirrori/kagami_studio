# 后端模型 ONNX 化进度

把后端从 PyTorch 迁到 onnxruntime，目标是把桌面包里的 **4.2 GB torch 去掉**。

完成后包体积：模型 ~1.2 GB，省约 3.3 GB。

> 这份文档讲的是**当初怎么迁的**（STFT 复数问题、分块对齐、踩过的坑）。
> 如果你只是想**自己把模型重新生成一份**（比如拿不到发布的安装包），看
> [`BUILD-MODELS.md`](BUILD-MODELS.md) —— 那里有依赖清单、导出命令和验证步骤。

---

## 总览

| 模型 | ONNX 模块 | 已接入后端 | 验证结果 |
|---|---|---|---|
| 分轨 `htdemucs` / `_ft` / `_6s` | `app/demucs_onnx.py` | ✅ `separate.py` | 逐位一致（≤1e-5） |
| 节拍 `beat_this` | `app/beat_onnx.py` | ✅ `main.py` | **0.0 ms 完全一致** |
| 音高 CREPE | `app/pitch_onnx.py` | ✅ `main.py` | **噪声底一致**（见下） |
| 和弦 BTC | `chords.py` 内 `_predict()` | ✅ `chords.py` | **预测 100% 相同，最大差 0** |

**四个模型全部完成。** 运行时只要 ONNX 文件在，一次都不会 import torch。

剩下的 torch 引用全是**回退分支**（ONNX 文件缺失时才走），加上 `transformer_modules.py`
（BTC 的模型结构，只有回退分支用）。

---

## 一、分轨（已完成）

**文件**：`app/demucs_onnx.py`（340 行）、`verify_stems_onnx.py`

模型文件（`server/` 下，不在版本库）：

```
htdemucs_trunk.onnx          166.2 MB
htdemucs_ft_trunk0..3.onnx   4 × 166.2 MB
htdemucs6s_trunk.onnx        109.3 MB
```

### 关键常数

```
n_fft=4096  hop=1024  hann(periodic)  normalized(×1/√n_fft)
demucs 在 STFT 前先 pad1d 反射补 hop//2*3 = 1536
STFT center=True → 两端再反射补 n_fft//2
丢 Nyquist，只剩 2048 个频点；帧取第 2 .. 2+T-1
segment=343980 (=7.8s×44100)  stride=257985 (=0.75×segment)
重叠用三角窗权重 (transition_power=1)
EDGE_PAD=11025（见下）
```

模型 I/O：

```
mix  (B,2,L)       时域，**声道优先**（先 ch0 全部，再 ch1）
mag  (B,4,F,T)     [ch0re, ch0im, ch1re, ch1im]
out0 (B,S,2,F,T,2) 分离后每源每声道 (实,虚)
out1 (B,S,2,L)     时域分支
```

### 踩过的四个坑

1. **iSTFT 要补到 T+4 帧** —— demucs 的 `ispec` 两侧各补 2 帧再逆变换，直接用 T 帧会 broadcast 失败。

2. **累加必须乘权重**（致命）
   ```python
   acc[...] += v * w[:chunk_len]     # 忘了 * w 的话，acc/wsum 变成 v/w
   ```
   边缘 w→0 会被放大几千倍，相关度从 0.999 掉到 ~0。

3. **对比时参考模型选错** —— `get_model("htdemucs")` 只有 **4 源**，
   导出的 ONNX 是 `htdemucs_6s`（**6 源**）。拿 4 源当参考比 6 源，全错。

4. **`apply_model` 默认 `shifts=1` 是随机的** —— 那条分支用 `random.randint`
   做一次随机时移，同一首歌跑两次结果不同。对比时必须
   `shifts=0` 或把 `random.randint` 钉死。

### EDGE_PAD 是不对称的

torch 的 `shifts=1` 会把音频两端各补 0.5 秒，但：

```python
shifted = TensorChunk(padded_mix, offset, n + max_shift - offset)
```

这个块的区间是 `[offset, n+max_shift)`，换算回原音频坐标正好**结束在末尾**——
后面的静音永远用不到。所以：

- **开头**：靠前置补零（`offset - max_shift`）
- **结尾**：靠分块机制里"最后一块居中补零"

我们固定 `offset = max_shift/2`，即 `EDGE_PAD = 11025`。既保留补边的音质收益，
又让结果可复现（torch 版每次都不一样）。

### `htdemucs_ft` 的优化

它是 4 个微调模型的 bag，权重是**独热**的：

```
[[1,0,0,0], [0,1,0,0], [0,0,1,0], [0,0,0,1]]
  drums      bass       other      vocals
```

每个模型只贡献一个源。所以推理时用 `only={i}` 只重建它负责的那一轨，
iSTFT 工作量减到 1/4。

---

## 二、节拍（已完成）

**文件**：`app/beat_onnx.py`（208 行）

模型：`beat_final0.onnx`（79.3 MB）
I/O：`spect (1,T,128) → beat (1,T), downbeat (1,T)`

### 关键常数

```
sample_rate=22050  n_fft=1024  hop_length=441  n_mels=128
f_min=30  f_max=11000  power=1  log1p(1000×mel)

chunk_size=1500  border_size=6  fps=50
```

### LogMelSpect 的三个细节

1. **`normalized="frame_length"` 是波形除以 √n_fft**，不是滤波器组。
   差这一个常数整段频域幅度都错。

2. **mel 刻度要显式对齐**
   ```python
   librosa.filters.mel(..., htk=False, norm=None)
   # htk=False ↔ torchaudio 的 mel_scale="slaney"
   # norm=None ↔ 它的默认值
   ```

3. 用 librosa 实现，实测和 torchaudio 差 2e-5（就是 float32 vs float64 的精度）。

### 分块与聚合

```
starts = arange(-6, len-6, 1500-12)
avoid_short_end → 最后一块左移到恰好结束在末尾
丢两端 border_size=6 帧
overlap_mode='keep_first' → **倒序**写入（早的块覆盖晚的块）
```

写成正序的话重叠区会取错。

### 后处理（minimal，不用 DBN）

```
滑窗 7 帧 maxpool（stride 1，两侧各补 3 帧 -inf）取局部极大
logit > 0（概率 > 0.5）才算峰
相邻去重 width=1
帧/50 → 秒
下拍吸附到最近的拍
```

后端用的是 `Audio2Beats(dbn=False)`，所以不需要 DBN 那个动态贝叶斯网络。

---

## 三、音高 CREPE（已完成）

**文件**：`app/pitch_onnx.py`（222 行）

模型：`crepe_tiny.onnx`（1.9 MB）/ `crepe_full.onnx`（84.9 MB）
I/O：`frames (n, 1024) → logits (n, 360)`

### 参数

```
CREPE_SR=16000  win=1024  hop=160（0.01 秒）
CENTS_PER_BIN=20  PITCH_BINS=360  BIN_OFFSET=1997.3794084376191
bins_to_cents: 20*bins + 1997.3794
cents_to_frequency: 10 * 2**(cents/1200)
Viterbi 转移矩阵: max(12 - |i-j|, 0)，按行归一化
```

### 验证

`dither` 让 **torch 自己跑两次都不一样**（±20 音分三角噪声），所以判断标准是
「ONNX 与 torch 的差距 ≈ torch 自己两次的差距」：

```
torch vs torch   完全相同 14.0%   音分差 中位 8   90% 20   最大 33
torch vs onnx    完全相同 13.1%   音分差 中位 8   90% 18   最大 35
```

### 四个坑（每个都"看起来对"）

1. **librosa 1.0 改了 `viterbi` 入参**：现在要 `(n_states, n_steps)`，得转置成
   `(360, T)`。正好对应 `requirements.txt` 里三年前写下的警告注释。

2. **模型输出是 logits，不是概率**。我一开始打印"行和 = 1.0"就断定是概率 ——
   其实那个 1.0 是我自己套了 softmax 算出来的，属于用变换结果验证自己的假设。
   原始输出行和是 **3.17**。

3. **`periodicity` 用的是原始 logits**，不是 softmax 后的概率。torchcrepe 那个函数
   的形参名叫 `probabilities`，极具误导性。CREPE 的 logit 本来就在 0..1 附近，
   看着就像概率。我按概率实现，`periodicity` 一直显示 0.29 而 torch 是 0.924。

4. **`torchcrepe.Crepe("full")` 只建结构，权重是随机的**，必须
   `load_state_dict(assets/full.pth)`。我拿一个随机网络当"参考答案"，得出了
   "bins 完全不同"的结论。导出脚本里原作者写着"我第一次就栽在这" —— 我也栽了。

### 分帧要注意

标准差用 `ddof=1`（无偏，torch.std 的默认）。用 `np.std` 默认的有偏版本会差 1e-3 量级。

---

## 四、和弦 BTC（已完成）

**改动**：`chords.py` 里加了 `_predict()`，`analyze_chords` 只改了一行调用。
模型：`btc_chords.onnx`（12.5 MB）
I/O：`cqt (1, 108, 144) → prediction (1, 108)`（每块 108 帧 × 170 类）

### 参数

```
SR=22050  HOP=2048（约 93 ms 一帧）  TIMESTEP=108（一块约 10 秒）
CQT: librosa.cqt(n_bins=144, bins_per_octave=24, hop_length=HOP)
特征: (log(|CQT| + 1e-6).T - MEAN) / STD
MEAN = -2.2279878897355596
STD  = 1.7191329394436938
```

`MEAN`/`STD` 原本在 checkpoint 里（`checkpoint["mean"]/["std"]`），为了不依赖 torch
读 .pt 文件，固化成了常量。用这两个数算出的特征喂 ONNX，预测和 torch **逐帧完全相同**。

### 好在这里不用重写后处理

`analyze_chords` 里除了模型调用，后面全是纯 numpy（色度折叠、分段、短段合并、
三度抖动修正、定调）。所以只把"跑模型"那一段抽成 `_predict()`，其余一行没动。

### 性能

40 秒音频 **2.5 秒**（约 16 倍实时）。和弦进行完全正确（F–C–Dm–Bb 的 I–V–vi–IV）。

---

## 五、收尾

`warmup.py` 已改：节拍/音高/分轨都走 ONNX 预热，`get_beat_model()` 返回元组
所以预热改用 `_run_beat()`。实测全流程 24.9 秒，各步都成功。

`_warm_cuda()` 在没装 torch 时会抛异常，但 `_step()` 有 try/except，只会记一句
"失败"而不会拖垮服务 —— 纯 ONNX 模式下这本来就是预期行为。

### 接下来（还没做）

1. `requirements.txt` 摘掉 `beat-this` / `demucs` / `torchcrepe`
2. `desktop/build.py`：
   - `install_deps()` 不再装 `torch` / `torchaudio`
   - `copy_app()` 把 `server/*_trunk*.onnx`、`beat_final0.onnx`、`crepe_*.onnx`、
     `btc_chords.onnx` 拷到 `app/models/`
   - 启动器设 `KAGAMI_MODELS` 指向那个目录
3. 删掉各处的 torch 回退分支（可选 —— 留着能让"删了 ONNX 文件"时仍可运行）

**现在可以改 `build.py` 了**：四个模型都迁完，去掉 torch 就是净省约 3.2 GB。

---

## 六、通用经验

1. **多行调用的中间不能按行插入** —— 会拆断括号。
2. **JSX / CSS 的结构性改动不能用"行号切片"** —— 标签是嵌套的，线性切片必错。
3. **对比基准要先确认"是不是同一个模型 / 同一套参数"** —— 分轨那次错在参考模型选错，
   音高这次要先查 dither。
4. **随机性来源**：分轨 `shifts=1`、音高 `dither` —— 这两个都会让
   "看起来有误差"变成假象。对比前先固化随机源。
