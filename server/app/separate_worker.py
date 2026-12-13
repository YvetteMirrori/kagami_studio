"""分轨的子进程入口。

为什么要子进程：htdemucs 在服务进程里跑，ONNX Runtime 的内存池和中间张量
**只会涨不会还** —— 实测一首 107 秒的六轨分轨让服务进程从 1.8 GB 涨到 6 GB 以上，
并且一直不回落。放到子进程里，任务结束进程退出，内存 100% 还回操作系统。

用法（由 separate._run_via_child 调用，不直接给人用）：

    python -m app.separate_worker --mix <mix.npy> --model htdemucs_6s \
        --out <目录> --progress <progress.json>

输出：
  · ``--out`` 下每个 stem 一个 ``<name>.wav``
  · ``--progress`` 里是 JSON：``{state, progress, device, stems, error}``
    父进程轮询这个文件拿进度；写完一个 stem 就刷新一次。
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import threading
import time
from pathlib import Path

import numpy as np


def _write_json(path: Path, data: dict) -> None:
    """原子写：先写临时文件再替换，避免父进程读到半截 JSON。"""
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--mix", required=True)
    ap.add_argument("--model", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--progress", required=True)
    ap.add_argument("--keep", action="store_true", help="调完不删中间文件（调试用）")
    args = ap.parse_args()

    mix_path = Path(args.mix)
    out_dir = Path(args.out)
    prog_path = Path(args.progress)
    out_dir.mkdir(parents=True, exist_ok=True)

    mix = np.load(mix_path)
    duration = mix.shape[-1] / 44100

    from .separate import Job, _run_in_process

    written: list[str] = []

    def sink(name: str, wav: bytes) -> None:
        (out_dir / f"{name}.wav").write_bytes(wav)
        written.append(name)

    job = Job(id="child", model=args.model, duration=duration, sink=sink)

    # 进度发布线程：父进程靠读这个文件知道「在跑 / 到几成 / 出没出错」
    done = threading.Event()

    def publish() -> None:
        while not done.is_set():
            try:
                _write_json(
                    prog_path,
                    {
                        "state": job.state,
                        "progress": round(float(job.progress), 4),
                        "device": job.device,
                        "stems": written,
                        "error": job.error,
                    },
                )
            except Exception:  # noqa: BLE001 — 写进度失败不能影响分轨
                pass
            time.sleep(0.3)

    t = threading.Thread(target=publish, name="sep-progress", daemon=True)
    t.start()

    started = time.perf_counter()
    try:
        # 注意用 _run_in_process：走 _run 会再起一个子进程，变成无限递归
        _run_in_process(job, mix)
    finally:
        done.set()
        t.join(timeout=2)

    _write_json(
        prog_path,
        {
            "state": job.state,
            "progress": 1.0 if job.state == "done" else round(float(job.progress), 4),
            "device": job.device,
            "stems": written,
            "error": job.error,
            "elapsed": round(time.perf_counter() - started, 2),
        },
    )
    return 0 if job.state == "done" else 1


if __name__ == "__main__":
    sys.exit(main())
