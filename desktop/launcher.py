"""Kagami Studio 桌面版启动器（由「Kagami Studio.exe」用自带的 pythonw 运行，不弹黑窗口）。

1. 在本机 127.0.0.1:18765 开后端（同时提供打包好的网页）
2. 用 Edge（没有就用 Chrome）以独立应用窗口打开，浏览器数据单独放在 %LOCALAPPDATA%\\KagamiStudio\\browser
3. 窗口全部关掉后，后端跟着退出

已经开着时再双击：只再开一个窗口。
日志：%LOCALAPPDATA%\\KagamiStudio\\logs\\server.log
"""

from __future__ import annotations

import ctypes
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
# 端口固定：网页的地址不变，浏览器里自动保存的工程（IndexedDB 按地址存）才找得到
PORT = 18765
URL = f"http://127.0.0.1:{PORT}/"

HERE = Path(__file__).resolve().parent
DATA = Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "KagamiStudio"
LOG_DIR = DATA / "logs"


def message(text: str, error: bool = False) -> None:
    flags = 0x10 if error else 0x40  # MB_ICONERROR / MB_ICONINFORMATION
    ctypes.windll.user32.MessageBoxW(None, text, APP_NAME, flags)


def setup_env() -> None:
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    # pythonw 没有控制台，sys.stderr 是 None，uvicorn 写日志会出错：都写到文件里
    log = open(LOG_DIR / "server.log", "a", encoding="utf-8", buffering=1)
    sys.stdout = sys.stderr = log
    print(f"\n===== {time.strftime('%Y-%m-%d %H:%M:%S')} 启动 =====", flush=True)

    # 模型第一次用时下载，放到本机数据目录里
    models = DATA / "models"
    os.environ.setdefault("TORCH_HOME", str(models / "torch"))
    os.environ.setdefault("HF_HOME", str(models / "huggingface"))
    os.environ.setdefault("KAGAMI_CACHE", str(models / "kagami"))
    os.environ.setdefault("KAGAMI_WEB_DIR", str(HERE / "web"))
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


def find_browser() -> str | None:
    """Edge（Windows 10 / 11 自带）优先，其次 Chrome"""
    roots = [os.environ.get(k) for k in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")]
    names = [r"Microsoft\Edge\Application\msedge.exe", r"Google\Chrome\Application\chrome.exe"]
    for name in names:
        for root in roots:
            if root and (p := Path(root) / name).is_file():
                return str(p)
    return None


def open_window() -> subprocess.Popen | None:
    """开应用窗口；返回浏览器进程（用来等窗口关掉）。没有 Edge / Chrome 时用默认浏览器，返回 None"""
    exe = find_browser()
    if not exe:
        webbrowser.open(URL)
        return None
    args = [
        exe,
        f"--app={URL}",
        f"--user-data-dir={DATA / 'browser'}",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-mode",
        "--window-size=1440,900",
    ]
    return subprocess.Popen(args, creationflags=subprocess.CREATE_NO_WINDOW)


def main() -> None:
    setup_env()

    if port_in_use():
        if is_ours():
            open_window()  # 已经开着：交给已有的浏览器进程再开一个窗口
            return
        message(f"端口 {PORT} 被别的程序占用了，{APP_NAME} 打不开。\n关掉占用它的程序后再试。", error=True)
        return

    import uvicorn

    from app.main import app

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
        message(f"{APP_NAME} 已在浏览器里打开：{URL}\n\n用完后点「确定」退出（会关掉后端）。")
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
