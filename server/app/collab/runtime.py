"""协同运行时：鉴权、配对请求、主机/设备连接、会话与走带广播。

WebSocket 的协议细节集中在 ``handle_message`` 里；REST 路由委托这里的方法。
所有连接对象只在 asyncio 事件循环里操作，任务线程只通过 ``bind_loop`` 投递事件。
"""

from __future__ import annotations

import asyncio
import hmac
import secrets
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .blobs import BlobStore
from .jobs import JobError, JobManager
from .schemas import DEFAULT_GUEST_PERMISSIONS, PERMISSIONS, PROTOCOL_VERSION
from .store import GatewayStore

PAIR_CODE_TTL = 120.0
PAIR_REQUEST_TTL = 600.0
PAIR_RATE_WINDOW = 60.0
PAIR_RATE_MAX = 12


class CollabError(Exception):
    def __init__(self, message: str, code: str = "E_INVALID", status: int = 400):
        super().__init__(message)
        self.message = message
        self.code = code
        self.status = status


@dataclass(frozen=True)
class Identity:
    role: str
    device_id: str
    name: str
    permissions: tuple[str, ...]


@dataclass(eq=False)
class Connection:
    ws: Any
    role: str
    device_id: str
    name: str
    permissions: tuple[str, ...]
    send_lock: asyncio.Lock = field(default_factory=asyncio.Lock)

    async def send(self, message: dict[str, Any]) -> None:
        async with self.send_lock:
            await self.ws.send_json(message)


