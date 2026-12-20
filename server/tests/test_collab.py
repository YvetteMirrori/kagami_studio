"""协同网关：配对/权限、blob、任务队列、WebSocket 会话与走带转发。"""

from __future__ import annotations

import asyncio
import hashlib
import json
import socket
import threading
import time
import urllib.error
import urllib.request
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace

import pytest
import uvicorn

from app.collab.app import create_collab_app
from app.collab.blobs import BlobError, BlobStore
from app.collab.discovery import LanBeacon
from app.collab.jobs import JobError, JobManager
from app.collab.net import classify_ip
from app.collab.runtime import CollabError, CollabRuntime
from app.collab.usb import configure_usb_reverse

HOST_TOKEN = "test-host-token-123456"


def make_runtime(tmp_path: Path) -> CollabRuntime:
    return CollabRuntime(tmp_path / "collab", HOST_TOKEN, host_name="Test PC", backend_url="http://127.0.0.1:9")


def http_json(base: str, method: str, path: str, body: object | None = None, token: str | None = None):
    data = None
    headers = {}
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(base + path, data=data, method=method, headers=headers)
    with urllib.request.urlopen(req, timeout=10) as resp:
        raw = resp.read()
        return resp.status, (json.loads(raw.decode("utf-8")) if raw else None)


def http_json_error(base: str, method: str, path: str, body: object | None = None, token: str | None = None):
    with pytest.raises(urllib.error.HTTPError) as info:
        http_json(base, method, path, body, token)
    return info.value.code


@contextmanager
def run_gateway(runtime: CollabRuntime, app=None):
    config = uvicorn.Config(
        app if app is not None else create_collab_app(runtime),
        host="127.0.0.1",
        port=0,
        log_level="warning",
        access_log=False,
        lifespan="on",
    )
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    for _ in range(200):
        if server.started or not thread.is_alive():
            break
        time.sleep(0.02)
    if not server.started:
        raise RuntimeError("test gateway did not start")
    port = server.servers[0].sockets[0].getsockname()[1]
    base = f"http://127.0.0.1:{port}"
    try:
        yield base, port
    finally:
        server.should_exit = True
        thread.join(timeout=5)


def pair_guest(
    base: str,
    runtime: CollabRuntime,
    device: dict,
    permissions: list[str] | None = None,
) -> tuple[str, str, str]:
    status, state = http_json(base, "GET", "/api/collab/host/state", token=HOST_TOKEN)
    assert status == 200
    code = state["pairing"]["code"]
    _, pending = http_json(base, "POST", "/api/collab/pair", {"code": code, "device": device})
    request_id = pending["requestId"]
    assert pending["status"] == "pending"
    granted = permissions if permissions is not None else ["view", "control", "upload", "edit", "compute"]
    http_json(base, "POST", f"/api/collab/host/pair/{request_id}/approve", {"permissions": granted}, token=HOST_TOKEN)
    _, approved = http_json(base, "GET", f"/api/collab/pair/{request_id}")
    assert approved["status"] == "approved"
    return request_id, approved["token"], approved["deviceId"]


# ── 纯 runtime / 存储 ──


def test_pairing_permissions_and_revocation(tmp_path: Path):
    runtime = make_runtime(tmp_path)
    state = runtime.host_state()
    code = state["pairing"]["code"]
    fidd = {"id": "tablet-1", "name": "Test Pad", "platform": "android", "appVersion": "0.2.5"}

    with pytest.raises(CollabError) as bad:
        runtime.pair_request("000000" if code != "000000" else "111111", fidd, "1.2.3.4")
    assert bad.value.code == "E_PAIR_CODE"

    req = runtime.pair_request(code, fidd, "1.2.3.4")
    assert req["status"] == "pending"
    # 批准前设备拿不到 token
    pending = runtime.pair_status(req["requestId"])
    assert pending["status"] == "pending" and "token" not in pending

    approved = runtime.approve_pair(req["requestId"], ["view", "control"])
    assert approved["device"]["permissions"] == ["view", "control"]
    result = runtime.pair_status(req["requestId"])
    assert result["status"] == "approved"
    token = result["token"]
    identity = runtime.authenticate_token(token)
    assert identity.role == "guest" and identity.device_id == "tablet-1"
    assert identity.permissions == ("view", "control")
    runtime.require_permission(identity, "control")
    with pytest.raises(CollabError):
        runtime.require_permission(identity, "compute")
    # 令牌哈希不会出现在主机可见的设备列表里
    devices = runtime.host_state()["devices"]
    assert devices and "tokenHash" not in devices[0]

    assert runtime.store.revoke_device("tablet-1")
    with pytest.raises(CollabError) as revoked:
        runtime.authenticate_token(token)
    assert revoked.value.code == "E_AUTH"


