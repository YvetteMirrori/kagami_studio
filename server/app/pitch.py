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
# 低八度检查：识别出的音的奇次谐波（1、3、5、7 倍）比偶次谐波（2、4、6、8 倍）整体弱这么多 dB，
# 说明真正的音是高一个八度（偶次谐波正好是高八度那个音的全部谐波）
OCTAVE_DB = 15.0
JOIN_CENTS = 150  # 相邻两帧差不到这么多算同一段（颤音、滑音都是连着的；八度跳会断开）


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
    cents = _fix_octave_low(signal, cents)
    # 去掉只有一两帧的零碎（多半是辅音、呼吸）
    cents = _drop_short(cents, 3)
    return {"hop": HOP_SECONDS, "cents": cents.tolist(), "model": model, "device": device}


def _fix_octave_low(signal: np.ndarray, cents: np.ndarray) -> np.ndarray:
    """把识别低了一个八度的段挪回去。

    CREPE（还有 YIN 一类）在很高的音上常常低一个八度：比如原唱唱 D6，旁边混进一个 A6 的泛音（和声、伴奏漏进来的），
    波形看起来就像按 D5 的周期重复，于是识别成 D5。这里看频谱：如果识别出的音（f0）的奇次谐波整体比偶次谐波
    弱 OCTAVE_DB 以上（用中值，个别混进来的泛音不影响），真正的音就是 2 × f0。
    逐帧判断，再按连着的一段投票（一段里过半的帧这么判断才整段挪），免得一段里一会儿高一会儿低。
    """
    idx = np.nonzero(cents)[0]
    if not len(idx):
        return cents
    n_fft = 2048  # 16 kHz 下 128 毫秒，频率分辨率 7.8 Hz
    window = np.hanning(n_fft)
    padded = np.pad(signal.astype(np.float32), (n_fft // 2, n_fft))
    bin_hz = CREPE_SR / n_fft
    top = CREPE_SR * 0.475  # 只看低于这个的谐波（接近奈奎斯特的不可靠）
    low = np.zeros(len(cents), dtype=bool)
    for chunk in np.array_split(idx, max(1, len(idx) // 2000)):
        frames = padded[(chunk * HOP)[:, None] + np.arange(n_fft)] * window
        mag = 20 * np.log10(np.abs(np.fft.rfft(frames, axis=1)) + 1e-9)
        f0s = 440.0 * 2 ** ((cents[chunk] / 100 - 69) / 12)
        for row, (i, f0) in enumerate(zip(chunk, f0s)):
            levels = {}
            for k in range(1, 9):
                f = k * f0
                if f >= top:
                    break
                a = max(0, int(np.floor(f * 0.97 / bin_hz)))
                b = max(a + 1, int(np.ceil(f * 1.03 / bin_hz)) + 1)
                levels[k] = mag[row, a:b].max()
            odd = [v for k, v in levels.items() if k % 2]
            even = [v for k, v in levels.items() if not k % 2]
            if len(odd) >= 2 and len(even) >= 2 and np.median(even) - np.median(odd) >= OCTAVE_DB:
                low[i] = True
    out = cents.copy()
    limit = round((69 + 12 * np.log2(FMAX * 1.5 / 440.0)) * 100)
    i = 0
    n = len(out)
    while i < n:
        if not out[i]:
            i += 1
            continue
        j = i + 1
        while j < n and out[j] and abs(int(out[j]) - int(out[j - 1])) < JOIN_CENTS:
            j += 1
        if low[i:j].mean() > 0.5 and out[i:j].max() + 1200 <= limit:
            out[i:j] += 1200
        i = j
    return out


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