class CollabRuntime:
    def __init__(
        self,
        data_dir: str | Path,
        host_token: str,
        host_name: str = "",
        backend_url: str = "http://127.0.0.1:18765",
    ):
        self.data_dir = Path(data_dir)
        self.store = GatewayStore(self.data_dir)
        self.blobs = BlobStore(self.data_dir / "blobs")
        self.jobs = JobManager(self.blobs, backend_url, self.store.host_id)
        self.host_token = host_token
        self.host_name = (host_name or self.store.host_name or "Kagami 主机").strip()[:128]
        if self.host_name:
            self.store.set_host_name(self.host_name)
        self._loop: asyncio.AbstractEventLoop | None = None
        self.host_ws: Connection | None = None
        self.guest_ws: dict[str, Connection] = {}
        self.snapshot: dict[str, Any] | None = None
        self.transport: dict[str, Any] | None = None
        self._pair_code = ""
        self._pair_expires = 0.0
        self._pending: dict[str, dict[str, Any]] = {}
        self._pair_attempts: dict[str, list[float]] = {}
        self._lock = threading.RLock()
        self.jobs.set_emit(self._emit_job)

    # ── 生命周期 / 事件循环 ──
    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    def start(self) -> None:
        self.jobs.start()

    def _emit_job(self, event: dict[str, Any]) -> None:
        loop = self._loop
        if loop is None or loop.is_closed():
            return

        def schedule() -> None:
            if self._loop and not self._loop.is_closed():
                self._loop.create_task(self._broadcast_job(event))

        try:
            loop.call_soon_threadsafe(schedule)
        except RuntimeError:
            pass

    # ── 鉴权 ──
    def authenticate_token(self, token: str) -> Identity:
        if not isinstance(token, str) or not token:
            raise CollabError("缺少设备令牌", "E_AUTH", 401)
        if hmac.compare_digest(token, self.host_token):
            return Identity("host", self.store.host_id, self.host_name, PERMISSIONS)
        rec = self.store.find_by_token(token)
        if not rec:
            raise CollabError("设备令牌无效或已被撤销", "E_AUTH", 401)
        perms = tuple(rec.get("permissions") or ("view",))
        return Identity("guest", str(rec["id"]), str(rec.get("name") or rec["id"]), perms)

    def authenticate_header(self, header: str | None) -> Identity:
        if not header or not header.lower().startswith("bearer "):
            raise CollabError("缺少 Authorization: Bearer", "E_AUTH", 401)
        return self.authenticate_token(header[7:].strip())

    @staticmethod
    def require_host(identity: Identity) -> None:
        if identity.role != "host":
            raise CollabError("只有主机可以执行此操作", "E_FORBIDDEN", 403)

    @staticmethod
    def require_permission(identity: Identity, permission: str) -> None:
        if identity.role == "host":
            return
        if permission not in identity.permissions:
            raise CollabError(f"设备没有 {permission} 权限", "E_FORBIDDEN", 403)

    # ── 配对 ──
    def _new_pair_code(self) -> dict[str, Any]:
        self._pair_code = f"{secrets.randbelow(1_000_000):06d}"
        self._pair_expires = time.time() + PAIR_CODE_TTL
        return self._pairing_public()

    def _pairing_public(self) -> dict[str, Any]:
        return {
            "code": self._pair_code,
            "expiresAt": self._pair_expires,
            "expiresInMs": max(0, int((self._pair_expires - time.time()) * 1000)),
        }

    def _ensure_pair_code(self) -> dict[str, Any]:
        if not self._pair_code or self._pair_expires <= time.time():
            return self._new_pair_code()
        return self._pairing_public()

    def rotate_pairing(self) -> dict[str, Any]:
        return self._new_pair_code()

    def _prune_pending(self) -> None:
        now = time.time()
        for rid in list(self._pending):
            if self._pending[rid]["expiresAt"] <= now:
                self._pending.pop(rid, None)

    def pair_request(self, code: str, device: dict[str, Any], client_ip: str = "") -> dict[str, Any]:
        now = time.time()
        # 简单限速：同一来源一分钟内最多 12 次配对尝试
        attempts = [t for t in self._pair_attempts.get(client_ip, []) if now - t < PAIR_RATE_WINDOW]
        attempts.append(now)
        self._pair_attempts[client_ip] = attempts
        if len(attempts) > PAIR_RATE_MAX:
            raise CollabError("配对尝试过多，请稍后再试", "E_RATE_LIMIT", 429)

        self._ensure_pair_code()
        if now > self._pair_expires or code.strip() != self._pair_code:
            raise CollabError("配对码不正确或已过期", "E_PAIR_CODE", 400)
        self._prune_pending()
        rid = "pair-" + secrets.token_urlsafe(18)
        self._pending[rid] = {
            "requestId": rid,
            "device": self._sanitize_device(device),
            "createdAt": now,
            "expiresAt": now + PAIR_REQUEST_TTL,
            "status": "pending",
            "token": None,
            "permissions": None,
            "deviceId": None,
        }
        return {"requestId": rid, "status": "pending", "hostName": self.host_name}

    def pair_status(self, request_id: str) -> dict[str, Any]:
        self._prune_pending()
        req = self._pending.get(request_id)
        if not req:
            raise CollabError("配对请求不存在或已过期", "E_PAIR_NOT_FOUND", 404)
        out: dict[str, Any] = {
            "requestId": request_id,
            "status": req["status"],
            "host": {"id": self.store.host_id, "name": self.host_name},
        }
        if req["status"] == "approved":
            out.update(
                {
                    "token": req["token"],
                    "deviceId": req["deviceId"],
                    "permissions": req["permissions"],
                }
            )
        return out

    def approve_pair(self, request_id: str, permissions: list[str] | None) -> dict[str, Any]:
        self._prune_pending()
        req = self._pending.get(request_id)
        if not req:
            raise CollabError("配对请求不存在或已过期", "E_PAIR_NOT_FOUND", 404)
        if req["status"] != "pending":
            raise CollabError("配对请求已处理", "E_PAIR_HANDLED", 409)
        wanted = permissions if permissions is not None else list(DEFAULT_GUEST_PERMISSIONS)
        perms = [p for p in PERMISSIONS if p in wanted or p == "view"]
        rec, token = self.store.add_device(req["device"], perms)
        req.update(
            {
                "status": "approved",
                "token": token,
                "permissions": list(rec["permissions"]),
                "deviceId": rec["id"],
            }
        )
        # 配对码用一次就换，避免已被看到的码继续批准其它设备
        self._new_pair_code()
        return {"ok": True, "device": self._device_public(rec, online=False)}

    def deny_pair(self, request_id: str) -> dict[str, Any]:
        self._prune_pending()
        req = self._pending.get(request_id)
        if not req:
            raise CollabError("配对请求不存在或已过期", "E_PAIR_NOT_FOUND", 404)
        if req["status"] == "pending":
            req["status"] = "denied"
        return {"ok": True}

    async def revoke_device(self, device_id: str) -> bool:
        existed = self.store.revoke_device(device_id)
        conn = self.guest_ws.pop(device_id, None)
        if conn:
            await self._send(conn, self._error_message("E_REVOKED", "你已被主机移除，请重新配对"))
            try:
                await conn.ws.close(code=4003)
            except Exception:
                pass
        if existed:
            await self._broadcast_peer_state()
        return existed

    # ── host state（给主机界面轮询） ──
    def host_state(self) -> dict[str, Any]:
        pairing = self._ensure_pair_code()
        self._prune_pending()
        pending = []
        for req in sorted(self._pending.values(), key=lambda r: r["createdAt"]):
            if req["status"] != "pending":
                continue
            pending.append(
                {
                    "requestId": req["requestId"],
                    "device": req["device"],
                    "createdAt": req["createdAt"],
                    "expiresAt": req["expiresAt"],
                }
            )
        online = set(self.guest_ws)
        devices = []
        for rec in sorted(self.store.list_devices(), key=lambda d: d.get("pairedAt", 0)):
            devices.append(self._device_public(rec, online=rec["id"] in online))
        return {
            "protocol": PROTOCOL_VERSION,
            "hostId": self.store.host_id,
            "hostName": self.host_name,
            "hostConnected": self.host_ws is not None,
            "pairing": pairing,
            "pending": pending,
            "devices": devices,
            "session": self.snapshot,
            "transport": self.transport,
            "serverTime": time.time(),
        }

    def _device_public(self, rec: dict[str, Any], online: bool) -> dict[str, Any]:
        return {
            "id": rec["id"],
            "name": rec.get("name") or rec["id"],
            "platform": rec.get("platform") or "unknown",
            "appVersion": rec.get("appVersion") or "",
            "capabilities": rec.get("capabilities") or {},
            "permissions": list(rec.get("permissions") or ["view"]),
            "online": online,
            "pairedAt": rec.get("pairedAt"),
            "lastSeen": rec.get("lastSeen"),
        }

    # ── WebSocket 注册 ──
    @staticmethod
    def _sanitize_device(device: Any) -> dict[str, Any]:
        if not isinstance(device, dict):
            raise CollabError("设备信息无效", "E_INVALID", 400)
        did = str(device.get("id") or "").strip()[:128]
        name = str(device.get("name") or "").strip()[:128]
        if not did or not name:
            raise CollabError("设备 id 和名称不能为空", "E_INVALID", 400)
        caps = device.get("capabilities")
        if not isinstance(caps, dict):
            caps = {}
        return {
            "id": did,
            "name": name,
            "platform": str(device.get("platform") or "unknown")[:32],
            "appVersion": str(device.get("appVersion") or "")[:64],
            "capabilities": caps,
        }

    async def register_host(self, conn: Connection, device_info: dict[str, Any]) -> None:
        name = str(device_info.get("name") or "").strip()[:128]
        old = self.host_ws
        if old is not None and old is not conn:
            try:
                await old.ws.close(code=4001)
            except Exception:
                pass
        self.host_ws = conn
        if name:
            self.host_name = name
            conn.name = name
            self.store.set_host_name(name)
        self.store.set_host_name(self.host_name)
        await self._send(
            conn,
            {
                "v": PROTOCOL_VERSION,
                "type": "welcome",
                "payload": {
                    "protocol": PROTOCOL_VERSION,
                    "role": "host",
                    "host": {"id": self.store.host_id, "name": self.host_name},
                    "deviceId": self.store.host_id,
                    "permissions": list(PERMISSIONS),
                    "session": self.snapshot,
                    "transport": self.transport,
                    "hostOnline": True,
                    "peers": await self._peer_list(),
                    "pairing": self._ensure_pair_code(),
                },
            },
        )
        await self._broadcast_to_guests(
            {"v": PROTOCOL_VERSION, "type": "host.status", "payload": {"online": True, "host": {"id": self.store.host_id, "name": self.host_name}}}
        )

    async def register_guest(self, conn: Connection, device_info: dict[str, Any]) -> None:
        rec = self.store.get_device(conn.device_id)
        if not rec:
            raise CollabError("设备令牌无效或已被撤销", "E_AUTH", 401)
        self.store.update_device_info(conn.device_id, device_info)
        old = self.guest_ws.get(conn.device_id)
        if old is not None and old is not conn:
            try:
                await old.ws.close(code=4001)
            except Exception:
                pass
        self.guest_ws[conn.device_id] = conn
        await self._send(
            conn,
            {
                "v": PROTOCOL_VERSION,
                "type": "welcome",
                "payload": {
                    "protocol": PROTOCOL_VERSION,
                    "role": "guest",
                    "host": {"id": self.store.host_id, "name": self.host_name},
                    "deviceId": conn.device_id,
                    "permissions": list(conn.permissions),
                    "session": self.snapshot,
                    "transport": self.transport,
                    "hostOnline": self.host_ws is not None,
                    "serverTime": time.time(),
                },
            },
        )
        await self._broadcast_peer_state()
        await self._send(
            conn,
            {
                "v": PROTOCOL_VERSION,
                "type": "host.status",
                "payload": {"online": self.host_ws is not None, "host": {"id": self.store.host_id, "name": self.host_name}},
            },
        )

    async def unregister(self, conn: Connection) -> None:
        if conn.role == "host":
            if self.host_ws is conn:
                self.host_ws = None
                await self._broadcast_to_guests(
                    {"v": PROTOCOL_VERSION, "type": "host.status", "payload": {"online": False, "host": {"id": self.store.host_id, "name": self.host_name}}}
                )
            return
        if self.guest_ws.get(conn.device_id) is conn:
            self.guest_ws.pop(conn.device_id, None)
            await self._broadcast_peer_state()

    # ── 消息处理 ──
    async def handle_message(self, conn: Connection, msg: Any) -> None:
        if not isinstance(msg, dict):
            await self._send_error(conn, "E_INVALID", "消息必须是 JSON 对象")
            return
        mtype = msg.get("type")
        if mtype == "ping":
            payload = msg.get("payload") if isinstance(msg.get("payload"), dict) else {}
            await self._send(
                conn,
                {"v": PROTOCOL_VERSION, "type": "pong", "payload": {"t": payload.get("t"), "serverTime": time.time()}},
            )
            return
        try:
            if conn.role == "host":
                if mtype == "session.publish":
                    await self._host_publish(conn, msg)
                elif mtype == "transport.state":
                    await self._host_transport(conn, msg)
                else:
                    await self._send_error(conn, "E_UNSUPPORTED", f"主机消息不支持：{mtype}")
            else:
                if mtype == "control.command":
                    await self._guest_control(conn, msg)
                else:
                    await self._send_error(conn, "E_UNSUPPORTED", f"设备消息不支持：{mtype}")
        except CollabError as err:
            await self._send_error(conn, err.code, err.message, msg.get("id"))
        except Exception:
            await self._send_error(conn, "E_INTERNAL", "协同网关处理消息失败", msg.get("id"))

    async def _host_publish(self, conn: Connection, msg: dict[str, Any]) -> None:
        if self.host_ws is not conn:
            raise CollabError("主机连接已失效", "E_HOST_REPLACED", 409)
        payload = msg.get("payload") if isinstance(msg.get("payload"), dict) else {}
        project = payload.get("project") if isinstance(payload.get("project"), dict) else {}
        sha = str(project.get("blob") or "")
        try:
            self.blobs.validate_sha(sha)
            if not self.blobs.exists(sha):
                raise CollabError("工程快照 blob 不存在", "E_BLOB_NOT_FOUND", 404)
            size = self.blobs.size(sha)
        except CollabError:
            raise
        except Exception as err:
            raise CollabError(f"工程快照无效：{err}", "E_INVALID", 400) from err
        try:
            revision = int(payload.get("revision") or 0)
        except (TypeError, ValueError) as err:
            raise CollabError("revision 必须是整数", "E_INVALID", 400) from err
        snapshot = {
            "revision": revision,
            "title": str(payload.get("title") or "")[:200],
            "project": {"blob": sha, "size": size, "name": str(project.get("name") or "project.kagami")[:200]},
            "updatedAt": time.time(),
        }
        self.snapshot = snapshot
        await self._broadcast_to_guests(
            {"v": PROTOCOL_VERSION, "type": "session.snapshot", "payload": snapshot}
        )

    async def _host_transport(self, conn: Connection, msg: dict[str, Any]) -> None:
        if self.host_ws is not conn:
            raise CollabError("主机连接已失效", "E_HOST_REPLACED", 409)
        payload = msg.get("payload") if isinstance(msg.get("payload"), dict) else {}
        state = self._sanitize_transport(payload)
        self.transport = state
        await self._broadcast_to_guests(
            {"v": PROTOCOL_VERSION, "type": "transport.state", "payload": state}
        )

    @staticmethod
    def _sanitize_transport(payload: dict[str, Any]) -> dict[str, Any]:
        def finite(value: Any, default: float = 0.0) -> float:
            try:
                n = float(value)
                if n != n or n in (float("inf"), float("-inf")):
                    return default
                return max(0.0, n)
            except (TypeError, ValueError):
                return default

        cycle = payload.get("cycle")
        clean_cycle = None
        if isinstance(cycle, dict):
            start = finite(cycle.get("start"))
            end = finite(cycle.get("end"))
            if end > start:
                clean_cycle = {"start": start, "end": end}
        return {
            "playing": bool(payload.get("playing")),
            "seconds": finite(payload.get("seconds")),
            "cycle": clean_cycle,
            "cycleOn": bool(payload.get("cycleOn")) and clean_cycle is not None,
            "hostTime": finite(payload.get("hostTime"), time.time()),
        }

    async def _guest_control(self, conn: Connection, msg: dict[str, Any]) -> None:
        if "control" not in conn.permissions:
            raise CollabError("设备没有控制权限", "E_FORBIDDEN", 403)
        payload = msg.get("payload") if isinstance(msg.get("payload"), dict) else {}
        action = payload.get("action")
        if action not in ("play", "pause", "stop", "toggle", "seek", "setCycle"):
            raise CollabError("不支持的走带操作", "E_UNSUPPORTED", 400)
        cmd: dict[str, Any] = {"action": action}
        if action == "seek":
            try:
                seconds = float(payload.get("seconds"))
            except (TypeError, ValueError) as err:
                raise CollabError("seek 需要 seconds", "E_INVALID", 400) from err
            if seconds != seconds:
                raise CollabError("seek 需要有效的 seconds", "E_INVALID", 400)
            cmd["seconds"] = max(0.0, seconds)
        elif action == "setCycle":
            cycle = payload.get("cycle")
            if cycle is not None:
                if not isinstance(cycle, dict):
                    raise CollabError("cycle 格式无效", "E_INVALID", 400)
                try:
                    start = float(cycle.get("start"))
                    end = float(cycle.get("end"))
                except (TypeError, ValueError) as err:
                    raise CollabError("cycle 需要 start/end", "E_INVALID", 400) from err
                if start != start or end != end or end <= start:
                    raise CollabError("cycle 范围无效", "E_INVALID", 400)
                cmd["cycle"] = {"start": max(0.0, start), "end": end}
            else:
                cmd["cycle"] = None
            cmd["cycleOn"] = bool(payload.get("cycleOn"))
        host = self.host_ws
        if host is None:
            raise CollabError("主机当前不在线", "E_HOST_OFFLINE", 503)
        op_id = msg.get("id") or payload.get("opId") or uuid.uuid4().hex
        if not isinstance(op_id, str):
            op_id = str(op_id)
        sent = await self._send(
            host,
            {"v": PROTOCOL_VERSION, "type": "control.command", "id": op_id[:100], "payload": cmd},
        )
        if not sent:
            raise CollabError("主机当前不在线", "E_HOST_OFFLINE", 503)

    # ── 发送辅助 ──
    @staticmethod
    def _error_message(code: str, message: str, op_id: Any = None) -> dict[str, Any]:
        out: dict[str, Any] = {"v": PROTOCOL_VERSION, "type": "error", "code": code, "message": message}
        if op_id is not None:
            out["id"] = op_id
        return out

    async def _send_error(self, conn: Connection, code: str, message: str, op_id: Any = None) -> None:
        await self._send(conn, self._error_message(code, message, op_id))

    async def _send(self, conn: Connection, message: dict[str, Any]) -> bool:
        try:
            await conn.send(message)
            return True
        except Exception:
            return False

    async def _broadcast_to_guests(self, message: dict[str, Any]) -> None:
        dead: list[str] = []
        for did, conn in list(self.guest_ws.items()):
            if not await self._send(conn, message):
                dead.append(did)
        for did in dead:
            self.guest_ws.pop(did, None)

    async def _broadcast_peer_state(self) -> None:
        host = self.host_ws
        if host is None:
            return
        peers = await self._peer_list()
        await self._send(
            host,
            {"v": PROTOCOL_VERSION, "type": "peer.state", "payload": {"count": len(peers), "peers": peers}},
        )

    async def _peer_list(self) -> list[dict[str, Any]]:
        out = []
        for did in self.guest_ws:
            rec = self.store.get_device(did)
            out.append(
                {
                    "id": did,
                    "name": (rec or {}).get("name") or did,
                    "platform": (rec or {}).get("platform") or "unknown",
                }
            )
        return out

    async def _broadcast_job(self, event: dict[str, Any]) -> None:
        message = {"v": PROTOCOL_VERSION, "type": "job.event", "payload": event.get("payload")}
        if self.host_ws is not None and self.host_ws is not None:
            await self._send(self.host_ws, message)
        await self._broadcast_to_guests(message)

    # ── 任务入口（REST 调用） ──
    def submit_job(self, identity: Identity, task: str, inputs: dict[str, str], params: dict[str, Any], target: str | None = None) -> dict[str, Any]:
        self.require_permission(identity, "compute")
        try:
            return self.jobs.submit(task, inputs, params, requested_by=identity.device_id, target=target)
        except JobError as err:
            raise CollabError(str(err), "E_JOB", 400) from err

    def list_jobs(self) -> list[dict[str, Any]]:
        return self.jobs.list()

    def get_job(self, job_id: str) -> dict[str, Any] | None:
        return self.jobs.get(job_id)

    def cancel_job(self, identity: Identity, job_id: str) -> dict[str, Any]:
        self.require_permission(identity, "compute")
        job = self.jobs.cancel(job_id)
        if job is None:
            raise CollabError("找不到任务", "E_NOT_FOUND", 404)
        return job