def test_default_guest_permissions_include_edit(tmp_path: Path):
    """批准时不显式指定权限：默认允许远端模块编辑（主机仍可移除设备）。"""
    runtime = make_runtime(tmp_path)
    code = runtime.host_state()["pairing"]["code"]
    req = runtime.pair_request(
        code,
        {"id": "tablet-default", "name": "Default Pad", "platform": "android", "appVersion": "0.2.5"},
        "1.2.3.4",
    )
    approved = runtime.approve_pair(req["requestId"], None)
    assert "edit" in approved["device"]["permissions"]
    token = runtime.pair_status(req["requestId"])["token"]
    assert "edit" in runtime.authenticate_token(token).permissions


def test_blob_chunks_hash_and_range_checks(tmp_path: Path):
    store = BlobStore(tmp_path / "blobs")
    data = b"a" * (4 * 1024 * 1024) + b"tail"
    sha = hashlib.sha256(data).hexdigest()
    store.put_chunk(sha, 0, data[: 4 * 1024 * 1024])
    assert store.received_chunks(sha) == [0]
    store.put_chunk(sha, 1, data[4 * 1024 * 1024 :])
    assert store.received_chunks(sha) == [0, 1]
    # 尚未 complete 时不可下载
    with pytest.raises(BlobError):
        store.read_bytes(sha)
    assert store.complete(sha, len(data)) == len(data)
    assert store.read_bytes(sha) == data
    assert store.chunk_count(len(data)) == 2

    bad = hashlib.sha256(b"expected-other").hexdigest()
    store.put_chunk(bad, 0, b"actual")
    with pytest.raises(BlobError):
        store.complete(bad, 6)

    out_sha, out_size = store.put_bytes(b"result")
    assert out_sha == hashlib.sha256(b"result").hexdigest() and out_size == 6


def test_job_queue_roundtrip_and_cancel(tmp_path: Path):
    store = BlobStore(tmp_path / "blobs")
    events: list[dict] = []
    jobs = JobManager(store, "http://127.0.0.1:9", "pc-test", emit=events.append)
    jobs.start()

    def echo(inputs, params, progress, cancel):
        progress("working", 0.5)
        out = inputs["data"] + str(params.get("suffix", "")).encode()
        sha, size = store.put_bytes(out)
        return {"blob": sha, "size": size}

    jobs.register_handler("test.echo", echo)
    in_sha, _ = store.put_bytes(b"hello")
    snap = jobs.submit("test.echo", {"data": in_sha}, {"suffix": "!"}, requested_by="tab")
    assert snap["state"] == "queued"
    for _ in range(200):
        current = jobs.get(snap["id"])
        assert current is not None
        if current["state"] in ("done", "error"):
            break
        time.sleep(0.02)
    assert current["state"] == "done", current
    result = current["result"]
    assert store.read_bytes(result["blob"]) == b"hello!"
    assert any(e["payload"]["state"] == "done" for e in events)

    with pytest.raises(JobError):
        jobs.submit("missing.task", {}, {})
    bad_sha = "0" * 64
    with pytest.raises(JobError):
        jobs.submit("test.echo", {"data": bad_sha}, {})
    with pytest.raises(JobError):
        jobs.submit("test.echo", {"data": in_sha}, {"suffix": "!"}, target="another-device")


# ── 真实 HTTP + WebSocket 集成 ──


