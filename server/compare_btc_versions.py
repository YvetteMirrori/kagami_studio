"""2019 原版 BTC vs ChordMini 训练出的 BTC 学生 —— 同一架构、只换权重。

两者结构完全一致（221 个张量，0 差异），区别只有：
    · 权重本身：原版用 YouTube 标注数据训练；新版用 1000+ 小时伪标签蒸馏
    · 归一化参数：原版 mean=-2.2280 std=1.7191；新版 mean=-2.3698 std=1.9627

所以这个对比最能说明问题 —— 变量只有一个。

用法：
    .venv\\Scripts\\python.exe compare_btc_versions.py
    .venv\\Scripts\\python.exe compare_btc_versions.py --seconds 120
"""

from __future__ import annotations

import argparse
from collections import Counter

import numpy as np
import soundfile as sf
import torch

from app.btc.btc_model import BTC_model
from app.chords import HOP, MODEL_CONFIG, SR, TIMESTEP, _label, _load_checkpoint, _weights_path

NEW_CKPT = "_chordmini/btc_model_best.pth"


def load_old():
    ck = _load_checkpoint(_weights_path())
    m = BTC_model(config=MODEL_CONFIG)
    m.load_state_dict(ck["model"])
    m.eval()
    return m, float(ck["mean"]), float(ck["std"])


def load_new():
    ck = torch.load(NEW_CKPT, map_location="cpu", weights_only=False)
    m = BTC_model(config=MODEL_CONFIG)
    m.load_state_dict(ck["model_state_dict"])
    m.eval()
    norm = ck["normalization"]
    return m, float(norm["mean"]), float(norm["std"])


def predict(model, mean: float, std: float, cqt: np.ndarray, frames: int) -> np.ndarray:
    feature = (np.log(cqt + 1e-6).T - mean) / std
    feature = np.pad(feature, ((0, (-frames) % TIMESTEP), (0, 0)))
    x = torch.tensor(feature, dtype=torch.float32).unsqueeze(0)
    out: list[int] = []
    with torch.no_grad():
        for t in range(x.shape[1] // TIMESTEP):
            h, _ = model.self_attn_layers(x[:, t * TIMESTEP : (t + 1) * TIMESTEP, :])
            p, _ = model.output_layer(h)
            out.extend(int(v) for v in p.reshape(-1).tolist())
    return np.array(out[:frames])


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seconds", type=float, default=120.0)
    ap.add_argument("--wav", default="_ref/song/full_song.wav")
    args = ap.parse_args()

    import librosa

    signal, sr = sf.read(args.wav, always_2d=True, dtype="float32")
    signal = signal.mean(axis=1)[: int(sr * args.seconds)]
    if sr != SR:
        signal = librosa.resample(signal, orig_sr=sr, target_sr=SR)
        sr = SR
    print(f"  素材 {args.wav}  {len(signal)/sr:.0f} 秒 @ {sr} Hz")

    cqt = np.abs(librosa.cqt(signal, sr=sr, n_bins=144, bins_per_octave=24, hop_length=HOP))
    frames = cqt.shape[1]
    print(f"  CQT {cqt.shape}，{frames} 帧\n")

    old_m, old_mean, old_std = load_old()
    new_m, new_mean, new_std = load_new()
    print(f"  归一化: 原版 mean={old_mean:.4f} std={old_std:.4f}")
    print(f"           新版 mean={new_mean:.4f} std={new_std:.4f}\n")

    old_p = predict(old_m, old_mean, old_std, cqt, frames)
    new_p = predict(new_m, new_mean, new_std, cqt, frames)

    def name(i: int) -> str:
        root, q = _label(int(i))
        if root is None:
            return "N"
        roots = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
        return f"{roots[root]}{q}"

    old_n = [name(i) for i in old_p]
    new_n = [name(i) for i in new_p]

    same = sum(1 for a, b in zip(old_n, new_n) if a == b)
    print(f"  逐帧一致: {same}/{frames}  ({100*same/frames:.1f}%)")

    both = [(a, b) for a, b in zip(old_n, new_n) if a != "N" and b != "N"]
    if both:
        s2 = sum(1 for a, b in both if a == b)
        rs = sum(1 for a, b in both if a.rstrip("m")[:2] == b.rstrip("m")[:2])
        print(f"  两边都非 N 的 {len(both)} 帧: 完全一致 {s2} ({100*s2/len(both):.1f}%)  "
              f"根音一致 {rs} ({100*rs/len(both):.1f}%)")

    # 段落数量：换和弦越少越平滑（抖动少）；但太少也可能漏识别
    def segments(names: list[str]) -> int:
        n = 0
        prev = None
        for x in names:
            if x != prev:
                n += 1
                prev = x
        return n

    print(f"\n  和弦段数（越少越平滑）: 原版 {segments(old_n)}   新版 {segments(new_n)}")
    print(f"  识别为 N 的帧: 原版 {old_n.count('N')}   新版 {new_n.count('N')}")
    print(f"\n  原版分布（前 6）: {Counter(n for n in old_n if n != 'N').most_common(6)}")
    print(f"  新版分布（前 6）: {Counter(n for n in new_n if n != 'N').most_common(6)}")

    # 调性：统计根音出现时长，判断主音
    def key_of(names: list[str]) -> str:
        c = Counter(n.rstrip("m").rstrip("su")[:2] for n in names if n != "N")
        return c.most_common(1)[0][0] if c else "?"

    print(f"\n  推断调性: 原版 {key_of(old_n)}   新版 {key_of(new_n)}")


if __name__ == "__main__":
    main()
