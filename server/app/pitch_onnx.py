"""CREPE 的 ONNX 版人声音高识别（不依赖 PyTorch / torchcrepe）。

这个模块是 `torchcrepe` 推理链路的 numpy 移植：

    torchcrepe.core.preprocess   → preprocess()
    torchcrepe.decode.viterbi    → decode_viterbi()
    torchcrepe.convert.*         → bins_to_cents() / cents_to_frequency() 等
    torchcrepe.core.periodicity  → periodicity()
    torchcrepe.filter.median     → median_filter()

模型只包含「帧 → 360 bin 概率」这一段：

    输入 frames:        (n, 1024)
    输出 probabilities: (n, 360)

前处理（分帧 + 逐帧归一化）和后处理（Viterbi 解码）都在这里做。

**随机性**：torchcrepe 的 `convert.bins_to_cents()` 会调用 `dither()`，给音分加上
±20 的三角分布噪声（"用噪声换量化误差"）。所以 **torch 自己跑两次结果也不同**。
对比时要么两边都关掉 dither，要么承认这个差异。

关键常数：

    CREPE_SR = 16000, win = 1024, hop = 160（0.01 秒）
    CENTS_PER_BIN = 20, PITCH_BINS = 360
    bins_to_cents: 20 * bins + 1997.3794084376191
    cents_to_frequency: 10 * 2 ** (cents / 1200)
    viterbi 转移矩阵: max(12 - |i - j|, 0)，按行归一化
"""

from __future__ import annotations

from pathlib import Path

import numpy as np

CREPE_SR = 16000
WIN = 1024
HOP_SECONDS = 0.01
HOP = int(CREPE_SR * HOP_SECONDS)  # 160

PITCH_BINS = 360
CENTS_PER_BIN = 20
BIN_OFFSET = 1997.3794084376191

#: analyze_pitch 里用到的频率范围
FMIN = 60.0
FMAX = 1400.0

_TRANSITION: np.ndarray | None = None


# ───────────────────────── 单位换算 ─────────────────────────


def frequency_to_cents(freq):
    return 1200.0 * np.log2(np.asarray(freq, dtype=np.float64) / 10.0)


def cents_to_frequency(cents):
    return 10.0 * 2.0 ** (np.asarray(cents, dtype=np.float64) / 1200.0)


def frequency_to_bins(freq, ceil: bool = False):
    """频率 → 音高 bin 下标。默认 floor（和 torchcrepe 一样）。"""
    raw = (frequency_to_cents(freq) - BIN_OFFSET) / CENTS_PER_BIN
    return np.ceil(raw).astype(np.int64) if ceil else np.floor(raw).astype(np.int64)


def bins_to_cents(bins, dither: bool = True):
    """bin 下标 → 音分。`dither=True` 时加 ±20 音分的三角噪声（torchcrepe 的做法）。"""
    cents = CENTS_PER_BIN * np.asarray(bins, dtype=np.float64) + BIN_OFFSET
    if not dither:
        return cents
    import scipy.stats

    noise = scipy.stats.triang.rvs(
        c=0.5,
        loc=-CENTS_PER_BIN,
        scale=2 * CENTS_PER_BIN,
        size=cents.size,
    )
    return cents + noise.reshape(cents.shape)


def bins_to_frequency(bins, dither: bool = True):
    return cents_to_frequency(bins_to_cents(bins, dither))


# ───────────────────────── 前处理 ─────────────────────────


