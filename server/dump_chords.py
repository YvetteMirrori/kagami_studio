"""把三首歌识别出的和弦序列打印出来，检查：
   1. 到底识别成了什么和弦
   2. 有没有「每帧都在跳」的抖动（这是听起来奇怪的头号嫌疑）
   3. 和弦音程表映射对不对
"""

from __future__ import annotations

import os
from collections import Counter

import numpy as np
import soundfile as sf

from app.btc.btc_model import BTC_model
from app.chords import BTC_QUALITIES, HOP, MODEL_CONFIG, TIMESTEP, _label, _load_checkpoint, _weights_path

SONGS = [
    ("kyino_gruppa_krovi", "Группа крови - Кино.flac"),
    ("melnitsa_doroga_sna", "Дорога сна - Мельница.flac"),
    ("molchat_sudno", "Судно (Борис Рижий) - Molchat Doma.flac"),
]
ROOTS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
SR = 22050


def read_mono(fname: str, seconds: float = 60.0):
    data, sr = sf.read(os.path.join(r"F:\MP3", fname), dtype="float32",
                       start=int(20 * 96000), frames=int(seconds * 96000))
    import soxr

    return soxr.resample(data.mean(axis=1), in_rate=sr, out_rate=SR).astype(np.float32)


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


def main() -> None:
    import librosa

    print("=== 先看音程表映射对不对（模型类别序号 % 14 → 和弦性质）===")
    for i, (suffix, ivs) in enumerate(BTC_QUALITIES):
        names = "+".join(NOTE_NAMES[iv % 12] for iv in ivs)
        print(f"  {i:>2}  {suffix:<7} 音程 {str(ivs):<20} → {names}")
    print()

    for key, fname in SONGS:
        mono = read_mono(fname)
        cqt = np.abs(librosa.cqt(mono, sr=SR, n_bins=144, bins_per_octave=24, hop_length=HOP))
        frames = cqt.shape[1]
        preds = predict(cqt, frames)
        hop_s = HOP / SR

        def nm(i):
            r, q = _label(int(i))
            return "N" if r is None else f"{ROOTS[r]}{q}"

        names = [nm(i) for i in preds]

        # 合并成段落
        segs = []
        start = 0
        for i in range(1, len(names) + 1):
            if i == len(names) or names[i] != names[start]:
                segs.append((start, i, names[start]))
                start = i

        print(f"=== {key} ===")
        print(f"  {frames} 帧，每帧 {hop_s*1000:.0f} ms，共 {len(segs)} 段")
        short = sum(1 for a, b, _ in segs if (b - a) * hop_s < 0.3)
        print(f"  短于 0.3 秒的段: {short} 个 ({100*short/len(segs):.0f}%)   ← 这些就是抖动")
        durs = [(b - a) * hop_s for a, b, _ in segs]
        print(f"  段长: 中位 {np.median(durs):.2f}s  最短 {min(durs):.2f}s  最长 {max(durs):.2f}s")
        print("  前 25 段:")
        for a, b, n in segs[:25]:
            bar = "#" * max(1, int((b - a) * hop_s * 10))
            print(f"    {a*hop_s:6.2f}s → {b*hop_s:6.2f}s  ({(b-a)*hop_s:5.2f}s) {n:<8} {bar}")
        print(f"  和弦分布: {Counter(n for n in names if n != 'N').most_common(8)}")
        print()


if __name__ == "__main__":
    main()
