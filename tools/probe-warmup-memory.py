#!/usr/bin/env python3
"""逐步测预热里每一步吃多少内存。

内存问题排查：启动基线 7.5 GB，先怀疑 torch/CUDA，实测不是 ——
用这个脚本把每一步的 RSS 增量打出来，看真正的大头在哪。
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "server"))

from app.main import _rss_mb  # noqa: E402

STEPS: list[tuple[str, str]] = [
    ("librosa 瞬变", "_warm_onsets"),
    ("和弦模型", "_warm_chords"),
    ("音高模型", "_warm_pitch"),
    ("节拍模型", "_warm_beat"),
    ("分轨模型", "_warm_separate"),
]


def main() -> None:
    from app import warmup

    base = _rss_mb()
    print(f"  基准（导入 main 之后、还没预热）: {base:8.0f} MB")

    prev = base
    for name, fn_name in STEPS:
        fn = getattr(warmup, fn_name)
        try:
            fn()
        except Exception as e:  # noqa: BLE001
            print(f"  {name:<12} 失败：{type(e).__name__}: {e}")
            continue
        now = _rss_mb()
        print(f"  {name:<12} RSS={now:8.0f} MB   本步 {now - prev:+8.0f} MB   累计 {now - base:+8.0f} MB")
        prev = now

    print(f"  合计 {prev - base:+.0f} MB")


if __name__ == "__main__":
    main()
