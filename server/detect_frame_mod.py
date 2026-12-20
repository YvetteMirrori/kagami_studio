"""按 STFT 帧长对齐分析包络，找「帧率调制」——MDX 类模型常见的颗粒感来源。"""

import os

import numpy as np
import soundfile as sf

BASE = r"F:\kagami-stems\模型对比"
SR = 44100
HOP = 1024        # UVR 的 hop_length


CASES = [
    ("A htdemucs", r"A_htdemucs_6s\vocals.wav"),
    ("B spleeter", r"B_spleeter\vocals.wav"),
    ("C uvr28", r"C_uvr_28mb\vocals.wav"),
    ("C2 uvr28 xfade", r"C2_uvr28_交叉淡化\vocals.wav"),
    ("D uvr_hq3", r"D_uvr_hq3\vocals.wav"),
]

for label, rel in CASES:
    d, sr = sf.read(os.path.join(BASE, rel), always_2d=True, dtype="float32")
    m = d.mean(axis=1)
    n = len(m) // HOP
    frames = m[: n * HOP].reshape(n, HOP)
    env = np.sqrt((frames ** 2).mean(axis=1))
    db = 20 * np.log10(env + 1e-9)

    # 相邻帧的能量跳变（帧率 43 Hz 的调制会体现为这里偏大）
    d_frame = np.abs(np.diff(db))
    # 对比：按 1/4 帧（256）算的跳变，两者之比能区分「真有调制」还是「内容本身变化快」
    q = len(m) // 256
    env_q = np.sqrt((m[: q * 256].reshape(q, 256) ** 2).mean(axis=1))
    db_q = 20 * np.log10(env_q + 1e-9)
    d_q = np.abs(np.diff(db_q))

    # 自相关：帧级包络里有没有周期性
    x = db - db.mean()
    ac = np.correlate(x, x, mode="full")[len(x) - 1 :]
    ac /= ac[0] + 1e-12
    peak = float(ac[1:40].max()) if len(ac) > 40 else 0.0

    print(f"{label:16} 帧率跳变 中位 {np.median(d_frame):5.2f} dB  P95 {np.percentile(d_frame,95):5.2f} dB"
          f"   (1/4帧 {np.median(d_q):5.2f} dB, 比 {np.median(d_frame)/(np.median(d_q)+1e-9):.2f})"
          f"   帧级自相关峰 {peak:.2f}")
