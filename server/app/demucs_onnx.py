"""htdemucs 的 ONNX 版分轨（不依赖 PyTorch）。

这个模块是 Android 端 `DemucsDsp.java` + `Separator.java` 的 Python 移植：

- STFT / iSTFT 必须和 `demucs.spec.spectro/ispectro` 逐位对齐 —— 模型是在这些
  具体参数下训出来的，差一个采样点或者差一个归一化系数，出来的声音就不对。
- 分块、重叠权重、尾段补零裁剪必须和 `demucs.apply.apply_model` 对齐。

关键常数（改动前先看 `demo` 里的对齐说明）：

    n_fft = 4096, hop = 1024, hann(periodic), normalized=True (×1/√n_fft)
    demucs 自己在 STFT 前 pad1d 反射补 hop//2*3 = 1536
    STFT 时 center=True → 两端再反射补 n_fft//2
    取谱时丢掉 Nyquist，只剩 2048 个频点；帧取第 2..2+T-1
    segment = 343980 (= 7.8s × 44100)，stride = 257985 (= (1-0.25) × segment)
    重叠用三角窗加权（transition_power = 1）

模型 I/O：

    mix  : (1, 2, SEG)        时域混音，**声道优先**（先 ch0 全部，再 ch1）
    mag  : (1, 4, F, T)       幅度谱的实/虚表示：ch0 实、ch0 虚、ch1 实、ch1 虚
    out0 : (1, 6, 2, F, T, 2) 分离后每个源每个声道的 (实, 虚)
    out1 : (1, 6, 2, SEG)     时域分支

这个模型本身不含 STFT/iSTFT（ONNX 没有复数类型，见 `export_onnx.py` 的说明），
所以两端都在这里做。
"""

from __future__ import annotations

from pathlib import Path

import numpy as np

NFFT = 4096
HOP = 1024
#: 丢掉 Nyquist 之后的频点数
FREQ = NFFT // 2
#: demucs 在 STFT 之前自己补的反射边界（hop/2*3）
PAD = HOP // 2 * 3

#: demucs 默认 segment（7.8 秒 × 44100）
SEG = 343980
#: 相邻两段的重叠步长（overlap = 0.25）
STRIDE = 257985

"""
两端补静音多少采样。

demucs 的 `apply_model(shifts=1)` 会把整段音频两端各补 0.5 秒静音（=22050），
再在 [0, 22050] 里随机取一个偏移开始处理，最后把前面多出来的裁掉。
这样模型在歌曲最开头和最结尾也能看到「边界以外的上下文」，头尾 0.5 秒的音质
明显好于直接硬切。

随机偏移的副作用是**同一首歌分两次结果不完全一样**。我们固定取中间那个偏移
（22050/2 = 11025），既保留了补边的音质收益，又让结果可以复现 —— 这对
A/B 对比、回归测试、以及用户「同一首歌再分一次」的预期都更友好。
"""
EDGE_PAD = int(0.5 * 44100) // 2

SOURCES = ("drums", "bass", "other", "vocals", "guitar", "piano")

_WINDOW = 0.5 * (1.0 - np.cos(2.0 * np.pi * np.arange(NFFT) / NFFT))


def _reflect_pad(x: np.ndarray, left: int, right: int) -> np.ndarray:
    """等价于 torch.nn.functional.pad(mode='reflect')。

    numpy 的 ``np.pad(mode='reflect')`` 语义和 torch 一致（不含边缘点），
    但要求 pad 宽度小于数组长度，这里手写一份以便控制。
    """
    n = x.shape[0]
    if n == 0:
        return np.zeros(left + right, dtype=x.dtype)
    out = np.empty(left + n + right, dtype=x.dtype)
    out[left:left + n] = x
    # 左边：x[left], x[left-1], ...（反射，不含 x[0] 自身）
    for i in range(left):
        out[i] = x[min(n - 1, left - i)]
    # 右边：x[n-2], x[n-3], ...
    for i in range(right):
        out[left + n + i] = x[max(0, n - 2 - i)]
    return out


