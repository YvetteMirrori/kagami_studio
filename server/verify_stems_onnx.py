"""ONNX 分轨和 PyTorch 分轨的逐项对比。

目的：在把后端从 demucs/torch 换成 onnxruntime 之前，先证明两条路出来的
声音是同一份。做法是对同一段音频同时跑两边，比较每条 stem 的：

  · 最大绝对误差
  · 相对能量误差
  · 皮尔逊相关系数（这个最能说明"听感是否一致"）

用法（在 server/ 目录，用 .venv 里的 python）：

    .venv\\Scripts\\python.exe verify_stems_onnx.py
    .venv\\Scripts\\python.exe verify_stems_onnx.py --seconds 20 --song "F:\\MP3\\xxx.flac"
"""

from __future__ import annotations

import argparse
import io
import time
from pathlib import Path

import numpy as np
import soundfile as sf

from app.demucs_onnx import SOURCES, load_session, separate


def load_reference_mix(path: Path, seconds: float) -> tuple[np.ndarray, np.ndarray]:
    """读一段参考音频，返回 (模型输入 (2,N), 原始采样率)。"""
    info = sf.info(str(path))
    start = 0 if info.frames <= int(seconds * info.samplerate) else int(info.frames * 0.25)
    data, rate = sf.read(str(path), start=start, frames=int(seconds * rate_of(info)), always_2d=True, dtype="float32")
    audio = data.T
    if audio.shape[0] == 1:
        audio = np.vstack([audio, audio])
    return audio[:2], rate


def rate_of(info) -> int:
    return int(info.samplerate)


