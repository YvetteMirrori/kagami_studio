"""检验 C 的人声轨里是否混进了鼓（随鼓点起伏 → 人声被盖住，听起来若隐若现）。

做法：
1. 从 A 的鼓轨里找鼓点时刻
2. 比较 A 和 C 的人声包络在「鼓点时刻」与「非鼓点时刻」的平均电平
3. 如果 C 在鼓点时刻明显更响，说明鼓漏进来了
"""

import os

import numpy as np
import soundfile as sf

BASE = r"F:\kagami-stems\模型对比"
SR = 44100
WIN = 0.02


def load(rel):
    d, _ = sf.read(os.path.join(BASE, rel), always_2d=True, dtype="float32")
    return d.mean(axis=1)


def env(m, win=WIN):
    w = int(SR * win)
    n = len(m) // w
    return np.sqrt((m[: n * w].reshape(n, w) ** 2).mean(axis=1)), w


drums = load(r"A_htdemucs_6s\drums.wav")
e_drums, _ = env(drums)

# 鼓点：鼓轨包络超过自身 85 分位的帧
thr = np.percentile(e_drums, 85)
hits = e_drums > thr
print(f"鼓点帧 {hits.sum()} / {len(hits)}（鼓轨包络 > 85 分位）\n")

for label, rel in [
    ("A htdemucs", r"A_htdemucs_6s\vocals.wav"),
    ("B spleeter", r"B_spleeter\vocals.wav"),
    ("C uvr28", r"C_uvr_28mb\vocals.wav"),
    ("C2 uvr28 xfade", r"C2_uvr28_交叉淡化\vocals.wav"),
    ("D uvr_hq3", r"D_uvr_hq3\vocals.wav"),
]:
    v = load(rel)
    e_v, _ = env(v)
    n = min(len(e_v), len(hits))
    ev, ht = e_v[:n], hits[:n]
    on = 20 * np.log10(ev[ht].mean() + 1e-12)
    off = 20 * np.log10(ev[~ht].mean() + 1e-12)
    print(f"{label:16} 人声在鼓点时刻 {on:6.1f} dB   非鼓点 {off:6.1f} dB   差 {on-off:+5.1f} dB")
    # 相对 A 的「鼓点抬高量」
    if label == "A htdemucs":
        base_on, base_off = on, off
    else:
        print(f"{'':16}   相对 A：鼓点处 {on-base_on:+5.1f} dB，非鼓点处 {off-base_off:+5.1f} dB"
              f"  → 鼓漏入增量 {((on-base_on)-(off-base_off)):+5.1f} dB")

print()
print("解读：鼓漏入增量 = 鼓点时刻比我基线上抬得更多。数值越大，说明人声轨里")
print("      跟着鼓点起伏的成分越多——听感上就是人声随鼓点忽隐忽现。")
