"""主后端进程内启动/停止协同网关（独立端口，仅用户开启主机模式时启动）。

主后端继续只绑定 127.0.0.1；网关是一个独立的 uvicorn.Server，跑在守护线程里，
默认绑定 0.0.0.0:18766。可以设置 KAGAMI_COLLAB_BIND / KAGAMI_COLLAB_PORT /
KAGAMI_COLLAB_DATA 来改监听地址、端口和数据目录（测试或开发用）。
"""

from __future__ import annotations

import os
import secrets
import threading
import time
from pathlib import Path
from typing import Any

import uvicorn

from .app import create_collab_app
from .discovery import LanBeacon
from .net import addresses_for_port, lan_urls_for_port
from .runtime import CollabRuntime
from .usb import configure_usb_reverse


def _default_data_dir() -> Path:
    custom = os.environ.get("KAGAMI_COLLAB_DATA")
    if custom:
        return Path(custom)
    return Path.home() / ".kagami-studio" / "collab"


def _lan_urls(port: int) -> list[str]:
    """本机可供其它设备访问的 IPv4 地址（兼容旧字段 lanUrls）。"""
    return lan_urls_for_port(port)


class CollabSupervisor:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._server: uvicorn.Server | None = None
        self._thread: threading.Thread | None = None
        self._runtime: CollabRuntime | None = None
        self._discovery: LanBeacon | None = None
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

            addresses = addresses_for_port(port)
            beacon = LanBeacon(runtime.store.host_id, runtime.host_name, port, addresses)
            discovery_status = beacon.start()
            usb_status = configure_usb_reverse(port)
            self._server = server
            self._thread = thread
            self._runtime = runtime
            self._discovery = beacon
            self._info = {
                "hostId": runtime.store.host_id,
                "hostName": runtime.host_name,
                "port": port,
                "bind": bind,
                "hostToken": token,
                "localUrl": f"http://127.0.0.1:{port}",
                "lanUrls": _lan_urls(port),
                "addresses": addresses,
                "usb": usb_status,
                "discovery": discovery_status,
                "dataDir": str(data_dir),
            }
            return {"running": True, **self._info}

    def configure_usb(self) -> dict[str, Any]:
        """重新尝试为当前 USB 连接的平板配置 adb reverse（主机开启期间可手动触发）。"""
        with self._lock:
            if not (self._server and self._thread and self._thread.is_alive()):
                return {
                    "available": False,
                    "adb": None,
                    "ports": [],
                    "devices": [],
                    "error": "主机模式未开启",
                }
            result = configure_usb_reverse(int(self._info.get("port") or 18766))
            self._info["usb"] = result
            return result

    def stop(self) -> dict[str, Any]:
        with self._lock:
            beacon, self._discovery = self._discovery, None
            if beacon is not None:
                try:
                    beacon.stop()
                except Exception:
                    pass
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
