"""kagami_studio 后端：音频分析（速度、和弦、瞬变、人声音高）和分轨（Demucs、主唱 / 和声）。

启动（在 server 目录下）：
    Windows：      .venv\\Scripts\\python -m uvicorn app.main:app --port 8000
    macOS / Linux：.venv/bin/python -m uvicorn app.main:app --port 8000
"""

from __future__ import annotations

import os
import threading
import time
from pathlib import Path

import numpy as np
from fastapi import FastAPI, HTTPException, Query, Request

from .separate import router as separate_router

app = FastAPI(title="kagami_studio server")
app.include_router(separate_router)

# 模型只加载一次；GPU 同一时间只跑一个任务
_model_lock = threading.Lock()
_beat_model = None
_device = None


def _get_beat_model():
    """懒加载 Beat This!（https://github.com/CPJKU/beat_this，MIT）。第一次会自动下载模型文件。"""
    global _beat_model, _device
    if _beat_model is None:
        import torch
        from beat_this.inference import Audio2Beats

        # Beat This! 模型小，在 Apple 芯片上 MPS 反而比 CPU 慢（30 秒片段约 2.7 秒对 0.5 秒），所以只用 CUDA 或 CPU
        _device = "cuda" if torch.cuda.is_available() else "cpu"
        _beat_model = Audio2Beats(checkpoint_path="final0", device=_device, dbn=False)
    return _beat_model


@app.get("/api/ping")
def ping():
    """很轻的存活检查（不加载 torch）：桌面版启动器用它判断是不是已经开着了"""
    return {"app": "kagami_studio"}


@app.get("/api/health")
def health():
    import torch

    return {
        "ok": True,
        "cuda": torch.cuda.is_available(),
        "mps": torch.backends.mps.is_available(),
        "gpu": torch.cuda.get_device_name(0) if torch.cuda.is_available() else None,
        "beat_model_loaded": _beat_model is not None,
    }


MAX_SECONDS = 20 * 60


async def _read_pcm(request: Request, sr: int) -> np.ndarray:
    """请求体：单声道 float32 小端 PCM；sr 是它的采样率"""
    body = await request.body()
    if len(body) == 0 or len(body) % 4 != 0:
        raise HTTPException(400, "请求体必须是 float32 PCM")
    signal = np.frombuffer(body, dtype="<f4").astype(np.float32)
    duration = len(signal) / sr
    if duration < 2:
        raise HTTPException(400, "音频太短，至少需要 2 秒")
    if duration > MAX_SECONDS:
        raise HTTPException(400, "音频太长，最多 20 分钟")
    return signal


@app.post("/api/analyze/beats")
async def analyze_beats(request: Request, sr: int = Query(..., ge=8000, le=192000)):
    """返回每一拍和每个小节首拍（downbeat）的时间（秒）。速度轨道由前端根据拍点计算，
    这样调整平滑程度时不用重新分析。
    """
    signal = await _read_pcm(request, sr)
    duration = len(signal) / sr

    def run():
        with _model_lock:
            model = _get_beat_model()
            started = time.perf_counter()
            beats, downbeats = model(signal, sr)
            return beats, downbeats, time.perf_counter() - started

    # 推理是同步的，放到线程里，避免卡住事件循环
    from starlette.concurrency import run_in_threadpool

    beats, downbeats, elapsed = await run_in_threadpool(run)
    return {
        "beats": [round(float(t), 4) for t in beats],
        "downbeats": [round(float(t), 4) for t in downbeats],
        "duration": duration,
        "device": _device,
        "elapsed": round(elapsed, 3),
    }


@app.post("/api/analyze/chords")
async def analyze_chords_endpoint(request: Request, sr: int = Query(..., ge=8000, le=192000)):
    """和弦识别（librosa 色度 + 模板 + Viterbi，见 chords.py）。返回每段和弦的起止时间、名称和全曲的调。"""
    signal = await _read_pcm(request, sr)

    def run():
        from .chords import analyze_chords

        started = time.perf_counter()
        result = analyze_chords(signal, sr)
        result["elapsed"] = round(time.perf_counter() - started, 3)
        return result

    from starlette.concurrency import run_in_threadpool

    return await run_in_threadpool(run)


# 瞬变分析的时间分辨率：22.05 kHz 下 128 个采样约 5.8 毫秒
ONSET_HOP = 128


@app.post("/api/analyze/onsets")
async def analyze_onsets(request: Request, sr: int = Query(..., ge=8000, le=192000)):
    """瞬变（音头）检测，用 librosa（ISC 许可）。

    返回每个瞬变的时间（已回退到起音开始的位置，适合当 Flex 标记）和强度（0~1）。
    灵敏度由前端按强度筛选，所以调灵敏度时不用重新分析。
    """
    signal = await _read_pcm(request, sr)

    def run():
        import librosa

        started = time.perf_counter()
        env = librosa.onset.onset_strength(y=signal, sr=sr, hop_length=ONSET_HOP)
        peak = float(env.max()) or 1.0
        env = env / peak
        frames = librosa.onset.onset_detect(
            onset_envelope=env, sr=sr, hop_length=ONSET_HOP, normalize=False, delta=0.02, backtrack=False
        )
        strengths = env[frames]
        starts = librosa.onset.onset_backtrack(frames, env)
        times = librosa.frames_to_time(starts, sr=sr, hop_length=ONSET_HOP)
        return times, strengths, time.perf_counter() - started

    from starlette.concurrency import run_in_threadpool

    times, strengths, elapsed = await run_in_threadpool(run)
    # 回退后可能有两个瞬变落到同一位置，只保留强的那个
    onsets: dict[float, float] = {}
    for t, s in zip(times, strengths):
        key = round(float(t), 4)
        onsets[key] = max(onsets.get(key, 0.0), round(float(s), 3))
    return {
        "onsets": [{"time": t, "strength": s} for t, s in sorted(onsets.items())],
        "duration": len(signal) / sr,
        "elapsed": round(elapsed, 3),
    }


@app.post("/api/analyze/pitch")
async def analyze_pitch_endpoint(request: Request, sr: int = Query(..., ge=8000, le=192000)):
    """人声音高线（torchcrepe，见 pitch.py）。返回每 hop 秒一个 MIDI 音分（0 = 不是人声）。"""
    signal = await _read_pcm(request, sr)

    def run():
        from .pitch import analyze_pitch

        started = time.perf_counter()
        with _model_lock:
            result = analyze_pitch(signal, sr)
        result["elapsed"] = round(time.perf_counter() - started, 3)
        result["duration"] = len(signal) / sr
        return result

    from starlette.concurrency import run_in_threadpool

    return await run_in_threadpool(run)


# 桌面版（desktop/）：前端打包好的文件由后端直接提供，网页和接口同一个地址，不需要 Vite
_web_dir = os.environ.get("KAGAMI_WEB_DIR")
if _web_dir and Path(_web_dir).is_dir():
    from fastapi.staticfiles import StaticFiles

    app.mount("/", StaticFiles(directory=_web_dir, html=True), name="web")
