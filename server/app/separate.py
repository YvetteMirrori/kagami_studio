"""Demucs 分轨（https://github.com/adefossez/demucs，MIT），以及把人声再分成主唱 / 和声
（audio-separator，MIT：https://github.com/nomadkaraoke/python-audio-separator，
模型 Mel-Band Roformer Karaoke，aufr33 & viperx）。

分轨要跑几秒到几分钟，所以做成后台任务：
    POST   /api/separate?model=htdemucs&channels=2   上传音频，返回任务 id
    GET    /api/separate/{id}                        查询进度
    GET    /api/separate/{id}/{stem}                 下载某一轨（16 位 WAV，44.1 kHz 立体声）
    DELETE /api/separate/{id}                        取消任务 / 释放结果

结果只放在内存里，只保留最近几个任务。
"""

from __future__ import annotations

import io
import os
import threading
import time
import uuid
import wave
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import Response

# Windows 上 HuggingFace 缓存不能用符号链接时会一直打印警告，不影响使用
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
# Apple 芯片（MPS）上个别算子没实现时退回 CPU 算，而不是直接报错
os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")

router = APIRouter()

SAMPLE_RATE = 44100  # Demucs 模型的采样率；前端按这个采样率上传
MAX_SECONDS = 20 * 60
KEEP_JOBS = 3  # 内存里最多保留几个任务的结果
# htdemucs：一个模型，快；htdemucs_ft：4 个微调模型，人声更干净，慢约 4 倍；
# htdemucs_6s：六轨，多分出吉他和钢琴（钢琴效果一般，串音较多）
# karaoke：输入人声分轨，分成主唱（lead）和和声（backing）
KARAOKE = "karaoke"
MODELS = ("htdemucs", "htdemucs_ft", "htdemucs_6s", KARAOKE)
# 约 870 MB，第一次用时下载到这里
KARAOKE_MODEL = "mel_band_roformer_karaoke_aufr33_viperx_sdr_10.1956.ckpt"
KARAOKE_MODEL_DIR = Path.home() / ".cache" / "audio-separator-models"

_models: dict[str, object] = {}
# GPU 同一时间只跑一个分轨任务；排队的任务状态是 queued
_run_lock = threading.Lock()
_jobs_lock = threading.Lock()


class _Cancelled(Exception):
    pass


@dataclass
class Job:
    id: str
    model: str
    duration: float
    state: str = "queued"  # queued → loading → running → done / error / cancelled
    progress: float = 0.0
    error: str | None = None
    stems: dict[str, bytes] = field(default_factory=dict)
    created: float = field(default_factory=time.time)
    elapsed: float | None = None
    device: str | None = None
    cancel: threading.Event = field(default_factory=threading.Event)

    def status(self) -> dict:
        return {
            "id": self.id,
            "model": self.model,
            "state": self.state,
            "progress": round(self.progress, 3),
            "error": self.error,
            "stems": list(self.stems) if self.state == "done" else [],
            "duration": self.duration,
            "elapsed": None if self.elapsed is None else round(self.elapsed, 2),
            "device": self.device,
        }


_jobs: dict[str, Job] = {}


def _get_model(name: str):
    """懒加载；第一次会从 HuggingFace 下载模型（htdemucs 约 80 MB，htdemucs_ft 约 320 MB，htdemucs_6s 约 55 MB）"""
    if name not in _models:
        from demucs.pretrained import get_model

        model = get_model(name)
        model.eval()
        _models[name] = model
    return _models[name]


def _get_karaoke():
    """懒加载 audio-separator 的卡拉 OK 模型（主唱 / 其他）。不做音量归一化：主唱 + 和声要和原来的人声一样响"""
    if KARAOKE not in _models:
        import logging

        from audio_separator.separator import Separator

        # 只用内存里的数组（separate_numpy），不读写音频文件，用不到 FFmpeg；它的检查在没装 FFmpeg 时会直接报错
        Separator.check_ffmpeg_installed = lambda self: None
        sep = Separator(
            log_level=logging.WARNING,
            model_file_dir=str(KARAOKE_MODEL_DIR),
            output_dir=str(KARAOKE_MODEL_DIR / "out"),
            sample_rate=SAMPLE_RATE,
            normalization_threshold=1.0,  # 只有超过 0 dB 才压下来（本来也会削波）
            amplification_threshold=0.0,
        )
        sep.load_model(model_filename=KARAOKE_MODEL)
        _models[KARAOKE] = sep
    return _models[KARAOKE]


def _run_karaoke(job: Job, mix: np.ndarray) -> dict[str, np.ndarray]:
    """人声 → 主唱 + 和声（都是 (声道, 采样)）。进度按模型处理到第几段算；取消在两段之间生效"""
    from audio_separator.separator.architectures import mdxc_separator

    sep = _get_karaoke()
    job.device = str(getattr(sep, "torch_device", "") or "") or None
    job.state = "running"

    def chunks(iterable, *_args, **_kwargs):
        items = list(iterable)
        for i, x in enumerate(items):
            if job.cancel.is_set():
                raise _Cancelled()
            job.progress = min(0.99, i / max(1, len(items)))
            yield x

    original = mdxc_separator.tqdm
    mdxc_separator.tqdm = chunks  # 只在 _run_lock 里换，同时只有一个任务
    try:
        out = sep.separate_numpy(np.ascontiguousarray(mix.T), SAMPLE_RATE)
    finally:
        mdxc_separator.tqdm = original
    lead = next((v for k, v in out.items() if "vocal" in k.lower() and "back" not in k.lower()), None)
    rest = [v for k, v in out.items() if v is not lead]
    if lead is None or not rest:
        raise RuntimeError(f"模型输出不认识：{list(out)}")
    n = mix.shape[1]
    fit = lambda a: np.pad(a.T, ((0, 0), (0, max(0, n - a.shape[0]))))[:, :n]  # noqa: E731
    return {"lead": fit(lead), "backing": fit(rest[0])}


