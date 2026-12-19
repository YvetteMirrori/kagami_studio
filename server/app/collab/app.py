"""协同网关的 FastAPI 应用：REST（配对/主机管理/blob/任务）+ WebSocket。

由 ``desktop/launcher.py`` 在用户打开主机模式时以独立端口启动；主分析后端始终只
监听回环地址，不把未鉴权的模型接口暴露到局域网。
"""

from __future__ import annotations

import asyncio
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from starlette.concurrency import run_in_threadpool

from .blobs import BlobError
from .runtime import CollabError, CollabRuntime, Connection
from .schemas import BlobComplete, JobCreate, NodeCreate, PairApprove, PairRequest


def _http_error(err: CollabError) -> HTTPException:
    return HTTPException(status_code=err.status, detail=err.message)


def create_collab_app(runtime: CollabRuntime) -> FastAPI:
    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        runtime.bind_loop(asyncio.get_running_loop())
        runtime.start()
        yield

    app = FastAPI(title="Kagami Studio collab gateway", lifespan=lifespan)
    app.state.runtime = runtime

    origins = os.environ.get(
        "KAGAMI_COLLAB_ORIGIN_REGEX",
        r"^(https?://(localhost|127\.0\.0\.1)(:\d+)?|http://[^/]+:18765)$",
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origin_regex=origins,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["X-Blob-Size", "X-Blob-Chunks", "Content-Range", "Accept-Ranges", "Content-Length"],
        max_age=600,
    )

    def auth(request: Request, role: str | None = None, permission: str | None = None):
        try:
            identity = runtime.authenticate_header(request.headers.get("authorization"))
            if role == "host":
                runtime.require_host(identity)
            if permission:
                runtime.require_permission(identity, permission)
            return identity
        except CollabError as err:
            raise _http_error(err) from err

    # ── 配对 ──
    @app.post("/api/collab/pair")
    async def pair(body: PairRequest, request: Request):
        client_ip = request.client.host if request.client else ""
        try:
            return runtime.pair_request(body.code, body.device.model_dump(), client_ip)
        except CollabError as err:
            raise _http_error(err) from err

    @app.get("/api/collab/pair/{request_id}")
    async def pair_status(request_id: str):
        try:
            return runtime.pair_status(request_id)
        except CollabError as err:
            raise _http_error(err) from err

    # ── 主机管理（host token） ──
    @app.get("/api/collab/host/state")
    async def host_state(request: Request):
        auth(request, role="host")
        return runtime.host_state()

    @app.post("/api/collab/host/pairing/rotate")
    async def rotate_pairing(request: Request):
        auth(request, role="host")
        return runtime.rotate_pairing()

    @app.post("/api/collab/host/pair/{request_id}/approve")
    async def approve_pair(request_id: str, body: PairApprove, request: Request):
        auth(request, role="host")
        try:
            return runtime.approve_pair(request_id, body.permissions)
        except CollabError as err:
            raise _http_error(err) from err

    @app.post("/api/collab/host/pair/{request_id}/deny")
    async def deny_pair(request_id: str, request: Request):
        auth(request, role="host")
        try:
            return runtime.deny_pair(request_id)
        except CollabError as err:
            raise _http_error(err) from err

    @app.delete("/api/collab/host/devices/{device_id}")
    async def revoke_device(device_id: str, request: Request):
        auth(request, role="host")
        if not await runtime.revoke_device(device_id):
            raise HTTPException(status_code=404, detail="设备不存在")
        return {"ok": True}

    # ── 计算节点（本地主机 + 可选远端 Kagami 后端） ──
    @app.get("/api/collab/nodes")
    async def compute_nodes(request: Request):
        auth(request, permission="view")
        return {"nodes": runtime.nodes_public()}

    @app.post("/api/collab/host/nodes")
    async def add_compute_node(body: NodeCreate, request: Request):
        auth(request, role="host")
        try:
            node = await run_in_threadpool(runtime.add_node, body.name, body.url)
        except CollabError as err:
            raise _http_error(err) from err
        return {"node": node, "nodes": runtime.nodes_public()}

    @app.delete("/api/collab/host/nodes/{node_id}")
    async def remove_compute_node(node_id: str, request: Request):
        auth(request, role="host")
        if not runtime.remove_node(node_id):
            raise HTTPException(status_code=404, detail="计算节点不存在")
        return {"ok": True, "nodes": runtime.nodes_public()}

    # ── 内容寻址 blob ──
    @app.head("/api/collab/blobs/{sha}")
    async def blob_head(sha: str, request: Request):
        auth(request, permission="view")
        try:
            size = await run_in_threadpool(runtime.blobs.size, sha)
        except BlobError as err:
            raise HTTPException(status_code=404, detail=str(err)) from err
        return Response(
            status_code=200,
            headers={
                "X-Blob-Size": str(size),
                "X-Blob-Chunks": str(runtime.blobs.chunk_count(size)),
                "Accept-Ranges": "bytes",
            },
        )

    @app.get("/api/collab/blobs/{sha}/chunks")
    async def blob_chunks(sha: str, request: Request):
        """未完成 blob 已收到的分块序号；前端重试上传时跳过这些块。"""
        auth(request, permission="upload")
        try:
            received = await run_in_threadpool(runtime.blobs.received_chunks, sha)
            complete = await run_in_threadpool(runtime.blobs.exists, sha)
        except BlobError as err:
            raise HTTPException(status_code=400, detail=str(err)) from err
        return {"sha": sha, "received": received, "complete": complete}

    @app.put("/api/collab/blobs/{sha}/chunks/{index}")
    async def blob_put_chunk(sha: str, index: int, request: Request):
        auth(request, permission="upload")
        data = await request.body()
        try:
            await run_in_threadpool(runtime.blobs.put_chunk, sha, index, data)
        except BlobError as err:
            raise HTTPException(status_code=400, detail=str(err)) from err
        return {"ok": True, "index": index, "size": len(data)}

    @app.post("/api/collab/blobs/{sha}/complete")
    async def blob_complete(sha: str, body: BlobComplete, request: Request):
        auth(request, permission="upload")
        try:
            size = await run_in_threadpool(runtime.blobs.complete, sha, body.size)
        except BlobError as err:
            raise HTTPException(status_code=400, detail=str(err)) from err
        return {"sha": sha, "size": size}

    @app.get("/api/collab/blobs/{sha}")
    async def blob_get(sha: str, request: Request):
        auth(request, permission="view")
        try:
            path = runtime.blobs.path(sha)
            if not await run_in_threadpool(path.is_file):
                raise HTTPException(status_code=404, detail="blob 不存在")
        except BlobError as err:
            raise HTTPException(status_code=400, detail=str(err)) from err
        # FileResponse 按 Starlette 的 Range 支持返回 200/206
        return FileResponse(path, media_type="application/octet-stream")

    # ── 计算任务 ──
    @app.post("/api/collab/jobs")
    async def create_job(body: JobCreate, request: Request):
        identity = auth(request)
        try:
            return runtime.submit_job(identity, body.task, body.inputs, body.params, body.target)
        except CollabError as err:
            raise _http_error(err) from err

    @app.get("/api/collab/jobs")
    async def jobs(request: Request):
        auth(request)
        return {"jobs": runtime.list_jobs()}

    @app.get("/api/collab/jobs/{job_id}")
    async def job(job_id: str, request: Request):
        auth(request)
        found = runtime.get_job(job_id)
        if not found:
            raise HTTPException(status_code=404, detail="找不到任务")
        return found

    @app.post("/api/collab/jobs/{job_id}/cancel")
    async def cancel_job(job_id: str, request: Request):
        identity = auth(request)
        try:
            return runtime.cancel_job(identity, job_id)
        except CollabError as err:
            raise _http_error(err) from err

    @app.get("/api/collab/ping")
    async def ping():
        return {"app": "kagami_studio_collab", "protocol": 1}

    # ── WebSocket ──
    @app.websocket("/ws")
    async def websocket_endpoint(ws: WebSocket):
        await ws.accept()
        try:
            hello = await asyncio.wait_for(ws.receive_json(), timeout=10.0)
        except Exception:
            await ws.close(code=4001)
            return
        if not isinstance(hello, dict) or hello.get("type") != "hello":
            try:
                await ws.send_json({"v": 1, "type": "error", "code": "E_PROTOCOL", "message": "第一条消息必须是 hello"})
            finally:
                await ws.close(code=4002)
            return
        try:
            identity = runtime.authenticate_token(hello.get("token") if isinstance(hello.get("token"), str) else "")
        except CollabError as err:
            try:
                await ws.send_json({"v": 1, "type": "error", "code": err.code, "message": err.message})
            finally:
                await ws.close(code=4001)
            return
        raw_device = hello.get("device") if isinstance(hello.get("device"), dict) else {}
        conn = Connection(ws, identity.role, identity.device_id, identity.name, identity.permissions)
        try:
            if identity.role == "host":
                await runtime.register_host(conn, raw_device)
            else:
                info = runtime._sanitize_device({**raw_device, "id": identity.device_id})
                await runtime.register_guest(conn, info)
        except CollabError as err:
            try:
                await ws.send_json({"v": 1, "type": "error", "code": err.code, "message": err.message})
            finally:
                await ws.close(code=4001)
            return

        try:
            while True:
                msg = await ws.receive_json()
                await runtime.handle_message(conn, msg)
        except WebSocketDisconnect:
            pass
        except Exception:
            # 格式错误 / 客户端强制断开：结束这条连接即可
            pass
        finally:
            await runtime.unregister(conn)

    return app
