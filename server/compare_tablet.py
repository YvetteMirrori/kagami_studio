"""对比项目原有模型和平板现行方案。

A  htdemucs      项目原来的默认模型（4 轨：drums/bass/other/vocals）
B  平板现行      htdemucs_6s 端侧实跑（6 轨）
C  htdemucs_ft  项目的高质量选项（4 轨）
"""

import os

import numpy as np
import soundfile as sf

BASE = r"F:\kagami-stems\平板方案对比"
SR = 44100


def load(rel):
    d, _ = sf.read(os.path.join(BASE, rel), always_2d=True, dtype="float32")
    return d.mean(axis=1)


def proj_ratio(target, source):
    n = min(len(target), len(source))
    t, s = target[:n], source[:n]
    coef = float((t * s).sum()) / (float((s ** 2).sum()) + 1e-12)
    return coef, float(((coef * s) ** 2).sum()) / (float((t ** 2).sum()) + 1e-12)


def bands(path):
    d, _ = sf.read(os.path.join(BASE, path), always_2d=True, dtype="float32")
    m = d.mean(axis=1)
    S = np.abs(np.fft.rfft(m))
    f = np.fft.rfftfreq(len(m), 1 / SR)
    tot = (S ** 2).sum() + 1e-12

    def e(lo, hi):
        sel = (f >= lo) & (f < hi)
        return 10 * np.log10((S[sel] ** 2).sum() / tot + 1e-12)

    return dict(rms=float(np.sqrt((d ** 2).mean())), low=e(20, 150), mid=e(150, 3000),
                hi=e(3000, 11000), vhi=e(11000, 16000))


# 公共的「乐器基底」：用 A（原模型）的三条乐器轨
instr_ref = sum(load(os.path.join("A_原模型_htdemucs", f"{n}.wav"))
                for n in ["drums", "bass", "other"])

print("=== 人声轨的乐器串音（越低越干净）===")
for label, rel in [
    ("A 原模型 htdemucs      ", r"A_原模型_htdemucs\vocals.wav"),
    ("B 平板现行 htdemucs_6s ", r"B2_平板实跑_htdemucs_6s\vocals.wav"),
    ("C 高质量 htdemucs_ft   ", r"C_高质量_htdemucs_ft\vocals.wav"),
]:
    v = load(rel)
    coef, ratio = proj_ratio(v, instr_ref)
    print(f"  {label} 串音 {ratio*100:5.2f}%")

print()
print("=== 平板实跑 vs PC 同模型（一致性检查）===")
for n in ["vocals", "drums", "bass"]:
    a = load(os.path.join("B_平板现行_htdemucs_6s", f"{n}.wav"))   # PC 跑 htdemucs_6s
    b = load(os.path.join("B2_平板实跑_htdemucs_6s", f"{n}.wav"))  # 平板跑的
    m = min(len(a), len(b))
    err = np.abs(a[:m] - b[:m]).mean()
    scale = np.abs(a[:m]).mean() + 1e-12
    print(f"  {n:8} 平均误差 {err:.3e}  相对 {err/scale:.3e}")

print()
print("=== 人声轨频谱 ===")
print("  模型                     RMS    <150Hz  150-3k  3-11k  11-16k")
for label, rel in [
    ("A 原模型 htdemucs   ", r"A_原模型_htdemucs\vocals.wav"),
    ("B 平板现行 htdemucs_6s", r"B2_平板实跑_htdemucs_6s\vocals.wav"),
    ("C 高质量 htdemucs_ft ", r"C_高质量_htdemucs_ft\vocals.wav"),
]:
    b = bands(rel)
    print(f"  {label}  {b['rms']:.3f}  {b['low']:6.1f}  {b['mid']:6.1f}  {b['hi']:5.1f}  {b['vhi']:5.1f}")

print()
print("=== 伴奏轨（非人声部分）频谱 ===")
print("  模型                     RMS    <150Hz  150-3k  3-11k  11-16k")
for label, folder, stems in [
    ("A 原模型 htdemucs   ", "A_原模型_htdemucs", ["drums", "bass", "other"]),
    ("B 平板现行 htdemucs_6s", "B2_平板实跑_htdemucs_6s", ["drums", "bass", "other", "guitar", "piano"]),
    ("C 高质量 htdemucs_ft ", "C_高质量_htdemucs_ft", ["drums", "bass", "other"]),
]:
    mix = sum(load(os.path.join(folder, f"{n}.wav")) for n in stems)
    tmp = os.path.join(BASE, "_t.wav")
    sf.write(tmp, mix, SR)
    b = bands("_t.wav")
    os.remove(tmp)
    print(f"  {label}  {b['rms']:.3f}  {b['low']:6.1f}  {b['mid']:6.1f}  {b['hi']:5.1f}  {b['vhi']:5.1f}")
