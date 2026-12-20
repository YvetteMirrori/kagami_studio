"""分析分离结果的包络：找周期性的「门限/断续」痕迹。

UVR 的实现按 dim_t=256 帧一块处理（hop=512 → 每块约 2.97 秒），
如果块之间没有平滑过渡，包络上会出现固定周期的起伏。
"""

import os

import numpy as np
import soundfile as sf

BASE = r"F:\kagami-stems\模型对比"

CASES = [
    ("A htdemucs vocals", r"A_htdemucs_6s\vocals.wav"),
    ("B spleeter vocals", r"B_spleeter\vocals.wav"),
    ("C uvr28 vocals", r"C_uvr_28mb\vocals.wav"),
    ("D uvr_hq3 vocals", r"D_uvr_hq3\vocals.wav"),
    ("C uvr28 instrumental", r"C_uvr_28mb\instrumental.wav"),
    ("A htdemucs other", r"A_htdemucs_6s\other.wav"),
]


def envelope(rel: str, win_ms: float = 20.0):
    d, sr = sf.read(os.path.join(BASE, rel), always_2d=True, dtype="float32")
    mono = d.mean(axis=1)
    w = int(sr * win_ms / 1000)
    n = len(mono) // w
    env = np.sqrt((mono[: n * w].reshape(n, w) ** 2).mean(axis=1))
    return env, sr / w


def report(rel: str) -> None:
    env, rate = envelope(rel)
    db = 20 * np.log10(env + 1e-9)
    # 1) 包络起伏剧烈程度
    d_env = np.abs(np.diff(db))
    # 2) 找「塌陷」：比局部中位数低很多的短段
    from numpy.lib.stride_tricks import sliding_window_view

    k = int(rate * 0.25)          # 250 ms 窗口
    if len(db) > k:
        med = sliding_window_view(db, k)
        local_med = np.median(med, axis=1)
        center = db[k // 2 : k // 2 + len(local_med)]
        dips = local_med - center
        deep = np.where(dips > 12)[0]     # 比局部中位数低 12 dB 以上
    else:
        dips, deep = None, np.array([])

    # 3) 自相关找周期性
    x = db - db.mean()
    ac = np.correlate(x, x, mode="full")[len(x) - 1 :]
    ac = ac / (ac[0] + 1e-12)
    lo = int(rate * 0.3)
    hi = min(int(rate * 6.0), len(ac) - 1)
    if hi > lo:
        seg = ac[lo:hi]
        pk = int(np.argmax(seg)) + lo
        period_s = pk / rate
        strength = float(seg.max())
    else:
        period_s, strength = 0.0, 0.0

    print(f"{rel:34} 包络抖动(中位) {np.median(d_env):.2f} dB   P95 {np.percentile(d_env,95):.2f} dB")
    print(f"{'':34} 深塌陷(>12dB) {len(deep)} 处  自相关峰 {period_s:.2f}s (强度 {strength:.2f})")


for _, rel in CASES:
    report(rel)
    print()
