"""把 torchcrepe（CREPE）导出成 ONNX。

和 demucs 那次不同，CREPE 是**纯卷积网络**，没有 STFT、没有复数、没有自定义算子，
所以导出过程很直接。难点不在模型，而在**模型外面那圈东西**：

    torchcrepe 的完整链路是：
        分帧 → 逐帧去均值 / 除以标准差 → CNN → 360 个音高 bin 的概率 → 解码

    这一版只导出中间的 CNN（(N, 1024) → (N, 360)），
    分帧和归一化用 numpy 重写，解码继续用 torchcrepe 的（那是纯数学，不依赖 torch 的模型）。

为什么要拆开：归一化是逐帧的 mean/std，放在图里会让 ONNX 图多出一堆 ReduceMean，
而且换不同长度输入时更容易踩到动态 shape 的坑。放在外面用 numpy 算，又快又好查。

用法：
    .venv\\Scripts\\python.exe export_onnx_crepe.py --out crepe_tiny.onnx --model tiny
    .venv\\Scripts\\python.exe export_onnx_crepe.py --out crepe_full.onnx --model full

    # 只验证不导出
    .venv\\Scripts\\python.exe export_onnx_crepe.py --check-only
"""

from __future__ import annotations

import argparse
import os
import sys

import numpy as np
import torch

SAMPLE_RATE = 16000
WINDOW = 1024  # CREPE 的输入帧长
CENTS_PER_BIN = 20  # 每个 bin 跨 20 音分
FMIN = 60.0  # 和后端 pitch.py 一致
FMAX = 1400.0


class Wrap(torch.nn.Module):
    """把 Crepe 的 (x, embed=False) 签名收成单参数，方便导出。

    模型默认在 eval 模式，BatchNorm 用 running stats —— 和推理时一致。
    """

    def __init__(self, model: torch.nn.Module) -> None:
        super().__init__()
        self.model = model

    def forward(self, frames: torch.Tensor) -> torch.Tensor:
        return self.model(frames, embed=False)


def load_model(name: str) -> Wrap:
    """注意：Crepe.__init__ 只定义层，权重是随机的。

    预训练权重在 torchcrepe/assets/{name}.pth，必须 load_state_dict 进去，
    否则导出的是个随机网络 —— 和原版结果对不上（我第一次就栽在这）。
    """
    import torchcrepe

    m = torchcrepe.Crepe(name)
    weights = os.path.join(os.path.dirname(torchcrepe.__file__), "assets", f"{name}.pth")
    m.load_state_dict(torch.load(weights, map_location="cpu", weights_only=True))
    m.eval()
    wrap = Wrap(m)
    # Wrap 自己也要 eval：torch.onnx.export 检查的是最外层模块的 training 标志，
    # 只给内层 eval 会报「Exporting a model while it is in training mode」，
    # 那样 BatchNorm 会改走批统计量，导出图和推理结果对不上。
    wrap.eval()
    return wrap


def export(model_name: str, out_path: str, opset: int) -> None:
    wrap = load_model(model_name)
    dummy = torch.randn(4, WINDOW)

    torch.onnx.export(
        wrap,
        dummy,
        out_path,
        opset_version=opset,
        # 单文件：默认会拆出 .onnx.data，分发时多一个文件容易漏
        external_data=False,
        input_names=["frames"],
        output_names=["probabilities"],
        # 帧数（第 0 维）是可变的：一首歌几万帧，短测试几百帧
        dynamic_axes={"frames": {0: "n"}, "probabilities": {0: "n"}},
        do_constant_folding=True,
    )
    size = os.path.getsize(out_path) / 1048576
    print(f"  已导出 {out_path}  ({size:.1f} MB, opset {opset})")


# ───────────────────────── 用 numpy 重写模型外的那一圈 ─────────────────────────


