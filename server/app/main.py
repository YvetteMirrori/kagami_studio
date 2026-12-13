"""kagami_studio 后端：音频分析（速度、和弦、瞬变、人声音高）和分轨（Demucs、主唱 / 和声）。

启动（在 server 目录下）：
    Windows：      .venv\\Scripts\\python -m uvicorn app.main:app --port 8000
    macOS / Linux：.venv/bin/python -m uvicorn app.main:app --port 8000
"""

from __future__ import annotations

import contextlib
import gc
import os
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path

# 这两个要在 huggingface_hub / demucs 被导入之前设好。
# 模型已经缓存在本地时，HuggingFace 的检查纯属白等（连不上会重试到 socket 超时）。
os.environ.setdefault("HF_HUB_DISABLE_PROGRESS_BARS", "1")

import numpy as np
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware

from . import warmup
from .separate import router as separate_router


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # 后台把模型和 numba 都跑热：用户第一次点「一键扒歌」时就不用再等下载和 JIT 编译
    warmup.start_background()
    yield


app = FastAPI(title="kagami_studio server", lifespan=lifespan)

# 平板端（tablet/，Capacitor）里的页面来源是 https://localhost，而接口在 http://<PC 的局域网 IP>:18765，
# 属于跨域；分析和分轨又都用 application/octet-stream 提交，会先发 OPTIONS 预检。
# 这是本机工具、不带 Cookie，所以放开任意来源最省事。
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["*"],
    max_age=86400,
)


@app.middleware("http")
async def _cross_origin_isolation_headers(request, call_next):
    """给所有响应补 CORP。

    App 内的页面现在带 COEP: require-corp（为了拿到 SharedArrayBuffer 跑多线程 WASM），
    而 COEP 要求跨域子资源显式声明可以嵌入，否则会被拦截。后端是本机工具，
    直接允许跨源嵌入即可。
    """
    response = await call_next(request)
    response.headers["Cross-Origin-Resource-Policy"] = "cross-origin"
    return response


# ───────────────────────── 请求日志（排查内存/卡死用） ─────────────────────────
#
# uvicorn 自带的访问日志只在**请求结束**时打一行。一个请求如果卡住或者一路
# 吃内存，日志里什么都看不到 —— 排查「内存涨到把机器吃完」时踩过这个坑。
# 这里在请求**开始**就打一行，结束时再打一行并带上进程 RSS 的变化。
#
# 只记分析/分轨这类重接口，避免静态文件把日志刷满。设 KAGAMI_REQ_LOG=0 可关掉。


def _rss_mb() -> float:
    """当前进程的常驻内存（MB）。Windows 用 GetProcessMemoryInfo，其它平台读 /proc。"""
    try:
        if os.name == "nt":
            import ctypes
            from ctypes import wintypes

            class PMC(ctypes.Structure):
                _fields_ = [
                    ("cb", wintypes.DWORD),
                    ("PageFaultCount", wintypes.DWORD),
                    ("PeakWorkingSetSize", ctypes.c_size_t),
                    ("WorkingSetSize", ctypes.c_size_t),
                    ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                    ("PagefileUsage", ctypes.c_size_t),
                    ("PeakPagefileUsage", ctypes.c_size_t),
                ]

            k32 = ctypes.WinDLL("kernel32", use_last_error=True)
            psapi = ctypes.WinDLL("psapi", use_last_error=True)
            psapi.GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.POINTER(PMC), wintypes.DWORD]
            psapi.GetProcessMemoryInfo.restype = wintypes.BOOL
            pmc = PMC()
            pmc.cb = ctypes.sizeof(PMC)
            handle = k32.GetCurrentProcess()
            if psapi.GetProcessMemoryInfo(handle, ctypes.byref(pmc), pmc.cb):
                return pmc.WorkingSetSize / 1048576
            return -1.0
        with open("/proc/self/status", encoding="ascii") as f:
            for line in f:
                if line.startswith("VmRSS:"):
                    return int(line.split()[1]) / 1024
    except Exception:
        pass
    return -1.0


_REQ_LOG = os.environ.get("KAGAMI_REQ_LOG", "1") != "0"
_HEAVY_PREFIX = ("/api/analyze", "/api/separate")


@app.middleware("http")
async def _log_heavy_requests(request, call_next):
    path = request.url.path
    if not (_REQ_LOG and path.startswith(_HEAVY_PREFIX)):
        return await call_next(request)

    started = time.perf_counter()
    rss0 = _rss_mb()
    q = request.url.query
    print(f"[req] START {request.method} {path}{'?' + q if q else ''}  rss={rss0:.0f}MB", flush=True)
    try:
        response = await call_next(request)
    except Exception as e:
        print(f"[req] FAIL  {request.method} {path}  {type(e).__name__}: {e}", flush=True)
        raise
    finally:
        # 分析类接口会临时造出很大的 numpy 数组（log-mel、分块 logits、Viterbi 表…）。
        # 这些不一定立刻还给系统 —— 主动收一次，避免「做几首歌内存就下不来」。
        gc.collect()
    rss1 = _rss_mb()
    took = time.perf_counter() - started
    print(
        f"[req] DONE  {request.method} {path}  {response.status_code}  {took:.2f}s  "
        f"rss={rss1:.0f}MB ({rss1 - rss0:+.0f}MB)",
        flush=True,
    )
    return response

