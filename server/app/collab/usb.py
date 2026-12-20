"""USB 连接辅助：主机开启时自动给已连接的 Android 设备配置 adb reverse。

平板 App 通过 USB 连接时，用 ``adb reverse tcp:18766 tcp:18766`` 把平板上的
localhost:18766 转到电脑的协同网关。没有 adb 或没有设备时只返回说明，不影响
主机模式启动。
"""

from __future__ import annotations

import os
import shutil
import subprocess
from collections.abc import Callable
from pathlib import Path
from typing import Any


def find_adb() -> str | None:
    """按常见位置查找 adb；可用 KAGAMI_ADB 指定。"""
    configured = os.environ.get("KAGAMI_ADB")
    if configured and Path(configured).is_file():
        return configured
    found = shutil.which("adb")
    if found:
        return found
    exe = "adb.exe" if os.name == "nt" else "adb"
    home = Path.home()
    candidates: list[Path] = []
    for key in ("ANDROID_HOME", "ANDROID_SDK_ROOT"):
        root = os.environ.get(key)
        if root:
            candidates.append(Path(root) / "platform-tools" / exe)
    candidates += [
        home / "AppData" / "Local" / "Android" / "Sdk" / "platform-tools" / exe,
        home / "Library" / "Android" / "sdk" / "platform-tools" / exe,
        home / "Android" / "Sdk" / "platform-tools" / exe,
        Path("/usr/bin/adb"),
        Path("/usr/local/bin/adb"),
    ]
    for path in candidates:
        if path.is_file():
            return str(path)
    return None


def _text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, bytes):
        return value.decode("utf-8", "replace")
    return str(value)


def _run(
    runner: Callable[..., Any] | None,
    args: list[str],
) -> tuple[int, str, str]:
    run = runner or subprocess.run
    proc = run(args, capture_output=True, text=True, timeout=8)
    return int(getattr(proc, "returncode", 1) or 0), _text(getattr(proc, "stdout", "")), _text(getattr(proc, "stderr", ""))


def configure_usb_reverse(
    gateway_port: int,
    adb_path: str | None = None,
    runner: Callable[..., Any] | None = None,
) -> dict[str, Any]:
    """给每台 state=device 的 USB 设备执行 reverse。结果给主机设置页显示。"""
    result: dict[str, Any] = {
        "available": False,
        "adb": None,
        "ports": [gateway_port],
        "devices": [],
        "error": None,
    }
    adb = adb_path or find_adb()
    if not adb:
        result["error"] = "未找到 adb，可安装 Android SDK platform-tools 或设置 KAGAMI_ADB"
        return result
    result["available"] = True
    result["adb"] = adb
    try:
        code, stdout, stderr = _run(runner, [adb, "devices"])
    except Exception as err:  # noqa: BLE001 - 任何启动问题都只影响 USB 辅助
        result["error"] = f"无法运行 adb：{err}"
        return result
    if code != 0:
        result["error"] = f"adb devices 失败：{(stderr or stdout).strip() or code}"
        return result

    devices: list[dict[str, Any]] = []
    for line in stdout.splitlines():
        parts = line.strip().split()
        if len(parts) < 2 or parts[0] in ("List", "of", "devices") or parts[0].startswith("*"):
            continue
        serial, state = parts[0], parts[1]
        if state in ("offline", "unauthorized", "no", "permissions"):
            entry: dict[str, Any] = {"serial": serial, "state": state, "reversed": False, "error": None}
            if state == "unauthorized":
                entry["error"] = "请在平板上允许 USB 调试"
            elif state == "offline":
                entry["error"] = "设备离线"
            else:
                entry["error"] = f"设备状态：{state}"
            devices.append(entry)
            continue
        entry = {"serial": serial, "state": state, "reversed": False, "error": None}
        if state == "device":
            try:
                rcode, _rout, rerr = _run(
                    runner,
                    [adb, "-s", serial, "reverse", f"tcp:{gateway_port}", f"tcp:{gateway_port}"],
                )
                if rcode == 0:
                    entry["reversed"] = True
                else:
                    entry["error"] = (rerr.strip() or f"adb reverse 退出码 {rcode}")[:200]
            except Exception as err:  # noqa: BLE001
                entry["error"] = f"adb reverse 失败：{err}"
        devices.append(entry)
    result["devices"] = devices
    return result