def stft_channel(x: np.ndarray, length: int) -> np.ndarray:
    """单声道音频 → 模型要的 mag 表示。

    :param x: 长度 ``length`` 的时域信号（float32）
    :return: 形状 (2, FREQ, T) 的数组：0 是实部、1 是虚部，按 [freq][frame] 排
    """
    le = int(np.ceil(length / HOP))
    right = PAD + le * HOP - length
    padded = _reflect_pad(np.asarray(x, dtype=np.float64), PAD, right)

    half = NFFT // 2
    centered = _reflect_pad(padded, half, half)

    frames = 1 + padded.shape[0] // HOP
    usable = frames - 1
    # 实际取第 2 .. 2+t-1 帧
    t = min(le, usable - 2)
    t = max(t, 0)

    out = np.zeros((2, FREQ, t), dtype=np.float32)
    if t == 0:
        return out
    # 一次性把所有帧切成 (t, NFFT)，比逐帧循环快得多
    idx = (np.arange(t) + 2) * HOP
    seg = centered[idx[:, None] + np.arange(NFFT)[None, :]]
    spec = np.fft.rfft(seg * _WINDOW, axis=1) * (1.0 / np.sqrt(NFFT))
    # 丢掉 Nyquist（rfft 给 2049 个，只留前 2048 个）
    spec = spec[:, :FREQ]
    out[0] = spec.real.T.astype(np.float32)
    out[1] = spec.imag.T.astype(np.float32)
    return out


def istft_channel(z_re: np.ndarray, z_im: np.ndarray, frames: int, length: int) -> np.ndarray:
    """谱 → 单声道音频。``z_re`` / ``z_im`` 形状 (FREQ, frames)。

    和 Java 版一样：用 Hermitian 对称补回 2049 个频点（Nyquist 置 0），
    逆变换后除以窗平方包络，最后按 center=True 去掉两端的 n_fft/2 + PAD。
    """
    total = (frames - 1) * HOP + NFFT
    acc = np.zeros(total, dtype=np.float64)
    env = np.zeros(total, dtype=np.float64)

    full = np.zeros((frames, FREQ + 1), dtype=np.complex128)
    full[:, :FREQ] = z_re.T + 1j * z_im.T
    # rfft 的逆变换会自动做 Hermitian 对称
    blocks = np.fft.irfft(full, n=NFFT, axis=1) * np.sqrt(NFFT)

    for k in range(frames):
        off = k * HOP
        acc[off:off + NFFT] += blocks[k] * _WINDOW
        env[off:off + NFFT] += _WINDOW * _WINDOW

    good = env > 1e-11
    acc[good] /= env[good]

    out = np.zeros(length, dtype=np.float32)
    half = NFFT // 2
    for i in range(length):
        src = half + PAD + i
        if src < total:
            out[i] = acc[src]
    return out


def _pad_chunk(audio: np.ndarray, length: int, offset: int) -> tuple[np.ndarray, int]:
    """取 [offset, offset+SEG) 的一段；不够长时按 TensorChunk.padded 居中补零。

    :return: (长度 SEG 的双声道块 [2, SEG], 补零后实际有效的长度 chunk_len)
    """
    chunk_len = min(SEG, length - offset)
    buf = np.zeros((2, SEG), dtype=np.float32)

    start = offset
    if offset + SEG > length:
        # 尾段：整体往前挪一半，让实际内容居中
        start = offset - (SEG - chunk_len) // 2

    src_from = max(0, start)
    src_to = min(length, start + SEG)
    dst = src_from - start
    if src_to > src_from:
        buf[:, dst:dst + (src_to - src_from)] = audio[:, src_from:src_to]
    return buf, chunk_len


