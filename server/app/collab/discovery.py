"""局域网自动发现：UDP 广播探测/应答（不依赖 mDNS/Bonjour）。

平板 App 原生插件向 UDP 18767 发 ``{"kagami":"collab.discover"}``；主机网关收到
后用同一 socket 单播回复 ``{"kagami":"collab.host", id, name, port}``。主机也会
周期性向局域网广播 host 消息，便于以后其它客户端被动发现。

不引入 mDNS 依赖的原因：需要跨 Windows/Linux/Android 以及 Windows 热点、手机
热点接口都工作；全部由本项目的两个端点控制，UDP 广播比 DNS-SD 更可控。
"""

from __future__ import annotations

import ipaddress
import json
import os
import socket
import threading
import time
from typing import Any

DISCOVERY_PORT = 18767


def configured_discovery_port() -> int:
    try:
        return int(os.environ.get("KAGAMI_COLLAB_DISCOVERY_PORT") or DISCOVERY_PORT)
    except ValueError:
        return DISCOVERY_PORT


def _target_addresses(ips: list[str]) -> list[str]:
    targets = {"255.255.255.255"}
    for ip in ips:
        try:
            addr = ipaddress.IPv4Address(ip)
        except ValueError:
            continue
        if addr.is_loopback or addr.is_link_local:
            continue
        # 假设常见家庭/热点网络的 /24；受限广播仍会覆盖默认出口所在子网
        if addr.is_private or (int(addr) >> 24) == 100:
            network = ipaddress.IPv4Network(f"{ip}/24", strict=False)
            targets.add(str(network.broadcast_address))
    return sorted(targets)


class LanBeacon:
    """在后台线程中运行的主机发现应答器。"""

    def __init__(
        self,
        host_id: str,
        host_name: str,
        port: int,
        addresses: list[dict[str, Any]] | None = None,
        discovery_port: int | None = None,
    ):
        self.host_id = host_id
        self.host_name = (host_name or "").strip()[:128]
        self.port = port
        self.ips = [str(a.get("ip")) for a in (addresses or []) if a.get("ip")]
        self.requested_port = int(discovery_port if discovery_port is not None else configured_discovery_port())
        self._sock: socket.socket | None = None
        self._thread: threading.Thread | None = None
        self._stop = threading.Event()
        self._status: dict[str, Any] = {"running": False, "port": self.requested_port, "error": None, "service": "kagami-collab-udp"}

    def _message(self) -> bytes:
        payload = {
            "kagami": "collab.host",
            "v": 1,
            "id": self.host_id,
            "name": self.host_name,
            "port": self.port,
        }
        return json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")

    def _loop(self, sock: socket.socket, targets: list[str], discovery_port: int) -> None:
        message = self._message()
        last_announce = 0.0
        while not self._stop.is_set():
            now = time.monotonic()
            if now - last_announce >= 3.0:
                for target in targets:
                    try:
                        sock.sendto(message, (target, discovery_port))
                    except OSError:
                        pass
                last_announce = now
            try:
                data, addr = sock.recvfrom(4096)
            except socket.timeout:
                continue
            except OSError:
                break
            if self._stop.is_set():
                break
            try:
                msg = json.loads(data.decode("utf-8"))
            except Exception:
                continue
            if isinstance(msg, dict) and msg.get("kagami") in ("collab.discover", "collab.announce.probe"):
                try:
                    sock.sendto(message, addr)
                except OSError:
                    pass

    def start(self) -> dict[str, Any]:
        if self._sock is not None:
            return self.status()
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
            sock.bind(("", self.requested_port))
            sock.settimeout(0.5)
        except OSError as err:
            self._status = {"running": False, "port": self.requested_port, "error": f"UDP 发现端口不可用：{err}", "service": "kagami-collab-udp"}
            return self.status()
        actual_port = int(sock.getsockname()[1])
        targets = _target_addresses(self.ips)
        self._sock = sock
        self._stop.clear()
        thread = threading.Thread(target=self._loop, args=(sock, targets, actual_port), name="kagami-collab-discovery", daemon=True)
        self._thread = thread
        self._status = {"running": True, "port": actual_port, "error": None, "service": "kagami-collab-udp", "targets": targets}
        thread.start()
        return self.status()

    def status(self) -> dict[str, Any]:
        return dict(self._status)

    def stop(self) -> None:
        self._stop.set()
        sock, self._sock = self._sock, None
        if sock is not None:
            try:
                sock.close()
            except OSError:
                pass
        thread, self._thread = self._thread, None
        if thread is not None and thread.is_alive() and thread is not threading.current_thread():
            thread.join(timeout=2)
        self._status = {"running": False, "port": self.requested_port, "error": None, "service": "kagami-collab-udp"}
