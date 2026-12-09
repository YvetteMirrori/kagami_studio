"""分析一首歌的六轨分离结果：各轨能量、频谱、以及人声轨的串音。"""

from __future__ import annotations

import os
import sys

import numpy as np
import soundfile as sf

SR = 44100


def load(path):
    d, _ = sf.read(path, always_2d=True, dtype="float32")
    return d.mean(axis=1)


def bands(x):
    S = np.abs(np.fft.rfft(x))
    f = np.fft.rfftfreq(len(x), 1 / SR)
    tot = (S ** 2).sum() + 1e-12

    def e(lo, hi):
        sel = (f >= lo) & (f < hi)
        return 10 * np.log10((S[sel] ** 2).sum() / tot + 1e-12)

    return e(20, 150), e(150, 3000), e(3000, 11000), e(11000, 16000)


def proj_ratio(target, source):
    n = min(len(target), len(source))
    t, s = target[:n], source[:n]
    coef = float((t * s).sum()) / (float((s ** 2).sum()) + 1e-12)
    return float(((coef * s) ** 2).sum()) / (float((t ** 2).sum()) + 1e-12)


def main() -> None:
    base = sys.argv[1]
    folder = os.path.join(base, "htdemucs_6s")
    names = ["drums", "bass", "other", "vocals", "guitar", "piano"]

    print("各轨能量与频谱分布")
    print("  轨道      RMS    峰值    <150Hz  150-3k  3-11k  11-16k")
    stems = {}
    for n in names:
        x = load(os.path.join(folder, f"{n}.wav"))
        stems[n] = x
        lo, mid, hi, vhi = bands(x)
        print(f"  {n:8} {np.sqrt((x**2).mean()):.4f}  {np.abs(x).max():.3f}"
              f"  {lo:7.1f}  {mid:6.1f}  {hi:6.1f}  {vhi:6.1f}")

    mix = load(os.path.join(base, "0_原曲.wav"))
    total = sum(stems.values())
    n = min(len(mix), len(total))
    err = np.abs(mix[:n] - total[:n]).mean()
    print(f"\n六轨相加 vs 原曲：平均误差 {err:.3e}  原曲平均幅值 {np.abs(mix[:n]).mean():.4f}")

    instr = stems["drums"] + stems["bass"] + stems["other"] + stems["guitar"] + stems["piano"]
    print(f"\n人声轨里的乐器串音：{proj_ratio(stems['vocals'], instr) * 100:.2f}%")

    # 人声出现在哪些时间段
    w = int(SR * 0.5)
    nf = len(stems["vocals"]) // w
    env = np.sqrt((stems["vocals"][: nf * w].reshape(nf, w) ** 2).mean(axis=1))
    env_db = 20 * np.log10(env + 1e-9)
    active = env_db > (np.percentile(env_db, 90) - 20)
    print(f"人声活跃占比：{active.mean()*100:.0f}%（按 0.5 秒一格，高于自身最大值 -20 dB 算活跃）")


if __name__ == "__main__":
    main()
