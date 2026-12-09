"""在更多歌上验证「三度抖动合并」：会不会误伤？触发频率多高？

只关心两件事：
  1. 有没有把本来正常的和弦和弦合并掉（误伤）
  2. 在多少首歌上真的起作用
"""

from __future__ import annotations

import os
import random

import numpy as np
import soundfile as sf

from app.btc.btc_model import BTC_model
from app.chords import (
    HOP,
    MIN_SEGMENT,
    MODEL_CONFIG,
    TIMESTEP,
    _label,
    _load_checkpoint,
    _settle_thirds,
    _weights_path,
)

ROOTS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
SR = 22050


def segments_of(preds, hop_s):
    raw = []
    for i, p in enumerate(preds):
        if raw and raw[-1][2] == p:
            raw[-1][1] = i + 1
        else:
            raw.append([i, i + 1, p])
    merged = []
    for seg in raw:
        short = (seg[1] - seg[0]) * hop_s < MIN_SEGMENT
        if merged and (short or merged[-1][2] == seg[2]):
            merged[-1][1] = seg[1]
        else:
            merged.append(seg)
    if len(merged) > 1 and (merged[0][1] - merged[0][0]) * hop_s < MIN_SEGMENT:
        merged[1][0] = 0
        merged.pop(0)
    return merged


def main() -> None:
    import librosa
    import torch as T

    files = [f for f in os.listdir(r"F:\MP3") if f.lower().endswith((".flac", ".mp3"))]
    random.seed(20261207)
    picks = random.sample(files, min(12, len(files)))

    ck = _load_checkpoint(_weights_path())
    model = BTC_model(config=MODEL_CONFIG)
    model.load_state_dict(ck["model"])
    model.eval()
    mean, std = float(ck["mean"]), float(ck["std"])
    hop_s = HOP / SR

    print(f"  {'歌曲':<44} {'原段':>5} {'新段':>5} {'变化':>6}  合并掉的片段")
    print("  " + "-" * 100)

    touched = 0
    for fname in picks:
        try:
            data, sr0 = sf.read(os.path.join(r"F:\MP3", fname), dtype="float32",
                                start=int(30 * 44100), frames=int(45 * 44100))
            import soxr

            mono = soxr.resample(data.mean(axis=1), in_rate=sr0, out_rate=SR).astype(np.float32)
            cqt = np.abs(librosa.cqt(mono, sr=SR, n_bins=144, bins_per_octave=24, hop_length=HOP))
            frames = cqt.shape[1]

            feat = (np.log(cqt + 1e-6).T - mean) / std
            feat = np.pad(feat, ((0, (-frames) % TIMESTEP), (0, 0)))
            x = T.tensor(feat, dtype=T.float32).unsqueeze(0)
            preds = []
            with T.no_grad():
                for i in range(x.shape[1] // TIMESTEP):
                    h, _ = model.self_attn_layers(x[:, i * TIMESTEP : (i + 1) * TIMESTEP, :])
                    p, _ = model.output_layer(h)
                    preds.extend(int(v) for v in p.reshape(-1).tolist())
            preds = preds[:frames]

            before = segments_of(preds, hop_s)
            after = _settle_thirds(before, hop_s)

            def nm(p):
                r, q = _label(p)
                return "N" if r is None else f"{ROOTS[r]}{q}"

            # 找出哪些原始段被吃掉了（用第一段的起始帧比对）
            after_starts = {a for a, _, _ in after}
            eaten = [nm(p) for a, b, p in before if a not in after_starts]

            delta = len(before) - len(after)
            if delta:
                touched += 1
            name = fname[:42]
            print(f"  {name:<44} {len(before):>5} {len(after):>5} {delta:>+6}  "
                  f"{' '.join(eaten[:8])}{' …' if len(eaten) > 8 else ''}")
        except Exception as e:
            print(f"  {fname[:42]:<44} 失败: {type(e).__name__}: {str(e)[:40]}")

    print(f"\n  {touched}/{len(picks)} 首受影响")


if __name__ == "__main__":
    main()
