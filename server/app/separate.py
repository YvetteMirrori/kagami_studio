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

from . import memory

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
    #: 算出来的 stem 往哪写。None = 留在内存里（老路径）；
    #: 子进程模式下换成「写进临时目录」，这样整首歌的中间结果不会堆在服务进程里。
    sink: object = None

    def emit(self, name: str, wav: bytes) -> None:
        """产出一个 stem。"""
        if self.sink is not None:
            self.sink(name, wav)  # type: ignore[operator]
        else:
            self.stems[name] = wav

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
                # 交给 sink：在内存里就存 dict，子进程模式就写文件
                job.emit(name, _to_wav(arr * std + mean, SAMPLE_RATE))
                del arr
            if total_files > 1:
                job.progress = min(0.99, (i + 1) / total_files)

        job.progress = 1.0
        job.state = "done"
    except _Cancelled:
        job.state = "cancelled"
    except Exception as e:  # noqa: BLE001 — 任何错误都要反馈给前端
        job.state = "error"
        job.error = f"分轨失败：{e}"
    finally:
        job.elapsed = time.perf_counter() - started


def _run_via_child(job: Job, mix: np.ndarray) -> None:
    """在子进程里跑分轨，跑完进程退出，内存整块还给操作系统。

    为什么不在服务进程的线程里跑：ONNX Runtime 的内存池和 htdemucs 的中间张量
    加起来是几个 GB，而且**只涨不还** —— 实测一首 107 秒的六轨分轨让服务进程
    从 1.8 GB 涨到 6 GB 以上并保持住。子进程是唯一能可靠回收这笔内存的办法
    （Python 的 allocator + ORT 的 arena 都不会主动还给 OS）。

    进度靠一个 JSON 文件传（每 0.3 秒刷新），取消就 terminate 子进程。
    """
    import json
    import shutil
    import subprocess
    import sys
    import tempfile

    started = time.perf_counter()
    tmp = Path(tempfile.mkdtemp(prefix="kagami-sep-"))
    try:
        mix_file = tmp / "mix.npy"
        np.save(mix_file, mix)
        out_dir = tmp / "stems"
        out_dir.mkdir(parents=True, exist_ok=True)
        prog = tmp / "progress.json"
        log = tmp / "child.log"

        # 按**脚本路径**启动，不用 `-m app.separate_worker`：打包版是 Python
        # embeddable 发行版，runtime/python312._pth 存在时 sys.path 被完全接管，
        # -m 不会把 cwd 加进去 → ModuleNotFoundError: No module named 'app'。
        # worker 自己按 __package__ 判断并补 sys.path，两种启动方式都支持。
        worker = Path(__file__).resolve().parent / "separate_worker.py"
        cmd = [
            sys.executable,
            "-u",
            str(worker),
            "--mix",
            str(mix_file),
            "--model",
            job.model,
            "--out",
            str(out_dir),
            "--progress",
            str(prog),
        ]
        job.state = "loading"
        env = dict(os.environ, PYTHONUNBUFFERED="1")
        with open(log, "wb") as logf:
            proc = subprocess.Popen(
                cmd,
                cwd=str(Path(__file__).resolve().parent.parent),
                stdout=logf,
                stderr=subprocess.STDOUT,
                env=env,
            )
            # 登记 PID，内存墙据此计算本程序的总占用（见 app/memory.py）
            memory.track_child(proc.pid)
            try:
                while proc.poll() is None:
                    if job.cancel.is_set():
                        proc.terminate()
                        try:
                            proc.wait(timeout=10)
                        except subprocess.TimeoutExpired:
                            proc.kill()
                        job.state = "cancelled"
                        return
                    _read_child_progress(prog, job)
                    time.sleep(0.3)
            finally:
                memory.untrack_child(proc.pid)
                rc = proc.poll()

        _read_child_progress(prog, job)

        if rc == 0:
            names = sorted(p.stem for p in out_dir.glob("*.wav"))
            if not names:
                job.state = "error"
                job.error = "分轨失败：子进程没有产出任何轨道"
                return
            for name in names:
                job.emit(name, (out_dir / f"{name}.wav").read_bytes())
            job.progress = 1.0
            job.state = "done"
        else:
            if job.state not in ("cancelled", "error"):
                job.state = "error"
                tail = ""
                try:
                    tail = log.read_text(encoding="utf-8", errors="replace").strip().splitlines()
                    tail = " | ".join(tail[-3:])
                except Exception:  # noqa: BLE001
                    pass
                job.error = f"分轨失败：子进程退出码 {rc}" + (f"（{tail}）" if tail else "")
    except Exception as e:  # noqa: BLE001 — 任何错误都要反馈给前端
        job.state = "error"
        job.error = f"分轨失败：{e}"
    finally:
        job.elapsed = time.perf_counter() - started
        shutil.rmtree(tmp, ignore_errors=True)