def separate(
    audio: np.ndarray,
    session,
    sample_rate: int = 44100,
    on_chunk=None,
    edge_pad: bool = True,
    only: set[int] | None = None,
) -> dict[str, np.ndarray]:
    """把混音分成六条 stem。

    :param audio: (2, N) 的 float32 立体声，必须是 44.1 kHz
    :param session: ``onnxruntime.InferenceSession``（已加载 htdemucs trunk 模型）
    :param on_chunk: ``callable(done, total)``，可以为 None
    :param edge_pad: 两端是否补 ``EDGE_PAD`` 静音（见上方说明）。
        False 时直接硬切，头尾 0.25 秒会比 torch 版略差，一般不要关。
    :param only: 只重建这些源（按下标）。htdemucs_ft 是 4 个微调模型各负责一个源的
        bag，每个模型只需要它自己那一轨 —— 传进来能把 iSTFT 的工作量减到 1/4。
        None 表示全部重建。
    :return: ``{源名: (2, N) float32}``，只包含真正重建出来的源
    """
    if sample_rate != 44100:
        raise ValueError(f"htdemucs 需要 44.1kHz，实际 {sample_rate}")
    audio = np.ascontiguousarray(audio, dtype=np.float32)
    if audio.ndim != 2 or audio.shape[0] != 2:
        raise ValueError("需要 (2, N) 的立体声输入")

    if not edge_pad or EDGE_PAD <= 0:
        return _separate_core(audio, session, on_chunk, only)

    n = audio.shape[1]
    # 只补前面，不补后面 —— 这一点和直觉相反，但必须和 demucs 一致：
    #
    #   padded_mix = 前后各补 max_shift 的静音（总长 n + 2*max_shift）
    #   shifted    = TensorChunk(padded_mix, offset, n + max_shift - offset)
    #
    # 这个块的区间是 [offset, n + max_shift)，换算回原音频坐标就是
    # [offset - max_shift, n) —— 正好结束在音频末尾，后面的静音永远用不到。
    # 尾部需要的上下文由「最后一块居中补零」自己提供。
    #
    # 所以两端的处理并不对称：开头靠这里的前置补零，结尾靠分块的居中补零。
    # 一开始我按「前后都补」实现，和 torch 差了 2e-2，原因就在这。
    padded = np.zeros((2, n + EDGE_PAD), dtype=np.float32)
    padded[:, EDGE_PAD:] = audio
    out = _separate_core(padded, session, on_chunk, only)
    return {name: v[:, EDGE_PAD:EDGE_PAD + n] for name, v in out.items()}


