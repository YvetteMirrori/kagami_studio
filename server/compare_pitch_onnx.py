"""用真实人声对比「torchcrepe + torch」和「ONNX Runtime」两条音高识别路径。

测的是最终产物 —— analyze_pitch 返回的 cents 数组，不是中间张量。

关键：torchcrepe 解码里的 dither() 会加随机噪声，所以 **torch 自己跑两次也不一样**。
因此判断标准不是「两者完全相同」，而是「ONNX 与 torch 的差距，和 torch 自己两次的差距
在同一量级」—— 那样才能说明导出没有引入额外误差。

用法：
    .venv\\Scripts\\python.exe compare_pitch_onnx.py
    .venv\\Scripts\\python.exe compare_pitch_onnx.py --wav _ref/ref60/vocals.wav --seconds 30
"""

from __future__ import annotations

import argparse
import time

import numpy as np
import torch
import torchcrepe

from app.pitch import (
    CREPE_SR,
    HOP,
    HOP_SECONDS,
    VOICED,
    _drop_short,
    _fix_octave_low,
    _quiet,
)


def read_wav(path: str, seconds: float) -> tuple[np.ndarray, int]:
    import soundfile as sf

    audio, sr = sf.read(path, always_2d=True, dtype="float32")
    if audio.shape[1] > 1:
        audio = audio.mean(axis=1)
    else:
        audio = audio[:, 0]
    if seconds > 0:
        audio = audio[: int(sr * seconds)]
    return audio, sr


