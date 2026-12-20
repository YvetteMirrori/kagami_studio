"""看加入「同根音三度抖动合并」之后，三首歌的和弦序列变成什么样。"""

from __future__ import annotations

import os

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
SONGS = [
    ("kyino_gruppa_krovi", "Группа крови - Кино.flac"),
    ("melnitsa_doroga_sna", "Дорога сна - Мельница.flac"),
    ("molchat_sudno", "Судно (Борис Рижий) - Molchat Doma.flac"),
]


def predict(cqt, frames):
    import torch as T

    ck = _load_checkpoint(_weights_path())
    m = BTC_model(config=MODEL_CONFIG)
    m.load_state_dict(ck["model"])
    m.eval()
    mean, std = float(ck["mean"]), float(ck["std"])
    feat = (np.log(cqt + 1e-6).T - mean) / std
    feat = np.pad(feat, ((0, (-frames) % TIMESTEP), (0, 0)))
    x = T.tensor(feat, dtype=T.float32).unsqueeze(0)
    o = []
    with T.no_grad():
        for i in range(x.shape[1] // TIMESTEP):
            h, _ = m.self_attn_layers(x[:, i * TIMESTEP : (i + 1) * TIMESTEP, :])
            p, _ = m.output_layer(h)
            o.extend(int(v) for v in p.reshape(-1).tolist())
    return np.array(o[:frames])


def to_segments(preds, hop_s):
    segs: list[list[int]] = []
    for i, p in enumerate(preds):
        if segs and segs[-1][2] == p:
            segs[-1][1] = i + 1
        else:
            segs.append([i, i + 1, int(p)])
    merged: list[list[int]] = []
    for seg in segs:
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

    for key, fname in SONGS:
        data, sr0 = sf.read(os.path.join(r"F:\MP3", fname), dtype="float32",
                            start=int(20 * 96000), frames=int(60 * 96000))
        import soxr

        mono = soxr.resample(data.mean(axis=1), in_rate=sr0, out_rate=SR).astype(np.float32)
        cqt = np.abs(librosa.cqt(mono, sr=SR, n_bins=144, bins_per_octave=24, hop_length=HOP))
        frames = cqt.shape[1]
        hop_s = HOP / SR
        preds = predict(cqt, frames)
        before = to_segments(preds, hop_s)
        after = _settle_thirds(before, hop_s)

        def nm(p):
            r, q = _label(p)
            return "N" if r is None else f"{ROOTS[r]}{q}"

        print(f"\n=== {key} ===")
        print(f"  合并前 {len(before)} 段 → 合并后 {len(after)} 段")
        changed = [i for i, (a, b) in enumerate(zip(before, after)) if a != b] if len(before) == len(after) else []
        print(f"  前: {' '.join(nm(p) for _,_,p in before[:14])}")
        print(f"  后: {' '.join(nm(p) for _,_,p in after[:14])}")

        # 具体被合并的片段
        if len(after) < len(before):
            print(f"  ✅ 合并掉了 {len(before)-len(after)} 段碎片")
        else:
            print(f"  只有 {len(before)} 段，或没有三度抖动，未改动")


if __name__ == "__main__":
    main()
