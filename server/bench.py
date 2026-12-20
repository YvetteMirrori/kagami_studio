"""性能基准：分轨 / 音高。

分轨部分对比不同参数组合的耗时、GPU 利用率和输出质量差异（相对基线）。
音高部分拆开 torchcrepe 推理与后处理的耗时。

用法（在 server 目录下）：
    .venv\\Scripts\\python.exe bench.py --what separate --wav _bench.wav --seconds 60
    .venv\\Scripts\\python.exe bench.py --what pitch    --wav _bench.wav --seconds 60
    .venv\\Scripts\\python.exe bench.py --what separate --model htdemucs
"""

from __future__ import annotations

import argparse
import struct
import threading
import time

import numpy as np
import torch


# ────────────────────────── 工具 ──────────────────────────

def read_wav_stereo(path: str) -> tuple[np.ndarray, int]:
    """(声道, 采样) float32；只支持 16 位 PCM WAV。"""
    with open(path, "rb") as f:
        data = f.read()
    if data[:4] != b"RIFF" or data[8:12] != b"WAVE":
        raise SystemExit("不是 WAV")
    pos, fmt = 12, None
    while pos + 8 <= len(data):
        cid = data[pos:pos + 4]
        size = struct.unpack("<I", data[pos + 4:pos + 8])[0]
        payload = data[pos + 8:pos + 8 + size]
        if cid == b"fmt ":
            fmt = payload
        elif cid == b"data":
            channels = struct.unpack("<H", fmt[2:4])[0]
            sr = struct.unpack("<I", fmt[4:8])[0]
            bits = struct.unpack("<H", fmt[14:16])[0]
            if bits != 16:
                raise SystemExit(f"只支持 16 位，这个是 {bits}")
            pcm = np.frombuffer(payload, dtype="<i2").astype(np.float32) / 32768.0
            return pcm.reshape(-1, channels).T.copy(), sr
        pos += 8 + size + (size & 1)
    raise SystemExit("没有 data 块")


class GpuWatch(threading.Thread):
    """后台采样 GPU 利用率，给每个配置一个真实的平均占用。"""

    def __init__(self, interval: float = 0.2):
        super().__init__(daemon=True)
        self.interval = interval
        self.samples: list[int] = []
        self._stop_evt = threading.Event()

    def run(self) -> None:
        try:
            import pynvml

            pynvml.nvmlInit()
            handle = pynvml.nvmlDeviceGetHandleByIndex(0)
        except Exception:
            return
        while not self._stop_evt.is_set():
            try:
                self.samples.append(pynvml.nvmlDeviceGetUtilizationRates(handle).gpu)
            except Exception:
                pass
            self._stop_evt.wait(self.interval)

    def stop(self) -> float:
        self._stop_evt.set()
        self.join(timeout=2)
        return float(np.mean(self.samples)) if self.samples else float("nan")


def rms_diff(a: np.ndarray, b: np.ndarray) -> float:
    """相对基线的差异（dBFS，越小越接近）。"""
    n = min(a.shape[-1], b.shape[-1])
    d = a[..., :n] - b[..., :n]
    rms = float(np.sqrt(np.mean(d ** 2)))
    return 20 * np.log10(max(rms, 1e-9))


# ────────────────────────── 分轨 ──────────────────────────

CONFIGS = [
    dict(name="baseline",      overlap=0.25, shifts=1, workers=0, half=False, cudnn=False),
    dict(name="cudnn",         overlap=0.25, shifts=1, workers=0, half=False, cudnn=True),
    dict(name="cudnn+ov0.10",  overlap=0.10, shifts=1, workers=0, half=False, cudnn=True),
    dict(name="cudnn+ov0.10+sh0", overlap=0.10, shifts=0, workers=0, half=False, cudnn=True),
    dict(name="cudnn+ov0.10+w2",  overlap=0.10, shifts=1, workers=2, half=False, cudnn=True),
    dict(name="cudnn+ov0.05+sh0", overlap=0.05, shifts=0, workers=0, half=False, cudnn=True),
    dict(name="half",          overlap=0.25, shifts=1, workers=0, half=True,  cudnn=True),
]


