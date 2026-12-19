"""协同网关：配对/权限、blob、任务队列、WebSocket 会话与走带转发。"""

from __future__ import annotations

import asyncio
import hashlib
import json
import threading
import time
import urllib.error
import urllib.request
from contextlib import contextmanager
from pathlib import Path

import pytest
import uvicorn

from app.collab.app import create_collab_app
from app.collab.blobs import BlobError, BlobStore
from app.collab.jobs import JobManager
from app.collab.runtime import CollabError, CollabRuntime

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
def run_gateway(runtime: CollabRuntime):
    config = uvicorn.Config(
        create_collab_app(runtime),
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


def pair_guest(base: str, runtime: CollabRuntime, device: dict) -> tuple[str, str, str]:
    status, state = http_json(base, "GET", "/api/collab/host/state", token=HOST_TOKEN)
    assert status == 200
    code = state["pairing"]["code"]
    _, pending = http_json(base, "POST", "/api/collab/pair", {"code": code, "device": device})
    request_id = pending["requestId"]
    assert pending["status"] == "pending"
    http_json(base, "POST", f"/api/collab/host/pair/{request_id}/approve", {"permissions": ["view", "control", "upload", "compute"]}, token=HOST_TOKEN)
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


def test_blob_chunks_hash_and_range_checks(tmp_path: Path):
    store = BlobStore(tmp_path / "blobs")
    data = b"a" * (4 * 1024 * 1024) + b"tail"
    sha = hashlib.sha256(data).hexdigest()
    store.put_chunk(sha, 0, data[: 4 * 1024 * 1024])
    store.put_chunk(sha, 1, data[4 * 1024 * 1024 :])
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

    with pytest.raises(Exception):
        jobs.submit("missing.task", {}, {})
    bad_sha = "0" * 64
    with pytest.raises(Exception):
        jobs.submit("test.echo", {"data": bad_sha}, {})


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
                    await host.send(json.dumps({"v": 1, "type": "hello", "token": HOST_TOKEN, "device": {"name": "Test PC", "platform": "windows", "appVersion": "test"}}))
                    host_welcome = await recv_until(host, "welcome")
                    assert host_welcome["payload"]["role"] == "host"
                    assert host_welcome["payload"]["peers"] == []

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
