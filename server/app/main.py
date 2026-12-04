"""kagami_studio 后端：需要 PyTorch 的音频分析（速度分析，以后还有 Demucs 分轨）。

启动（在 server 目录下）：
    .venv\\Scripts\\python -m uvicorn app.main:app --port 8000
"""

from __future__ import annotations

import threading
import time

import numpy as np
from fastapi import FastAPI, HTTPException, Query, Request

app = FastAPI(title="kagami_studio server")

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

        _device = "cuda" if torch.cuda.is_available() else "cpu"
        _beat_model = Audio2Beats(checkpoint_path="final0", device=_device, dbn=False)
    return _beat_model


@app.get("/api/health")
def health():
    import torch

    return {
        "ok": True,
        "cuda": torch.cuda.is_available(),
        "gpu": torch.cuda.get_device_name(0) if torch.cuda.is_available() else None,
        "beat_model_loaded": _beat_model is not None,
    }


MAX_SECONDS = 20 * 60


@app.post("/api/analyze/beats")
async def analyze_beats(request: Request, sr: int = Query(..., ge=8000, le=192000)):
    """请求体：单声道 float32 小端 PCM；sr 是它的采样率。

    返回每一拍和每个小节首拍（downbeat）的时间（秒）。速度轨道由前端根据拍点计算，
    这样调整平滑程度时不用重新分析。
    """
    body = await request.body()
    if len(body) == 0 or len(body) % 4 != 0:
        raise HTTPException(400, "请求体必须是 float32 PCM")
    signal = np.frombuffer(body, dtype="<f4").astype(np.float32)
    duration = len(signal) / sr
    if duration < 2:
        raise HTTPException(400, "音频太短，至少需要 2 秒")
    if duration > MAX_SECONDS:
        raise HTTPException(400, "音频太长，最多 20 分钟")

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
