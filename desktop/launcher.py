"""Kagami Studio 桌面版启动器。

1. 在本机 127.0.0.1:18765 开后端（同时提供打包好的网页）
2. 用 Chromium 系浏览器（Windows: Edge/Chrome，Linux: chromium/chrome…）
   以独立应用窗口打开
3. 窗口关掉后，后端跟着退出

已经开着时再启动：只再开一个窗口。

平台差异全部收在 `launch_io.py` 里，这个文件只管业务流程。

数据目录：见 launch_io.data_dir()
日志    ：<数据目录>/logs/server.log
自动更新：见 updater.py
"""

from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
import threading
import time
import traceback
import urllib.request
from pathlib import Path

import launch_io
from launch_io import APP_NAME, message

# 端口固定：网页的地址不变，浏览器里自动保存的工程（IndexedDB 按地址存）才找得到
# KAGAMI_PORT / KAGAMI_DATA_DIR 只给测试用（和正在用的那一份同时开）
PORT = int(os.environ.get("KAGAMI_PORT") or 18765)
URL = f"http://127.0.0.1:{PORT}/"

HERE = Path(__file__).resolve().parent
DATA = launch_io.data_dir()
LOG_DIR = DATA / "logs"


def setup_env() -> None:
    LOG_DIR.mkdir(parents=True, exist_ok=True)

    # 日志一律写文件（诊断启动失败只能靠它），
    # 但如果是从终端启动的，同时回显到终端 —— 否则开发时什么也看不到。
    log = open(LOG_DIR / "server.log", "a", encoding="utf-8", buffering=1)
    if sys.stderr is not None and getattr(sys.stderr, "isatty", lambda: False)():
        orig = sys.stderr

        class _Tee:
            def write(self, s: str) -> int:
                log.write(s)
                orig.write(s)
                return len(s)

            def flush(self) -> None:
                log.flush()
                orig.flush()

            def isatty(self) -> bool:
                return False

        sys.stdout = sys.stderr = _Tee()
    else:
        # pythonw / 无终端启动时 sys.stderr 是 None，uvicorn 写日志会炸
        sys.stdout = sys.stderr = log

    print(f"\n===== {time.strftime('%Y-%m-%d %H:%M:%S')} 启动 =====", flush=True)
    print(f"数据目录：{DATA}", flush=True)

    # 模型第一次用时下载，放到本机数据目录里
    models = DATA / "models"
    os.environ.setdefault("TORCH_HOME", str(models / "torch"))
    os.environ.setdefault("HF_HOME", str(models / "huggingface"))
    os.environ.setdefault("KAGAMI_CACHE", str(models / "kagami"))

    # ONNX 模型：打包时放在 <安装根>/runtime/models/（和依赖一起，不参与增量更新）。
    # HERE 是 <安装根>/app，所以往上跳一级。从源码直接跑后端时不设这个变量，
    # model_paths 会回退到 server/。
    models_dir = HERE.parent / "runtime" / "models"
    if models_dir.is_dir():
        os.environ.setdefault("KAGAMI_MODELS", str(models_dir))

    sys.path.insert(0, str(HERE / "server"))
    sys.path.insert(0, str(HERE))


def port_in_use() -> bool:
    with socket.socket() as s:
        s.settimeout(0.5)
        return s.connect_ex(("127.0.0.1", PORT)) == 0


def is_ours() -> bool:
    try:
        with urllib.request.urlopen(URL + "api/ping", timeout=2) as r:
            return json.load(r).get("app") == "kagami_studio"
    except Exception:
        return False


def main() -> None:
    setup_env()

    if port_in_use():
        if is_ours():
            launch_io.open_window(URL, DATA)  # 已经开着：再开一个窗口
            return
        message(f"端口 {PORT} 被别的程序占用了，{APP_NAME} 打不开。\n关掉占用它的程序后再试。", error=True)
        return

    import uvicorn

    from app.main import app, mount_web
    from updater import Updater, confirm_started, make_router

    browser: subprocess.Popen | None = None
    restart = threading.Event()

    def request_restart() -> None:
        restart.set()
        if browser is not None:
            launch_io.close_windows(browser.pid)

    updater = Updater(request_restart)
    app.include_router(make_router(updater))
    mount_web(str(HERE / "web"))

    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=PORT, log_level="info"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    for _ in range(300):
        if server.started or not thread.is_alive():
            break
        time.sleep(0.1)
    if not server.started:
        message(f"后端没能启动。\n日志：{LOG_DIR / 'server.log'}", error=True)
        return

    confirm_started()
    updater.check_async()

    if not launch_io.has_browser():
        # 没有 Chromium 系浏览器：退化成默认浏览器（没有独立窗口），
        # 后端要等用户手动关掉这个提示框才退出。
        launch_io.open_window(URL, DATA)
        message(f"{APP_NAME} 已在浏览器里打开：{URL}\n\n用完后点「确定」退出（会关掉后端）。")
        browser = None
    else:
        browser = launch_io.open_window(URL, DATA)
        if browser is not None:
            browser.wait()

    print("窗口已关闭，退出", flush=True)
    server.should_exit = True
    thread.join(timeout=10)

    if restart.is_set():
        # Windows：由 exe 在启动 Python 之前把 app.new 换上（这时进程已退出，app\ 没人用）
        # Linux：直接用自己的解释器再跑一次
        cmd = launch_io.relaunch_command(HERE.parent)
        if cmd:
            print("重启以完成更新", flush=True)
            subprocess.Popen(cmd, cwd=str(HERE.parent), **launch_io.detach_kwargs())


if __name__ == "__main__":
    try:
        main()
    except Exception:
        traceback.print_exc()
        message(f"{APP_NAME} 出错了：\n{traceback.format_exc(limit=3)}\n日志：{LOG_DIR / 'server.log'}", error=True)