def to_model_rate(audio: np.ndarray, rate: int) -> np.ndarray:
    from math import gcd

    from scipy.signal import resample_poly

    if rate == 44100:
        return np.ascontiguousarray(audio, dtype=np.float32)
    g = gcd(rate, 44100)
    return resample_poly(audio, 44100 // g, rate // g, axis=1).astype(np.float32)


def torch_reference(audio: np.ndarray, pinned_shift: bool = True) -> dict[str, np.ndarray]:
    """用 demucs 的 apply_model 跑一遍（真值）。

    两个坑，都踩过：

    1. 必须是 **htdemucs_6s**（6 个源），不是 htdemucs（只有 4 个源）。
       用错模型的话 guitar / piano 完全对不上，看相关系数会以为是自己写错了。

    2. `apply_model` 默认 `shifts=1`，而那条分支用 `random.randint` 做一次随机时移，
       结果**不确定**。这里把 `random.randint` 钉死成 `demucs_onnx` 用的那个固定偏移，
       这样和我们的实现是可比的（也正好验证了「固定偏移 == 随机偏移的一个特例」）。

    传 `pinned_shift=False` 则用 `shifts=0`，对应 `separate(edge_pad=False)`。
    """
    import random

    import torch
    from demucs.apply import apply_model
    from demucs.pretrained import get_model

    from app.demucs_onnx import EDGE_PAD

    model = get_model("htdemucs_6s")
    model.eval()
    wav = torch.from_numpy(np.ascontiguousarray(audio))

    import demucs.apply as demucs_apply

    if not pinned_shift:
        with torch.no_grad():
            out = apply_model(model, wav[None], split=True, overlap=0.25, shifts=0, progress=False)[0]
        return {name: out[i].numpy().astype(np.float32) for i, name in enumerate(model.sources)}

    max_shift = int(0.5 * model.samplerate)
    offset = max_shift - EDGE_PAD
    original = demucs_apply.random.randint
    demucs_apply.random.randint = lambda a, b, *args, **kw: offset
    try:
        with torch.no_grad():
            out = apply_model(model, wav[None], split=True, overlap=0.25, shifts=1, progress=False)[0]
    finally:
        demucs_apply.random.randint = original
    return {name: out[i].numpy().astype(np.float32) for i, name in enumerate(model.sources)}


def compare(name: str, ref: np.ndarray, got: np.ndarray) -> None:
    n = min(ref.shape[1], got.shape[1])
    a = ref[:, :n].astype(np.float64)
    b = got[:, :n].astype(np.float64)
    if a.size == 0:
        print(f"  {name:<8} 空")
        return
    diff = np.abs(a - b)
    max_err = float(diff.max())
    rms_a = float(np.sqrt((a ** 2).mean()))
    rms_err = float(np.sqrt(((a - b) ** 2).mean()))
    db_a = 20.0 * np.log10(max(rms_a, 1e-12))
    av, bv = a.ravel(), b.ravel()
    if av.std() < 1e-9 or bv.std() < 1e-9:
        corr = 1.0 if av.std() < 1e-9 and bv.std() < 1e-9 else 0.0
    else:
        corr = float(np.corrcoef(av, bv)[0, 1])

    # 低于 -60 dBFS 的源在这首歌里本来就没有内容，两段静音之间的相关系数没有意义。
    # 这种只看绝对误差，别因为"相关度低"误判成实现错了。
    quiet = db_a < -60.0
    ok = (max_err < 1e-3) if quiet else (corr > 0.99 and max_err < 0.05)
    flag = "OK " if ok else "!! "
    note = "  （该源在这段里基本静音，看绝对误差）" if quiet else ""
    print(
        f"  {flag}{name:<8} 电平 {db_a:7.1f} dBFS  最大误差 {max_err:.5f} "
        f"误差 RMS {rms_err:.2e}  相关 {corr:.6f}{note}"
    )


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="htdemucs6s_trunk.onnx")
    ap.add_argument("--song", default="")
    ap.add_argument("--seconds", type=float, default=12.0)
    ap.add_argument("--threads", type=int, default=0)
    ap.add_argument("--no-edge-pad", action="store_true", help="关掉两端的补边（对应 torch 的 shifts=0）")
    args = ap.parse_args()

    here = Path(__file__).resolve().parent
    model_path = Path(args.model)
    if not model_path.exists():
        model_path = here / args.model
    if not model_path.exists():
        raise SystemExit(f"找不到模型 {args.model}")

    song = Path(args.song) if args.song else None
    if song is None or not song.exists():
        candidates = sorted(Path("F:/MP3").glob("*.flac")) + sorted(Path("F:/MP3").glob("*.mp3"))
        if not candidates:
            raise SystemExit("没找到测试音频，用 --song 指定一个")
        song = candidates[0]

    print(f"模型 : {model_path.name}  ({model_path.stat().st_size / 1e6:.1f} MB)")
    print(f"音频 : {song.name}  取 {args.seconds} 秒")
    audio, rate = load_reference_mix(song, args.seconds)
    audio = to_model_rate(audio, rate)
    print(f"       {audio.shape[1] / 44100:.1f} 秒 @ 44.1kHz 双声道")

    session = load_session(model_path, args.threads)
    print("\n模型输入:")
    for i in session.get_inputs():
        print(f"  [{i.name}] {i.type} {i.shape}")
    print("模型输出:")
    for o in session.get_outputs():
        print(f"  [{o.name}] {o.type} {o.shape}")

    print("\n== ONNX ==")
    t0 = time.time()
    got = separate(audio, session, 44100, edge_pad=not args.no_edge_pad)
    onnx_sec = time.time() - t0
    print(f"  用时 {onnx_sec:.1f}s")

    print("\n== torch（参考）==")
    t0 = time.time()
    ref = torch_reference(audio, pinned_shift=not args.no_edge_pad)
    torch_sec = time.time() - t0
    print(f"  用时 {torch_sec:.1f}s")

    print("\n== 对比 ==")
    for name in SOURCES:
        if name in ref and name in got:
            compare(name, ref[name], got[name])
    print(f"\nONNX 比 torch {'快' if onnx_sec < torch_sec else '慢'} {abs(onnx_sec - torch_sec):.1f}s"
          f"  ({torch_sec / max(onnx_sec, 1e-9):.2f}×)")


if __name__ == "__main__":
    main()
