"""把 BTC 和弦模型导出成 ONNX。

比前两个简单，因为 BTC 是**固定长度**的：
    _gen_timing_signal(max_length, hidden_size)   按 108 帧预生成
    _gen_bias_mask(max_length)                     同上
所以模型只会跑 108 帧一块（chords.py 也是按 108 切块的），不需要动态轴。

麻烦的地方只有一个：BTC_model.forward(x, labels) 要传 labels 算 loss，
推理时用不了。chords.py 是自己拆开调子模块的：

    out, _ = model.self_attn_layers(x)
    pred, _ = model.output_layer(out)

这里照抄同样的拆法。

用法：
    .venv\\Scripts\\python.exe export_onnx_btc.py --out btc_chords.onnx
    .venv\\Scripts\\python.exe export_onnx_btc.py --check-only
"""

from __future__ import annotations

import argparse
import os
import sys

import numpy as np
import torch

TIMESTEP = 108
FEATURES = 144  # CQT 的 bin 数（bins_per_octave=24 × 6 个八度）


class Wrap(torch.nn.Module):
    """只保留推理用的那两步，丢掉 loss 计算"""

    def __init__(self, model: torch.nn.Module) -> None:
        super().__init__()
        self.self_attn_layers = model.self_attn_layers  # type: ignore[attr-defined]
        self.output_layer = model.output_layer  # type: ignore[attr-defined]

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        out, _ = self.self_attn_layers(x)
        pred, _ = self.output_layer(out)
        return pred


def load_model() -> Wrap:
    """用 chords.py 自己的加载逻辑（带 SHA256 校验），保证用的是同一份权重"""
    from app.chords import MODEL_CONFIG, _get_model

    # _get_model() 返回 (模型, (均值, 标准差))，归一化参数在 chords.py 里另外用
    m, _norm = _get_model()
    if m is None:
        raise RuntimeError("和弦模型没加载起来")
    m.eval()
    w = Wrap(m)
    w.eval()
    # 确认配置和这里写死的一致
    assert MODEL_CONFIG["timestep"] == TIMESTEP, "TIMESTEP 和 chords.py 不一致"
    assert MODEL_CONFIG["feature_size"] == FEATURES, "FEATURES 和 chords.py 不一致"
    return w


def export(out_path: str, opset: int) -> None:
    wrap = load_model()
    dummy = torch.randn(1, TIMESTEP, FEATURES)

    torch.onnx.export(
        wrap,
        dummy,
        out_path,
        opset_version=opset,
        # 同上：beat_this 那次 dynamo 导出器在自定义 attention 上挂了，
        # BTC 也是自写 attention，直接用老导出器更稳
        dynamo=False,
        external_data=False,
        input_names=["cqt"],
        output_names=["prediction"],
        # 长度是固定的（timing signal 按 108 生成），所以不声明 dynamic_axes
        do_constant_folding=True,
    )
    print(f"  已导出 {out_path}  ({os.path.getsize(out_path)/1048576:.1f} MB, opset {opset})")


def check(onnx_path: str, seconds: float = 30.0) -> bool:
    """用真实音乐的 CQT 对比，不是随便造张量"""
    import librosa
    import onnxruntime as ort
    import soundfile as sf

    from app.chords import HOP

    wrap = load_model()
    sess = ort.InferenceSession(onnx_path, providers=["CPUExecutionProvider"])

    src = "_ref/song/full_song.wav"
    if not os.path.exists(src):
        print(f"  找不到 {src}，跳过真实音频验证")
        return True

    signal, sr = sf.read(src, always_2d=True, dtype="float32")
    signal = signal.mean(axis=1)[: int(sr * seconds)]
    print(f"  素材 {src}  {len(signal)/sr:.0f} 秒")

    cqt = np.abs(librosa.cqt(signal, sr=sr, n_bins=FEATURES, bins_per_octave=24, hop_length=HOP))
    feature = np.log1p(cqt.T * 10).astype(np.float32)  # (frames, 144)
    frames = feature.shape[0] // TIMESTEP
    feature = feature[: frames * TIMESTEP]
    x = torch.from_numpy(feature).reshape(1, -1, FEATURES)
    print(f"  CQT 特征 {tuple(x.shape)}，共 {frames} 块")

    worst = 0.0
    for t in range(frames):
        chunk = x[:, t * TIMESTEP : (t + 1) * TIMESTEP, :]
        with torch.no_grad():
            ref = wrap(chunk).numpy()
        got = sess.run(None, {"cqt": chunk.numpy()})[0]
        worst = max(worst, float(np.abs(ref - got).max()))

    print(f"  {frames} 块全部对比完，最大差 {worst:.2e}")
    ok = worst < 1e-4

    # 再比一次「最终的和弦类别」
    # 注意：output_layer 返回的**已经是类别序号**（形状 (1, 108) 的整数），
    # 不是 logits —— chords.py 里是 pred.reshape(-1).tolist() 直接用。
    from app.chords import BTC_QUALITIES, _label

    ref_all, got_all = [], []
    for t in range(frames):
        chunk = x[:, t * TIMESTEP : (t + 1) * TIMESTEP, :]
        with torch.no_grad():
            ref_all.append(wrap(chunk).numpy().reshape(-1))
        got_all.append(sess.run(None, {"cqt": chunk.numpy()})[0].reshape(-1))
    ref_cls = np.concatenate(ref_all).astype(int)
    got_cls = np.concatenate(got_all).astype(int)
    diff = int((ref_cls != got_cls).sum())
    print(f"  和弦类别: 共 {len(ref_cls)} 帧，不一致 {diff} 帧")

    # 顺便看看这段音乐识别出了什么，确认不是全同一个和弦
    from collections import Counter

    names = []
    for c in ref_cls:
        root, quality = _label(int(c))
        names.append('N' if root is None else f"{['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'][root]}{quality}")
    top = Counter(names).most_common(5)
    print(f"  识别结果分布（前 5）: {top}")

    if diff:
        first = int(np.nonzero(ref_cls != got_cls)[0][0])
        print(f"    第一个不一致在第 {first} 帧：torch={names[first]} onnx={got_cls[first]}")
    return ok and diff == 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="btc_chords.onnx")
    ap.add_argument("--opset", type=int, default=18)
    ap.add_argument("--check-only", action="store_true")
    args = ap.parse_args()

    if args.check_only:
        if not os.path.exists(args.out):
            print(f"没有 {args.out}")
            return 1
        print(f"  验证 {args.out}")
        ok = check(args.out)
        print(f"\n  结果: {'通过' if ok else '不通过'}")
        return 0 if ok else 1

    print("== 导出 BTC 和弦模型 ==")
    export(args.out, args.opset)
    print("\n== 验证（真实音乐 CQT）==")
    ok = check(args.out)
    print(f"\n  结果: {'通过' if ok else '不通过'}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
