"""用导出的 ONNX trunk 跑单段参考输出，给 Android 端的 Java 实现做逐样本校对。

流程和 server/export_onnx.py 里的 stft_mag / ispec 完全一致：
    wav -> reflect pad -> stft(normalized, center) -> mag(B,4,2048,336)
        -> ONNX trunk -> (spec_stems, time_stems)
        -> ispec + time  -> 各源波形

用法：
    .venv\\Scripts\\python.exe make_ref.py --wav input.wav --out ref_dir
"""

from __future__ import annotations

import argparse
import math
import os

import numpy as np
import onnxruntime as ort
import soundfile as sf
import torch
import torch.nn.functional as F

from demucs.hdemucs import pad1d
from demucs.spec import ispectro, spectro

# 和导出时一致：htdemucs_6s @ 44.1kHz, segment 7.8s
HOP = 1024
NFFT = 4096
SEG = 343980          # 34398 = 39/5 秒 * 44100... 实际为 segment*samplerate
SOURCES = ["drums", "bass", "other", "vocals", "guitar", "piano"]


class Meta:
    def __init__(self):
        self.hop_length = HOP
        self.nfft = NFFT


m = Meta()


def stft_mag(mix: torch.Tensor) -> torch.Tensor:
    """复刻 export_onnx.py 的 stft_mag。mix: (B, C, L)"""
    hl, nfft = m.hop_length, m.nfft
    le = int(math.ceil(mix.shape[-1] / hl))
    pad = hl // 2 * 3
    x = pad1d(mix, (pad, pad + le * hl - mix.shape[-1]), mode="reflect")
    z = spectro(x, nfft, hl)[..., :-1, :]
    z = z[..., 2:2 + le]
    zr = torch.view_as_real(z)
    B, C, Fq, T, _ = zr.shape
    return zr.permute(0, 1, 4, 2, 3).reshape(B, C * 2, Fq, T)


def ispec(zc: torch.Tensor, length: int) -> torch.Tensor:
    """复刻 export_onnx.py 的 ispec。zc: (..., F, T) complex"""
    z = F.pad(zc, (0, 0, 0, 1))
    z = F.pad(z, (2, 2))
    hl = m.hop_length
    pad = hl // 2 * 3
    le = hl * int(math.ceil(length / hl)) + 2 * pad
    x = ispectro(z, hl, length=le)
    return x[..., pad:pad + length]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--wav", required=True)
    ap.add_argument("--onnx", default="htdemucs6s_trunk.onnx")
    ap.add_argument("--out", default="ref")
    args = ap.parse_args()

    audio, sr = sf.read(args.wav, always_2d=True, dtype="float32")
    assert sr == 44100, f"需要 44.1kHz，实际 {sr}"
    # 取一段正好 SEG 长（不足则补零）
    if audio.shape[0] < SEG:
        audio = np.pad(audio, ((0, SEG - audio.shape[0]), (0, 0)))
    audio = audio[:SEG]
    mix = torch.from_numpy(audio.T[None].copy())      # (1, 2, SEG)

    mag = stft_mag(mix)
    print(f"mix {tuple(mix.shape)} -> mag {tuple(mag.shape)}")

    sess = ort.InferenceSession(args.onnx, providers=["CPUExecutionProvider"])
    spec_stems, time_stems = sess.run(None, {
        "mix": mix.numpy(),
        "mag": mag.numpy(),
    })
    print(f"spec_stems {spec_stems.shape}  time_stems {time_stems.shape}")

    # spec_stems: (1, S, 2, F, T, 2) -> complex (1, S, 2, F, T)
    out = torch.from_numpy(spec_stems)
    xt = torch.from_numpy(time_stems)
    zc = torch.view_as_complex(out.contiguous())

    os.makedirs(args.out, exist_ok=True)
    np.save(os.path.join(args.out, "mag.npy"), mag.numpy())
    np.save(os.path.join(args.out, "mix.npy"), mix.numpy())
    np.save(os.path.join(args.out, "spec_stems.npy"), spec_stems)
    np.save(os.path.join(args.out, "time_stems.npy"), time_stems)

    S = zc.shape[1]
    for s in range(S):
        y = ispec(zc[0, s], SEG) + xt[0, s]
        name = SOURCES[s] if s < len(SOURCES) else f"stem{s}"
        arr = y.numpy().T.astype(np.float32)          # (SEG, 2)
        sf.write(os.path.join(args.out, f"ref_{name}.wav"), arr, 44100, subtype="FLOAT")
        print(f"  {name}: rms {np.sqrt((arr ** 2).mean()):.5f}  peak {np.abs(arr).max():.4f}")


if __name__ == "__main__":
    main()
