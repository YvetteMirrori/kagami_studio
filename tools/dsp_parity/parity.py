#!/usr/bin/env python3
"""Java ↔ Python 的 Demucs DSP 交叉验证。

背景：`DemucsDsp.java`（Android 端）和 `demucs_onnx.py`（桌面端）是**同一套
STFT / iSTFT 的两份实现**。它们必须逐位一致 —— 模型是在特定参数下训出来的，
两个平台的分轨结果不一致会非常难查。

Python 侧当初对 torch 验证过（≤1e-5），但**从来没有和 Java 版对比过**。
这个脚本补上那一半。

它做的事：
  1. 用固定种子生成输入（保证两边拿到完全相同的 float32）
  2. 跑 Java 版，把结果写成二进制
  3. 跑 Python 版，比对
  4. 有差异就非零退出

用法：
    python tools/dsp_parity/parity.py
    python tools/dsp_parity/parity.py --tolerance 1e-5 --seconds 2

需要 JDK（javac + java 在 PATH 或 JAVA_HOME 里）。
"""

from __future__ import annotations

import argparse
import os
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent.parent
JAVA_SRC = ROOT / "tablet" / "android" / "app" / "src" / "main" / "java" / "studio" / "kagami" / "tablet" / "DemucsDsp.java"
HERE = Path(__file__).resolve().parent

sys.path.insert(0, str(ROOT / "server"))
from app.demucs_onnx import FREQ, HOP, NFFT, istft_channel, stft_channel  # noqa: E402


def java_bin(name: str) -> str:
    """优先用 JAVA_HOME 里的，没有就靠 PATH。"""
    home = os.environ.get("JAVA_HOME")
    if home:
        cand = Path(home) / "bin" / (name + (".exe" if os.name == "nt" else ""))
        if cand.is_file():
            return str(cand)
    found = shutil.which(name)
    if not found:
        raise SystemExit(f"找不到 {name}。装个 JDK，或设置 JAVA_HOME。")
    return found


def write_f32(path: Path, a: np.ndarray) -> None:
    np.asarray(a, dtype="<f4").tofile(path)


def read_f32(path: Path) -> np.ndarray:
    return np.fromfile(path, dtype="<f4")


def build_java(out_dir: Path) -> None:
    javac = java_bin("javac")
    cmd = [
        javac,
        "-d", str(out_dir),
        str(JAVA_SRC),
        str(HERE / "DspParity.java"),
    ]
    subprocess.run(cmd, check=True, capture_output=True, text=True)


def run_java(class_dir: Path, work: Path) -> None:
    java = java_bin("java")
    subprocess.run(
        [java, "-cp", str(class_dir), "DspParity", str(work)],
        check=True,
    )


def compare(name: str, java: np.ndarray, py: np.ndarray, tolerance: float) -> bool:
    if java.shape != py.shape:
        print(f"  ✗ {name}: 形状不同 java={java.shape} py={py.shape}")
        return False
    if java.size == 0:
        print(f"  ? {name}: 两边都是空数组")
        return True

    diff = np.abs(java.astype(np.float64) - py.astype(np.float64))
    scale = np.abs(py.astype(np.float64)).max()
    # 用「相对最大值的绝对误差」判断：绝对误差在浮点范围里没有可比性
    rel = diff.max() / scale if scale > 0 else diff.max()
    ok = rel <= tolerance
    mark = "✓" if ok else "✗"
    print(
        f"  {mark} {name}: max abs {diff.max():.3e}  "
        f"mean abs {diff.mean():.3e}  相对 {rel:.3e}  (阈值 {tolerance:.1e})"
    )
    if not ok:
        worst = int(np.argmax(diff))
        print(f"      最差点 index={worst}  java={java.flat[worst]!r}  py={py.flat[worst]!r}")
    return ok


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--seconds", type=float, default=1.0, help="测试信号时长（秒），默认 1")
    ap.add_argument("--tolerance", type=float, default=1e-5, help="相对误差阈值，默认 1e-5")
    ap.add_argument("--keep", action="store_true", help="保留中间文件，方便排查")
    args = ap.parse_args()

    length = int(44100 * args.seconds)
    # 固定种子：两边必须拿到一模一样的输入
    rng = np.random.default_rng(20251209)
    x = (rng.standard_normal(length) * 0.1).astype(np.float32)

    frames = 16
    zre = rng.standard_normal((FREQ, frames)).astype(np.float32) * 0.1
    zim = rng.standard_normal((FREQ, frames)).astype(np.float32) * 0.1

    work = Path(tempfile.mkdtemp(prefix="dsp-parity-"))
    try:
        write_f32(work / "input.f32", x)
        write_f32(work / "zre.f32", zre)
        write_f32(work / "zim.f32", zim)
        (work / "frames.txt").write_text(str(frames))
        (work / "length.txt").write_text(str(length))

        print(f"  输入：{length} 样本（{args.seconds:g} 秒）, {frames} 帧谱")
        print(f"  编译 Java（直接用 Android 源码，不用副本）…")
        classes = work / "classes"
        classes.mkdir()
        build_java(classes)
        print(f"  运行 Java…")
        run_java(classes, work)

        stft_java = read_f32(work / "stft_java.f32")
        t_java = int((work / "stft_T.txt").read_text())

        py = stft_channel(x, length)
        t_py = py.shape[2]
        # py[0] 形状是 (FREQ, T)，直接 ravel 就是 [freq][frame]。
        # 加 .T 会变成帧优先，和 Java 的排布对不上（第一版就栽在这）。
        stft_py = np.concatenate([py[0].ravel(), py[1].ravel()])

        print(f"\n  链路上：Java T={t_java}   Python T={t_py}")
        ok1 = compare("STFT", stft_java, stft_py, args.tolerance)

        istft_java = read_f32(work / "istft_java.f32")
        istft_py = istft_channel(zre, zim, frames, length)
        ok2 = compare("iSTFT", istft_java, istft_py, args.tolerance)

        if ok1 and ok2:
            print("\n  两套实现一致。")
            return 0
        print("\n  有差异 —— 两份实现已经跑偏，先去对齐常数和边界处理。")
        return 1
    finally:
        if args.keep:
            print(f"\n  中间文件保留在 {work}")
        else:
            shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