def test_gateway_http_ws_session_and_transport(tmp_path: Path):
    runtime = make_runtime(tmp_path)

    def run():
        async def main():
            with run_gateway(runtime) as (base, port):
                # 未授权访问主机状态
                assert http_json_error(base, "GET", "/api/collab/host/state") == 401
                _, state = http_json(base, "GET", "/api/collab/host/state", token=HOST_TOKEN)
                assert state["hostConnected"] is False
                device = {"id": "tablet-1", "name": "Test Pad", "platform": "android", "appVersion": "0.2.5"}
                _, guest_token, _ = pair_guest(base, runtime, device)

                # 主机上传工程 blob（分两块，验证 chunk -> complete）
                project = b"PK\x03\x04fake-project-" + b"x" * (4 * 1024 * 1024)
                sha = hashlib.sha256(project).hexdigest()
                for index in range(2):
                    chunk = project[index * 4 * 1024 * 1024 : (index + 1) * 4 * 1024 * 1024]
                    req = urllib.request.Request(
                        f"{base}/api/collab/blobs/{sha}/chunks/{index}",
                        data=chunk,
                        method="PUT",
                        headers={"Authorization": f"Bearer {HOST_TOKEN}"},
                    )
                    with urllib.request.urlopen(req, timeout=10) as resp:
                        assert resp.status == 200
                status, done = http_json(base, "POST", f"/api/collab/blobs/{sha}/complete", {"size": len(project)}, token=HOST_TOKEN)
                assert status == 200 and done["size"] == len(project)
                # Range 下载（支持 206）
                req = urllib.request.Request(
                    f"{base}/api/collab/blobs/{sha}", headers={"Authorization": f"Bearer {HOST_TOKEN}", "Range": "bytes=0-3"}
                )
                with urllib.request.urlopen(req, timeout=10) as resp:
                    assert resp.status == 206
                    assert resp.read() == b"PK\x03\x04"
                # 设备没有 upload 权限的端点也访问不了未授权路径
                assert http_json_error(base, "POST", f"/api/collab/blobs/{sha}/complete", {"size": len(project)}) == 401

                import websockets

                async def recv_until(ws, wanted: str, timeout: float = 5.0):
                    for _ in range(50):
                        raw = await asyncio.wait_for(ws.recv(), timeout=timeout)
                        message = json.loads(raw)
                        if message.get("type") == wanted:
                            return message
                    raise AssertionError(f"没有收到 {wanted}")

                ws_base = f"ws://127.0.0.1:{port}/ws"
                async with websockets.connect(ws_base) as host, websockets.connect(ws_base) as guest:
                    host_device = {"name": "Test PC", "platform": "windows", "appVersion": "test", "capabilities": {"compute": {"cores": 8, "gpu": "Test GPU"}}}
                    await host.send(json.dumps({"v": 1, "type": "hello", "token": HOST_TOKEN, "device": host_device}))
                    host_welcome = await recv_until(host, "welcome")
                    assert host_welcome["payload"]["role"] == "host"
                    assert host_welcome["payload"]["peers"] == []
                    _, host_state = http_json(base, "GET", "/api/collab/host/state", token=HOST_TOKEN)
                    assert host_state["hostCapabilities"]["compute"]["gpu"] == "Test GPU"

                    # 主机先发布工程与走带状态
                    await host.send(json.dumps({"v": 1, "type": "session.publish", "payload": {"revision": 1, "title": "Demo", "project": {"blob": sha, "size": len(project), "name": "demo.kagami"}}}))
                    await host.send(json.dumps({"v": 1, "type": "transport.state", "payload": {"playing": False, "seconds": 12.5, "cycle": {"start": 0, "end": 4}, "cycleOn": True, "hostTime": time.time()}}))
                    await asyncio.sleep(0.1)

                    await guest.send(json.dumps({"v": 1, "type": "hello", "token": guest_token, "device": device}))
                    guest_welcome = await recv_until(guest, "welcome")
                    assert guest_welcome["payload"]["role"] == "guest"
                    assert guest_welcome["payload"]["session"]["project"]["blob"] == sha
                    assert guest_welcome["payload"]["transport"]["seconds"] == 12.5
                    assert guest_welcome["payload"]["hostOnline"] is True

                    # 主机看到设备上线
                    peer = await recv_until(host, "peer.state")
                    assert peer["payload"]["count"] == 1

                    # 平板控制命令转发给主机
                    await guest.send(json.dumps({"v": 1, "type": "control.command", "id": "cmd-1", "payload": {"action": "seek", "seconds": 42}}))
                    forwarded = await recv_until(host, "control.command")
                    assert forwarded["payload"] == {"action": "seek", "seconds": 42.0}
                    assert forwarded["id"] == "cmd-1"

                    # 主机状态广播给平板
                    await host.send(json.dumps({"v": 1, "type": "transport.state", "payload": {"playing": True, "seconds": 42, "cycle": None, "cycleOn": False}}))
                    broadcast = await recv_until(guest, "transport.state")
                    assert broadcast["payload"]["playing"] is True and broadcast["payload"]["seconds"] == 42

                    # 访客的工程路径级增量转发给主机，并带发送设备 id
                    doc_payload = {
                        "delta": {
                            "lyrics": [
                                {
                                    "kind": "ids",
                                    "changes": {"l1": {"kind": "obj", "changes": {"text": {"kind": "set", "value": "Guest Edit"}}}},
                                }
                            ]
                        },
                        "versions": {"lyrics": 3},
                    }
                    await guest.send(
                        json.dumps(
                            {
                                "v": 1,
                                "type": "session.doc.patch",
                                "id": "doc-1",
                                "payload": doc_payload,
                            }
                        )
                    )
                    forwarded_doc = await recv_until(host, "session.doc.patch")
                    assert forwarded_doc["from"] == "tablet-1"
                    assert forwarded_doc["id"] == "doc-1"
                    assert forwarded_doc["payload"] == doc_payload

                    # 主机广播权威字段补丁给所有访客
                    await host.send(
                        json.dumps(
                            {
                                "v": 1,
                                "type": "session.doc.patch",
                                "id": "doc-2",
                                "payload": {"fields": {"name": "Host Edit"}, "origin": "host-1"},
                            }
                        )
                    )
                    broadcast_doc = await recv_until(guest, "session.doc.patch")
                    assert broadcast_doc["id"] == "doc-2"
                    assert broadcast_doc["payload"] == {"fields": {"name": "Host Edit"}, "origin": "host-1"}

                    # 工作区请求/移动转发给主机；主机广播工作区状态给访客
                    await guest.send(json.dumps({"v": 1, "type": "workspace.request", "id": "ws-1", "payload": {}}))
                    forwarded_ws = await recv_until(host, "workspace.request")
                    assert forwarded_ws["from"] == "tablet-1" and forwarded_ws["payload"] == {}
                    await guest.send(
                        json.dumps(
                            {
                                "v": 1,
                                "type": "workspace.move",
                                "id": "mod-1",
                                "payload": {
                                    "moduleId": "lyrics",
                                    "targetDeviceId": "host-1",
                                    "direction": "left",
                                    "inferLayout": False,
                                },
                            }
                        )
                    )
                    forwarded_move = await recv_until(host, "workspace.move")
                    assert forwarded_move["from"] == "tablet-1"
                    assert forwarded_move["payload"]["moduleId"] == "lyrics"
                    await host.send(
                        json.dumps(
                            {
                                "v": 1,
                                "type": "workspace.state",
                                "payload": {"revision": 2, "devices": [], "modules": {}},
                            }
                        )
                    )
                    ws_broadcast = await recv_until(guest, "workspace.state")
                    assert ws_broadcast["payload"] == {"revision": 2, "devices": [], "modules": {}}
                    # 网关持久保存主机工作区，host_state 供主机换浏览器后恢复
                    status, host_view = http_json(base, "GET", "/api/collab/host/state", token=HOST_TOKEN)
                    assert status == 200
                    assert host_view["workspace"] == {"revision": 2, "devices": [], "modules": {}}

                    # 主机随时调整已配对设备权限：在线访客立即收到 permissions.state，编辑网关开始拒绝
                    status, updated = http_json(
                        base,
                        "PATCH",
                        "/api/collab/host/devices/tablet-1",
                        {"permissions": ["view", "control"]},
                        token=HOST_TOKEN,
                    )
                    assert status == 200 and updated["device"]["permissions"] == ["view", "control"]
                    perms_msg = await recv_until(guest, "permissions.state")
                    assert perms_msg["payload"]["permissions"] == ["view", "control"]
                    await guest.send(
                        json.dumps(
                            {
                                "v": 1,
                                "type": "session.doc.patch",
                                "id": "doc-denied",
                                "payload": {"delta": {"name": [{"kind": "set", "value": "Nope"}]}, "versions": {"name": 1}},
                            }
                        )
                    )
                    denied = await recv_until(guest, "error")
                    assert denied["code"] == "E_FORBIDDEN" and denied["id"] == "doc-denied"
                    status, restored = http_json(
                        base,
                        "PATCH",
                        "/api/collab/host/devices/tablet-1",
                        {"permissions": ["view", "control", "upload", "edit", "compute"]},
                        token=HOST_TOKEN,
                    )
                    assert status == 200 and "edit" in restored["device"]["permissions"]
                    perms_msg = await recv_until(guest, "permissions.state")
                    assert "edit" in perms_msg["payload"]["permissions"]

                    # ping / pong
                    await guest.send(json.dumps({"v": 1, "type": "ping", "payload": {"t": 123}}))
                    pong = await recv_until(guest, "pong")
                    assert pong["payload"]["t"] == 123

                    # 撤销设备：连接被关闭，之后令牌失效
                    status, revoked = http_json(base, "DELETE", "/api/collab/host/devices/tablet-1", token=HOST_TOKEN)
                    assert status == 200 and revoked["ok"]
                    try:
                        while True:
                            raw = await asyncio.wait_for(guest.recv(), timeout=3)
                            message = json.loads(raw)
                            if message.get("type") == "error" and message.get("code") == "E_REVOKED":
                                break
                    except Exception:
                        pass
                    with pytest.raises(CollabError):
                        runtime.authenticate_token(guest_token)

        asyncio.run(main())

    run()


