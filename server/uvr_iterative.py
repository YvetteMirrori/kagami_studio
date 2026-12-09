"""迭代分离：把第一次分出的伴奏再喂一遍模型，把残留人声捞回来。

UVR 28MB 的人声轨里乐器串音是 htdemucs 的 2.7 倍（4.42% vs 1.64%），
听感上就是人声被周期性盖住。这里用两次推理改善：
  第 1 遍: mix  -> (V1, I1)
  第 2 遍: I1   -> (V2, I2)     V2 是还留在伴奏里的人声
  最终:    vocals = V1 + V2, instrumental = I2
"""

from __future__ import annotations

import argparse
import os

import numpy as np
import soundfile as sf

import sherpa_onnx as so

SR = 44100


def make_sd(model: str):
    cfg = so.OfflineSourceSeparationConfig(
        model=so.OfflineSourceSeparationModelConfig(
            uvr=so.OfflineSourceSeparationUvrModelConfig(model=model),
            num_threads=4))
    return so.OfflineSourceSeparation(cfg)


def separate(sd, x: np.ndarray):
    o = sd.process(SR, np.ascontiguousarray(x))
    return np.array(np.asarray(o.stems[0].data), copy=True), np.array(np.asarray(o.stems[1].data), copy=True)


def clean_edges(a: np.ndarray, n: int = 4096) -> np.ndarray:
    a = a.copy()
    a[:, :n] = 0
    a[:, -n:] = 0
    return a


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--wav", required=True)
    ap.add_argument("--model", required=True)
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--passes", type=int, default=2)
    ap.add_argument("--swap", action="store_true", help="模型输出是 [伴奏, 人声] 时加上")
    args = ap.parse_args()

    audio, sr = sf.read(args.wav, always_2d=True, dtype="float32")
    x = np.ascontiguousarray(audio.T)
    sd = make_sd(args.model)

    v, i = separate(sd, x)
    if args.swap:
        v, i = i, v
    v, i = clean_edges(v), clean_edges(i)
    print(f"第 1 遍完成")

    for p in range(2, args.passes + 1):
        v2, i2 = separate(sd, i)
        if args.swap:
            v2, i2 = i2, v2
        v2, i2 = clean_edges(v2), clean_edges(i2)
        v = v + v2
        i = i2
        print(f"第 {p} 遍完成（追加残留人声）")

    os.makedirs(args.out_dir, exist_ok=True)
    for name, arr in [("vocals", v), ("instrumental", i)]:
        peak = float(np.abs(arr).max())
        gain = 1.0 if peak <= 0.999 else 0.999 / peak
        sf.write(os.path.join(args.out_dir, f"{name}.wav"),
                 (arr * gain).T.astype(np.float32), SR, subtype="PCM_16")
        print(f"  已写 {name}.wav  RMS {np.sqrt((arr**2).mean()):.4f}")


if __name__ == "__main__":
    main()
