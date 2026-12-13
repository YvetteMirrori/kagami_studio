#!/usr/bin/env python3
"""测分批推理之后，音高识别的内存和解是否还和原来一致。

内存：1s / 5s / 25s / 107s
正确性：分批 256 帧 vs 一次全送，结果必须逐位相同（CREPE 每个窗口独立）
"""

from __future__ import annotations

import gc
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "server"))

import numpy as np  # noqa: E402

from app.main import _rss_mb  # noqa: E402

CREPE_SR = 16000


def main() -> None:
    from app import pitch_onnx as P

    session = P.load_session(P.onnx_model_path("full"))
    in_name = session.get_inputs()[0].name
    print(f"  session 就绪，RSS={_rss_mb():.0f} MB")
    print("  PITCH_BATCH =", P.PITCH_BATCH)
    print()

    print("=== 内存（分批后）===")
    for seconds in (1, 5, 25, 107):
        gc.collect()
        before = _rss_mb()
        noise = (np.random.default_rng(3).standard_normal(CREPE_SR * seconds) * 0.05).astype(np.float32)
        f0, per = P.predict(noise, session)
        after = _rss_mb()
        print(f"  {seconds:3d}s（约 {seconds * 100:5d} 帧）  RSS={after:7.0f} MB  本步 {after - before:+7.0f} MB  f0 中位={np.median(f0[np.isfinite(f0)]) if np.isfinite(f0).any() else 0:.1f}Hz")

    print()
    print("=== 正确性：分批 vs 一次全送 ===")
    noise = (np.random.default_rng(7).standard_normal(CREPE_SR * 25) * 0.05).astype(np.float32)
    frames = P.preprocess(noise)

    bytes_backup = P.PITCH_BATCH
    P.PITCH_BATCH = 10_000_000  # 等于不分批
    whole = P._run_frames(session, in_name, frames)
    P.PITCH_BATCH = 256
    pieces = P._run_frames(session, in_name, frames)
    P.PITCH_BATCH = bytes_backup

    same = np.array_equal(whole, pieces)
    print(f"  不分批 {whole.shape}  vs  分批 {pieces.shape}")
    print(f"  逐位相同: {same}")
    if not same:
        d = np.abs(whole - pieces)
        print(f"  最大差 {d.max():.3e}  不同元素 {(d > 0).sum()} / {d.size}")


if __name__ == "__main__":
    main()