def preprocess_np(audio: np.ndarray, hop: int) -> np.ndarray:
    """numpy 版分帧 + 逐帧归一化（要和 torchcrepe.core.preprocess 完全一致）"""
    win = 1024
    total = 1 + int(len(audio) // hop)
    padded = np.pad(audio.astype(np.float32), (win // 2, win // 2))
    idx = np.arange(total)[:, None] * hop + np.arange(win)[None, :]
    frames = padded[idx]
    frames -= frames.mean(axis=1, keepdims=True)
    # torch.std 是无偏（n-1），np.std 默认有偏（n）—— 不写 ddof=1 会差 1e-3
    sd = frames.std(axis=1, keepdims=True, ddof=1)
    frames /= np.maximum(np.float32(1e-10), sd)
    return frames


def run_torch(signal: np.ndarray, model: str, device: str):
    audio = torch.from_numpy(np.ascontiguousarray(signal, dtype=np.float32))[None]
    with torch.no_grad():
        f0, periodicity = torchcrepe.predict(
            audio,
            CREPE_SR,
            HOP,
            60.0,
            1400.0,
            model=model,
            decoder=torchcrepe.decode.viterbi,
            return_periodicity=True,
            batch_size=2048,
            device=device,
            pad=True,
        )
    return f0[0].cpu().numpy(), periodicity[0].cpu().numpy()


def run_onnx(signal: np.ndarray, onnx_path: str):
    import onnxruntime as ort

    frames = preprocess_np(signal, HOP)
    sess = ort.InferenceSession(onnx_path, providers=["CPUExecutionProvider"])
    prob = sess.run(None, {"frames": frames})[0]

    # postprocess 这一步是纯数学，直接复用 torchcrepe 的实现（真迁移时改成 numpy）
    p = torch.from_numpy(prob.copy()).reshape(1, -1, 360).transpose(1, 2)
    f0, per = torchcrepe.core.postprocess(
        p,
        60.0,
        1400.0,
        torchcrepe.decode.viterbi,
        return_periodicity=True,
    )
    return f0[0].numpy(), per[0].numpy()


def finish(signal: np.ndarray, f0: np.ndarray, per: np.ndarray) -> np.ndarray:
    """走 analyze_pitch 剩下的那几步，得到最终的 cents

    signal 必须是已经重采样到 16 kHz 的 —— analyze_pitch 是先重采样再 predict，
    这里如果晚一步重采样，_quiet 按 HOP 算的窗口就会越界。
    """
    periodicity = torchcrepe.filter.median(torch.from_numpy(per)[None], 3)[0].numpy()
    f0 = f0[: len(periodicity)]
    periodicity = periodicity[: len(f0)]
    voiced = (periodicity >= VOICED) & ~_quiet(signal, len(f0))
    midi = 69 + 12 * np.log2(np.maximum(f0, 1e-6) / 440.0)
    cents = np.where(voiced, np.round(midi * 100), 0).astype(int)
    cents = _fix_octave_low(signal, cents)
    return _drop_short(cents, 3)


def stats(a: np.ndarray, b: np.ndarray, label: str) -> None:
    both = (a != 0) & (b != 0)
    if not both.any():
        print(f"  {label}: 没有共同的有声帧")
        return
    d = np.abs(a[both].astype(int) - b[both].astype(int))
    same = int((a == b).sum())
    print(
        f"  {label}: 有声帧 {int(both.sum())}  完全相同 {same}/{len(a)} ({100*same/len(a):.1f}%)  "
        f"音分差 中位 {np.median(d):.1f} / 90% {np.percentile(d, 90):.1f} / 最大 {d.max()}"
    )


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--wav", default="_ref/ref60/vocals.wav")
    ap.add_argument("--seconds", type=float, default=30.0)
    ap.add_argument("--model", default="full", choices=["tiny", "full"])
    args = ap.parse_args()

    signal, sr = read_wav(args.wav, args.seconds)
    print(f"素材 {args.wav}  {len(signal)/sr:.1f} 秒 @ {sr} Hz")
    print(f"模型 {args.model}")

    # 和 analyze_pitch 一致：先统一重采样到 16 kHz，两条路用同一份数据
    if sr != CREPE_SR:
        import librosa

        signal = librosa.resample(signal, orig_sr=sr, target_sr=CREPE_SR)
        sr = CREPE_SR

    onnx_path = f"crepe_{args.model}.onnx"
    cuda = torch.cuda.is_available()
    device = "cuda" if cuda else "cpu"

    # torch 跑两次 —— 这一步给出「dither 带来的固有抖动」基线
    t0 = time.time()
    f0_a, per_a = run_torch(signal, args.model, device)
    t_torch = time.time() - t0
    t0 = time.time()
    f0_b, per_b = run_torch(signal, args.model, device)
    print(f"\ntorch（{device}）单次 {t_torch:.2f} s")

    # 同一平台对比：torch 强制走 CPU，和 ONNX 的 CPU 才有可比性
    t0 = time.time()
    f0_cpu, per_cpu = run_torch(signal, args.model, "cpu")
    t_torch_cpu = time.time() - t0
    print(f"torch（cpu）单次 {t_torch_cpu:.2f} s")

    t0 = time.time()
    f0_c, per_c = run_onnx(signal, onnx_path)
    t_onnx = time.time() - t0
    print(f"ONNX（CPU）单次 {t_onnx:.2f} s")

    ca = finish(signal, f0_a, per_a)
    cb = finish(signal, f0_b, per_b)
    cc = finish(signal, f0_c, per_c)
    cd = finish(signal, f0_cpu, per_cpu)

    print("\n=== 基线：torch 自己跑两次 ===")
    stats(ca, cb, "torch vs torch")

    print("\n=== 待测：ONNX vs torch（同为 CPU）===")
    stats(cd, cc, "torch-cpu vs ONNX")
    if cuda:
        print("\n=== 如果这台机器有显卡 ===")
        stats(ca, cc, "torch-cuda vs ONNX")

    # 再直接比一次原始频率（不经过 cents 取整），看模型本身
    n = min(len(f0_a), len(f0_c))
    v = (f0_a[:n] > 60) & (f0_c[:n] > 60)
    if v.any():
        hz = np.abs(f0_a[:n][v] - f0_c[:n][v])
        print(f"\n  原始频率（有声帧）: 中位 {np.median(hz):.4f} Hz 90% {np.percentile(hz,90):.4f} 最大 {hz.max():.4f}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
