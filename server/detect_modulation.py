"""算调制频谱：把包络再做一次 FFT，找「若隐若现」的调制频率。

人耳听到「像穿过风扇」= 幅度被某个低频周期性地调制。
方法：短时能量包络 → 去趋势 → FFT → 看 1–60 Hz 区间有没有突出的峰。
"""

import os

import numpy as np
import soundfile as sf

BASE = r"F:\kagami-stems\模型对比"
SR = 44100

CASES = [
    ("A htdemucs", r"A_htdemucs_6s\vocals.wav"),
    ("B spleeter", r"B_spleeter\vocals.wav"),
    ("C uvr28", r"C_uvr_28mb\vocals.wav"),
    ("C2 uvr28 xfade", r"C2_uvr28_交叉淡化\vocals.wav"),
    ("D uvr_hq3", r"D_uvr_hq3\vocals.wav"),
]

ENV_WIN = 0.005          # 5 ms 包络步长 → 能看清到 100 Hz 的调制
RATE = 1.0 / ENV_WIN


def modulation_spectrum(rel: str):
    d, _ = sf.read(os.path.join(BASE, rel), always_2d=True, dtype="float32")
    m = d.mean(axis=1)
    w = int(SR * ENV_WIN)
    n = len(m) // w
    env = np.sqrt((m[: n * w].reshape(n, w) ** 2).mean(axis=1) + 1e-12)
    e = 20 * np.log10(env)
    # 去趋势（减去 0.5 秒滑动平均），只留快速起伏
    k = int(RATE * 0.5)
    trend = np.convolve(e, np.ones(k) / k, mode="same")
    x = e - trend
    x = x[k:-k]
    # 加窗后 FFT
    spec = np.abs(np.fft.rfft(x * np.hanning(len(x))))
    freqs = np.fft.rfftfreq(len(x), 1 / RATE)
    lo, hi = 1.0, 60.0
    sel = (freqs >= lo) & (freqs <= hi)
    s, f = spec[sel], freqs[sel]
    s = s / (s.mean() + 1e-12)          # 归一化，方便跨模型比较
    peak_i = int(np.argmax(s))
    return f[peak_i], s[peak_i], f, s


print("调制频谱（包络的起伏，1–60 Hz）；峰值越突出说明「抖动」越明显\n")
for label, rel in CASES:
    pf, pv, f, s = modulation_spectrum(rel)
    # 看排前十的峰
    order = np.argsort(s)[::-1][:5]
    tops = ", ".join(f"{f[i]:.1f}Hz({s[i]:.1f})" for i in sorted(order))
    print(f"{label:16} 最强调制 {pf:5.1f} Hz  突出度 {pv:5.1f}   前五峰: {tops}")

print()
print("说明：突出度是该频率处功率 / 全频段平均。汽车风扇/风扇类噪声通常落在")
print("      10–30 Hz；若 C 在这个区间有明显高于 A 的峰，就是你说的那个感觉。")
