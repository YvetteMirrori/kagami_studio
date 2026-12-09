"""Beat This! 的 ONNX 版节拍检测（不依赖 PyTorch / torchaudio）。

这个模块是 `beat_this` 包推理流水线的 numpy 移植：

    beat_this.preprocessing.LogMelSpect      → logmel()
    beat_this.inference.split_predict_aggregate → split_predict_aggregate()
    beat_this.model.postprocessor.Postprocessor (type="minimal") → postprocess_minimal()

后端用的是 ``Audio2Beats(checkpoint_path="final0", dbn=False)``，所以只需要
minimal 后处理（峰拾取），不需要 DBN 那个动态贝叶斯网络。

关键常数（改之前先看 `verify_beat_onnx.py` 的对齐说明）：

    sample_rate = 22050, n_fft = 1024, hop_length = 441
    f_min = 30, f_max = 11000, n_mels = 128, mel_scale = slaney, norm = None
    normalized = "frame_length" → 波形先除以 sqrt(n_fft)，**不是**滤波器组
    chunk_size = 1500, border_size = 6, fps = 50

LogMelSpect 那一步唯一容易踩的是 `normalized="frame_length"`：torchaudio 的文档写的是
"waveform is normalized by dividing by (frame_length)^0.5"，是波形那边除，
差这一个常数整段频域的幅度都会错。
"""

from __future__ import annotations

from pathlib import Path

import numpy as np

SAMPLE_RATE = 22050
N_FFT = 1024
HOP = 441
F_MIN = 30.0
F_MAX = 11000.0
N_MELS = 128
LOG_MULTIPLIER = 1000.0

#: 模型每秒输出多少帧（hop=441 @ 22050 → 正好 50）
FPS = 50
#: 一次推理喂多少帧
CHUNK_SIZE = 1500
#: 分块时两端各丢弃多少帧（模型没在这些边界上训练过，因为 loss 里有 max-pool）
BORDER_SIZE = 6

_FB: np.ndarray | None = None


def mel_filterbank() -> np.ndarray:
    """slaney 刻度的 128 带 mel 滤波器组，形状 (N_MELS, N_FFT//2+1)。

    和 torchaudio 的 ``MelSpectrogram(mel_scale="slaney")`` 一致：
    ``norm=None``（不做面积归一化），HTK 刻度换成 slaney（1 kHz 以下线性）。
    librosa 的 ``htk=False`` 正好就是 slaney。
    """
    global _FB
    if _FB is None:
        import librosa

        _FB = librosa.filters.mel(
            sr=SAMPLE_RATE,
            n_fft=N_FFT,
            n_mels=N_MELS,
            fmin=F_MIN,
            fmax=F_MAX,
            htk=False,
            norm=None,
        ).astype(np.float64)
    return _FB


def logmel(signal: np.ndarray) -> np.ndarray:
    """(N,) 波形 → (帧数, 128) 的 log-mel 谱。

    和 ``beat_this.preprocessing.LogMelSpect`` 逐元素对齐（实测最大误差 2e-5，
    那是 torchaudio 用 float32、这里用 float64 造成的）。
    """
    import librosa

    x = np.asarray(signal, dtype=np.float64)
    # normalized="frame_length"
    x = x / np.sqrt(N_FFT)
    spec = librosa.stft(
        x,
        n_fft=N_FFT,
        hop_length=HOP,
        window="hann",
        center=True,
        pad_mode="reflect",
    )
    # power=1 → 幅度（不是功率）
    mel = mel_filterbank() @ np.abs(spec)
    return np.log1p(LOG_MULTIPLIER * mel).T


