"""kagami_studio 后端入口：装配应用、中间件与通用接口。

启动（在 server 目录下）：
    Windows：      .venv\\Scripts\\python -m uvicorn app.main:app --port 8000
    macOS / Linux：.venv/bin/python -m uvicorn app.main:app --port 8000

音频分析端点在 analyze.py，分轨在 separate.py，音频解码在 decode.py。
"""

from __future__ import annotations

import asyncio
import gc
import os
import time
from contextlib import asynccontextmanager

# 这两个要在 huggingface_hub / demucs 被导入之前设好。
# 模型已经缓存在本地时，HuggingFace 的检查纯属白等（连不上会重试到 socket 超时）。
os.environ.setdefault("HF_HUB_DISABLE_PROGRESS_BARS", "1")

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware

from . import memory, separate, warmup

# 节拍 / 音高模型的加载和四个分析端点都在 analyze.py。
# warmup.py 和 tools/ 下的诊断脚本仍按 `app.main.get_beat_model` / `app.main._run_beat`
# 导入，这里转出一份（连同兼容别名 `_get_beat_model`），旧路径保持可用。
from .analyze import _get_beat_model, _run_beat, beat_model_loaded, get_beat_model  # noqa: F401
from .analyze import router as analyze_router
from .collab.supervisor import supervisor as collab_supervisor
from .decode import router as decode_router
from .separate import router as separate_router


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # 后台把模型和 numba 都跑热：用户第一次点「一键扒歌」时就不用再等下载和 JIT 编译
    warmup.start_background()
    # 内存墙：超过用户设定的上限时取消本程序自己的分轨任务（见 app/memory.py）。
    # 只处理自己启动的子进程，不碰任何别的程序。
    memory.set_releaser(separate.release_for_memory)
    guard = asyncio.create_task(memory.guard_loop())
    try:
        yield
    finally:
        guard.cancel()
        collab_supervisor.stop()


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
    """当前进程的常驻内存（MB）。实现在 app/memory.py，这里只是留个短名字。"""
    return memory.self_rss_mb()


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

app.include_router(analyze_router)
app.include_router(decode_router)
app.include_router(separate_router)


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
        "beat_model_loaded": beat_model_loaded(),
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


# ───────────────────────── 内存墙 ─────────────────────────
#
# 桌面版跑长歌的分轨时会吃到几 GB 内存。用户在「设置」里给本程序设一个上限，
# 超过就取消自己的分轨任务，由子进程退出把内存整块还给系统（实现见 app/memory.py）。
# 这两个接口只读写运行时状态；设置值由前端存在 localStorage，打开界面时推过来。


@app.get("/api/memory")
def memory_status():
    """系统内存、本程序占用、已登记的子进程，以及内存墙的当前状态。"""
    return memory.snapshot()


@app.put("/api/memory/wall")
async def set_memory_wall(request: Request):
    """设置内存墙。body: {"limit_mb": 8192, "enabled": true}；limit_mb <= 0 等于关闭。"""
    try:
        body = await request.json()
    except Exception:
        raise HTTPException(400, "请求体必须是 JSON") from None
    if not isinstance(body, dict):
        raise HTTPException(400, "请求体必须是 JSON 对象")
    try:
        limit = float(body.get("limit_mb", 0) or 0)
    except (TypeError, ValueError):
        raise HTTPException(400, "limit_mb 必须是数字") from None
    enabled = bool(body.get("enabled", limit > 0))
    return memory.set_limit(limit, enabled)


# ───────────────────────── 多机协同主机管理 ─────────────────────────
#
# 主后端只监听 127.0.0.1；用户打开「多设备协同」时，这里在独立端口（默认 18766）
# 启动带配对鉴权的协同网关，并返回一次性的 host token 给本机前端。平板和其它
# 设备只连协同网关，不会碰到本文件里未鉴权的分析接口。


@app.get("/api/collab/host/status")
def collab_host_status():
    """查询协同网关是否在运行；运行中返回本机前端连接所需的 host token 和地址。"""
    return collab_supervisor.status()


@app.post("/api/collab/host/start")
async def collab_host_start(request: Request):
    """打开主机模式；body 可选 {"name": "设备名"}。"""
    try:
        body = await request.json()
    except Exception:
        body = {}
    name = str(body.get("name") or "") if isinstance(body, dict) else ""
    try:
        return collab_supervisor.start(host_name=name)
    except RuntimeError as err:
        raise HTTPException(status_code=409, detail=str(err)) from err


@app.post("/api/collab/host/stop")
def collab_host_stop():
    """关闭主机模式（已连接设备会被断开，已配对设备列表保留在数据目录）。"""
    return collab_supervisor.stop()


@app.post("/api/collab/host/usb/configure")
def collab_host_usb_configure():
    """重新为当前 USB 连接的 Android 设备配置 adb reverse（需要本机有 adb）。"""
    return collab_supervisor.configure_usb()


# 桌面版（desktop/）：前端打包好的文件由后端直接提供，网页和接口同一个地址，不需要 Vite。
# 由启动器在加完自己的接口（检查更新等）之后调用：挂在 "/" 上的网页要放在所有接口后面
def mount_web(web_dir: str) -> None:
    from fastapi.staticfiles import StaticFiles

    app.mount("/", StaticFiles(directory=web_dir, html=True), name="web")
