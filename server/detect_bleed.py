"""量化串音：人声轨里混进了多少乐器，伴奏轨里残留多少原唱。

用 htdemucs 的分轨当"参考分离"：把待测的人声轨投影到 A 的各乐器轨上，
投影系数大就说明该乐器漏进了人声。
"""

import os

import numpy as np
import soundfile as sf

BASE = r"F:\kagami-stems\模型对比"
SR = 44100


def load(rel):
    d, _ = sf.read(os.path.join(BASE, rel), always_2d=True, dtype="float32")
    return d.mean(axis=1)


def proj_ratio(target, source):
    """target 里有多少能量能由 source 线性解释（最小二乘投影）"""
    n = min(len(target), len(source))
    t, s = target[:n], source[:n]
    denom = float((s ** 2).sum()) + 1e-12
    coef = float((t * s).sum()) / denom
    explained = float(((coef * s) ** 2).sum())
    total = float((t ** 2).sum()) + 1e-12
    return coef, explained / total


# A 的各乐器轨作为"乐器基底"
instr = {}
for n in ["drums", "bass", "guitar", "piano", "other"]:
    instr[n] = load(os.path.join("A_htdemucs_6s", f"{n}.wav"))
instr_mix = sum(instr.values())
a_vocals = load(r"A_htdemucs_6s\vocals.wav")

print("人声轨里有多少能量能被「A 的乐器总和」解释（越大串音越多）\n")
for label, rel in [
    ("A htdemucs", r"A_htdemucs_6s\vocals.wav"),
    ("B spleeter", r"B_spleeter\vocals.wav"),
    ("C uvr28", r"C_uvr_28mb\vocals.wav"),
    ("C2 uvr28 xfade", r"C2_uvr28_交叉淡化\vocals.wav"),
    ("D uvr_hq3", r"D_uvr_hq3\vocals.wav"),
    ("C3 uvr28 迭代2遍", r"C3_uvr28_迭代2遍\vocals.wav"),
]:
    v = load(rel)
    coef, ratio = proj_ratio(v, instr_mix)
    print(f"{label:16} 乐器可解释比例 {ratio*100:5.2f}%   (系数 {coef:+.3f})")

print("\n伴奏轨里残留多少原唱（用 A 的人声轨做基底）\n")
for label, rel in [
    ("A 五轨相加", None),
    ("B spleeter", r"B_spleeter\accompaniment.wav"),
    ("C uvr28", r"C_uvr_28mb\instrumental.wav"),
    ("D uvr_hq3", r"D_uvr_hq3\instrumental.wav"),
]:
    a = instr_mix if rel is None else load(rel)
    coef, ratio = proj_ratio(a, a_vocals)
    print(f"{label:16} 原唱可解释比例 {ratio*100:5.2f}%   (系数 {coef:+.3f})")

