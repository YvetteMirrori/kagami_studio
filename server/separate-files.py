"""把一首歌丢给后端做分轨，把六轨结果存成 WAV 供试听。

用法（在 server 目录下）：
    .venv\\Scripts\\python.exe separate-files.py --input "F:\\Mp3\\某首歌.flac" --out "F:\\kagami-stems"
    .venv\\Scripts\\python.exe separate-files.py --input a.mp3 --input b.flac --out F:\\kagami-stems

输出：<out>\\<歌名>\\01_vocals.wav ... 06_piano.wav，外加 _原曲.wav 便于对照。
"""

from __future__ import annotations

import argparse
import json
import time
import urllib.error
import urllib.request
from pathlib import Path

import numpy as np

SR = 44100
STEM_ORDER = ["vocals", "drums", "bass", "guitar", "piano", "other"]
STEM_LABELS = {
    "vocals": "人声",
    "drums": "鼓",
    "bass": "贝斯",
    "guitar": "吉他",
    "piano": "钢琴",
    "other": "其他（合成器、弦乐、残留）",
}


def http(method: str, url: str, body: bytes | None = None, timeout: float = 900.0):
    req = urllib.request.Request(url, data=body, method=method)
    if body is not None:
        req.add_header("Content-Type", "application/octet-stream")
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status, r.read()


def load_audio(path: Path) -> tuple[np.ndarray, int]:
    """读任意音频 → (2, N) float32，保持原始采样率。"""
    import soundfile as sf

    data, sr = sf.read(str(path), always_2d=True, dtype="float32")
    if data.shape[1] == 1:
        data = np.repeat(data, 2, axis=1)
    elif data.shape[1] > 2:
        data = data[:, :2]
    return np.ascontiguousarray(data.T), sr


def separate(base: str, mono_stereo: np.ndarray, sr: int, model: str) -> tuple[str, float]:
    import librosa

    if sr != SR:
        chans = [librosa.resample(np.ascontiguousarray(mono_stereo[c]), orig_sr=sr, target_sr=SR) for c in range(2)]
        audio = np.stack(chans)
    else:
        audio = mono_stereo
    planar = np.ascontiguousarray(audio, dtype="<f4").tobytes()

    up_mb = len(planar) / 1048576
    t0 = time.perf_counter()
    _, raw = http("POST", f"{base}/api/separate?model={model}&channels=2", planar)
    job = json.loads(raw)
    up_s = time.perf_counter() - t0

    while job["state"] not in ("done", "error", "cancelled"):
        time.sleep(0.5)
        _, raw = http("GET", f"{base}/api/separate/{job['id']}")
        job = json.loads(raw)
    if job["state"] != "done":
        raise RuntimeError(f"分轨失败：{job.get('error')}")

    return job["id"], up_s


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", action="append", required=True)
    ap.add_argument("--out", default=r"F:\kagami-stems")
    ap.add_argument("--base", default="http://127.0.0.1:18765")
    ap.add_argument("--model", default="htdemucs_6s")
    args = ap.parse_args()

    base = args.base.rstrip("/")
    out_root = Path(args.out)
    out_root.mkdir(parents=True, exist_ok=True)

    for item in args.input:
        src = Path(item)
        if not src.exists():
            print(f"[跳过] 不存在：{src}")
            continue
        print(f"\n===== {src.name} =====")
        audio, sr = load_audio(src)
        # 统一到 44.1 kHz：这是 demucs 的工作采样率，输出也是这个，
        # 原曲也按这个存，A/B 对照才公平（素材里有 96 kHz 高解析 FLAC）。
        if sr != SR:
            import librosa

            audio = np.stack(
                [librosa.resample(np.ascontiguousarray(audio[c]), orig_sr=sr, target_sr=SR) for c in range(audio.shape[0])]
            )
            sr = SR
        dur = audio.shape[1] / sr
        print(f"  {dur:.1f} 秒  {sr} Hz  {audio.shape[0]} 声道")

        job_id, up_s = separate(base, audio, sr, args.model)
        t_start = time.perf_counter()
        _, raw = http("GET", f"{base}/api/separate/{job_id}")
        job = json.loads(raw)
        infer_s = float(job.get("elapsed") or 0)

        dst = out_root / src.stem
        dst.mkdir(parents=True, exist_ok=True)

        # 原曲也存一份，方便 A/B 对照
        import soundfile as sf

        sf.write(str(dst / "_原曲.wav"), audio.T, sr, subtype="PCM_16")

        got = []
        for i, stem in enumerate(STEM_ORDER, 1):
            if stem not in job["stems"]:
                continue
            _, wav = http("GET", f"{base}/api/separate/{job_id}/{stem}")
            p = dst / f"{i:02d}_{stem}.wav"
            p.write_bytes(wav)
            got.append(f"{STEM_LABELS[stem]}({stem}) {len(wav)/1048576:.1f}MB")
        http("DELETE", f"{base}/api/separate/{job_id}")

        print(f"  上传 {up_s:.1f}s  推理 {infer_s:.2f}s  device={job.get('device')}  {infer_s/dur*100:.0f}% 实时")
        print(f"  -> {dst}")
        for g in got:
            print(f"     {g}")

    print(f"\n全部输出在：{out_root}")


if __name__ == "__main__":
    main()