def bench_separate(args) -> None:
    from demucs.apply import apply_model
    from demucs.pretrained import get_model

    audio, sr = read_wav_stereo(args.wav)
    if args.seconds > 0:
        audio = audio[:, : int(args.seconds * sr)]
    dur = audio.shape[1] / sr
    print(f"[输入] {dur:.1f} 秒 {sr} Hz {audio.shape[0]} 声道  模型={args.model}\n")

    model = get_model(args.model)
    model.eval()

    mix = torch.from_numpy(np.ascontiguousarray(audio))
    ref = mix.mean(0)
    mean, std = ref.mean(), ref.std()
    x = ((mix - mean) / std)[None]

    baseline_out = None
    rows = []
    wanted = {s.strip() for s in args.configs.split(",") if s.strip()} if args.configs else None

    for cfg in CONFIGS:
        if wanted and cfg["name"] not in wanted:
            continue
        torch.cuda.empty_cache()
        torch.backends.cudnn.benchmark = cfg["cudnn"]

        m = model.half() if cfg["half"] else model.float()
        inp = x.half() if cfg["half"] else x.float()

        watch = GpuWatch()
        watch.start()
        t0 = time.perf_counter()
        try:
            with torch.no_grad():
                out = apply_model(
                    m, inp, device="cuda", shifts=cfg["shifts"], split=True,
                    overlap=cfg["overlap"], num_workers=cfg["workers"], progress=False,
                )[0]
            torch.cuda.synchronize()
        except (RuntimeError, torch.cuda.OutOfMemoryError) as e:
            watch.stop()
            print(f"[{cfg['name']:14}] 失败：{str(e).splitlines()[0][:90]}")
            torch.cuda.empty_cache()
            if cfg["half"]:
                model.float()
            continue
        dt = time.perf_counter() - t0
        util = watch.stop()

        o = out.float() * std + mean
        o = o.cpu().numpy()

        if cfg["name"] == "baseline":
            baseline_out = o
            diff = float("nan")
        elif baseline_out is not None:
            diff = rms_diff(baseline_out, o)
        else:
            diff = float("nan")

        vram = torch.cuda.max_memory_allocated() / 1024 ** 3
        rows.append((cfg["name"], dt, util, diff, vram))
        print(f"[{cfg['name']:14}] {dt:7.2f} s  GPU {util:5.1f}%  差异 {diff:7.1f} dB  峰值显存 {vram:4.2f} GB")

        if cfg["half"]:
            model.float()

    if len(rows) > 1:
        base = rows[0][1]
        print("\n=== 汇总（相对 baseline 的加速比）===")
        for name, dt, util, diff, vram in rows:
            print(f"{name:14} {dt:7.2f} s  {base / dt:4.2f}×  GPU {util:5.1f}%  差异 {diff:7.1f} dB")


# ────────────────────────── 音高 ──────────────────────────

def bench_pitch(args) -> None:
    import librosa
    import torchcrepe

    from app.pitch import CREPE_SR, FMAX, FMIN, HOP, _drop_short, _fix_octave_low, _quiet

    audio, sr = read_wav_stereo(args.wav)
    mono = audio.mean(axis=0)
    if args.seconds > 0:
        mono = mono[: int(args.seconds * sr)]
    dur = len(mono) / sr
    print(f"[输入] {dur:.1f} 秒 {sr} Hz → CREPE {CREPE_SR} Hz\n")

    t0 = time.perf_counter()
    sig = librosa.resample(mono, orig_sr=sr, target_sr=CREPE_SR)
    t_resample = time.perf_counter() - t0

    for model_name in [m.strip() for m in args.models.split(",") if m.strip()]:
        t0 = time.perf_counter()
        a = torch.from_numpy(np.ascontiguousarray(sig, dtype=np.float32))[None]
        with torch.no_grad():
            f0, periodicity = torchcrepe.predict(
                a, CREPE_SR, HOP, FMIN, FMAX,
                model=model_name, decoder=torchcrepe.decode.viterbi,
                return_periodicity=True, batch_size=2048, device="cuda", pad=True,
            )
        torch.cuda.synchronize()
        t_crepe = time.perf_counter() - t0

        t0 = time.perf_counter()
        periodicity_np = torchcrepe.filter.median(periodicity, 3)[0].numpy()
        f0_np = f0[0].numpy()
        n = min(len(f0_np), len(periodicity_np))
        f0_np, periodicity_np = f0_np[:n], periodicity_np[:n]
        voiced = (periodicity_np >= 0.3) & ~_quiet(sig, n)
        midi = 69 + 12 * np.log2(np.maximum(f0_np, 1e-6) / 440.0)
        cents = np.where(voiced, np.round(midi * 100), 0).astype(int)
        t_pre = time.perf_counter() - t0

        t0 = time.perf_counter()
        cents2 = _fix_octave_low(sig, cents)
        t_octave = time.perf_counter() - t0

        t0 = time.perf_counter()
        _drop_short(cents2, 3)
        t_drop = time.perf_counter() - t0

        total = t_resample + t_crepe + t_pre + t_octave + t_drop
        print(f"[{model_name:6}] 总 {total:6.2f} s  （重采样 {t_resample:.2f} / "
              f"torchcrepe {t_crepe:.2f} / 预处理 {t_pre:.2f} / "
              f"八度修正 {t_octave:.2f} / 去碎段 {t_drop:.2f}）  {total / dur:4.2f}× 实时")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--what", default="separate", choices=["separate", "pitch"])
    ap.add_argument("--wav", required=True)
    ap.add_argument("--seconds", type=float, default=60.0)
    ap.add_argument("--model", default="htdemucs_6s")
    ap.add_argument("--configs", default="", help="只跑这些配置名，逗号分隔")
    ap.add_argument("--models", default="full,tiny", help="音高要对比的 CREPE 模型（这个版本只支持 full / tiny）")
    args = ap.parse_args()

    if not torch.cuda.is_available():
        raise SystemExit("CUDA 不可用")
    print(f"[GPU] {torch.cuda.get_device_name(0)}\n")
    (bench_separate if args.what == "separate" else bench_pitch)(args)


if __name__ == "__main__":
    main()
