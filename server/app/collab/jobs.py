"""主机计算任务队列。

任务输入/结果都通过 BlobStore 以内容哈希引用；工作线程负责调用现有主后端的 HTTP
分析接口（不复制模型代码）。目前主机 PC 是本地执行节点，结构上把 ``task`` 交给
可替换的 handler，后续可接入其他计算节点的 worker 调度。
"""

from __future__ import annotations

import json
import queue
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from typing import Any, Callable

from .blobs import BlobStore

ProgressFn = Callable[[str, float], None]
HandlerFn = Callable[[dict[str, bytes], dict[str, Any], ProgressFn, threading.Event], dict[str, Any]]


class JobCancelled(Exception):
    pass


class JobError(Exception):
    pass


def _http_error_text(err: urllib.error.HTTPError) -> str:
    try:
        raw = err.read().decode("utf-8", "replace")
        data = json.loads(raw)
        if isinstance(data, dict) and isinstance(data.get("detail"), str):
            return data["detail"]
        return raw[:300] or f"HTTP {err.code}"
    except Exception:
        return f"HTTP {err.code}"


class JobManager:
    def __init__(self, blobs: BlobStore, backend_url: str, device_id: str, emit: Callable[[dict[str, Any]], None] | None = None):
        self.blobs = blobs
        self.backend_url = backend_url.rstrip("/")
        self.device_id = device_id
        self._emit = emit
        self._lock = threading.RLock()
        self._jobs: dict[str, dict[str, Any]] = {}
        self._queue: "queue.Queue[str]" = queue.Queue()
        self._thread: threading.Thread | None = None
        self.handlers: dict[str, HandlerFn] = {}
        self._register_defaults()

    # ── 生命周期 ──
    def start(self) -> None:
        with self._lock:
            if self._thread and self._thread.is_alive():
                return
            self._thread = threading.Thread(target=self._worker, name="kagami-collab-jobs", daemon=True)
            self._thread.start()

    def set_emit(self, emit: Callable[[dict[str, Any]], None] | None) -> None:
        self._emit = emit

    def register_handler(self, task: str, handler: HandlerFn) -> None:
        self.handlers[task] = handler

    def _register_defaults(self) -> None:
        self.register_handler("analyze.beats", self._analysis_handler("analyze.beats", "/api/analyze/beats"))
        self.register_handler("analyze.chords", self._analysis_handler("analyze.chords", "/api/analyze/chords"))
        self.register_handler("analyze.onsets", self._analysis_handler("analyze.onsets", "/api/analyze/onsets"))
        self.register_handler("analyze.pitch", self._analysis_handler("analyze.pitch", "/api/analyze/pitch", model=True))
        self.register_handler("separate", self._separate_handler)

    # ── 提交 / 查询 ──
    def submit(
        self,
        task: str,
        inputs: dict[str, str],
        params: dict[str, Any] | None = None,
        requested_by: str = "",
        target: str | None = None,
    ) -> dict[str, Any]:
        if task not in self.handlers:
            raise JobError(f"不支持的任务类型：{task}")
        if target is not None and target != self.device_id:
            current = self.handlers.get(task)
            if current is None:
                raise JobError("目标设备不具备该任务的执行能力")
            raise JobError("目标设备当前不在线或不支持该任务")
        for key, sha in inputs.items():
            self.blobs.validate_sha(sha)
            if not self.blobs.exists(sha):
                raise JobError(f"任务输入不存在：{key}")
        job_id = "job-" + uuid.uuid4().hex[:16]
        now = time.time()
        job: dict[str, Any] = {
            "id": job_id,
            "task": task,
            "inputs": dict(inputs),
            "params": dict(params or {}),
            "target": target,
            "deviceId": self.device_id,
            "requestedBy": requested_by,
            "state": "queued",
            "phase": "queued",
            "progress": 0.0,
            "error": None,
            "result": None,
            "createdAt": now,
            "startedAt": None,
            "finishedAt": None,
            "_cancel": threading.Event(),
        }
        with self._lock:
            self._jobs[job_id] = job
            snapshot = self._public(job)
        self._emit_event(snapshot)
        self._queue.put(job_id)
        return snapshot

    def get(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            job = self._jobs.get(job_id)
            return self._public(job) if job else None

    def list(self, limit: int = 50) -> list[dict[str, Any]]:
        with self._lock:
            jobs = sorted(self._jobs.values(), key=lambda j: j["createdAt"], reverse=True)
            return [self._public(j) for j in jobs[:limit]]

    def cancel(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return None
            job["_cancel"].set()
            if job["state"] == "queued":
                job["state"] = "cancelled"
                job["phase"] = "cancelled"
                job["finishedAt"] = time.time()
                snapshot = self._public(job)
            elif job["state"] == "running":
                job["phase"] = "canceling"
                snapshot = self._public(job)
            else:
                snapshot = self._public(job)
        self._emit_event(snapshot)
        return snapshot

    # ── 内部 ──
    @staticmethod
    def _public(job: dict[str, Any]) -> dict[str, Any]:
        return {k: v for k, v in job.items() if not k.startswith("_")}

    def _emit_event(self, snapshot: dict[str, Any]) -> None:
        if self._emit:
            try:
                self._emit({"type": "job.event", "payload": snapshot})
            except Exception:
                pass

    def _set(self, job_id: str, **fields: Any) -> dict[str, Any]:
        with self._lock:
            job = self._jobs[job_id]
            job.update(fields)
            return self._public(job)

    def _progress(self, job_id: str, phase: str, value: float) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job or job["state"] != "running":
                return
            job["phase"] = phase
            try:
                job["progress"] = max(0.0, min(1.0, float(value)))
            except (TypeError, ValueError):
                pass
            snapshot = self._public(job)
        self._emit_event(snapshot)

    def _worker(self) -> None:
        while True:
            job_id = self._queue.get()
            try:
                with self._lock:
                    job = self._jobs.get(job_id)
                    if not job:
                        continue
                    cancel = job["_cancel"]
                    if job["state"] == "cancelled" or cancel.is_set():
                        job["state"] = "cancelled"
                        job["phase"] = "cancelled"
                        job["finishedAt"] = time.time()
                        snapshot = self._public(job)
                    else:
                        job["state"] = "running"
                        job["phase"] = "running"
                        job["startedAt"] = time.time()
                        snapshot = self._public(job)
                        job = dict(job)  # 快照，后续不持锁
                self._emit_event(snapshot)
                if snapshot["state"] != "running":
                    continue
                handler = self.handlers.get(job["task"])
                if handler is None:
                    raise JobError(f"不支持的任务类型：{job['task']}")
                inputs = {k: self.blobs.read_bytes(v) for k, v in job["inputs"].items()}
                result = handler(inputs, job["params"], lambda p, v: self._progress(job_id, p, v), cancel)
                if cancel.is_set():
                    raise JobCancelled()
                snapshot = self._set(job_id, state="done", phase="done", progress=1.0, result=result, finishedAt=time.time())
                self._emit_event(snapshot)
            except JobCancelled:
                snapshot = self._set(job_id, state="cancelled", phase="cancelled", finishedAt=time.time())
                self._emit_event(snapshot)
            except Exception as exc:  # 包括 handler 错误与输入缺失
                with self._lock:
                    job = self._jobs.get(job_id)
                    if job and job["state"] == "cancelled":
                        snapshot = self._public(job)
                    else:
                        snapshot = self._set(job_id, state="error", phase="error", error=str(exc) or exc.__class__.__name__, finishedAt=time.time())
                self._emit_event(snapshot)
            finally:
                self._queue.task_done()

    # ── 主后端调用 ──
    def _backend_json(self, path: str, body: bytes | None = None, method: str = "POST", timeout: float = 900.0) -> Any:
        url = self.backend_url + path
        headers = {"Content-Type": "application/octet-stream"} if body is not None else {}
        req = urllib.request.Request(url, data=body, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            raise JobError(_http_error_text(err)) from err
        except urllib.error.URLError as err:
            raise JobError(f"无法连接主机分析后端：{err.reason}") from err

    def _backend_bytes(self, path: str, timeout: float = 300.0) -> bytes:
        req = urllib.request.Request(self.backend_url + path, method="GET")
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read()
        except urllib.error.HTTPError as err:
            raise JobError(_http_error_text(err)) from err
        except urllib.error.URLError as err:
            raise JobError(f"无法连接主机分析后端：{err.reason}") from err

    def _analysis_handler(self, task: str, path: str, *, model: bool = False) -> HandlerFn:
        def handler(inputs: dict[str, bytes], params: dict[str, Any], progress: ProgressFn, cancel: threading.Event) -> dict[str, Any]:
            pcm = inputs.get("pcm")
            if pcm is None:
                raise JobError("缺少输入 pcm")
            try:
                sr = int(params.get("sr") or 22050)
            except (TypeError, ValueError) as err:
                raise JobError("sr 必须是整数") from err
            query: dict[str, str] = {"sr": str(sr)}
            if model:
                wanted = params.get("model")
                if wanted in ("tiny", "full"):
                    query["model"] = str(wanted)
            progress("running", 0.05)
            data = self._backend_json(f"{path}?{urllib.parse.urlencode(query)}", pcm)
            if cancel.is_set():
                raise JobCancelled()
            raw = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            sha, size = self.blobs.put_bytes(raw)
            return {"json": {"blob": sha, "size": size}}
        return handler

    def _separate_handler(self, inputs: dict[str, bytes], params: dict[str, Any], progress: ProgressFn, cancel: threading.Event) -> dict[str, Any]:
        pcm = inputs.get("pcm")
        if pcm is None:
            raise JobError("缺少输入 pcm")
        model = str(params.get("model") or "htdemucs")
        query = urllib.parse.urlencode({"model": model, "channels": 2})
        progress("uploading", 0.02)
        status = self._backend_json(f"/api/separate?{query}", pcm)
        backend_id = status.get("id")
        if not backend_id:
            raise JobError("主机分轨后端没有返回任务 id")
        try:
            last_progress = 0.02
            while status.get("state") != "done":
                if cancel.is_set():
                    try:
                        self._backend_json(f"/api/separate/{backend_id}", method="DELETE", timeout=10)
                    except Exception:
                        pass
                    raise JobCancelled()
                if status.get("state") in ("error", "cancelled"):
                    raise JobError(str(status.get("error") or ("已取消" if status.get("state") == "cancelled" else "分轨失败")))
                value = float(status.get("progress") or 0)
                last_progress = max(last_progress, 0.02 + value * 0.85)
                progress(str(status.get("state") or "running"), last_progress)
                time.sleep(0.5)
                status = self._backend_json(f"/api/separate/{backend_id}", method="GET", timeout=30)
            progress("downloading", 0.9)
            stems: dict[str, dict[str, Any]] = {}
            for stem in status.get("stemList") or status.get("stems") or []:
                name = stem.get("id") if isinstance(stem, dict) else str(stem)
                if not name:
                    continue
                data = self._backend_bytes(f"/api/separate/{backend_id}/{urllib.parse.quote(name)}")
                sha, size = self.blobs.put_bytes(data)
                stems[name] = {"blob": sha, "size": size}
            progress("downloading", 0.99)
            return {"stems": stems}
        finally:
            try:
                self._backend_json(f"/api/separate/{backend_id}", method="DELETE", timeout=10)
            except Exception:
                pass
