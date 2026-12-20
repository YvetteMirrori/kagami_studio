#!/usr/bin/env python3
"""对比音高识别 / 分轨的两条后端：ONNX-CPU 和 torch-CUDA。

背景：onnxruntime 装的是 CPU 版，所以走 ONNX 时全压在 CPU 上（实测 32 核 97%、
GPU 全程闲着）。这个脚本量一下换成 torch+CUDA 能快多少。

用法：
    python tools/bench-backends.py [音频文件] [--pitch-sec 30] [--sep-sec 20]
"""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "server"))

import numpy as np  # noqa: E402

from app.main import _rss_mb  # noqa: E402


def _load(path: Path, seconds: float | None):
    import soundfile as sf

    data, sr = sf.read(str(path), always_2d=True, dtype="float32")
    if seconds is not None:
        data = data[: int(sr * seconds)]
    return data, sr


def bench_pitch(path: Path, seconds: float) -> None:
    print(f"\n=== 音高识别（取前 {seconds:.0f} 秒）===")
    data, sr = _load(path, seconds)
    mono = data.mean(axis=1).astype(np.float32)

    # ONNX（CPU）
    try:
        from app.pitch_onnx import analyze_pitch_onnx

        t0 = time.perf_counter()
        rss0 = _rss_mb()
        out = analyze_pitch_onnx(mono, sr, "full")
        t = time.perf_counter() - t0
        f0 = np.asarray(out["f0"])
        print(f"  ONNX  (CPU)    {t:7.2f}s   RSS {_rss_mb():7.0f} MB (+{_rss_mb() - rss0:.0f})  帧数 {len(f0)}")
    except Exception as e:  # noqa: BLE001
        print(f"  ONNX  (CPU)    失败：{type(e).__name__}: {e}")

    # torch（CUDA）
    try:
        import torch

        from app.pitch import analyze_pitch

        t0 = time.perf_counter()
        rss0 = _rss_mb()
        out = analyze_pitch(mono, sr, "full")
        t = time.perf_counter() - t0
        f0 = np.asarray(out["f0"])
        dev = "cuda" if torch.cuda.is_available() else "cpu"
        print(f"  torch ({dev:4s})  {t:7.2f}s   RSS {_rss_mb():7.0f} MB (+{_rss_mb() - rss0:.0f})  帧数 {len(f0)}")
    except Exception as e:  # noqa: BLE001
        print(f"  torch (cuda)   失败：{type(e).__name__}: {e}")


def bench_sep(path: Path, seconds: float) -> None:
    print(f"\n=== 分轨 htdemucs_6s（取前 {seconds:.0f} 秒）===")
    data, sr = _load(path, seconds)
    if sr != 44100:
        from scipy.signal import resample_poly

        g = np.gcd(int(sr), 44100)
        data = resample_poly(data, 44100 // g, int(sr) // g, axis=0).astype(np.float32)
        sr = 44100
    mix = np.ascontiguousarray(data.T)

    from app.separate import _onnx_plan, _onnx_session
    from app.demucs_onnx import separate as onnx_separate

    plan = _onnx_plan("htdemucs_6s")
    if plan:
        try:
            t0 = time.perf_counter()
            rss0 = _rss_mb()
            sess = _onnx_session(plan[0][0])
            ref = mix.mean(0)
            norm = (mix - float(ref.mean())) / float(ref.std() + 1e-8)
            got = onnx_separate(norm, sess, 44100)
            t = time.perf_counter() - t0
            print(f"  ONNX  (CPU)    {t:7.2f}s   RSS {_rss_mb():7.0f} MB (+{_rss_mb() - rss0:.0f})  源数 {len(got)}")
            del got
        except Exception as e:  # noqa: BLE001
            print(f"  ONNX  (CPU)    失败：{type(e).__name__}: {e}")

    try:
        import torch
        from demucs.apply import apply_model

        from app.separate import best_device, get_model

        t0 = time.perf_counter()
        rss0 = _rss_mb()
        model = get_model("htdemucs_6s")
        device = best_device()
        wav = torch.from_numpy(mix)
        ref = wav.mean(0)
        mean, std = ref.mean(), ref.std() + 1e-8
        with torch.no_grad():
            out = apply_model(model, ((wav - mean) / std)[None], device=device, shifts=1, split=True, overlap=0.25)[0]
        t = time.perf_counter() - t0
        print(f"  torch ({device:4s})  {t:7.2f}s   RSS {_rss_mb():7.0f} MB (+{_rss_mb() - rss0:.0f})  源数 {out.shape[0]}")
    except Exception as e:  # noqa: BLE001
        print(f"  torch (cuda)   失败：{type(e).__name__}: {e}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("audio", nargs="?", default=r"F:\MP3\Пора - Кино.flac")
    ap.add_argument("--pitch-sec", type=float, default=30)
    ap.add_argument("--sep-sec", type=float, default=20)
    args = ap.parse_args()

    path = Path(args.audio)
    if not path.is_file():
        sys.exit(f"找不到 {path}")

    import torch

    print(f"  设备: {torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'CPU only'}")
    bench_pitch(path, args.pitch_sec)
    bench_sep(path, args.sep_sec)


if __name__ == "__main__":
    main()
