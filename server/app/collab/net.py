"""协同连接用到的本机网络地址发现与分类。

只做 IPv4：平板/手机与家用局域网绝大多数是 IPv4。地址分类是启发式的，用于给
主机设置页排序和标注「局域网 / 热点 / Tailscale / 其它」，用户仍可以填写自定义
外部地址（反向代理、ZeroTier、WireGuard 等）。
"""

from __future__ import annotations

import os
import re
import socket
import subprocess
import sys
from ipaddress import IPv4Address

_KIND_ORDER = {"lan": 0, "hotspot": 1, "tailscale": 2, "other": 3}


def classify_ip(ip: str) -> tuple[str, str]:
    """返回 (kind, 中文标签)。无法解析的地址归到 other。"""
    try:
        addr = IPv4Address(ip)
    except ValueError:
        return "other", "其它网络"
    if addr.is_loopback or addr.is_link_local or addr.is_unspecified:
        return "other", "其它网络"
    first, second = ip.split(".")[0:2]
    if first == "100" and 64 <= int(second) <= 127:
        return "tailscale", "Tailscale / 虚拟局域网"
    if ip.startswith("192.168.137.") or ip.startswith("172.20.10."):
        return "hotspot", "移动热点"
    if addr.is_private:
        return "lan", "局域网"
    return "other", "其它网络"


def _ip_key(ip: str) -> tuple[int, tuple[int, ...]]:
    try:
        return (0, tuple(int(part) for part in ip.split(".")))
    except ValueError:
        return (1, ())


def discover_ipv4_addresses() -> list[str]:
    """本机所有可供其它设备访问的 IPv4（过滤回环/链路本地/0.0.0.0）。"""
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
    ips.update(_os_ipv4_addresses())
    out: list[str] = []
    for ip in ips:
        try:
            addr = IPv4Address(ip)
        except ValueError:
            continue
        if addr.is_loopback or addr.is_link_local or addr.is_unspecified or ip == "0.0.0.0":
            continue
        out.append(ip)
    return sorted(out, key=_ip_key)


def _os_ipv4_addresses() -> set[str]:
    """补全 hostname 解析可能漏掉的热点/虚拟网卡地址（尤其 Windows 移动热点）。

    只在主机启动时调用，失败完全忽略；不引入 psutil 等额外依赖。
    """
    found: set[str] = set()
    try:
        if os.name == "nt":
            proc = subprocess.run(
                [
                    "powershell",
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    "Get-NetIPAddress -AddressFamily IPv4 | Select-Object -ExpandProperty IPAddress",
                ],
                capture_output=True,
                text=True,
                timeout=4,
            )
            text = proc.stdout or ""
        elif sys.platform.startswith("linux"):
            proc = subprocess.run(["ip", "-4", "-o", "addr", "show", "scope", "global"], capture_output=True, text=True, timeout=3)
            text = proc.stdout or ""
        else:
            return found
        for match in re.finditer(r"\b(?:\d{1,3}\.){3}\d{1,3}\b", text):
            try:
                IPv4Address(match.group(0))
            except ValueError:
                continue
            found.add(match.group(0))
    except Exception:
        return set()
    return found


def addresses_for_port(port: int) -> list[dict[str, str]]:
    """给主机 UI 的地址列表：url + kind + label，按适合访客连接的顺序排列。"""
    items: list[dict[str, str]] = []
    for ip in discover_ipv4_addresses():
        kind, label = classify_ip(ip)
        items.append({"url": f"http://{ip}:{port}", "ip": ip, "kind": kind, "label": label})
    items.sort(key=lambda item: (_KIND_ORDER.get(item["kind"], 9), _ip_key(item["ip"])))
    return items


def lan_urls_for_port(port: int) -> list[str]:
    return [item["url"] for item in addresses_for_port(port)]
