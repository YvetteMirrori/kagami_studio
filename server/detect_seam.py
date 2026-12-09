"""验证 UVR 结果在 15 秒（分段边界）处是否有不连续。"""

import os

import numpy as np
import soundfile as sf

BASE = r"F:\kagami-stems\模型对比"
SR = 44100
BOUNDARY = 15.0          # sherpa 的 UVR 实现 num_chunks=15 秒


def seam_report(rel: str) -> None:
    d, sr = sf.read(os.path.join(BASE, rel), always_2d=True, dtype="float32")
    mono = d.mean(axis=1)
    b = int(BOUNDARY * sr)
    w = int(0.05 * sr)          # 50 ms

    print(f"--- {rel} ---")
    # 1) 边界处相邻采样的跳变
    jump = abs(float(mono[b]) - float(mono[b - 1]))
    # 用整段跳变分布做对比
    diff = np.abs(np.diff(mono))
    pct = (diff < jump).mean() * 100
    print(f"  边界处采样跳变 {jump:.4f}  在整段跳变分布中排 {pct:.1f}%")

    # 2) 边界两侧的短时能量
    left = np.sqrt((mono[b - w : b] ** 2).mean())
    right = np.sqrt((mono[b : b + w] ** 2).mean())
    print(f"  边界前后 50 ms RMS: {left:.4f} → {right:.4f}  比值 {right/(left+1e-9):.2f}")

    # 3) 边界两侧的频谱差异（比单点跳变更能反映"音色突变"）
    def spec(seg):
        S = np.abs(np.fft.rfft(seg * np.hanning(len(seg))))
        return S / (S.sum() + 1e-12)
    a = spec(mono[b - 4 * w : b])
    c = spec(mono[b : b + 4 * w])
    l1 = np.abs(a - c).sum()
    print(f"  边界两侧 200 ms 归一化频谱距离 L1 = {l1:.3f}")

    # 4) 对照：同样算法在非边界处（7.5 秒、22.5 秒）的结果
    for t in (7.5, 22.5):
        p = int(t * sr)
        a = spec(mono[p - 4 * w : p])
        c = spec(mono[p : p + 4 * w])
        print(f"  对照 {t:4.1f}s 处频谱距离 L1 = {np.abs(a - c).sum():.3f}")


for rel in [
    r"A_htdemucs_6s\vocals.wav",
    r"C_uvr_28mb\vocals.wav",
    r"D_uvr_hq3\vocals.wav",
]:
    seam_report(rel)
    print()
