"""对比四个模型分离结果的客观指标，供试听时参考。"""

import os

import numpy as np
import soundfile as sf

BASE = r"F:\kagami-stems\模型对比"


def bands(rel: str) -> dict:
    d, sr = sf.read(os.path.join(BASE, rel), always_2d=True, dtype="float32")
    mono = d.mean(axis=1)
    S = np.abs(np.fft.rfft(mono))
    f = np.fft.rfftfreq(len(mono), 1 / sr)
    tot = (S ** 2).sum() + 1e-12

    def e(lo, hi):
        m = (f >= lo) & (f < hi)
        return 10 * np.log10((S[m] ** 2).sum() / tot + 1e-12)

    return {
        "rms": float(np.sqrt((d ** 2).mean())),
        "peak": float(np.abs(d).max()),
        "low": e(20, 150),
        "mid": e(150, 3000),
        "hi": e(3000, 11000),
        "vhi": e(11000, 16000),
        "top": e(16000, 22050),
    }


def accomp_from_stems():
    parts = []
    for n in ["drums", "bass", "guitar", "piano", "other"]:
        d, _ = sf.read(os.path.join(BASE, "A_htdemucs_6s", n + ".wav"), always_2d=True, dtype="float32")
        parts.append(d)
    mix = sum(parts)
    tmp = os.path.join(BASE, "_tmp.wav")
    sf.write(tmp, mix, 44100)
    b = bands("_tmp.wav")
    os.remove(tmp)
    return b


ROWS = [
    ("yuanqu  original", "0_原曲.wav"),
    ("A vocals htdemucs", r"A_htdemucs_6s\vocals.wav"),
    ("B vocals spleeter", r"B_spleeter\vocals.wav"),
    ("C vocals uvr28", r"C_uvr_28mb\vocals.wav"),
    ("D vocals uvr hq3", r"D_uvr_hq3\vocals.wav"),
    ("A accomp 5 stems", None),
    ("B accomp spleeter", r"B_spleeter\accompaniment.wav"),
    ("C accomp uvr28", r"C_uvr_28mb\instrumental.wav"),
    ("D accomp uvr hq3", r"D_uvr_hq3\instrumental.wav"),
]

print("name".ljust(22) + "RMS   peak   <150Hz  150-3k  3-11k  11-16k  16k+")
for label, rel in ROWS:
    b = accomp_from_stems() if rel is None else bands(rel)
    print(
        f"{label:22} {b['rms']:.3f}  {b['peak']:.3f}  "
        f"{b['low']:6.1f}  {b['mid']:6.1f}  {b['hi']:5.1f}  {b['vhi']:5.1f}  {b['top']:5.1f}"
    )