def preprocess(audio: np.ndarray, hop: int = HOP) -> np.ndarray:
    """波形 → 模型输入的帧，形状 (n, 1024)。

    逐帧去均值、按标准差归一化。**标准差要用 ddof=1**（无偏，torch.std 的默认），
    用 np.std 默认的有偏版本会差 1e-3 量级。
    """
    win = WIN
    total = 1 + int(len(audio) // hop)
    padded = np.pad(np.asarray(audio, dtype=np.float32), (win // 2, win // 2))
    idx = np.arange(total)[:, None] * hop + np.arange(win)[None, :]
    frames = padded[idx]
    frames -= frames.mean(axis=1, keepdims=True)
    sd = frames.std(axis=1, keepdims=True, ddof=1)
    frames /= np.maximum(np.float32(1e-10), sd)
    return frames


# ───────────────────────── Viterbi 解码 ─────────────────────────


def _transition() -> np.ndarray:
    global _TRANSITION
    if _TRANSITION is None:
        xx, yy = np.meshgrid(range(PITCH_BINS), range(PITCH_BINS))
        t = np.maximum(12 - np.abs(xx - yy), 0).astype(np.float64)
        _TRANSITION = t / t.sum(axis=1, keepdims=True)
    return _TRANSITION


def _softmax(x: np.ndarray) -> np.ndarray:
    m = np.max(x, axis=1, keepdims=True)
    e = np.exp(x - m)
    return e / e.sum(axis=1, keepdims=True)


def decode_viterbi(logits: np.ndarray) -> np.ndarray:
    """(T, 360) 的 **logits** → (T,) 的 bin 下标。

    对应 ``torchcrepe.decode.viterbi``：
      · 先在 bin 轴上做 softmax
      · 转移矩阵 max(12 - |i-j|, 0) 按行归一化 —— 只允许相邻 12 个 bin 之间跳
      · 用 librosa 的 viterbi 求解

    librosa 1.0 改了入参形状：现在要 ``(n_states, n_steps)``，也就是要转置成 (360, T)。
    torchcrepe 之所以没受影响，是因为它内部传的是 (1, 360, T) 的三维批次形状。
    """
    import librosa

    logits = np.asarray(logits, dtype=np.float64)
    # 空输入直接返回：librosa.sequence.viterbi 对 (360, 0) 会抛
    # IndexError（numba 关了 JIT 时更明显）。整段静音时 T 不会是 0，
    # 但库函数不该因为这个崩。
    if logits.shape[0] == 0:
        return np.array([], dtype=np.int64)

    probs = _softmax(logits)
    trans = _transition()
    return np.asarray(librosa.sequence.viterbi(probs.T, trans), dtype=np.int64)


def periodicity(logits: np.ndarray, bins: np.ndarray) -> np.ndarray:
    """置信度 = 解码出来的那个 bin 上的**原始 logit 值**。

    容易被名字骗：torchcrepe 的 ``core.periodicity`` 传的是 postprocess 的入参，
    也就是**还没 softmax 的 logits**，不是概率。CREPE 的 logit 本身就在 0..1 附近，
    所以这个值看起来像概率，实际不是。
    """
    return logits[np.arange(len(bins)), bins]


# ───────────────────────── 中值滤波 ─────────────────────────


def median_filter(x: np.ndarray, win_length: int = 3) -> np.ndarray:
    """中值滤波，1 维。

    对应 ``torchcrepe.filter.median``：reflect 补边、窗口内取中位。
    输入没有 NaN 时（我们这里不会有），就是标准的 reflect 中值滤波。
    """
    from scipy.ndimage import median_filter as ndi_median

    return ndi_median(np.asarray(x, dtype=np.float64), size=win_length, mode="reflect")


# ───────────────────────── 整条流水线 ─────────────────────────


def predict(signal: np.ndarray, session, dither: bool = True) -> tuple[np.ndarray, np.ndarray]:
    """16 kHz 单声道波形 → (f0 Hz, periodicity)。

    和 ``torchcrepe.predict(..., decoder=viterbi, return_periodicity=True)`` 等价。
    """
    frames = preprocess(signal)
    in_name = session.get_inputs()[0].name
    # 模型输出是 **logits**（不是概率），形状 (n, 360)
    logits = _run_frames(session, in_name, frames).astype(np.float64)

    # 频率范围外的 bin 屏蔽掉（torchcrepe 在 postprocess 里也是这么做的）
    lo = int(frequency_to_bins(FMIN))
    hi = int(frequency_to_bins(FMAX, ceil=True))
    logits[:, :lo] = -np.inf
    logits[:, hi:] = -np.inf

    bins = decode_viterbi(logits)
    per = periodicity(logits, bins)
    f0 = bins_to_frequency(bins, dither)
    return f0, per


#: 一次送进 ONNX 的帧数。
#:
#: 为什么不一次全送：CREPE 第一层是 1024 个宽 512 的卷积核，ONNX Runtime 调用
#: oneDNN 时会把它展开成 im2col 缓冲，大小 ≈ 帧数 × 1024 × 512 × 4 字节。
#: 实测一次性送 2501 帧（25 秒）要 **+6.8 GB**，把整台 32 GB 的机器吃掉 ——
#: 而 5 秒是 +1.0 GB，1 秒是 +0.4 GB，帧数越多越不成比例。
#:
#: 分批是**无损**的：CREPE 的每个输入行是一个独立的 1024 样本窗口（hop 160
#: 滑动），行与行之间不做任何运算，所以分几次送结果完全相同。
#: 256 帧时中间缓冲约 0.5 GB，一首 107 秒的歌（约 10700 帧）分成 42 批。
PITCH_BATCH = 256


def _run_frames(session, in_name: str, frames: np.ndarray) -> np.ndarray:
    """把 (n, 1024) 的帧分批送进模型，按原顺序拼回 (n, 360)。"""
    n = frames.shape[0]
    if n <= PITCH_BATCH:
        return session.run(None, {in_name: frames.astype(np.float32)})[0]

    parts = []
    for start in range(0, n, PITCH_BATCH):
        piece = frames[start : start + PITCH_BATCH]
        parts.append(session.run(None, {in_name: piece.astype(np.float32)})[0])
    return np.concatenate(parts, axis=0)



def load_session(model_path: Path | str, threads: int = 0):
    import onnxruntime as ort

    so = ort.SessionOptions()
    if threads > 0:
        so.intra_op_num_threads = threads
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    return ort.InferenceSession(str(model_path), so, providers=["CPUExecutionProvider"])


_sessions: dict[str, object] = {}


def onnx_model_path(name: str) -> Path:
    from .model_paths import model_path

    return model_path(f"crepe_{name}.onnx")


def has_onnx_model(name: str) -> bool:
    """这个模型有没有导出成 ONNX。没有的话上层退回 torchcrepe。"""
    return onnx_model_path(name).is_file()


def _session_for(name: str):
    """按模型名取（并缓存）session。name 是 "tiny" / "full"。"""
    if name not in _sessions:
        _sessions[name] = load_session(onnx_model_path(name))
    return _sessions[name]


def analyze_pitch_onnx(signal: np.ndarray, sr: int, model: str | None = None) -> dict:
    """识别人声音高（ONNX 版），返回结构和 ``pitch.analyze_pitch`` 完全一致。

    后处理（中值滤波、有声判定、八度修正、去零碎）全部复用 ``pitch.py`` ——
    它们本来就是纯 numpy，和模型无关，抄一份只会两边不一致。
    """
    from .pitch import HOP_SECONDS, VOICED, _drop_short, _fix_octave_low, _quiet

    if sr != CREPE_SR:
        import librosa

        signal = librosa.resample(signal, orig_sr=sr, target_sr=CREPE_SR)

    picked = model if model in ("tiny", "full") else "full"

    f0, per = predict(signal, _session_for(picked), dither=True)
    per = median_filter(per, 3)

    n = min(len(f0), len(per))
    f0, per = f0[:n], per[:n]
    voiced = (per >= VOICED) & ~_quiet(signal, n)
    midi = 69 + 12 * np.log2(np.maximum(f0, 1e-6) / 440.0)
    cents = np.where(voiced, np.round(midi * 100), 0).astype(int)
    cents = _fix_octave_low(signal, cents)
    cents = _drop_short(cents, 3)
    return {"hop": HOP_SECONDS, "cents": cents.tolist(), "model": picked, "device": "onnx-cpu"}