app.include_router(separate_router)

# 模型只加载一次；GPU 同一时间只跑一个任务
_model_lock = threading.Lock()
_beat_model = None
_device = None

# Beat This! 的权重（final0）校验值。
# 它由 beat_this 从 CPJKU 的 CDN 下载，走 torch.hub.load_state_dict_from_url，
# **本身不做完整性校验**。网络上任何一个坏包都会变成一个能加载但输出错乱的模型，
# 而且不会有任何报错 —— 用户只会觉得「拍点怎么全歪了」。
# 所以下载完自己算一遍 sha256。
#
# 换 beat-this 版本时这个值会变，要同步更新（先正常跑一次，看日志里报的实际值）。
BEAT_WEIGHTS = "beat_this-final0.ckpt"
BEAT_WEIGHTS_SHA256 = "8c328b45f59d8dd3dff219253ff6a8d6482be57d0133a29140e2febbf8eb8331"


def _beat_weights_path():
    """torch.hub 把下载的权重放在 TORCH_HOME/hub/checkpoints 下"""
    import os

    root = os.environ.get("TORCH_HOME") or os.environ.get("XDG_CACHE_HOME")
    base = Path(root) if root else Path(os.environ.get("LOCALAPPDATA") or Path.home() / ".cache")
    # torch 在不同平台用的路径不完全一样，两个都试
    primary = base / ("" if root else "torch") / "hub" / "checkpoints" / BEAT_WEIGHTS
    fallback = Path.home() / ".cache" / "torch" / "hub" / "checkpoints" / BEAT_WEIGHTS
    return primary if primary.exists() else fallback


def verify_beat_weights() -> None:
    """权重下载好之后校验一次。不匹配就删掉并报错，让下次启动重新下。"""
    import hashlib
    import logging

    path = _beat_weights_path()
    if not path.exists():
        # 还没下载，跳过（Audio2Beats 会去下，下完下次启动再校验）
        return
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if digest == BEAT_WEIGHTS_SHA256:
        return
    logging.error(
        "Beat This! 权重校验失败：%s\n  期望 %s\n  实际 %s\n  已删除，下次会重新下载。",
        path,
        BEAT_WEIGHTS_SHA256,
        digest,
    )
    with contextlib.suppress(OSError):
        path.unlink()
    raise RuntimeError("Beat This! 权重文件损坏，已删除，请重启后端重新下载")


def get_beat_model():
    """懒加载节拍模型。

    优先用打包进来的 ONNX（`beat_final0.onnx`）：不需要 torch，启动快、内存小，
    而且结果和 torch 版**逐帧完全一致**（实测 0.0 ms 差异）。
    找不到 ONNX 文件才退回 beat_this 包。
    """
    global _beat_model, _device
    if _beat_model is None:
        from .beat_onnx import load_session
        from .model_paths import model_path

        onnx_path = model_path("beat_final0.onnx")
        if onnx_path.is_file():
            _device = "onnx-cpu"
            _beat_model = ("onnx", load_session(onnx_path))
            return _beat_model

        import torch
        from beat_this.inference import Audio2Beats

        # 已经下载过的话，先校验再加载
        verify_beat_weights()

        # Beat This! 模型小，在 Apple 芯片上 MPS 反而比 CPU 慢（30 秒片段约 2.7 秒对 0.5 秒），所以只用 CUDA 或 CPU
        _device = "cuda" if torch.cuda.is_available() else "cpu"
        _beat_model = ("torch", Audio2Beats(checkpoint_path="final0", device=_device, dbn=False))

        # 第一次下载的话，这里才刚落地，再校验一遍
        verify_beat_weights()
    return _beat_model


def _run_beat(model, signal, sr):
    """统一两种后端的调用方式，都返回 (beats, downbeats)。"""
    kind, impl = model
    if kind == "onnx":
        from .beat_onnx import analyze

        return analyze(signal, sr, impl)
    return impl(signal, sr)


