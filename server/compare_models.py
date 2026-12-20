"""生成模型对比试听材料：同一段音频分别用 4 个模型分离，输出到同一目录。

对比对象：
  A  htdemucs_6s     109 MB  6 轨  全频     （PC 后端现用）
  B  Spleeter 2-stem  37 MB  2 轨  ≤11 kHz  （sherpa-onnx 转换版）
  C  UVR MDX 28 MB    28 MB  2 轨  全频
  D  UVR Inst_HQ_3    64 MB  2 轨  全频

用法：
    .venv\\Scripts\\python.exe compare_models.py --wav in.wav --out F:\\对比
"""

from __future__ import annotations

import argparse
import os
import time

import numpy as np
import soundfile as sf
import torch

import sherpa_onnx as so


def load_mono_stereo(path: str):
    audio, sr = sf.read(path, always_2d=True, dtype="float32")
    assert sr == 44100, f"需要 44.1 kHz，实际 {sr}"
    return np.ascontiguousarray(audio.T)          # (2, N)


def save(path: str, data: np.ndarray, sr: int = 44100) -> np.ndarray:
    """data: (2, N) 或 (N, 2)，写 16bit WAV 并回报 RMS"""
    arr = data.T if data.ndim == 2 and data.shape[0] in (1, 2) else data
    os.makedirs(os.path.dirname(path), exist_ok=True)
    peak = float(np.abs(arr).max())
    # 只做「防止削波」的整体缩放，不做响度归一化——否则听不出模型间的电平差异
    gain = 1.0 if peak <= 0.999 else 0.999 / peak
    sf.write(path, (arr * gain).astype(np.float32), sr, subtype="PCM_16")
    rms = float(np.sqrt((arr ** 2).mean()))
    return rms, peak, gain


def run_demucs(wav: torch.Tensor, out_dir: str):
    from demucs.apply import apply_model
    from demucs.pretrained import get_model

    bag = get_model("htdemucs_6s")
    bag.eval()
    t0 = time.time()
    with torch.no_grad():
        stems = apply_model(bag, wav, shifts=0, overlap=0.25, transition_power=1.0, progress=False)
    dt = time.time() - t0
    names = bag.models[0].sources
    info = {}
    for i, name in enumerate(names):
        arr = stems[0, i].numpy()
        info[name] = save(os.path.join(out_dir, "A_htdemucs_6s", f"{name}.wav"), arr)
    return dt, info


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--wav", required=True, help="44.1kHz 立体声 WAV（30 秒左右）")
    ap.add_argument("--out", required=True)
    ap.add_argument("--spleeter-dir", default=r"_spleeter\sherpa-onnx-spleeter-2stems-fp16")
    ap.add_argument("--uvr-small", default=r"D:\Code\DSH\kagami_studio\UVR_MDXNET_1_9703.onnx")
    ap.add_argument("--uvr-hq", default=r"D:\Code\DSH\kagami_studio\UVR-MDX-NET-Inst_HQ_3.onnx")
    args = ap.parse_args()

    out = args.out
    wav_np = load_mono_stereo(args.wav)
    dur = wav_np.shape[1] / 44100
    print(f"输入 {dur:.2f} 秒  形状 {wav_np.shape}")

    rms, peak, gain = save(os.path.join(out, "0_原曲.wav"), wav_np)
    print(f"原曲: RMS {rms:.4f} 峰值 {peak:.3f}" + (f"  缩放 {gain:.3f}" if gain < 1 else ""))

    # —— A: htdemucs_6s ——
    print("\n[A] htdemucs_6s …")
    wav = torch.from_numpy(wav_np[None].copy())
    dt, info = run_demucs(wav, out)
    print(f"  用时 {dt:.1f} 秒  RTF {dt/dur:.2f}")
    for k, (r, p, g) in info.items():
        print(f"    {k:8} RMS {r:.4f} 峰值 {p:.3f}")

    # —— B: Spleeter ——
    print("\n[B] Spleeter 2-stem …")
    voc = os.path.join(args.spleeter_dir, "vocals.fp16.onnx")
    acc = os.path.join(args.spleeter_dir, "accompaniment.fp16.onnx")
    cfg = so.OfflineSourceSeparationConfig(
        model=so.OfflineSourceSeparationModelConfig(
            spleeter=so.OfflineSourceSeparationSpleeterModelConfig(vocals=voc, accompaniment=acc),
            num_threads=4))
    sd = so.OfflineSourceSeparation(cfg)
    t0 = time.time()
    o = sd.process(44100, np.ascontiguousarray(wav_np))
    dt = time.time() - t0
    print(f"  用时 {dt:.1f} 秒  RTF {dt/dur:.2f}")
    stems_np = []
    for name, stem in zip(["vocals", "accompaniment"], o.stems):
        arr = np.array(np.asarray(stem.data), dtype=np.float32, copy=True)
        # sherpa 的 Spleeter 在 iSTFT 起始处有几个巨大的伪影采样（|x| 上万），
        # 只在最初/最后几十个点上，清掉即可，不影响听感
        E = 4096
        arr[:, :E] = 0
        arr[:, -E:] = 0
        stems_np.append(arr)
    # 同一模型的两个 stem 用同一个增益，保证它们之间的电平关系不变
    mix_rms = float(np.sqrt((wav_np ** 2).mean()))
    sum_rms = float(np.sqrt(((stems_np[0] + stems_np[1]) ** 2).mean())) + 1e-9
    gain = mix_rms / sum_rms
    print(f"  统一增益 {gain:.3f}（让两轨之和的音量与输入相当）")
    for name, arr in zip(["vocals", "accompaniment"], stems_np):
        r, p, g = save(os.path.join(out, "B_spleeter", f"{name}.wav"), arr * gain)
        print(f"    {name:12} RMS {r:.4f} 峰值 {p:.3f}")

    # —— C/D: UVR ——
    for tag, model_path, folder in [
        ("C", args.uvr_small, "C_uvr_28mb"),
        ("D", args.uvr_hq, "D_uvr_hq3"),
    ]:
        if not os.path.exists(model_path):
            print(f"\n[{tag}] 跳过（找不到 {model_path}）")
            continue
        print(f"\n[{tag}] {os.path.basename(model_path)} …")
        cfg = so.OfflineSourceSeparationConfig(
            model=so.OfflineSourceSeparationModelConfig(
                uvr=so.OfflineSourceSeparationUvrModelConfig(model=model_path),
                num_threads=4))
        sd = so.OfflineSourceSeparation(cfg)
        t0 = time.time()
        o = sd.process(44100, np.ascontiguousarray(wav_np))
        dt = time.time() - t0
        print(f"  用时 {dt:.1f} 秒  RTF {dt/dur:.2f}")
        for i, stem in enumerate(o.stems):
            arr = np.asarray(stem.data)
            name = ["vocals", "instrumental"][i] if i < 2 else f"stem{i}"
            r, p, g = save(os.path.join(out, folder, f"{name}.wav"), arr)
            print(f"    {name:12} RMS {r:.4f} 峰值 {p:.3f}")

    print(f"\n全部输出到 {os.path.abspath(out)}")


if __name__ == "__main__":
    main()