def best_device() -> str:
    """分轨用的设备：NVIDIA 显卡 → Apple 芯片的 GPU（MPS）→ CPU。
    在 M 系列 Mac 上 MPS 跑 htdemucs 比 CPU 快约 1.8 倍，结果和 CPU 的差别与 CPU 自己两次运行的随机差别相当。
    """
    import torch

    if torch.cuda.is_available():
        return "cuda"
    if torch.backends.mps.is_available():
        return "mps"
    return "cpu"


def _to_wav(channels: np.ndarray, sr: int) -> bytes:
    """(声道, 采样) 的 float → 16 位 PCM WAV"""
    pcm = (np.clip(channels.T, -1.0, 1.0) * 32767).astype("<i2")
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(channels.shape[0])
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(pcm.tobytes())
    return buf.getvalue()


def _run(job: Job, mix: np.ndarray) -> None:
    import torch
    from demucs.apply import apply_model

    with _run_lock:
        if job.cancel.is_set():
            job.state = "cancelled"
            return
        started = time.perf_counter()
        try:
            job.state = "loading"
            if job.model == KARAOKE:
                stems = _run_karaoke(job, mix)
                job.stems = {name: _to_wav(a, SAMPLE_RATE) for name, a in stems.items()}
                job.progress = 1.0
                job.state = "done"
                return
            model = _get_model(job.model)
            device = best_device()
            job.device = device
            job.state = "running"

            # 进度：htdemucs_ft 是 4 个模型依次跑；每个模型把音频切成几秒一段，逐段处理
            length = mix.shape[-1]
            padded = length + 2 * int(0.5 * model.samplerate)  # shifts=1 时两边各补 0.5 秒

            def on_chunk(d: dict) -> None:
                if job.cancel.is_set():
                    raise _Cancelled()
                if d["state"] == "end":
                    seg = int(model.samplerate * float(getattr(model, "segment", 7.8) or 7.8))
                    within = min(1.0, (d["segment_offset"] + seg) / padded)
                    job.progress = min(0.99, (d["model_idx_in_bag"] + within) / d["models"])

            # 声音放在 CPU 上，只把每一段送到 GPU，长歌也不会占满显存
            wav = torch.from_numpy(mix)
            ref = wav.mean(0)
            mean, std = ref.mean(), ref.std() + 1e-8
            with torch.no_grad():
                out = apply_model(
                    model, ((wav - mean) / std)[None], device=device, shifts=1, split=True, overlap=0.25, callback=on_chunk
                )[0]
            out = out * std + mean
            if device == "cuda":
                torch.cuda.empty_cache()
            elif device == "mps":
                torch.mps.empty_cache()
            job.stems = {name: _to_wav(out[i].numpy(), model.samplerate) for i, name in enumerate(model.sources)}
            job.progress = 1.0
            job.state = "done"
        except _Cancelled:
            job.state = "cancelled"
        except Exception as e:  # noqa: BLE001 — 任何错误都要反馈给前端
            job.state = "error"
            job.error = f"分轨失败：{e}"
        finally:
            job.elapsed = time.perf_counter() - started


def _forget_old_jobs() -> None:
    """只保留最近几个任务，释放内存"""
    with _jobs_lock:
        finished = sorted(
            (j for j in _jobs.values() if j.state in ("done", "error", "cancelled")), key=lambda j: j.created
        )
        for j in finished[: max(0, len(finished) - KEEP_JOBS)]:
            del _jobs[j.id]


@router.post("/api/separate")
async def start_separation(
    request: Request,
    model: str = Query("htdemucs"),
    channels: int = Query(2, ge=1, le=2),
):
    """请求体：44.1 kHz float32 小端 PCM，按声道依次排列（先左声道全部，再右声道全部）"""
    if model not in MODELS:
        raise HTTPException(400, f"不支持的模型：{model}")
    body = await request.body()
    if len(body) == 0 or len(body) % (4 * channels) != 0:
        raise HTTPException(400, "请求体必须是 float32 PCM")
    mix = np.frombuffer(body, dtype="<f4").astype(np.float32).reshape(channels, -1)
    if channels == 1:
        mix = np.repeat(mix, 2, axis=0)
    duration = mix.shape[1] / SAMPLE_RATE
    if duration < 1:
        raise HTTPException(400, "音频太短")
    if duration > MAX_SECONDS:
        raise HTTPException(400, "音频太长，最多 20 分钟")

    _forget_old_jobs()
    job = Job(id=uuid.uuid4().hex[:12], model=model, duration=duration)
    with _jobs_lock:
        _jobs[job.id] = job
    threading.Thread(target=_run, args=(job, mix), daemon=True).start()
    return job.status()


def _job(job_id: str) -> Job:
    job = _jobs.get(job_id)
    if job is None:
        raise HTTPException(404, "找不到这个分轨任务（后端可能重启过），请重新分轨")
    return job


@router.get("/api/separate/{job_id}")
def separation_status(job_id: str):
    return _job(job_id).status()


@router.get("/api/separate/{job_id}/{stem}")
def separation_stem(job_id: str, stem: str):
    job = _job(job_id)
    if job.state != "done" or stem not in job.stems:
        raise HTTPException(404, "这一轨还没有准备好")
    return Response(job.stems[stem], media_type="audio/wav")


@router.delete("/api/separate/{job_id}")
def cancel_separation(job_id: str):
    job = _job(job_id)
    job.cancel.set()
    if job.state in ("done", "error", "cancelled"):
        with _jobs_lock:
            _jobs.pop(job_id, None)
    return {"ok": True}