def preprocess(audio: torch.Tensor, hop: int) -> torch.Tensor:
    """和 torchcrepe.core.preprocess 等价，但只用 torch 的 pad/unfold（不涉及模型）。

    这里保留 torch 实现是为了跟原版逐位对照；真正上设备时这段换成 numpy 的
    sliding_window_view + 逐行归一化即可。
    """
    total = 1 + int(audio.size(1) // hop)
    padded = torch.nn.functional.pad(audio, (WINDOW // 2, WINDOW // 2))
    frames = torch.nn.functional.unfold(
        padded[:, None, None, :],
        kernel_size=(1, WINDOW),
        stride=(1, hop),
    )
    frames = frames.transpose(1, 2).reshape(-1, WINDOW)
    frames = frames - frames.mean(dim=1, keepdim=True)
    frames = frames / torch.max(torch.tensor(1e-10), frames.std(dim=1, keepdim=True))
    return frames[:total]


def preprocess_np(audio: np.ndarray, hop: int) -> np.ndarray:
    """纯 numpy 版：设备上要用的就是这段"""
    total = 1 + int(len(audio) // hop)
    padded = np.pad(audio.astype(np.float32), (WINDOW // 2, WINDOW // 2))
    # (total, WINDOW)，stride = hop
    idx = np.arange(total)[:, None] * hop + np.arange(WINDOW)[None, :]
    frames = padded[idx]
    frames = frames - frames.mean(axis=1, keepdims=True)
    # torch.std 默认无偏（除以 n-1），np.std 默认有偏（除以 n）。
    # 不写 ddof=1 会差 1e-3 量级，还会一路传到概率上。
    sd = frames.std(axis=1, keepdims=True, ddof=1)
    frames = frames / np.maximum(np.float32(1e-10), sd)
    return frames


def check(model_name: str, onnx_path: str) -> bool:
    """逐层对照：原版 torchcrepe vs numpy 预处理 + ONNX Runtime"""
    import onnxruntime as ort
    import torchcrepe

    # 测试信号：带颤音和滑音的音阶（噪声上 viterbi 解码本身就是随机的，没法比）
    seg = []
    for base in [220.0, 261.6, 330.0, 392.0, 440.0, 523.3]:
        t = np.arange(int(SAMPLE_RATE * 0.5)) / SAMPLE_RATE
        f = base * (1 + 0.012 * np.sin(2 * np.pi * 5.5 * t)) * np.linspace(0.94, 1.0, len(t))
        ph = 2 * np.pi * np.cumsum(f) / SAMPLE_RATE
        w = sum((1.0 / k) * np.sin(k * ph) for k in range(1, 7))
        seg.append((w * np.exp(-2 * t)).astype(np.float32))
        seg.append(np.zeros(int(SAMPLE_RATE * 0.12), dtype=np.float32))
    audio = np.concatenate(seg) * 0.3

    hop = SAMPLE_RATE // 100  # 10 ms

    # ---- 参考：torchcrepe 原版 ----
    at = torch.from_numpy(audio)[None]
    frames_ref = preprocess(at, hop)
    wrap = load_model(model_name)
    with torch.no_grad():
        prob_ref = wrap(frames_ref).numpy()

    # ---- 待测：numpy 预处理 + ORT ----
    frames_np = preprocess_np(audio, hop)
    sess = ort.InferenceSession(onnx_path, providers=["CPUExecutionProvider"])
    prob_onnx = sess.run(None, {"frames": frames_np})[0]

    print(f"  帧数    参考 {frames_ref.shape[0]}   numpy {frames_np.shape[0]}   ONNX 输出 {prob_onnx.shape[0]}")
    print(f"  帧数据   最大差 {np.abs(frames_ref.numpy() - frames_np).max():.3e}")
    print(f"  概率     最大差 {np.abs(prob_ref - prob_onnx).max():.3e}   平均差 {np.abs(prob_ref - prob_onnx).mean():.3e}")

    ok = (
        frames_ref.shape[0] == frames_np.shape[0]
        and prob_ref.shape == prob_onnx.shape
        and np.abs(prob_ref - prob_onnx).max() < 1e-4
    )

    # ---- 再往下走解码，确认最终音高一致 ----
    # 和 torchcrepe.core.postprocess 一样：先把 [fmin, fmax] 之外的 bin 屏蔽掉，
    # viterbi 之后再转频率。viterbi 只接受一个参数（过渡矩阵是模块内部缓存的）。
    minidx = int(torchcrepe.convert.frequency_to_bins(torch.tensor(FMIN)))
    maxidx = int(torchcrepe.convert.frequency_to_bins(torch.tensor(FMAX), torch.ceil))

    def decode(prob: np.ndarray) -> np.ndarray:
        # 模型输出是 (T, 360)，但 torchcrepe.postprocess 用的是 (1, 360, T)：
        # 它按第 1 维裁 bin，viterbi 再按「每个 batch 一条 (360, T)」去解 —— 竖过来才对得上。
        p = torch.from_numpy(prob.copy()).T[None]   # (1, 360, T)
        # 掩的是「音高 bin」那一维（第 1 维），不是时间维
        p[:, :minidx] = -float("inf")
        p[:, maxidx:] = -float("inf")
        # 返回**原始 bin**（整数），不是频率：
        # bins_to_frequency 里有个 dither() 会加随机抖动（scipy.stats.triang.rvs），
        # 拿那个来比永远对不上 —— 同一份概率跑两次都能差 8 音分。
        return torchcrepe.decode.viterbi(p)[0][0].numpy()

    bins_ref = decode(prob_ref)
    bins_onnx = decode(prob_onnx)
    diff = np.abs(bins_ref.astype(int) - bins_onnx.astype(int))
    pct = 100.0 * int((diff > 0).sum()) / len(diff)
    print(f"  解码 bin    不同的帧 {int((diff > 0).sum())} / {len(diff)}（{pct:.1f}%），最大差 {int(diff.max())} 个 bin")
    # 1 个 bin = 20 音分；允许极少数帧因为浮点差异翻转
    ok = ok and diff.max() <= 1 and pct <= 2.0

    return ok


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="tiny", choices=["tiny", "full"])
    ap.add_argument("--out", default=None)
    ap.add_argument("--opset", type=int, default=18)
    ap.add_argument("--check-only", action="store_true")
    args = ap.parse_args()

    if args.check_only:
        for name in ("tiny", "full"):
            path = f"crepe_{name}.onnx"
            if not os.path.exists(path):
                print(f"跳过 {name}（没有 {path}）")
                continue
            print(f"\n== 验证 {name} ==")
            ok = check(name, path)
            print(f"  结果: {'通过' if ok else '不通过'}")
        return 0

    out = args.out or f"crepe_{args.model}.onnx"
    print(f"== 导出 torchcrepe {args.model} ==")
    export(args.model, out, args.opset)

    print(f"\n== 验证 ==")
    ok = check(args.model, out)
    print(f"\n结果: {'通过' if ok else '不通过'}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
