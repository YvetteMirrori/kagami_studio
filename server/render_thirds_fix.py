"""渲染「三度抖动修复」前后的和弦音频。

左声道 = 修复前（只有 0.3 秒短段合并）
右声道 = 修复后（再加上同根音三度抖动合并）

用原版 BTC 模型，这样变量只有一个：修复本身。
"""

from __future__ import annotations

import os

import numpy as np
import soundfile as sf

from app.btc.btc_model import BTC_model
from app.chords import (
    BTC_QUALITIES,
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
    ("kyino_gruppa_krovi", "Группа крови - Кино.flac", "Кино — Группа крови"),
    ("melnitsa_doroga_sna", "Дорога сна - Мельница.flac", "Мельница — Дорога сна"),
    ("molchat_sudno", "Судно (Борис Рижий) - Molchat Doma.flac", "Molchat Doma — Судно"),
]


def synth_note(freq, sr, amp, n):
    t = np.arange(n) / sr
    sig = np.zeros(n, dtype=np.float64)
    for h in range(1, 6):
        f = freq * h
        if f > sr * 0.45:
            break
        sig += (1.0 / h) * np.sin(2 * np.pi * f * t)
    return (sig * amp).astype(np.float32)


def synth_segments(segs, hop_s, total_frames, sr=SR):
    n = int(total_frames * hop_s * sr)
    out = np.zeros(n, dtype=np.float32)
    for a, b, p in segs:
        cls = int(p)
        s0, s1 = int(a * hop_s * sr), min(n, int(b * hop_s * sr))
        if s1 <= s0 or cls >= 168:
            continue
        root = cls // 14
        ivs = BTC_QUALITIES[cls % 14][1]
        seg = np.zeros(s1 - s0, dtype=np.float32)
        seg += synth_note(65.406 * 2 ** (root / 12), sr, 0.30, s1 - s0)
        base3 = 130.813 * 2 ** (root / 12)
        for iv in ivs:
            seg += synth_note(base3 * 2 ** (iv / 12), sr, 0.16, s1 - s0)
        k = min(int(0.03 * sr), (s1 - s0) // 3)
        r = min(int(0.08 * sr), (s1 - s0) // 3)
        if k > 0:
            seg[:k] *= np.linspace(0, 1, k)
        if r > 0:
            seg[-r:] *= np.linspace(1, 0, r)
        out[s0:s1] = seg
    return out


def main() -> None:
    import librosa
    import torch as T

    ck = _load_checkpoint(_weights_path())
    model = BTC_model(config=MODEL_CONFIG)
    model.load_state_dict(ck["model"])
    model.eval()
    mean, std = float(ck["mean"]), float(ck["std"])

    for key, fname, desc in SONGS:
        data, sr0 = sf.read(os.path.join(r"F:\MP3", fname), dtype="float32",
                            start=int(20 * 96000), frames=int(60 * 96000))
        import soxr

        mono = soxr.resample(data.mean(axis=1), in_rate=sr0, out_rate=SR).astype(np.float32)
        cqt = np.abs(librosa.cqt(mono, sr=SR, n_bins=144, bins_per_octave=24, hop_length=HOP))
        frames = cqt.shape[1]
        hop_s = HOP / SR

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

        fixed = _settle_thirds(merged, hop_s)

        def nm(p):
            r, q = _label(p)
            return "N" if r is None else f"{ROOTS[r]}{q}"

        print(f"\n  {desc}")
        print(f"    修复前 {len(merged)} 段: {' '.join(nm(p) for _,_,p in merged[:10])}")
        print(f"    修复后 {len(fixed)} 段: {' '.join(nm(p) for _,_,p in fixed[:10])}")

        a = synth_segments(merged, hop_s, frames)
        b = synth_segments(fixed, hop_s, frames)
        g = 0.85 / max(float(np.abs(a).max()) or 1, float(np.abs(b).max()) or 1)
        path = f"listen_songs/{key}/5_thirds_fix_LR.wav"
        sf.write(path, np.stack([a * g, b * g], axis=1), SR, subtype="PCM_16")
        print(f"    → {path}")


if __name__ == "__main__":
    main()