def test_guest_without_edit_permission_cannot_patch_doc(tmp_path: Path):
    runtime = make_runtime(tmp_path)

    def run():
        async def main():
            with run_gateway(runtime) as (base, port):
                device = {"id": "viewer-1", "name": "Viewer Pad", "platform": "android", "appVersion": "0.2.5"}
                _, guest_token, _ = pair_guest(base, runtime, device, ["view", "control"])
                import websockets

                async with websockets.connect(f"ws://127.0.0.1:{port}/ws") as guest:
                    await guest.send(json.dumps({"v": 1, "type": "hello", "token": guest_token, "device": device}))
                    await guest.send(
                        json.dumps(
                            {
                                "v": 1,
                                "type": "session.doc.patch",
                                "id": "doc-denied",
                                "payload": {"fields": {"name": "Nope"}, "versions": {"name": 1}},
                            }
                        )
                    )
                    denied = None
                    for _ in range(20):
                        message = json.loads(await asyncio.wait_for(guest.recv(), timeout=5))
                        if message.get("type") == "error":
                            denied = message
                            break
                    assert denied is not None
                    assert denied["code"] == "E_FORBIDDEN"
                    assert denied.get("id") == "doc-denied"

        asyncio.run(main())

    run()


def test_job_http_auth_and_execution(tmp_path: Path):
    runtime = make_runtime(tmp_path)
    # 不用真实模型：注册一个诊断任务，验证 HTTP 鉴权、输入 blob 和结果回传
    def handler(inputs, params, progress, cancel):
        progress("working", 0.5)
        sha, size = runtime.blobs.put_bytes(inputs["data"] + b"-out")
        return {"blob": sha, "size": size}

    runtime.jobs.register_handler("test.echo", handler)

    with run_gateway(runtime) as (base, _port):
        _, state = http_json(base, "GET", "/api/collab/host/state", token=HOST_TOKEN)
        code = state["pairing"]["code"]
        _, pending = http_json(base, "POST", "/api/collab/pair", {"code": code, "device": {"id": "tab-job", "name": "Tab", "platform": "android"}})
        http_json(base, "POST", f"/api/collab/host/pair/{pending['requestId']}/approve", {"permissions": ["view", "compute"]}, token=HOST_TOKEN)
        _, approved = http_json(base, "GET", f"/api/collab/pair/{pending['requestId']}")
        guest_token = approved["token"]

        in_sha, _ = runtime.blobs.put_bytes(b"hello")
        assert http_json_error(base, "POST", "/api/collab/jobs", {"task": "test.echo", "inputs": {"data": in_sha}}) == 401
        status, job = http_json(base, "POST", "/api/collab/jobs", {"task": "test.echo", "inputs": {"data": in_sha}}, token=guest_token)
        assert status == 200 and job["state"] == "queued"
        for _ in range(200):
            _, current = http_json(base, "GET", f"/api/collab/jobs/{job['id']}", token=guest_token)
            if current["state"] in ("done", "error"):
                break
            time.sleep(0.02)
        assert current["state"] == "done", current
        result_sha = current["result"]["blob"]
        assert runtime.blobs.read_bytes(result_sha) == b"hello-out"
        _, listing = http_json(base, "GET", "/api/collab/jobs", token=HOST_TOKEN)
        assert any(j["id"] == job["id"] for j in listing["jobs"])