def _analyze_pitch(signal, sr, model: str | None):
    """音高识别：有 ONNX 模型就走 ONNX，没有退回 torchcrepe。

    ONNX 版和 torch 版的差距，和 torch 自己跑两次的差距是同一个量级
    （音分差中位 8、90% 分位 18~20）—— 那个噪声来自 torchcrepe 的 dither，
    不是移植引入的。
    """
    from .pitch_onnx import analyze_pitch_onnx, has_onnx_model

    # 音高后端：auto（默认）/ onnx / torch。
    #
    # auto 原来的判断是「ONNX 的 CPU 推理比 torch 的 CUDA 还快」，那是在**小模型 +
    # 短输入**下的结论。实测这首 107 秒的歌走 ONNX-CPU 要 134 秒、32 核 CPU 跑满、
    # GPU 全程闲着；torch 版能上 CUDA（见 pitch.analyze_pitch 里的 device 选择）。
    # 打包版不带 torch，所以默认仍然保持 auto。
    backend = os.environ.get("KAGAMI_PITCH_BACKEND", "auto").strip().lower()
    picked = model if model in ("tiny", "full") else "full"
    if backend in ("auto", "onnx") and has_onnx_model(picked):
        return analyze_pitch_onnx(signal, sr, picked)
    if backend == "onnx":
        raise HTTPException(500, "没有 ONNX 音高模型")

    from .pitch import analyze_pitch

    return analyze_pitch(signal, sr, model)


# 兼容原来的私有名字
_get_beat_model = get_beat_model


@app.get("/api/ping")
def ping():
    """很轻的存活检查（不加载 torch）：桌面版启动器用它判断是不是已经开着了"""
    return {"app": "kagami_studio"}


@app.post("/api/probe/echo")
async def probe_echo(request: Request):
    """只用来量上传吞吐：收下请求体，回报字节数。不做任何分析，也不会加载模型。"""
    started = time.perf_counter()
    body = await request.body()
    return {"bytes": len(body), "seconds": round(time.perf_counter() - started, 4)}


@app.get("/api/model/trunk.onnx")
def model_trunk():
    """把导出的 ONNX 模型给端侧基准测试下载（平板/手机上跑同一份权重做对比）。

    模型由 server/export_onnx.py 生成，不在版本库里（109 MB）。
    """

    from fastapi.responses import FileResponse

    from .model_paths import model_path

    path = model_path("htdemucs6s_trunk.onnx")
    if not path.exists():
        raise HTTPException(404, "模型还没导出：在 server 目录运行 .venv\\Scripts\\python.exe export_onnx.py")
    return FileResponse(path, media_type="application/octet-stream", filename="htdemucs6s_trunk.onnx")


@app.get("/api/health")
def health():
    """后端自检。torch 现在是可选的（纯 ONNX 包里根本没装），不能无条件 import。"""
    info: dict = {
        "ok": True,
        "cuda": False,
        "mps": False,
        "gpu": None,
        "beat_model_loaded": _beat_model is not None,
        "backend": "onnx",
    }
    try:
        import torch
    except ImportError:
        return info
    info["backend"] = "torch+onnx"
    info["cuda"] = torch.cuda.is_available()
    info["mps"] = torch.backends.mps.is_available()
    info["gpu"] = torch.cuda.get_device_name(0) if torch.cuda.is_available() else None
    return info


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
            model = get_beat_model()
            started = time.perf_counter()
            beats, downbeats = _run_beat(model, signal, sr)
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
    """和弦识别（BTC 模型，见 chords.py）。返回每段和弦的起止时间、名称和全曲的调。"""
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
    for t, s in zip(times, strengths, strict=False):
        key = round(float(t), 4)
        onsets[key] = max(onsets.get(key, 0.0), round(float(s), 3))
    return {
        "onsets": [{"time": t, "strength": s} for t, s in sorted(onsets.items())],
        "duration": len(signal) / sr,
        "elapsed": round(elapsed, 3),
    }


@app.post("/api/analyze/pitch")
async def analyze_pitch_endpoint(
    request: Request,
    sr: int = Query(..., ge=8000, le=192000),
    model: str = Query("auto"),
):
    """人声音高线（torchcrepe，见 pitch.py）。返回每 hop 秒一个 MIDI 音分（0 = 不是人声）。

    model=auto（默认）按有没有显卡自动选：有显卡 full，只有 CPU 用 tiny。
    也可以强制 tiny / full —— 两者参数量差 45 倍，精度和速度都不一样，
    用户可以在「个性化」里指定。
    """
    signal = await _read_pcm(request, sr)
    want = model if model in ("tiny", "full") else None

    def run():
        started = time.perf_counter()
        with _model_lock:
            result = _analyze_pitch(signal, sr, want)
        result["elapsed"] = round(time.perf_counter() - started, 3)
        result["duration"] = len(signal) / sr
        return result

    from starlette.concurrency import run_in_threadpool

    return await run_in_threadpool(run)


# 桌面版（desktop/）：前端打包好的文件由后端直接提供，网页和接口同一个地址，不需要 Vite。
# 由启动器在加完自己的接口（检查更新等）之后调用：挂在 "/" 上的网页要放在所有接口后面
def mount_web(web_dir: str) -> None:
    from fastapi.staticfiles import StaticFiles

    app.mount("/", StaticFiles(directory=web_dir, html=True), name="web")
