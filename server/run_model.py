"""用指定 demucs 模型分离一段音频，输出各轨 WAV。

用法：
    .venv\\Scripts\\python.exe run_model.py --model htdemucs --wav in.wav --out DIR
"""

from __future__ import annotations

import argparse
import os
import time

import numpy as np
import soundfile as sf
import torch

from demucs.apply import apply_model
from demucs.pretrained import get_model


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--wav", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--label", default=None)
    args = ap.parse_args()

    audio, sr = sf.read(args.wav, always_2d=True, dtype="float32")
    assert sr == 44100, f"需要 44.1kHz，实际 {sr}"
    wav = torch.from_numpy(np.ascontiguousarray(audio.T)[None].copy())
    dur = wav.shape[-1] / sr

    bag = get_model(args.model)
    bag.eval()
    t0 = time.time()
    with torch.no_grad():
        stems = apply_model(bag, wav, shifts=0, overlap=0.25, transition_power=1.0, progress=False)
    dt = time.time() - t0

    folder = os.path.join(args.out, args.label or args.model)
    os.makedirs(folder, exist_ok=True)
    sources = bag.models[0].sources
    print(f"{args.model}: {dur:.1f} 秒音频，用时 {dt:.1f} 秒（RTF {dt/dur:.2f}），轨数 {len(sources)}")
    for i, name in enumerate(sources):
        arr = stems[0, i].numpy().T.astype(np.float32)
        peak = float(np.abs(arr).max())
        gain = 1.0 if peak <= 0.999 else 0.999 / peak
        sf.write(os.path.join(folder, f"{name}.wav"), arr * gain, sr, subtype="PCM_16")
        print(f"  {name:8} RMS {np.sqrt((arr**2).mean()):.4f}  峰值 {peak:.3f}")


if __name__ == "__main__":
    main()
