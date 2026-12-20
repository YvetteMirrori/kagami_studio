"""把 Beat This! 导出成 ONNX。

比 CREPE 麻烦的地方：

1. 模型返回的是 dict（{"beat": ..., "downbeat": ...}），ONNX 导出器不吃，
   要用一个 wrapper 收成 tuple。

2. 模型里有 PartialRoformer + 旋转位置编码（RoPE）。这类实现在导出时最容易踩
   「用了输入形状算出来的常量」的坑 —— 一旦 T 被固化，就只能跑固定长度。
   所以导出后必须用**多种长度**验证，不能只测一次。

3. beat_this 自己在模型外面还有一层「按 1500 帧切块 + 丢弃 6 帧边界 + 重叠聚合」
   （inference.split_predict_aggregate）。那层是纯 Python 循环，不进图，
   这里只导出单块的模型本体。

用法：
    .venv\\Scripts\\python.exe export_onnx_beat.py --out beat_final0.onnx
    .venv\\Scripts\\python.exe export_onnx_beat.py --check-only
"""

from __future__ import annotations

import argparse
import os
import sys

import numpy as np
import torch

# 和 beat_this 内部一致：训练/推理时的分块长度
CHUNK = 1500
BINS = 128


class Wrap(torch.nn.Module):
    """模型输出是 dict，收成 (beat, downbeat) 两个张量"""

    def __init__(self, model: torch.nn.Module) -> None:
        super().__init__()
        self.model = model

    def forward(self, spect: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        out = self.model(spect)
        return out["beat"], out["downbeat"]


def load_model() -> Wrap:
    from beat_this.inference import load_model as load

    m = load("final0", "cpu")
    m.eval()
    w = Wrap(m)
    w.eval()  # 外层也要 eval，理由同 CREPE 那次
    return w


def export(out_path: str, opset: int) -> None:
    wrap = load_model()
    dummy = torch.randn(1, CHUNK, BINS)

    torch.onnx.export(
        wrap,
        dummy,
        out_path,
        opset_version=opset,
        # dynamo=True（新版导出器）在 RoPE 上会挂：
        # AssertionError: expected compiled_fn to be GraphModule, got <class 'function'>
        # 老导出器走 TorchScript 路径，对这种自定义 attention 兼容性好得多
        dynamo=False,
        external_data=False,
        input_names=["spect"],
        output_names=["beat", "downbeat"],
        # 第 0 维是 batch、第 1 维是时间帧 —— 时间必须可变，否则只能跑 1500 帧
        dynamic_axes={
            "spect": {0: "batch", 1: "time"},
            "beat": {0: "batch", 1: "time"},
            "downbeat": {0: "batch", 1: "time"},
        },
        do_constant_folding=True,
    )
    print(f"  已导出 {out_path}  ({os.path.getsize(out_path)/1048576:.1f} MB, opset {opset})")


def check(onnx_path: str) -> bool:
    """多个长度各验一次 —— RoPE 这类实现最容易在非导出长度上翻车"""
    import onnxruntime as ort

    wrap = load_model()
    sess = ort.InferenceSession(onnx_path, providers=["CPUExecutionProvider"])
    ok = True

    print(f"  {'帧数':>6} {'beat 最大差':>14} {'downbeat 最大差':>16}  结果")
    for frames in (64, 256, 777, CHUNK):
        x = torch.randn(1, frames, BINS)
        with torch.no_grad():
            ref_beat, ref_down = wrap(x)
        got_beat, got_down = sess.run(None, {"spect": x.numpy()})

        db = float(np.abs(ref_beat.numpy() - got_beat).max())
        dd = float(np.abs(ref_down.numpy() - got_down).max())
        good = (
            ref_beat.shape == torch.from_numpy(got_beat).shape and db < 1e-4 and dd < 1e-4
        )
        ok = ok and good
        print(f"  {frames:>6} {db:>14.2e} {dd:>16.2e}  {'通过' if good else '不通过'}")

    return ok


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="beat_final0.onnx")
    ap.add_argument("--opset", type=int, default=18)
    ap.add_argument("--check-only", action="store_true")
    args = ap.parse_args()

    if args.check_only:
        path = args.out
        if not os.path.exists(path):
            print(f"没有 {path}")
            return 1
        print(f"  验证 {path}")
        ok = check(path)
        print(f"\n  结果: {'通过' if ok else '不通过'}")
        return 0 if ok else 1

    print("== 导出 Beat This! ==")
    export(args.out, args.opset)
    print("\n== 验证（多个长度）==")
    ok = check(args.out)
    print(f"\n  结果: {'通过' if ok else '不通过'}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
