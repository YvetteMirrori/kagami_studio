"""人声音高识别：torchcrepe（MIT，https://github.com/maxrmorrison/torchcrepe，CREPE 的 PyTorch 版）。

输入最好是人声分轨（或者主唱分轨）；混音也能跑，但伴奏会干扰。
输出每 10 毫秒一个音高（MIDI 音分，60.00 = C4 记成 6000），不是人声的帧记 0。
"""

from __future__ import annotations

import numpy as np

CREPE_SR = 16000  # CREPE 模型的采样率
HOP_SECONDS = 0.01
HOP = int(CREPE_SR * HOP_SECONDS)
FMIN = 60.0  # 男低音最低大约 C2（65 Hz）
FMAX = 1400.0  # 女高音的高音、假声
VOICED = 0.3  # 周期性（像不像有音高的声音）低于这个算不是人声
SILENCE_DB = -45.0  # 比全曲最响的地方低这么多 dB 的帧算安静，不要


def analyze_pitch(signal: np.ndarray, sr: int) -> dict:
    import torch
    import torchcrepe

    if sr != CREPE_SR:
        import librosa

        signal = librosa.resample(signal, orig_sr=sr, target_sr=CREPE_SR)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    # 显卡上用完整模型；只有 CPU 时用小模型（快十几倍，准确度差一点）
    model = "full" if device == "cuda" else "tiny"
    audio = torch.from_numpy(np.ascontiguousarray(signal, dtype=np.float32))[None]
    with torch.no_grad():
        f0, periodicity = torchcrepe.predict(
            audio,
            CREPE_SR,
            HOP,
            FMIN,
            FMAX,
            model=model,
            decoder=torchcrepe.decode.viterbi,
            return_periodicity=True,
            batch_size=2048,
            device=device,
            pad=True,
        )
    if device == "cuda":
        torch.cuda.empty_cache()
    periodicity = torchcrepe.filter.median(periodicity, 3)[0].numpy()
    f0 = f0[0].numpy()
    n = min(len(f0), len(periodicity))
    f0, periodicity = f0[:n], periodicity[:n]
    voiced = (periodicity >= VOICED) & ~_quiet(signal, n)
    midi = 69 + 12 * np.log2(np.maximum(f0, 1e-6) / 440.0)
    cents = np.where(voiced, np.round(midi * 100), 0).astype(int)
    # 去掉只有一两帧的零碎（多半是辅音、呼吸）
    cents = _drop_short(cents, 3)
    return {"hop": HOP_SECONDS, "cents": cents.tolist(), "model": model, "device": device}


def _quiet(signal: np.ndarray, frames: int) -> np.ndarray:
    """每帧（以帧为中心、40 毫秒窗）的响度比全曲最响处低 SILENCE_DB 以上的算安静"""
    win = HOP * 4
    padded = np.pad(signal.astype(np.float64), (win // 2, win))
    sq = np.concatenate([[0.0], np.cumsum(padded**2)])
    starts = np.arange(frames) * HOP
    rms = np.sqrt((sq[starts + win] - sq[starts]) / win)
    db = 20 * np.log10(np.maximum(rms, 1e-9))
    return db < db.max() + SILENCE_DB


def _drop_short(cents: np.ndarray, min_frames: int) -> np.ndarray:
    out = cents.copy()
    i = 0
    n = len(out)
    while i < n:
        if out[i] == 0:
            i += 1
            continue
        j = i
        while j < n and out[j] != 0:
            j += 1
        if j - i < min_frames:
            out[i:j] = 0
        i = j
    return out
