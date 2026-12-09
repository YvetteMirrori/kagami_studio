"""检测分离结果里的突变点（分段边界不连续会表现为采样间差值的尖峰）。"""

import os

import numpy as np
import soundfile as sf

BASE = r"F:\kagami-stems\模型对比"

CASES = [
    ("A htdemucs vocals", r"A_htdemucs_6s\vocals.wav"),
    ("A htdemucs other", r"A_htdemucs_6s\other.wav"),
    ("B spleeter vocals", r"B_spleeter\vocals.wav"),
    ("C uvr28 vocals", r"C_uvr_28mb\vocals.wav"),
    ("C uvr28 instrumental", r"C_uvr_28mb\instrumental.wav"),
    ("D uvr_hq3 vocals", r"D_uvr_hq3\vocals.wav"),
]


def click_report(rel: str) -> None:
    d, sr = sf.read(os.path.join(BASE, rel), always_2d=True, dtype="float32")
    mono = d.mean(axis=1)
    diff = np.abs(np.diff(mono))
    # 相邻采样差值的中位数和分位数：正常音乐应该很平滑
    med = np.median(diff)
    p999 = np.percentile(diff, 99.9)
    mx = diff.max()
    # 找出明显异常的突变点（超过中位数 200 倍，且绝对值也不小）
    thr = max(med * 200, 0.02)
    spikes = np.where(diff > thr)[0]
    # 把相邻的合并成事件
    events = []
    for i in spikes:
        if events and i - events[-1][-1] <= 64:
            events[-1].append(i)
        else:
            events.append([i])
    times = [e[0] / sr for e in events]
    print(f"{rel:36} 中位差 {med:.6f}  P99.9 {p999:.6f}  最大 {mx:.4f}  突变事件 {len(events)} 个")
    if events and len(events) <= 12:
        print("     出现位置(秒): " + ", ".join(f"{t:.2f}" for t in times))
    elif events:
        print(f"     前几个位置(秒): " + ", ".join(f"{t:.2f}" for t in times[:10]))
        gaps = np.diff(times)
        if len(gaps) > 1:
            print(f"     事件间隔: 中位 {np.median(gaps):.3f}s  最小 {gaps.min():.3f}s  最大 {gaps.max():.3f}s")


for _, rel in CASES:
    click_report(rel)