def resample_to_model(signal: np.ndarray, sr: int) -> np.ndarray:
    """重采样到 22.05 kHz（模型就是在那个采样率上训练的）。"""
    if sr == SAMPLE_RATE:
        return np.asarray(signal, dtype=np.float32)
    try:
        import soxr

        return soxr.resample(np.asarray(signal, dtype=np.float32), in_rate=sr, out_rate=SAMPLE_RATE)
    except ImportError:  # pragma: no cover — 打包时 soxr 一定在
        from math import gcd

        from scipy.signal import resample_poly

        g = gcd(sr, SAMPLE_RATE)
        return resample_poly(signal, SAMPLE_RATE // g, sr // g).astype(np.float32)


def _split_piece(spect: np.ndarray, chunk_size: int, border_size: int) -> tuple[list[np.ndarray], np.ndarray]:
    """把 (T, 128) 的谱切成若干块，返回 (块列表, 每块的起始帧)。

    对应 ``beat_this.inference.split_piece``：
      · 第一块左补 border_size、最后一块右补 border_size，相邻块重叠 2*border_size
      · avoid_short_end=True 时把最后一块左移，让它正好结束在全曲末尾
    """
    n = len(spect)
    starts = np.arange(-border_size, n - border_size, chunk_size - 2 * border_size)
    if len(starts) == 0:
        starts = np.array([-border_size])
    if n > chunk_size - 2 * border_size:
        starts[-1] = n - (chunk_size - border_size)

    chunks: list[np.ndarray] = []
    for start in starts:
        lo, hi = max(start, 0), min(start + chunk_size, n)
        left = max(0, -start)
        right = max(0, min(border_size, start + chunk_size - n))
        piece = spect[lo:hi]
        if left or right:
            piece = np.pad(piece, ((left, right), (0, 0)), mode="constant", constant_values=0.0)
        chunks.append(piece)
    return chunks, starts


def split_predict_aggregate(spect: np.ndarray, session) -> dict[str, np.ndarray]:
    """分块 → 逐块跑模型 → 聚合回全曲的逐帧预测。

    对应 ``beat_this.inference.split_predict_aggregate``（overlap_mode="keep_first"）：
    先按**倒序**写入，这样早的块会覆盖晚的块；没被覆盖到的位置保持 -1000。
    """
    chunks, starts = _split_piece(spect, CHUNK_SIZE, BORDER_SIZE)
    in_name = session.get_inputs()[0].name

    def run(chunk: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        beat, downbeat = session.run(None, {in_name: chunk[None].astype(np.float32)})
        return beat[0], downbeat[0]

    preds = [run(c) for c in chunks]

    full = len(spect)
    piece_beat = np.full(full, -1000.0, dtype=np.float32)
    piece_down = np.full(full, -1000.0, dtype=np.float32)
    for start, (beat, downbeat) in reversed(list(zip(starts, preds, strict=False))):
        # 丢掉两端 border_size 帧（模型没在这些位置训练过）
        beat = beat[BORDER_SIZE:-BORDER_SIZE]
        downbeat = downbeat[BORDER_SIZE:-BORDER_SIZE]
        lo, hi = start + BORDER_SIZE, start + CHUNK_SIZE - BORDER_SIZE
        seg_lo, seg_hi = max(lo, 0), min(hi, full)
        if seg_hi <= seg_lo:
            continue
        piece_beat[seg_lo:seg_hi] = beat[seg_lo - lo : seg_hi - lo]
        piece_down[seg_lo:seg_hi] = downbeat[seg_lo - lo : seg_hi - lo]
    return {"beat": piece_beat, "downbeat": piece_down}


def _deduplicate(peaks: np.ndarray, width: int = 1) -> np.ndarray:
    """把挨得太近的峰去掉，只留第一个（对应 ``deduplicate_peaks``）。"""
    if len(peaks) == 0:
        return peaks
    keep = [peaks[0]]
    for p in peaks[1:]:
        if p - keep[-1] > width:
            keep.append(p)
    return np.asarray(keep, dtype=np.int64)


def _peaks(logits: np.ndarray) -> np.ndarray:
    """局部极大 + 概率超过 0.5（logit > 0），返回帧号。

    对应 minimal 后处理里的：
        pred = pred.masked_fill(pred != max_pool1d(pred, 7, 1, 3), -1000)
        pred > 0
    滑窗是 7 帧、步长 1、两侧各补 3 帧（补 -inf，所以边缘也参与比较）。
    """
    from numpy.lib.stride_tricks import sliding_window_view

    # 空输入直接返回：补 3 帧后长度是 6，小于滑窗的 7，
    # sliding_window_view 会抛 "window shape cannot be larger than input array shape"。
    # 线上走不到（请求体至少 2 秒），但库函数不该因为这个崩。
    if len(logits) == 0:
        return np.array([], dtype=np.int64)

    padded = np.pad(logits.astype(np.float64), 3, mode="constant", constant_values=-np.inf)
    local_max = sliding_window_view(padded, 7).max(axis=-1)
    is_peak = (logits == local_max) & (logits > 0)
    return np.nonzero(is_peak)[0]


def postprocess_minimal(beat: np.ndarray, downbeat: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """逐帧 logits → 拍/小节首拍的时间（秒）。

    对应 ``Postprocessor(type="minimal", fps=50)``：
      · 找局部极大并且 logit > 0
      · 相邻峰去重
      · 帧号 / fps 换成秒
      · 每个小节首拍吸附到最近的拍（模型可能给出不在拍点上的首拍）
    """
    beat_frames = _deduplicate(_peaks(beat))
    down_frames = _deduplicate(_peaks(downbeat))

    beat_time = beat_frames / FPS
    down_time = down_frames / FPS
    if len(beat_time) > 0 and len(down_time) > 0:
        for i, dt in enumerate(down_time):
            down_time[i] = beat_time[np.argmin(np.abs(beat_time - dt))]
        down_time = np.unique(down_time)
    return beat_time, down_time


def analyze(signal: np.ndarray, sr: int, session) -> tuple[np.ndarray, np.ndarray]:
    """完整流水线：波形 → 拍点 / 小节首拍（秒）。

    :param signal: 单声道波形（多声道请先自己混成单声道）
    :param sr: 原采样率，内部会重采样到 22050
    :param session: ``onnxruntime.InferenceSession``（beat_final0.onnx）
    """
    sig = resample_to_model(np.asarray(signal, dtype=np.float32), sr)
    spect = logmel(sig)
    pred = split_predict_aggregate(spect, session)
    return postprocess_minimal(pred["beat"], pred["downbeat"])


def load_session(model_path: Path | str, threads: int = 0):
    """加载节拍 ONNX 模型。"""
    import onnxruntime as ort

    so = ort.SessionOptions()
    if threads > 0:
        so.intra_op_num_threads = threads
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    return ort.InferenceSession(str(model_path), so, providers=["CPUExecutionProvider"])
