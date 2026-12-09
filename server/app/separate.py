"""Demucs 分轨（https://github.com/adefossez/demucs，MIT）。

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
MODELS = ("htdemucs", "htdemucs_ft", "htdemucs_6s")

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


def get_model(name: str):
    """懒加载；第一次会从 HuggingFace 下载模型（htdemucs 约 80 MB，htdemucs_ft 约 320 MB，htdemucs_6s 约 55 MB）

    先按离线试：模型已经缓存过时 2.5 秒就能加载完。走联网检查的话，HuggingFace
    连不上会重试 5 次、每次等到 socket 超时，实测 **161 秒** —— 用户在平板上点完
    「一键扒歌」干等两分半，就是在等这个。
    离线失败再加回联网，让第一次使用能正常下载。
    """
    if name in _models:
        return _models[name]

    from demucs.pretrained import get_model as load_demucs_model
    from huggingface_hub import constants as hf_constants

    saved_offline = hf_constants.HF_HUB_OFFLINE
    try:
        hf_constants.HF_HUB_OFFLINE = True
        model = load_demucs_model(name)
    except Exception:
        hf_constants.HF_HUB_OFFLINE = saved_offline
        model = load_demucs_model(name)
    finally:
        hf_constants.HF_HUB_OFFLINE = saved_offline

    model.eval()
    _models[name] = model
    return _models[name]


# 兼容原来的私有名字
_get_model = get_model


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


#: 模型名 → 打包进来的 ONNX 文件。
#:
#: ``files``  每个文件是一个 trunk
#: ``pick``   第 i 个文件负责哪个源；None 表示这个文件输出全部源
#:
#: htdemucs_ft 是 4 个微调模型的 bag，权重是**独热**的：
#:     [[1,0,0,0], [0,1,0,0], [0,0,1,0], [0,0,0,1]]
#: 也就是第 i 个模型只贡献第 i 个源（drums / bass / other / vocals）。
#: 所以每个模型只需要重建它自己那一轨 —— iSTFT 的工作量直接减到 1/4。
_ONNX_MODELS: dict[str, dict] = {
    "htdemucs": {"files": ["htdemucs_trunk.onnx"], "pick": None},
    "htdemucs_ft": {
        "files": [f"htdemucs_ft_trunk{i}.onnx" for i in range(4)],
        "pick": (0, 1, 2, 3),
    },
    "htdemucs_6s": {"files": ["htdemucs6s_trunk.onnx"], "pick": None},
}

_onnx_sessions: dict[str, object] = {}
_onnx_lock = threading.Lock()


def _onnx_dir() -> Path:
    """ONNX 模型目录。查找逻辑收在 model_paths 里（四个模型共用一份）。"""
    from .model_paths import model_dir

    return model_dir()


def _onnx_plan(model_name: str) -> list[tuple[Path, int | None]] | None:
    """返回 [(模型文件, 只重建这个源或 None), ...]；缺任何一个文件就返回 None。

    必须**全部文件都在**才走 ONNX —— 缺一个就整体退回 torch，
    免得 htdemucs_ft 少一个子模型时悄悄输出一条错误的轨。
    """
    spec = _ONNX_MODELS.get(model_name)
    if not spec:
        return None
    base = _onnx_dir()
    plan: list[tuple[Path, int | None]] = []
    for i, name in enumerate(spec["files"]):
        path = base / name
        if not path.is_file():
            return None
        plan.append((path, None if spec["pick"] is None else spec["pick"][i]))
    return plan


def _onnx_session(path: Path):
    """同一个模型只加载一次（加载 100 MB 要几秒，不能每次分轨都重来）。"""
    key = str(path)
    with _onnx_lock:
        session = _onnx_sessions.get(key)
        if session is None:
            from .demucs_onnx import load_session

            # 线程数交给 onnxruntime 自己按核心数决定
            session = load_session(path, threads=0)
            _onnx_sessions[key] = session
        return session


def _run_onnx(job: Job, mix: np.ndarray, plan: list[tuple[Path, int | None]]) -> None:
    """ONNX 版分轨。

    和 torch 版走同一套流程：标准化 → 分离 → 反标准化 → 出 WAV。
    标准化用的是单声道参考的均值和标准差，两边必须一致，否则电平会有差异。

    ``plan`` 里每一项是一个 trunk；``pick`` 非空时只取它负责的那个源
    （htdemucs_ft 的 4 个微调模型就是这种情况）。
    """
    from .demucs_onnx import separate as onnx_separate

    started = time.perf_counter()
    try:
        job.state = "loading"
        sessions = [(path, pick, _onnx_session(path)) for path, pick in plan]
        job.device = "onnx-cpu"
        job.state = "running"

        ref = mix.mean(0)
        mean = float(ref.mean())
        std = float(ref.std() + 1e-8)
        norm = (mix - mean) / std

        total_files = len(sessions)
        stems: dict[str, bytes] = {}
        for i, (_path, pick, session) in enumerate(sessions):
            def on_chunk(done: int, total: int, i: int = i) -> None:
                if job.cancel.is_set():
                    raise _Cancelled()
                # 多个模型时按「第几个模型 + 内部进度」折算总进度
                within = done / max(1, total)
                job.progress = min(0.99, (i + within) / total_files)

            only = None if pick is None else {pick}
            got = onnx_separate(norm, session, SAMPLE_RATE, on_chunk=on_chunk, only=only)
            for name, arr in got.items():
                stems[name] = _to_wav(arr * std + mean, SAMPLE_RATE)
            if total_files > 1:
                job.progress = min(0.99, (i + 1) / total_files)

        job.stems = stems
        job.progress = 1.0
        job.state = "done"
    except _Cancelled:
        job.state = "cancelled"
    except Exception as e:  # noqa: BLE001 — 任何错误都要反馈给前端
        job.state = "error"
        job.error = f"分轨失败：{e}"
    finally:
        job.elapsed = time.perf_counter() - started


def _run(job: Job, mix: np.ndarray) -> None:
    with _run_lock:
        if job.cancel.is_set():
            job.state = "cancelled"
            return

        # 有对应的 ONNX 模型文件就走 ONNX：不需要 torch，启动更快、内存更小，
        # 而且结果可复现（torch 版用 shifts=1，每次的随机偏移都不同）。
        # 没有就退回 torch —— 只导出了 htdemucs_6s 时，另外两个模型照常能用。
        onnx_plan = _onnx_plan(job.model)
        if onnx_plan is not None:
            _run_onnx(job, mix, onnx_plan)
            return

        import torch
        from demucs.apply import apply_model

        started = time.perf_counter()
        try:
            job.state = "loading"
            model = get_model(job.model)
            device = best_device()
            job.device = device
            job.state = "running"

            # 注意：这里故意不开 torch.backends.cudnn.benchmark。
            # 它能给分轨带来约 7%（8.56 → 8.02 秒），但算法搜索是「按输入形状」缓存的，
            # 而 CREPE 的批次大小随歌曲长度变化 —— 打开它会让每首新长度的歌
            # 第一次做音高识别时多等 40 秒以上。那个代价比 7% 大得多。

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
                # overlap 保持 0.25。曾经为了快 1.31× 试过 0.10，但逐轨对比发现
                # other / guitar / piano 三轨被明显改变（差异 -5 ~ -7 dB 相对值），
                # 而本机已经有 30 倍实时，那点速度不值这个质量代价。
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
