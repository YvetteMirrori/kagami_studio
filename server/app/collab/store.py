"""协同网关的持久化：主机身份 + 已配对设备/令牌哈希。

令牌只存 SHA-256，明文只在配对通过、请求 ID 尚未过期时交给设备一次。
host token 由主后端启动网关时现生成，不写在数据目录里。
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import threading
import time
from pathlib import Path
from typing import Any

from .schemas import PERMISSIONS


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


class GatewayStore:
    def __init__(self, data_dir: Path):
        self.data_dir = Path(data_dir)
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.devices_path = self.data_dir / "devices.json"
        self.settings_path = self.data_dir / "settings.json"
        self._lock = threading.RLock()
        self._settings: dict[str, Any] = self._load_json(self.settings_path, {})
        self._devices: dict[str, dict[str, Any]] = {}
        self._by_token_hash: dict[str, str] = {}
        raw = self._load_json(self.devices_path, {"devices": []})
        for item in raw.get("devices", []) if isinstance(raw, dict) else []:
            if isinstance(item, dict) and isinstance(item.get("id"), str):
                self._devices[item["id"]] = item
                th = item.get("tokenHash")
                if isinstance(th, str):
                    self._by_token_hash[th] = item["id"]
        if not isinstance(self._settings.get("hostId"), str):
            self._settings["hostId"] = "pc-" + secrets.token_hex(4)
            self._save_settings()
        if not isinstance(self._settings.get("hostName"), str):
            self._settings["hostName"] = ""
            self._save_settings()

    @staticmethod
    def _load_json(path: Path, default: Any) -> Any:
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return default

    @staticmethod
    def _write_json(path: Path, data: Any) -> None:
        tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
        try:
            tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
            os.replace(tmp, path)
        finally:
            tmp.unlink(missing_ok=True)

    def _save_settings(self) -> None:
        self._write_json(self.settings_path, self._settings)

    def _save_devices(self) -> None:
        self._write_json(self.devices_path, {"devices": list(self._devices.values())})

    @property
    def host_id(self) -> str:
        return self._settings["hostId"]

    @property
    def host_name(self) -> str:
        return self._settings.get("hostName") or ""

    def set_host_name(self, name: str) -> None:
        name = (name or "").strip()[:128]
        if name and name != self._settings.get("hostName"):
            with self._lock:
                self._settings["hostName"] = name
                self._save_settings()

    def update_device_info(self, device_id: str, info: dict[str, Any]) -> None:
        with self._lock:
            rec = self._devices.get(device_id)
            if not rec:
                return
            for key in ("name", "platform", "appVersion", "capabilities"):
                if key in info:
                    rec[key] = info[key]
            rec["lastSeen"] = time.time()
            self._save_devices()

    def add_device(self, device: dict[str, Any], permissions: list[str]) -> tuple[dict[str, Any], str]:
        token = secrets.token_urlsafe(32)
        th = token_hash(token)
        now = time.time()
        perms = [p for p in PERMISSIONS if p in permissions]
        # view 是所有已配对设备的隐含基础权限
        if "view" not in perms:
            perms.insert(0, "view")
        with self._lock:
            old = self._devices.get(device["id"])
            if old:
                old_hash = old.get("tokenHash")
                if isinstance(old_hash, str):
                    self._by_token_hash.pop(old_hash, None)
            rec = {
                "id": device["id"],
                "name": device.get("name") or device["id"],
                "platform": device.get("platform") or "unknown",
                "appVersion": device.get("appVersion") or "",
                "capabilities": device.get("capabilities") or {},
                "permissions": perms,
                "tokenHash": th,
                "pairedAt": now,
                "lastSeen": now,
            }
            self._devices[device["id"]] = rec
            self._by_token_hash[th] = device["id"]
            self._save_devices()
        return dict(rec), token

    def find_by_token(self, token: str) -> dict[str, Any] | None:
        if not token:
            return None
        th = token_hash(token)
        with self._lock:
            device_id = self._by_token_hash.get(th)
            if not device_id:
                return None
            rec = self._devices.get(device_id)
            if not rec or not isinstance(rec.get("tokenHash"), str):
                return None
            if not hmac.compare_digest(rec["tokenHash"], th):
                return None
            return dict(rec)

    def get_device(self, device_id: str) -> dict[str, Any] | None:
        with self._lock:
            rec = self._devices.get(device_id)
            return dict(rec) if rec else None

    def touch_device(self, device_id: str) -> None:
        with self._lock:
            rec = self._devices.get(device_id)
            if rec:
                rec["lastSeen"] = time.time()
                self._save_devices()

    def get_workspace(self) -> dict[str, Any] | None:
        with self._lock:
            raw = self._settings.get("workspace")
            if not isinstance(raw, dict):
                return None
            try:
                return json.loads(json.dumps(raw, ensure_ascii=False))
            except (TypeError, ValueError):
                return None

    def set_workspace(self, workspace: Any) -> bool:
        if not isinstance(workspace, dict):
            return False
        if not isinstance(workspace.get("devices"), list) or not isinstance(workspace.get("modules"), dict):
            return False
        try:
            if len(json.dumps(workspace, ensure_ascii=False)) > 500_000:
                return False
        except (TypeError, ValueError):
            return False
        with self._lock:
            self._settings["workspace"] = workspace
            self._save_settings()
            return True

    def update_device_permissions(self, device_id: str, permissions: list[str] | None) -> dict[str, Any] | None:
        with self._lock:
            rec = self._devices.get(device_id)
            if not rec:
                return None
            wanted = list(permissions or [])
            rec["permissions"] = [p for p in PERMISSIONS if p in wanted or p == "view"]
            self._save_devices()
            return dict(rec)

    def revoke_device(self, device_id: str) -> bool:
        with self._lock:
            rec = self._devices.pop(device_id, None)
            if not rec:
                return False
            th = rec.get("tokenHash")
            if isinstance(th, str):
                self._by_token_hash.pop(th, None)
            self._save_devices()
            return True

    def list_devices(self) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(rec) for rec in self._devices.values()]
