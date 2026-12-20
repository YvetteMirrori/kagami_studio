"""检验各模型输出的相位是「自己算的」还是「沿用原混音的」。

htdemucs 有独立的时域分支，会给出自己的相位；
MDX 类模型只预测幅度掩码，iSTFT 时沿用混音的相位——当预测的幅度和借来的相位
对不上时，就会出现抵消/起伏，听感上是「水声」「颗粒感」甚至像卡顿。
"""

import os

import numpy as np
import soundfile as sf

BASE = r"F:\kagami-stems\模型对比"
SR = 44100
NFFT = 4096
HOP = 1024

CASES = [
    ("A htdemucs", r"A_htdemucs_6s\vocals.wav"),
    ("B spleeter", r"B_spleeter\vocals.wav"),
    ("C uvr28", r"C_uvr_28mb\vocals.wav"),
    ("D uvr_hq3", r"D_uvr_hq3\vocals.wav"),
]


def stft_channels(path):
    d, sr = sf.read(path, always_2d=True, dtype="float32")
    m = d.mean(axis=1)
    win = np.hanning(NFFT).astype(np.float32)
    n = 1 + (len(m) - NFFT) // HOP
    Z = np.empty((n, NFFT // 2 + 1), dtype=np.complex64)
    for i in range(n):
        Z[i] = np.fft.rfft(m[i * HOP : i * HOP + NFFT] * win)
    return Z


ref = stft_channels(os.path.join(BASE, "0_原曲.wav"))
print("相位一致性：输出谱与原混音谱的相位差（取幅度最大的那些时频点）")
print("  1.00 = 相位完全借用原混音   0.00 = 自有相位\n")

for label, rel in CASES:
    Z = stft_channels(os.path.join(BASE, rel))
    n = min(len(ref), len(Z))
    a, b = ref[:n], Z[:n]
    # 只看双方都有明显能量的时频点（避免噪声区相位随机导致统计失真）
    mag = np.minimum(np.abs(a), np.abs(b) / (np.abs(b).max() + 1e-9) * np.abs(a).max())
    keep = np.abs(b) > np.percentile(np.abs(b), 80)
    if keep.sum() < 100:
        print(f"{label}: 有效点太少")
        continue
    diff = np.angle(b[keep] * np.conj(a[keep]))
    # 相位差分布在 0 附近的比例（取 ±30° 内）
    near0 = float((np.abs(diff) < np.deg2rad(30)).mean())
    print(f"{label:14} 相位差 ±30° 内占 {near0*100:5.1f}%   平均 |相位差| {np.rad2deg(np.abs(diff)).mean():5.1f}°")
