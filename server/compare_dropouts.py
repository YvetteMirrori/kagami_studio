"""对比 A 和 C 的人声能量包络，找出 C 过度抑制（该有声却几乎没声）的段落。"""

import os

import numpy as np
import soundfile as sf

BASE = r"F:\kagami-stems\模型对比"
SR = 44100


def env(rel, win=0.1):
    d, _ = sf.read(os.path.join(BASE, rel), always_2d=True, dtype="float32")
    m = d.mean(axis=1)
    w = int(SR * win)
    n = len(m) // w
    return np.sqrt((m[: n * w].reshape(n, w) ** 2).mean(axis=1)), win


a, win = env(r"A_htdemucs_6s\vocals.wav")
c, _ = env(r"C_uvr_28mb\vocals.wav")
n = min(len(a), len(c))
a, c = a[:n], c[:n]
dbA = 20 * np.log10(a + 1e-9)
dbC = 20 * np.log10(c + 1e-9)

diff = dbC - dbA          # C 相对 A 的电平差
print(f"每 {win*1000:.0f} ms 一格，共 {n} 格（{n*win:.1f} 秒）")
print(f"C 相对 A 的电平差：中位 {np.median(diff):+.1f} dB   最差 {diff.min():+.1f} dB   最好 {diff.max():+.1f} dB")
print()

# A 有明显人声（>-30 dB）但 C 比 A 低 12 dB 以上的段落
vocalish = dbA > -30
drops = vocalish & (diff < -12)
print(f"A 有人声的格子 {vocalish.sum()} 个，其中 C 低 12 dB 以上的 {drops.sum()} 个"
      f"（占 {drops.sum()/max(vocalish.sum(),1)*100:.1f}%）")
print()

# 按秒汇总，找出最严重的几秒
sec = int(1.0 / win)
print("按秒统计（C 相对 A 的平均电平差，负值越大说明 C 压得越狠）：")
worst = []
for s in range(n // sec):
    seg = diff[s * sec : (s + 1) * sec]
    m = float(np.mean(seg))
    worst.append((m, s))
    bar = "#" * max(0, int(-m / 2)) if m < 0 else ""
    print(f"  {s:2d}-{s+1:2d}s  {m:+6.1f} dB  {bar}")
print()
worst.sort()
print("C 压制最严重的三秒：" + ", ".join(f"{s}-{s+1}s({m:+.1f}dB)" for m, s in worst[:3]))
