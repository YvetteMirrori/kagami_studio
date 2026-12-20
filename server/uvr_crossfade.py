"""对照实验：用重叠窗口 + 交叉淡化重跑 UVR，看能否消除分段边界的卡顿感。

背景：sherpa-onnx 的 UVR 实现按 num_chunks=15 秒硬切，每块只带 1 秒上下文，
块之间直接首尾拼接（没有交叉淡化）。模型在块边缘的输出本来就不如中间稳定，
硬拼就会出现周期性的跳变——听起来就是「卡顿」。

这里改成：每 13 秒取一段 15 秒的窗口（重叠 2 秒），各自跑模型，
再按 1 秒余弦交叉淡化拼接。
"""

from __future__ import annotations

import argparse
import os

import numpy as np
import soundfile as sf

import sherpa_onnx as so

WIN = 15.0      # 窗口长度（秒）——刚好是一个 chunk，避免模型内部再分段
HOP = 13.0      # 步长（秒）→ 重叠 2 秒
XFADE = 1.0     # 交叉淡化长度（秒）


def crossfade_join(parts: np.ndarray, starts: np.ndarray, total: int, sr: int) -> np.ndarray:
    """parts[i] 放在 starts[i] 处，重叠区用余弦窗交叉淡化。"""
    out = np.zeros((parts.shape[1], total), dtype=np.float64)
    weight = np.zeros(total, dtype=np.float64)
    n = parts.shape[2]
    for i in range(parts.shape[0]):
        s = int(starts[i])
        e = min(s + n, total)
        seg = parts[i][:, : e - s]
        # 余弦淡入淡出（两端各 XFADE 秒）
        fade = int(XFADE * sr)
        w = np.ones(seg.shape[1])
        if i > 0:
            k = min(fade, seg.shape[1])
            w[:k] = 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, k))
        if i < parts.shape[0] - 1:
            k = min(fade, seg.shape[1])
            w[-k:] = np.minimum(w[-k:], 0.5 + 0.5 * np.cos(np.linspace(0, np.pi, k)))
        out[:, s:e] += seg * w
        weight[s:e] += w
    weight[weight < 1e-6] = 1.0
    return out / weight


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--wav", required=True)
    ap.add_argument("--model", required=True)
    ap.add_argument("--out-dir", required=True)
    args = ap.parse_args()

    audio, sr = sf.read(args.wav, always_2d=True, dtype="float32")
    x = np.ascontiguousarray(audio.T)          # (2, N)
    total = x.shape[1]
    dur = total / sr
    print(f"输入 {dur:.2f} 秒")

    cfg = so.OfflineSourceSeparationConfig(
        model=so.OfflineSourceSeparationModelConfig(
            uvr=so.OfflineSourceSeparationUvrModelConfig(model=args.model),
            num_threads=4))
    sd = so.OfflineSourceSeparation(cfg)

    win = int(WIN * sr)
    hop = int(HOP * sr)
    starts = list(range(0, max(total - win, 0) + hop, hop))
    if not starts or starts[-1] + win < total:
        starts.append(max(0, total - win))
    starts = sorted(set(starts))
    print(f"窗口 {len(starts)} 个，步长 {HOP}s 重叠 {WIN-HOP}s")

    parts = []
    for i, s in enumerate(starts):
        seg = x[:, s : min(s + win, total)]
        if seg.shape[1] < win:                       # 末尾补零到窗口长度
            seg = np.pad(seg, ((0, 0), (0, win - seg.shape[1])))
        o = sd.process(44100, np.ascontiguousarray(seg))
        arr = np.stack([np.asarray(st.data)[:, : seg.shape[1]] for st in o.stems])
        parts.append(arr)
        print(f"  窗口 {i+1}/{len(starts)} @ {s/sr:.1f}s 完成")

    stacked = np.stack(parts)                        # (windows, stems, 2, n)
    os.makedirs(args.out_dir, exist_ok=True)
    for k, name in enumerate(["vocals", "instrumental"]):
        y = crossfade_join(stacked[:, k], np.array(starts), total, sr)
        # 清掉极边缘的伪影
        E = 4096
        y[:, :E] = 0
        y[:, -E:] = 0
        peak = float(np.abs(y).max())
        gain = 1.0 if peak <= 0.999 else 0.999 / peak
        sf.write(os.path.join(args.out_dir, f"{name}.wav"),
                 (y * gain).T.astype(np.float32), 44100, subtype="PCM_16")
        print(f"  已写 {name}.wav  RMS {np.sqrt((y**2).mean()):.4f} 峰值 {peak:.3f}")


if __name__ == "__main__":
    main()
