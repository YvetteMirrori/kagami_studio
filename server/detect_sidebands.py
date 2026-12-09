"""查「风扇感」的真身：谐波两侧有没有对称边带（振铃调制/振幅调制的特征）。

如果一个纯音被频率 f_m 的信号做了振幅调制，频谱上会在 f±f_m 处出现边带。
人耳听「声音穿过风扇」就是这种感觉。
STFT 的帧率是 44100/1024 = 43.07 Hz，如果分帧/合成有周期性误差，
就会在 ±43 Hz 附近留下边带。
"""

import os

import numpy as np
import soundfile as sf

BASE = r"F:\kagami-stems\模型对比"
SR = 44100
NFFT = 32768          # 大 FFT，频率分辨率 1.35 Hz，足够看清边带
HOP_FINE = 4096

CASES = [
    ("A htdemucs", r"A_htdemucs_6s\vocals.wav"),
    ("B spleeter", r"B_spleeter\vocals.wav"),
    ("C uvr28", r"C_uvr_28mb\vocals.wav"),
    ("C2 uvr28 xfade", r"C2_uvr28_交叉淡化\vocals.wav"),
    ("D uvr_hq3", r"D_uvr_hq3\vocals.wav"),
]

HOP_RATE = SR / 1024.0     # 43.07 Hz


def sideband_score(rel):
    d, _ = sf.read(os.path.join(BASE, rel), always_2d=True, dtype="float32")
    m = d.mean(axis=1)
    win = np.hanning(NFFT).astype(np.float32)
    n = (len(m) - NFFT) // HOP_FINE
    if n < 3:
        return None
    # 平均频谱（多帧平均，压低随机起伏，突出稳定的边带）
    acc = np.zeros(NFFT // 2 + 1)
    for i in range(n):
        acc += np.abs(np.fft.rfft(m[i * HOP_FINE : i * HOP_FINE + NFFT] * win))
    acc /= n
    db = 20 * np.log10(acc + 1e-12)
    freqs = np.fft.rfftfreq(NFFT, 1 / SR)

    # 找最强的几个谐波峰（150–3000 Hz，人声区）
    sel = (freqs > 150) & (freqs < 3000)
    idx = np.where(sel)[0]
    peaks = idx[np.argsort(db[idx])[::-1][:8]]

    scores = []
    for p in peaks:
        f0 = freqs[p]
        # 在 ±43 Hz 处找边带：取该位置的局部最大值，和它们与主峰的差值
        for sign in (+1, -1):
            target = f0 + sign * HOP_RATE
            if target < 50 or target > SR / 2 - 50:
                continue
            j = int(np.argmin(np.abs(freqs - target)))
            local = db[max(0, j - 2) : j + 3].max()
            scores.append(db[p] - local)
    if not scores:
        return None
    return float(np.median(scores))


print(f"边带检测：在 STFT 帧率 {HOP_RATE:.2f} Hz 偏移处，谐波比边带高多少 dB")
print("（数值越大 = 边带越弱 = 越干净；越小说明有明显的周期性调制）\n")
for label, rel in CASES:
    s = sideband_score(rel)
    if s is None:
        print(f"{label:16} 数据不足")
        continue
    bar = "#" * int(max(0, min(40, s)))
    print(f"{label:16} 主峰比边带高 {s:5.1f} dB  {bar}")
