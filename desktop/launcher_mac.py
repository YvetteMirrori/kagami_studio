"""Kagami Studio macOS 版启动器（由 Kagami Studio.app 用自带的 Python 运行）。

1. 在本机 127.0.0.1:18765 开后端（同时提供打包好的网页）
2. 用 Chrome / Edge / Brave（没有就用默认浏览器）以独立应用窗口打开
3. 窗口关掉后后端跟着退出

数据、模型和日志放在 ~/Library/Application Support/KagamiStudio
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
import webbrowser
from pathlib import Path

APP_NAME = "Kagami Studio"
PORT = int(os.environ.get("KAGAMI_PORT") or 18765)
URL = f"http://127.0.0.1:{PORT}/"

HERE = Path(__file__).resolve().parent
DATA = Path(os.environ.get("KAGAMI_DATA_DIR") or Path.home() / "Library" / "Application Support" / "KagamiStudio")
LOG_DIR = DATA / "logs"

BROWSERS = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
]


def message(text: str, error: bool = False) -> None:
    icon = "stop" if error else "note"
    script = f'display dialog {json.dumps(text)} with title {json.dumps(APP_NAME)} buttons {{"好"}} default button 1 with icon {icon}'
    subprocess.run(["osascript", "-e", script], check=False)


def setup_env() -> None:
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    log = open(LOG_DIR / "server.log", "a", encoding="utf-8", buffering=1)
    sys.stdout = sys.stderr = log
    print(f"\n===== {time.strftime('%Y-%m-%d %H:%M:%S')} 启动 =====", flush=True)
    models = DATA / "models"
    os.environ.setdefault("TORCH_HOME", str(models / "torch"))
    os.environ.setdefault("HF_HOME", str(models / "huggingface"))
    os.environ.setdefault("KAGAMI_CACHE", str(models / "kagami"))
    sys.path.insert(0, str(HERE / "server"))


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


def open_window() -> subprocess.Popen | None:
    """开应用窗口；返回浏览器进程（用来等窗口关掉）。没有 Chromium 系浏览器时用默认浏览器，返回 None"""
    exe = next((p for p in BROWSERS if Path(p).is_file()), None)
    if not exe:
        webbrowser.open(URL)
        return None
    return subprocess.Popen([
        exe,
        f"--app={URL}",
        f"--user-data-dir={DATA / 'browser'}",
        "--no-first-run",
        "--no-default-browser-check",
        "--window-size=1440,900",
    ])


def main() -> None:
    setup_env()

    if port_in_use():
        if is_ours():
            open_window()
            return
        message(f"端口 {PORT} 被别的程序占用了，{APP_NAME} 打不开。\n关掉占用它的程序后再试。", error=True)
        return

    import uvicorn

    from app.main import app, mount_web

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

    browser = open_window()
    if browser is None:
        message(f"{APP_NAME} 已在浏览器里打开：{URL}\n\n用完后点「好」退出（会关掉后端）。")
    else:
        browser.wait()
    print("窗口已关闭，退出", flush=True)
    server.should_exit = True
    thread.join(timeout=10)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        traceback.print_exc()
        message(f"{APP_NAME} 出错了：\n{traceback.format_exc(limit=3)}\n日志：{LOG_DIR / 'server.log'}", error=True)
