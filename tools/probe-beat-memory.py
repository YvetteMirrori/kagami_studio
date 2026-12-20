#!/usr/bin/env python3
"""进程内测「识别速度」到底吃多少内存。

不走 HTTP，直接调 main.get_beat_model + main._run_beat，
这样能区分是算法本身在涨，还是 HTTP 层 / 请求风暴在涨。

外部用 tools/mem-watch.ps1 盯着这个进程的 RSS 一起看。
"""

from __future__ import annotations

import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "server"))

import numpy as np  # noqa: E402

try:
    from psutil import Process

    def rss() -> str:
        p = Process()
        mi = p.memory_info()
        return f"RSS={mi.rss / 1048576:8.1f}MB  VMS={mi.vms / 1048576:8.1f}MB"

except ImportError:

    def rss() -> str:
        return "（没装 psutil，看外部采样）"


def main() -> None:
    song = Path(sys.argv[1]) if len(sys.argv) > 1 else None
    if not song or not song.is_file():
        sys.exit("用法: python tools/probe-beat-memory.py <音频文件>")

    print(f"  {rss()}   ← 刚启动")
    t = time.time()

    import soundfile as sf

    data, sr = sf.read(str(song), always_2d=True, dtype="float32")
    mono = data.mean(axis=1).astype(np.float32)
    print(f"  {rss()}   ← 读完音频：{len(mono) / sr:.1f}s @ {sr}Hz")

    from app.main import _run_beat, get_beat_model

    print(f"  {rss()}   ← 导入 main 之后")
    t1 = time.time()
    model = get_beat_model()
    print(f"  {rss()}   ← 加载模型后（{time.time() - t1:.2f}s）")
    print(f"    模型后端: {model[0]}")

    t2 = time.time()
    beats, downbeats = _run_beat(model, mono, sr)
    print(f"  {rss()}   ← 识别完成（{time.time() - t2:.2f}s），{len(beats)} 拍 / {len(downbeats)} 小节首拍")
    if len(beats):
        print(f"    前 5 拍: {[round(float(b), 2) for b in beats[:5]]}")
        print(f"    首拍: {[round(float(b), 2) for b in downbeats[:5]]}")

    # 再跑一遍，看会不会继续涨（泄漏的话第二遍之后还会涨）
    t3 = time.time()
    beats2, _ = _run_beat(model, mono, sr)
    print(f"  {rss()}   ← 第二遍（{time.time() - t3:.2f}s），{len(beats2)} 拍")
    print(f"  总用时 {time.time() - t:.1f}s")


if __name__ == "__main__":
    main()
