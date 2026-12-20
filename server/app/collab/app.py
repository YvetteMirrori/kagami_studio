"""协同网关的 FastAPI 应用：REST（配对/主机管理/blob/任务）+ WebSocket。

由 ``desktop/launcher.py`` 在用户打开主机模式时以独立端口启动；主分析后端始终只
监听回环地址，不把未鉴权的模型接口暴露到局域网。
"""

from __future__ import annotations

import asyncio
import os
import re
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool

from .blobs import BlobError
from .runtime import CollabError, CollabRuntime, Connection
from .schemas import (
    BlobComplete,
    DevicePermissionsUpdate,
    JobCreate,
    NodeCreate,
    PairApprove,
    PairRequest,
)


def _http_error(err: CollabError) -> HTTPException:
    return HTTPException(status_code=err.status, detail=err.message)


def _resolve_web_dir(web_dir: str | Path | None = None) -> Path | None:
    """找到浏览器访客前端（web/dist 或桌面版的 app/web）。

    优先显式传入/环境变量 KAGAMI_WEB_DIST；否则按仓库开发布局和桌面打包布局猜。
    """
    candidates: list[Path] = []
    if web_dir is not None:
        candidates.append(Path(web_dir))
    override = os.environ.get("KAGAMI_WEB_DIST") or os.environ.get("KAGAMI_WEB_DIR")
    if override:
        candidates.append(Path(override))
    here = Path(__file__).resolve()
    # 开发仓库：<repo>/server/app/collab/app.py → <repo>/web/dist
    # 桌面版：<app>/server/app/collab/app.py → <app>/web
    candidates += [
        here.parents[3] / "web" / "dist",
        here.parents[3] / "web",
        Path.cwd() / "web" / "dist",
    ]
    for candidate in candidates:
        try:
            if (candidate / "index.html").is_file():
                return candidate
        except OSError:
            continue
    return None


def create_collab_app(runtime: CollabRuntime, web_dir: str | Path | None = None) -> FastAPI:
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

    @app.patch("/api/collab/host/devices/{device_id}")
    async def update_device_permissions(device_id: str, body: DevicePermissionsUpdate, request: Request):
        auth(request, role="host")
        try:
            return await runtime.update_device_permissions(device_id, body.permissions)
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

    # ── 浏览器免安装访客页面 ──
    # 网关同时托管构建好的前端：GET /guest/ 返回 index.html，前端检测到 /guest 路径后
    # 进入浏览器访客流程（读取邀请码 -> 配对 -> 只读副本 + 远端控制）。所有接口路由都在
    # 这些挂载之前注册，/api 与 /ws 优先匹配。
    resolved_web = _resolve_web_dir(web_dir)
    if resolved_web is not None and (resolved_web / "assets").is_dir():
        index_file = resolved_web / "index.html"

        @app.get("/", include_in_schema=False)
        async def guest_root():
            return RedirectResponse(url="/guest/", status_code=307)

        @app.get("/guest", include_in_schema=False)
        async def guest_entry_redirect():
            return RedirectResponse(url="/guest/", status_code=307)

        @app.get("/guest/", include_in_schema=False)
        async def guest_entry():
            return FileResponse(index_file, media_type="text/html", headers={"Cache-Control": "no-cache"})

        # 前端里的 ./logo.png 等相对路径在 /guest/ 下会请求 /guest/logo.png；同时保留
        # /assets 挂载，因为 Vite 构建产物使用绝对 /assets/... 路径。
        app.mount("/guest", StaticFiles(directory=resolved_web, html=True), name="collab-guest-root")
        app.mount("/assets", StaticFiles(directory=resolved_web / "assets"), name="collab-guest-assets")

        @app.get("/{asset_name}", include_in_schema=False)
        async def guest_root_asset(asset_name: str):
            if asset_name == "index.html" or not re.fullmatch(r"[A-Za-z0-9._-]+", asset_name):
                raise HTTPException(status_code=404)
            path = resolved_web / asset_name
            if not path.is_file():
                raise HTTPException(status_code=404)
            return FileResponse(path)
    else:
        @app.get("/guest", include_in_schema=False)
        @app.get("/guest/", include_in_schema=False)
        async def guest_unavailable():
            raise HTTPException(status_code=404, detail="浏览器访客前端尚未构建：请先运行 npm run build，或在桌面版中使用")

    return app
