"""把 htdemucs 导出成 ONNX：绕开 STFT 的复数问题。

思路：
- 模型里唯一产生复数的是 `_spec`（STFT）和 `_ispec`（iSTFT）。ONNX 没有复数类型，
  PyTorch 的导出器在 `torch.stft(return_complex=True)` 上直接失败。
- 但 `cac=True` 时，网络本体已经是实数运算：输入是 4 通道（2 声道 × 实/虚），
  输出是 24 通道（6 源 × 4）。
- 所以这里只导出「幅度谱 + 时域信号 → 分离后的实/虚谱 + 时域分支」这一段纯实数网络，
  把 STFT 和 iSTFT 挪到模型外面（设备上可以用任何 FFT 库做）。

用法：
    .venv\\Scripts\\python.exe export_onnx.py --out htdemucs6s_trunk.onnx
"""

from __future__ import annotations

import argparse
import math
import os

import torch
import torch.nn as nn
import torch.nn.functional as F
from einops import rearrange

from demucs.hdemucs import pad1d
from demucs.pretrained import get_model
from demucs.spec import spectro


class Trunk(nn.Module):
    """htdemucs 的实数主体。输入 (mix, mag)，输出 (spec_stems, time_stems)。

    mix: (B, 2, L)      时域混合，L = segment × samplerate
    mag: (B, 4, F, T)   幅度谱的实/虚表示，由外部 STFT 得到
    spec_stems: (B, S, 2, F, T, 2)  分离后每个源每个声道的 (实, 虚)
    time_stems: (B, S, 2, L)        时域分支的输出
    """

    def __init__(self, m):
        super().__init__()
        self.m = m

    def forward(self, mix: torch.Tensor, mag: torch.Tensor):
        m = self.m
        B, C2, Fq, T = mag.shape
        S = len(m.sources)

        x = mag
        mean = x.mean(dim=(1, 2, 3), keepdim=True)
        std = x.std(dim=(1, 2, 3), keepdim=True)
        x = (x - mean) / (1e-5 + std)

        xt = mix
        meant = xt.mean(dim=(1, 2), keepdim=True)
        stdt = xt.std(dim=(1, 2), keepdim=True)
        xt = (xt - meant) / (1e-5 + stdt)

        saved, saved_t, lengths, lengths_t = [], [], [], []
        for idx, encode in enumerate(m.encoder):
            lengths.append(x.shape[-1])
            inject = None
            if idx < len(m.tencoder):
                lengths_t.append(xt.shape[-1])
                tenc = m.tencoder[idx]
                xt = tenc(xt)
                if not tenc.empty:
                    saved_t.append(xt)
                else:
                    inject = xt
            x = encode(x, inject)
            if idx == 0 and m.freq_emb is not None:
                frs = torch.arange(x.shape[-2], device=x.device)
                emb = m.freq_emb(frs).t()[None, :, :, None].expand_as(x)
                x = x + m.freq_emb_scale * emb
            saved.append(x)

        if m.crosstransformer:
            if m.bottom_channels:
                b, c, f, t = x.shape
                x = rearrange(x, "b c f t-> b c (f t)")
                x = m.channel_upsampler(x)
                x = rearrange(x, "b c (f t)-> b c f t", f=f)
                xt = m.channel_upsampler_t(xt)
            x, xt = m.crosstransformer(x, xt)
            if m.bottom_channels:
                x = rearrange(x, "b c f t-> b c (f t)")
                x = m.channel_downsampler(x)
                x = rearrange(x, "b c (f t)-> b c f t", f=f)
                xt = m.channel_downsampler_t(xt)

        for idx, decode in enumerate(m.decoder):
            skip = saved.pop(-1)
            x, pre = decode(x, skip, lengths.pop(-1))
            offset = m.depth - len(m.tdecoder)
            if idx >= offset:
                tdec = m.tdecoder[idx - offset]
                length_t = lengths_t.pop(-1)
                if tdec.empty:
                    pre = pre[:, :, 0]
                    xt, _ = tdec(pre, None, length_t)
                else:
                    skip_t = saved_t.pop(-1)
                    xt, _ = tdec(xt, skip_t, length_t)

        # 和原 forward 一致：x 还原成 (B, S, C2, F, T)
        x = x.view(B, S, -1, Fq, T)
        x = x * std[:, None] + mean[:, None]

        # 原 _mask 的 cac 分支：m.view(B,S,-1,2,Fr,T).permute(0,1,2,4,5,3) → view_as_complex
        # 这里直接保留最后一维的 (实, 虚)，不做复数转换
        out = x.view(B, S, C2 // 2, 2, Fq, T).permute(0, 1, 2, 4, 5, 3)

        xt = xt.view(B, S, -1, mix.shape[-1])
        xt = xt * stdt[:, None] + meant[:, None]
        return out, xt


def stft_mag(mix: torch.Tensor, m) -> torch.Tensor:
    """复刻 HTDemucs._spec + _magnitude(cac=True)，但全程实数。

    返回 (B, C*2, F, T)。
    """
    hl, nfft = m.hop_length, m.nfft
    assert hl == nfft // 4
    le = int(math.ceil(mix.shape[-1] / hl))
    pad = hl // 2 * 3
    x = pad1d(mix, (pad, pad + le * hl - mix.shape[-1]), mode="reflect")
    z = spectro(x, nfft, hl)[..., :-1, :]
    z = z[..., 2 : 2 + le]
    # 必须和 _magnitude 的 cac 分支完全一致：实部/虚部按声道交错
    # view_as_real(z).permute(0,1,4,2,3).reshape(B, C*2, F, T)
    # 即 [ch0_re, ch0_im, ch1_re, ch1_im]，不是 [ch0_re, ch1_re, ch0_im, ch1_im]
    zr = torch.view_as_real(z)
    B, C, Fq, T, _ = zr.shape
    return zr.permute(0, 1, 4, 2, 3).reshape(B, C * 2, Fq, T)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="htdemucs6s_trunk.onnx")
    ap.add_argument("--model", default="htdemucs_6s")
    ap.add_argument(
        "--index",
        type=int,
        default=0,
        help="bag 里导出第几个子模型。htdemucs_ft 是 4 个微调模型的 bag，每个负责一个源",
    )
    ap.add_argument("--opset", type=int, default=17)
    args = ap.parse_args()

    bag = get_model(args.model)
    if args.index >= len(bag.models):
        raise SystemExit(f"{args.model} 只有 {len(bag.models)} 个子模型，没有第 {args.index} 个")
    m = bag.models[args.index]
    m.eval()
    if len(bag.models) > 1:
        print(f"bag 第 {args.index} 个，权重 {bag.weights[args.index]}")
    torch.set_grad_enabled(False)

    # PyTorch 会把 MultiheadAttention 融合成 aten::_native_multi_head_attention，
    # 这个算子在 ONNX opset 17 里没有对应实现。关掉融合路径，让它退化成标准实现。
    try:
        torch.backends.mha.set_fastpath_enabled(False)
        print("已关闭 MHA 融合路径")
    except Exception as e:  # noqa: BLE001
        print(f"关闭 MHA 融合失败（继续）: {e}")

    seg_len = int(m.segment * m.samplerate)
    print(f"segment = {m.segment}s → {seg_len} 采样")

    mix = torch.randn(1, 2, seg_len)
    mag = stft_mag(mix, m)
    print(f"mix {tuple(mix.shape)}  mag {tuple(mag.shape)}")

    trunk = Trunk(m).eval()

    # 先在 PyTorch 里跑一遍，和原模型对照（不含 iSTFT 的部分）
    out, xt = trunk(mix, mag)
    print(f"trunk 输出: spec {tuple(out.shape)}  time {tuple(xt.shape)}")

    # —— 数值校验：用原模型完整跑一次，比较最终音频 ——
    from demucs.spec import ispectro

    def ispec(zc, length):
        z = F.pad(zc, (0, 0, 0, 1))
        z = F.pad(z, (2, 2))
        hl = m.hop_length
        pad = hl // 2 * 3
        le = hl * int(math.ceil(length / hl)) + 2 * pad
        x = ispectro(z, hl, length=le)
        return x[..., pad : pad + length]

    # 用 trunk 的输出重建音频
    B, S, C, Fq, T, _ = out.shape
    zc = torch.view_as_complex(out.contiguous())
    y_trunk = ispec(zc, seg_len) + xt

    with torch.no_grad():
        y_ref = m(mix)

    diff = (y_trunk - y_ref).abs()
    scale = y_ref.abs().mean() + 1e-9
    print(f"与原始模型的最大相对偏差: {(diff.max()/scale).item():.3e}")
    print(f"平均相对偏差:             {(diff.mean()/scale).item():.3e}")

    # —— 导出 ONNX ——
    print(f"\n导出 ONNX (opset {args.opset}) ...")
    torch.onnx.export(
        trunk,
        (mix, mag),
        args.out,
        input_names=["mix", "mag"],
        output_names=["spec_stems", "time_stems"],
        opset_version=args.opset,
        dynamo=False,
        do_constant_folding=True,
    )
    size = os.path.getsize(args.out) / 1048576
    print(f"成功: {args.out}  {size:.1f} MB")


if __name__ == "__main__":
    main()