def _separate_core(
    audio: np.ndarray,
    session,
    on_chunk=None,
    only: set[int] | None = None,
) -> dict[str, np.ndarray]:
    """分块 + 重叠相加的主体（不含两端的补边）。"""
    length = audio.shape[1]
    total = int(np.ceil(length / STRIDE))
    n_src = len(SOURCES)

    # 三角权重（demucs: weight / weight.max()）
    w = np.minimum(np.arange(1, SEG + 1), SEG - np.arange(SEG)) / (SEG / 2.0)

    # 累加器：整首歌的长度。PC 上内存够，不做滑动窗口（Android 才需要）。
    #
    # 用 **float32**，两个原因：
    #  1. demucs 官方（torch）就是 float32 张量累加，这里不该比它更宽
    #  2. 整首歌的缓冲区大小差一倍：107 秒的歌 float64 要 436 MB、float32 只要 218 MB。
    #     这几个数组本身都是 float32（istft_channel 的输出和 ONNX 的 time_stems），
    #     提升到 float64 只是白占内存 —— 实测在只剩 7 GB 可用的机器上，
    #     就是因为这多出来的一倍而分配失败（Unable to allocate 436 MiB）。
    # 重叠最多 2 段，float32 累加两次的误差在 1e-7 量级，听不出来。
    acc = np.zeros((n_src, 2, length), dtype=np.float32)

    # 段与段之间重叠，所以按「权重和」归一化，不能直接覆盖
    wsum = np.zeros(length, dtype=np.float64)

    in_mix = session.get_inputs()[0].name
    in_mag = session.get_inputs()[1].name
    out_spec = session.get_outputs()[0].name
    out_time = session.get_outputs()[1].name

    # 模型实际输出几个源（htdemucs 4 / htdemucs_6s 6），由第一块的输出决定
    out_src = len(SOURCES)
    for k in range(total):
        offset = k * STRIDE
        mix, chunk_len = _pad_chunk(audio, length, offset)

        m0 = stft_channel(mix[0], SEG)
        m1 = stft_channel(mix[1], SEG)
        f, t = m0.shape[1], m0.shape[2]
        mag = np.empty((1, 4, f, t), dtype=np.float32)
        mag[0, 0] = m0[0]
        mag[0, 1] = m0[1]
        mag[0, 2] = m1[0]
        mag[0, 3] = m1[1]

        spec, time_stems = session.run(
            [out_spec, out_time],
            {in_mix: mix[None], in_mag: mag},
        )
        # 模型实际输出几个源：htdemucs 是 4，htdemucs_6s 是 6。
        # 不能直接用 len(SOURCES)，否则拿 4 源的模型会越界。
        out_src = min(spec.shape[1], len(SOURCES))

        # 尾段：模型是按整段 SEG 推理的，输出要裁回实际长度
        trim = (SEG - chunk_len) // 2
        # iSTFT 两侧各留 2 帧空白（demucs 的 ispec 就是这么补的），所以是 T+4 帧
        z_re = np.zeros((f, t + 4), dtype=np.float64)
        z_im = np.zeros((f, t + 4), dtype=np.float64)
        for s in range(out_src):
            if only is not None and s not in only:
                continue
            for c in range(2):
                # spec: (1, S, 2, F, T, 2) → 取这个源这个声道的 (F, T, 2)
                block = spec[0, s, c]             # (F, T, 2)
                z_re[:, 2:2 + t] = block[:, :, 0]
                z_im[:, 2:2 + t] = block[:, :, 1]
                y = istft_channel(z_re, z_im, t + 4, SEG)
                v = y[trim:trim + chunk_len] + time_stems[0, s, c, trim:trim + chunk_len]
                # 叠加重叠区：乘三角权重，最后再按权重和归一化
                acc[s, c, offset:offset + chunk_len] += v * w[:chunk_len]
        wsum[offset:offset + chunk_len] += w[:chunk_len]

        if on_chunk is not None:
            on_chunk(k + 1, total)

    safe = np.where(wsum > 1e-8, wsum, 1.0)
    out: dict[str, np.ndarray] = {}
    for s, name in enumerate(SOURCES[:out_src]):
        if only is not None and s not in only:
            continue
        out[name] = (acc[s] / safe[None, :]).astype(np.float32)
    return out


def load_session(model_path: Path | str, threads: int = 0):
    """加载 ONNX 模型（onnxruntime）。

    :param threads: intra-op 线程数，0 表示让 onnxruntime 自己决定
    """
    import onnxruntime as ort

    so = ort.SessionOptions()
    if threads > 0:
        so.intra_op_num_threads = threads
    # 语音/音乐分离里图优化收益不大，但别关掉默认优化
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    providers = ["CPUExecutionProvider"]
    return ort.InferenceSession(str(model_path), so, providers=providers)


def decode_stereo(path: Path | str, target_rate: int = 44100) -> np.ndarray:
    """读音频并统一成 (2, N) 的 44.1 kHz float32。

    模型是按 44.1k 训练的；单声道会复制成双声道。
    """
    import soundfile as sf

    data, rate = sf.read(str(path), always_2d=True, dtype="float32")
    # soundfile 给的是 (frames, channels)
    audio = data.T
    if audio.shape[0] == 1:
        audio = np.vstack([audio, audio])
    elif audio.shape[0] > 2:
        audio = audio[:2]

    if rate != target_rate:
        from math import gcd

        from scipy.signal import resample_poly

        g = gcd(rate, target_rate)
        audio = resample_poly(audio, target_rate // g, rate // g, axis=1).astype(np.float32)
    return np.ascontiguousarray(audio, dtype=np.float32)