def _read_child_progress(prog: Path, job: Job) -> None:
    """读子进程写的进度文件（读不到/半截都忽略，下一轮再读）。

    **注意 done 不能照抄。** 子进程一写完 done，``job.stems`` 还是空的 ——
    父进程要等子进程退出、把 WAV 读进来之后才能算 done。这里如果直接把 state
    设成 done，前端的轮询就会在这一瞬间看到 ``{"state":"done","stems":[]}``，
    然后什么都不下载（表现是状态栏「分轨完成：」后面没有轨道名、轨道也不增加）。
    """
    import json

    try:
        data = json.loads(prog.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return
    st = data.get("state")
    if st in ("loading", "running"):
        job.state = st
    elif st in ("error", "cancelled"):
        job.state = st
    # "done" 由 _run_via_child 在收集完 stem 之后再置上
    if isinstance(data.get("progress"), (int, float)):
        job.progress = float(data["progress"])
    if data.get("device"):
        job.device = data["device"]
    if data.get("error"):
        job.error = data["error"]


def _run(job: Job, mix: np.ndarray) -> None:
    """分轨入口：默认丢给子进程跑（内存能真正还回去）。"""
    if os.environ.get("KAGAMI_SEPARATE_SUBPROCESS", "1") != "0":
        _run_via_child(job, mix)
        return
    _run_in_process(job, mix)


def _run_in_process(job: Job, mix: np.ndarray) -> None:
    """在本进程里分轨。

    子进程 worker 走的就是这个 —— **不能让它再走 _run**，否则子进程又去起子进程，
    无限递归（实测 81 秒把内存耗尽，报 OpenBLAS 分配失败）。
    """
    with _run_lock:
        if job.cancel.is_set():
            job.state = "cancelled"
            return

        # 分轨后端：auto（默认，有 ONNX 就用 ONNX）/ onnx / torch。
        #
        # 为什么要这个开关：这台机器上 onnxruntime 装的是 **CPU 版**，所以走 ONNX 时
        # 全部算力压在 CPU 上（实测 32 核跑到 97%、GPU 全程闲着，一首 107 秒的歌
        # 要 90 秒）。torch 那份有 CUDA，走 torch 能快一个数量级。
        # 但打包版不带 torch，所以默认值必须保持 auto（= 能用 ONNX 就用 ONNX）。
        backend = os.environ.get("KAGAMI_SEPARATE_BACKEND", "auto").strip().lower()
        onnx_plan = _onnx_plan(job.model) if backend in ("auto", "onnx") else None
        if onnx_plan is not None:
            _run_onnx(job, mix, onnx_plan)
            return
        if backend == "onnx":
            job.state = "error"
            job.error = f"分轨失败：没有 {job.model} 的 ONNX 模型"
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
            for i, name in enumerate(model.sources):
                job.emit(name, _to_wav(out[i].numpy(), model.samplerate))
            del out
            job.progress = 1.0
            job.state = "done"
        except _Cancelled:
            job.state = "cancelled"
        except Exception as e:  # noqa: BLE001 — 任何错误都要反馈给前端
            job.state = "error"
            job.error = f"分轨失败：{e}"
        finally:
            job.elapsed = time.perf_counter() - started


def release_for_memory() -> int:
    """内存墙用：取消所有在跑的分轨任务，返回取消的数量。

    走取消标志而不是直接 terminate：`_run_via_child` 收到标志后会自己
    terminate 子进程、等它退出、清理临时目录 —— 直接杀会留下半截的 wav 和临时目录。
    """
    with _jobs_lock:
        running = [j for j in _jobs.values() if j.state in ("queued", "loading", "running")]
    for j in running:
        j.cancel.set()
    return len(running)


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
