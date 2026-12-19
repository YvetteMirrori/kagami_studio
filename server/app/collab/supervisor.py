"""主后端进程内启动/停止协同网关（独立端口，仅用户开启主机模式时启动）。

主后端继续只绑定 127.0.0.1；网关是一个独立的 uvicorn.Server，跑在守护线程里，
默认绑定 0.0.0.0:18766。可以设置 KAGAMI_COLLAB_BIND / KAGAMI_COLLAB_PORT /
KAGAMI_COLLAB_DATA 来改监听地址、端口和数据目录（测试或开发用）。
"""

from __future__ import annotations

import os
import secrets
import socket
import threading
import time
from pathlib import Path
from typing import Any

import uvicorn

from .app import create_collab_app
from .runtime import CollabRuntime


def _default_data_dir() -> Path:
    custom = os.environ.get("KAGAMI_COLLAB_DATA")
    if custom:
        return Path(custom)
    return Path.home() / ".kagami-studio" / "collab"


def _lan_urls(port: int) -> list[str]:
    """本机可供其它设备访问的 IPv4 地址（过滤回环）。"""
    ips: set[str] = set()
    try:
        hostname = socket.gethostname()
        for info in socket.getaddrinfo(hostname, None, socket.AF_INET):
            ips.add(info[4][0])
    except OSError:
        pass
    # 没有可路由的网卡时 getaddrinfo 可能只有回环；用 UDP connect 再探一次默认出口
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            ips.add(s.getsockname()[0])
    except OSError:
        pass
    out = sorted(ip for ip in ips if ip and not ip.startswith("127.") and ip != "0.0.0.0")
    return [f"http://{ip}:{port}" for ip in out]


class CollabSupervisor:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._server: uvicorn.Server | None = None
        self._thread: threading.Thread | None = None
        self._runtime: CollabRuntime | None = None
        self._info: dict[str, Any] = {}

    def status(self) -> dict[str, Any]:
        with self._lock:
            if not self._server or not self._thread or not self._thread.is_alive():
                return {"running": False}
            return {"running": True, **self._info}

    def start(self, host_name: str = "") -> dict[str, Any]:
        with self._lock:
            if self._server and self._thread and self._thread.is_alive():
                return {"running": True, **self._info}

            port = int(os.environ.get("KAGAMI_COLLAB_PORT") or 18766)
            bind = os.environ.get("KAGAMI_COLLAB_BIND") or "0.0.0.0"
            data_dir = _default_data_dir()
            data_dir.mkdir(parents=True, exist_ok=True)
            token = secrets.token_urlsafe(32)
            backend_url = os.environ.get("KAGAMI_BACKEND_URL") or "http://127.0.0.1:18765"
            runtime = CollabRuntime(data_dir, token, host_name=host_name, backend_url=backend_url)
            app = create_collab_app(runtime)
            config = uvicorn.Config(
                app,
                host=bind,
                port=port,
                log_level="warning",
                access_log=False,
                lifespan="on",
            )
            server = uvicorn.Server(config)
            thread = threading.Thread(target=server.run, name="kagami-collab-gateway", daemon=True)
            thread.start()
            for _ in range(200):
                if server.started or not thread.is_alive():
                    break
                time.sleep(0.05)
            if not server.started:
                server.should_exit = True
                try:
                    thread.join(timeout=3)
                except Exception:
                    pass
                raise RuntimeError(f"协同网关无法在 {bind}:{port} 启动（端口可能被占用）")

            self._server = server
            self._thread = thread
            self._runtime = runtime
            self._info = {
                "hostId": runtime.store.host_id,
                "hostName": runtime.host_name,
                "port": port,
                "bind": bind,
                "hostToken": token,
                "localUrl": f"http://127.0.0.1:{port}",
                "lanUrls": _lan_urls(port),
                "dataDir": str(data_dir),
            }
            return {"running": True, **self._info}

    def stop(self) -> dict[str, Any]:
        with self._lock:
            server = self._server
            thread = self._thread
            if server is not None:
                server.should_exit = True
                if thread is not None:
                    thread.join(timeout=5)
                if thread is not None and thread.is_alive():
                    # 不强行杀线程（守护线程会随进程退出）；至少标记停止，允许再次 start
                    pass
            self._server = None
            self._thread = None
            self._runtime = None
            self._info = {}
            return {"running": False}

    @property
    def runtime(self) -> CollabRuntime | None:
        return self._runtime


supervisor = CollabSupervisor()