def test_remote_compute_node_routes_jobs(tmp_path: Path):
    """远端节点（独立 HTTP 分析后端）可注册，任务按 target 路由到对应节点。"""
    runtime = make_runtime(tmp_path)

    class FakeNode(BaseHTTPRequestHandler):
        request_paths: list[str] = []

        def log_message(self, *args):  # noqa: D401 - 测试安静输出
            return

        def _json(self, payload: object, status: int = 200) -> None:
            data = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            if self.path == "/api/ping":
                self._json({"app": "kagami_studio"})
            elif self.path == "/api/health":
                self._json({"ok": True, "cuda": True, "gpu": "Fake GPU", "backend": "fake"})
            else:
                self._json({"detail": "Not Found"}, 404)

        def do_POST(self):
            length = int(self.headers.get("Content-Length", "0"))
            self.rfile.read(length)
            FakeNode.request_paths.append(self.path)
            if self.path.startswith("/api/analyze/onsets"):
                self._json({"onsets": [{"time": 0.5, "strength": 0.9}], "duration": 1.0, "elapsed": 0.01})
            else:
                self._json({"detail": "Not Found"}, 404)

    fake = ThreadingHTTPServer(("127.0.0.1", 0), FakeNode)
    fake_thread = threading.Thread(target=fake.serve_forever, daemon=True)
    fake_thread.start()
    url = f"http://127.0.0.1:{fake.server_address[1]}"
    try:
        with run_gateway(runtime) as (base, _port):
            status, added = http_json(base, "POST", "/api/collab/host/nodes", {"name": "Fake GPU PC", "url": url}, token=HOST_TOKEN)
            assert status == 200
            node = added["node"]
            assert node["id"].startswith("node-")
            assert node["capabilities"]["server"]["cuda"] is True
            _, listed = http_json(base, "GET", "/api/collab/nodes", token=HOST_TOKEN)
            assert [n["id"] for n in listed["nodes"]][:1] == [runtime.store.host_id]
            assert [n["id"] for n in listed["nodes"]][1] == node["id"]
            # 节点配置持久化：同一数据目录重新创建运行时后节点仍在
            reloaded = make_runtime(tmp_path)
            assert [n["id"] for n in reloaded.nodes_public() if n["kind"] == "node"] == [node["id"]]

            in_sha, _ = runtime.blobs.put_bytes(b"remote-pcm")
            status, job = http_json(
                base,
                "POST",
                "/api/collab/jobs",
                {"task": "analyze.onsets", "inputs": {"pcm": in_sha}, "target": node["id"]},
                token=HOST_TOKEN,
            )
            assert status == 200 and job["deviceId"] == node["id"]
            for _ in range(200):
                _, current = http_json(base, "GET", f"/api/collab/jobs/{job['id']}", token=HOST_TOKEN)
                if current["state"] in ("done", "error"):
                    break
                time.sleep(0.02)
            assert current["state"] == "done", current
            result = json.loads(runtime.blobs.read_bytes(current["result"]["json"]["blob"]))
            assert result["onsets"] == [{"time": 0.5, "strength": 0.9}]
            assert any(path.startswith("/api/analyze/onsets") for path in FakeNode.request_paths)

            # 不存在的目标节点直接拒绝；重复添加和非法地址也被拒绝
            assert http_json_error(
                base, "POST", "/api/collab/jobs", {"task": "analyze.onsets", "inputs": {"pcm": in_sha}, "target": "node-nope"}, token=HOST_TOKEN
            ) == 400
            assert http_json_error(base, "POST", "/api/collab/host/nodes", {"name": "dup", "url": url}, token=HOST_TOKEN) == 409
            assert http_json_error(base, "POST", "/api/collab/host/nodes", {"name": "bad", "url": "ftp://x"}, token=HOST_TOKEN) == 400

            status, removed = http_json(base, "DELETE", f"/api/collab/host/nodes/{node['id']}", token=HOST_TOKEN)
            assert status == 200 and removed["ok"]
            _, after = http_json(base, "GET", "/api/collab/nodes", token=HOST_TOKEN)
            assert all(n["id"] != node["id"] for n in after["nodes"])
    finally:
        fake.shutdown()
        fake.server_close()


