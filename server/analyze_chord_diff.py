"""分析三首歌上和弦差异到底在哪 —— 是根音不同，还是只是和弦性质写得不一样。"""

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
SR = 22050


def load_models():
    import torch as T

    ck = _load_checkpoint(_weights_path())
    old = BTC_model(config=MODEL_CONFIG)
    old.load_state_dict(ck["model"])
    old.eval()
    old_norm = (float(ck["mean"]), float(ck["std"]))

    ck = T.load("_chordmini/btc_model_best.pth", map_location="cpu", weights_only=False)
    new = BTC_model(config=MODEL_CONFIG)
    new.load_state_dict(ck["model_state_dict"])
    new.eval()
    n2 = ck["normalization"]
    new_norm = (float(n2["mean"]), float(n2["std"]))
    return (old, old_norm), (new, new_norm)


def read_mono(key: str, fname: str, seconds: float = 60.0):
    data, sr = sf.read(os.path.join(r"F:\MP3", fname), dtype="float32",
                       start=int(20 * 96000), frames=int(seconds * 96000))
    mono = data.mean(axis=1)
    import soxr

    return soxr.resample(mono, in_rate=sr, out_rate=SR).astype(np.float32)


def predict(model, norm, cqt, frames):
    import torch as T

    feat = (np.log(cqt + 1e-6).T - norm[0]) / norm[1]
    feat = np.pad(feat, ((0, (-frames) % TIMESTEP), (0, 0)))
    x = T.tensor(feat, dtype=T.float32).unsqueeze(0)
    o = []
    with T.no_grad():
        for i in range(x.shape[1] // TIMESTEP):
            h, _ = model.self_attn_layers(x[:, i * TIMESTEP : (i + 1) * TIMESTEP, :])
            p, _ = model.output_layer(h)
            o.extend(int(v) for v in p.reshape(-1).tolist())
    return np.array(o[:frames])


def main() -> None:
    import librosa

    (old, o_norm), (new, n_norm) = load_models()

    for key, fname in SONGS:
        mono = read_mono(key, fname)
        cqt = np.abs(librosa.cqt(mono, sr=SR, n_bins=144, bins_per_octave=24, hop_length=HOP))
        frames = cqt.shape[1]
        a = predict(old, o_norm, cqt, frames)
        b = predict(new, n_norm, cqt, frames)

        def name(i):
            r, q = _label(int(i))
            return "N" if r is None else f"{ROOTS[r]}{q}"

        def root(i):
            r, _ = _label(int(i))
            return "N" if r is None else ROOTS[r]

        an, bn = [name(i) for i in a], [name(i) for i in b]
        ar, br = [root(i) for i in a], [root(i) for i in b]

        same = sum(1 for x, y in zip(an, bn) if x == y)
        same_root = sum(1 for x, y in zip(ar, br) if x == y)
        # 同一根音、不同性质
        same_root_diff_q = sum(1 for i in range(frames) if ar[i] == br[i] and an[i] != bn[i])
        diff_root = frames - same_root

        print(f"\n  === {key} ===")
        print(f"    逐帧完全一致  {same}/{frames}  ({100*same/frames:.1f}%)")
        print(f"    根音一致      {same_root}/{frames}  ({100*same_root/frames:.1f}%)")
        print(f"    根音同性质不同 {same_root_diff_q} 帧  ({100*same_root_diff_q/frames:.1f}%)")
        print(f"    根音不同       {diff_root} 帧  ({100*diff_root/frames:.1f}%)")

        # 最常见的「同根音不同性质」组合
        pairs = Counter((an[i], bn[i]) for i in range(frames)
                        if ar[i] == br[i] and an[i] != bn[i])
        if pairs:
            print(f"    最常见的写法差异: {pairs.most_common(5)}")

        print(f"    原版分布: {Counter(n for n in an if n!='N').most_common(4)}")
        print(f"    新版分布: {Counter(n for n in bn if n!='N').most_common(4)}")

        # 段数
        def segs(names):
            n, prev = 0, None
            for x in names:
                if x != prev:
                    n += 1
                    prev = x
            return n

        print(f"    段数: 原版 {segs(an)}  新版 {segs(bn)}")


if __name__ == "__main__":
    main()
