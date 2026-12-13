#!/usr/bin/env python3
"""测音高识别（CREPE ONNX）的内存随输入长度怎么变。

用来判断：内存是「模型/arena 固定开销」还是「随帧数线性增长」。
如果是后者，把推理分批就能把峰值压下来。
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
    from app.pitch_onnx import analyze_pitch_onnx, load_session, onnx_model_path

    path = onnx_model_path("full")
    print(f"  模型: {path.name}  {path.stat().st_size / 1048576:.1f} MB")
    print(f"  加载前 RSS: {_rss_mb():.0f} MB")

    session = load_session(path)
    after_load = _rss_mb()
    print(f"  加载 session 后: {after_load:.0f} MB  （模型本身 {after_load - _rss_mb() if False else 0:.0f}）")
    print(f"  → 加载 session 就占了 {after_load - _rss_mb():.0f} MB（含模型权重）")
    print()

    for seconds in (1, 5, 25):
        gc.collect()
        before = _rss_mb()
        noise = (np.random.default_rng(3).standard_normal(CREPE_SR * seconds) * 0.05).astype(np.float32)
        frames = seconds * 100  # hop 160 @ 16 kHz ≈ 100 帧/秒
        try:
            analyze_pitch_onnx(noise, CREPE_SR, "full")
            after = _rss_mb()
            print(f"  {seconds:2d}s（约 {frames:5d} 帧）  运行后 RSS={after:8.0f} MB   本步 {after - before:+8.0f} MB")
        except Exception as e:  # noqa: BLE001
            print(f"  {seconds:2d}s  失败：{type(e).__name__}: {e}")

    gc.collect()
    print()
    print(f"  最终 RSS: {_rss_mb():.0f} MB")


if __name__ == "__main__":
    main()