def test_guest_web_serving(tmp_path: Path):
    """协同网关可直接托管前端：/guest/ 访客入口、相对资源与绝对 /assets 都可用。"""
    web = tmp_path / "web"
    (web / "assets").mkdir(parents=True)
    (web / "index.html").write_text("<!doctype html><title>guest-app</title>", encoding="utf-8")
    (web / "logo.png").write_bytes(b"PNG")
    (web / "assets" / "app.js").write_text("console.log(1)", encoding="utf-8")
    runtime = make_runtime(tmp_path)
    with run_gateway(runtime, create_collab_app(runtime, web_dir=web)) as (base, _port):
        with urllib.request.urlopen(base + "/guest/", timeout=10) as resp:
            assert resp.status == 200
            assert "guest-app" in resp.read().decode("utf-8")
        with urllib.request.urlopen(base + "/guest/logo.png", timeout=10) as resp:
            assert resp.read() == b"PNG"
        with urllib.request.urlopen(base + "/assets/app.js", timeout=10) as resp:
            assert resp.read() == b"console.log(1)"
        with urllib.request.urlopen(base + "/logo.png", timeout=10) as resp:
            assert resp.read() == b"PNG"
        # 访客前端不遮挡 /api
        status, pong = http_json(base, "GET", "/api/collab/ping")
        assert status == 200 and pong["app"] == "kagami_studio_collab"


