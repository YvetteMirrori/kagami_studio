#!/usr/bin/env python3
"""把音高识别拆成三段分别测内存：预处理 / ONNX 推理 / Viterbi 解码。"""

from __future__ import annotations

import gc
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "server"))

import numpy as np  # noqa: E402

from app.main import _rss_mb  # noqa: E402

CREPE_SR = 16000
SECONDS = 25


def measure(label: str, fn):
    gc.collect()
    before = _rss_mb()
    out = fn()
    after = _rss_mb()
    print(f"  {label:<28} {before:7.0f} → {after:7.0f} MB   本步 {after - before:+8.0f} MB")
    return out


def main() -> None:
    from app import pitch_onnx as P

    print(f"  起点 RSS: {_rss_mb():.0f} MB")
    noise = (np.random.default_rng(3).standard_normal(CREPE_SR * SECONDS) * 0.05).astype(np.float32)

    frames = measure("preprocess（帧提取）", lambda: P.preprocess(noise))
    print(f"    frames 形状 {frames.shape}  {frames.nbytes / 1048576:.1f} MB")

    session = measure("加载 session", lambda: P.load_session(P.onnx_model_path("full")))

    in_name = session.get_inputs()[0].name
    logits = measure(
        "ONNX 推理（一次性全帧）",
        lambda: session.run(None, {in_name: frames.astype(np.float32)})[0].astype(np.float64),
    )
    print(f"    logits 形状 {logits.shape}  {logits.nbytes / 1048576:.1f} MB")

    probs = measure("softmax", lambda: P._softmax(logits))
    trans = measure("转移矩阵", P._transition)

    import librosa

    bins = measure("librosa viterbi", lambda: np.asarray(librosa.sequence.viterbi(probs.T, trans), dtype=np.int64))
    print(f"    bins 形状 {bins.shape}")

    gc.collect()
    print(f"  最终 RSS: {_rss_mb():.0f} MB")


if __name__ == "__main__":
    main()
