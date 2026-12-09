"""用真正的 PyTorch demucs 跑完整 apply_model，给设备端的重叠相加实现做参考。

和 server/app/separate.py 走的是同一条路径（demucs.apply.apply_model，
segment=7.8s、overlap=0.25、transition_power=1），所以能验证分段与加权逻辑。

用法：
    .venv\\Scripts\\python.exe make_ref_full.py --wav _ref/seg.wav --out _ref/full
"""

from __future__ import annotations

import argparse
import os

import numpy as np
import soundfile as sf
import torch

from demucs.apply import apply_model
from demucs.pretrained import get_model


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--wav", required=True)
    ap.add_argument("--out", default="full")
    ap.add_argument("--model", default="htdemucs_6s")
    args = ap.parse_args()

    bag = get_model(args.model)
    bag.eval()
    model = bag.models[0]

    audio, sr = sf.read(args.wav, always_2d=True, dtype="float32")
    assert sr == 44100, f"需要 44.1kHz，实际 {sr}"
    wav = torch.from_numpy(audio.T[None].copy())      # (1, 2, N)

    print(f"输入 {wav.shape[-1]} 采样（{wav.shape[-1]/44100:.2f} 秒）")
    print(f"segment={model.segment}s → {int(model.segment*44100)} 采样，"
          f"stride={int(0.75*model.segment*44100)}")

    with torch.no_grad():
        stems = apply_model(bag, wav, overlap=0.25, transition_power=1.0, progress=False)

    print(f"输出 {tuple(stems.shape)}")

    os.makedirs(args.out, exist_ok=True)
    names = bag.models[0].sources
    for i, name in enumerate(names):
        arr = stems[0, i].numpy().T.astype(np.float32)
        sf.write(os.path.join(args.out, f"{name}.wav"), arr, 44100, subtype="FLOAT")
        print(f"  {name}: rms {np.sqrt((arr**2).mean()):.5f}")


if __name__ == "__main__":
    main()