def test_network_classification_usb_and_udp_discovery(tmp_path: Path):
    assert classify_ip("192.168.137.1")[0] == "hotspot"
    assert classify_ip("192.168.1.20")[0] == "lan"
    assert classify_ip("100.64.0.7")[0] == "tailscale"
    assert classify_ip("8.8.8.8")[0] == "other"

    calls: list[list[str]] = []

    def runner(args, **kwargs):
        calls.append(list(args))
        if args[1:] == ["devices"]:
            return SimpleNamespace(returncode=0, stdout="List of devices attached\nSER123\tdevice\nBAD1\tunauthorized\n", stderr="")
        if "reverse" in args:
            return SimpleNamespace(returncode=0 if "SER123" in args else 1, stdout="", stderr="" if "SER123" in args else "failed")
        return SimpleNamespace(returncode=1, stdout="", stderr="unexpected")

    usb = configure_usb_reverse(18766, adb_path="C:/fake/adb.exe", runner=runner)
    assert usb["available"] is True and usb["ports"] == [18766]
    by_serial = {d["serial"]: d for d in usb["devices"]}
    assert by_serial["SER123"]["reversed"] is True
    assert by_serial["BAD1"]["reversed"] is False and by_serial["BAD1"]["error"]
    assert ["C:/fake/adb.exe", "-s", "SER123", "reverse", "tcp:18766", "tcp:18766"] in calls

    # adb 可执行文件缺失/启动失败时只返回错误，不影响主机模式
    result = configure_usb_reverse(18766, adb_path="C:/fake/adb.exe", runner=lambda *a, **k: (_ for _ in ()).throw(FileNotFoundError("adb")))
    assert result["available"] is True and result["error"] and result["devices"] == []

    beacon = LanBeacon("host-test", "测试主机", 18766, addresses=[], discovery_port=0)
    status = beacon.start()
    try:
        assert status["running"] is True, status
        probe_port = int(status["port"])
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as client:
            client.settimeout(3)
            client.sendto(json.dumps({"kagami": "collab.discover", "v": 1}).encode("utf-8"), ("127.0.0.1", probe_port))
            data, _addr = client.recvfrom(4096)
        message = json.loads(data.decode("utf-8"))
        assert message["kagami"] == "collab.host"
        assert message["id"] == "host-test" and message["name"] == "测试主机" and message["port"] == 18766
    finally:
        beacon.stop()
    assert beacon.status()["running"] is False
