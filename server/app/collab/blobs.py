"""内容寻址 blob 存储。

音频、工程压缩包、分析结果都不走 WebSocket，而是按 SHA-256 存在这里：
客户端按 4 MiB 分块上传，最后 complete 时服务端重新拼起来校验整体哈希；
下载支持 Range，前端可以断点续传。文件都放在数据目录里，进程重启后 mask 仍可用。
"""

from __future__ import annotations

import hashlib
import math
import os
import re
import shutil
import threading
from pathlib import Path

SHA_RE = re.compile(r"^[0-9a-f]{64}$")
CHUNK_SIZE = 4 * 1024 * 1024
MAX_BLOB_SIZE = 2 * 1024 * 1024 * 1024


class BlobError(Exception):
    """客户端可读的 blob 错误。"""


class BlobStore:
    def __init__(self, root: Path):
        self.root = Path(root)
        self.chunks_dir = self.root / "chunks"
        self.files_dir = self.root / "files"
        self.chunks_dir.mkdir(parents=True, exist_ok=True)
        self.files_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()

    @staticmethod
    def validate_sha(sha: str) -> str:
        if not isinstance(sha, str) or not SHA_RE.fullmatch(sha):
            raise BlobError("blob 哈希无效")
        return sha

    def path(self, sha: str) -> Path:
        return self.files_dir / self.validate_sha(sha)

    def exists(self, sha: str) -> bool:
        return self.path(sha).is_file()

    def size(self, sha: str) -> int:
        path = self.path(sha)
        if not path.is_file():
            raise BlobError("blob 不存在")
        return path.stat().st_size

    def chunk_count(self, size: int) -> int:
        return math.ceil(size / CHUNK_SIZE) if size > 0 else 0

    def put_chunk(self, sha: str, index: int, data: bytes) -> None:
        sha = self.validate_sha(sha)
        if index < 0 or index >= math.ceil(MAX_BLOB_SIZE / CHUNK_SIZE):
            raise BlobError("分块序号无效")
        if len(data) == 0 or len(data) > CHUNK_SIZE:
            raise BlobError("分块大小无效")
        if self.exists(sha):
            return
        with self._lock:
            d = self.chunks_dir / sha
            d.mkdir(parents=True, exist_ok=True)
            tmp = d / f".{index}.tmp"
            tmp.write_bytes(data)
            os.replace(tmp, d / str(index))

    def received_chunks(self, sha: str) -> list[int]:
        """已经收到的分块序号（未完成的 blob 用于断点续传）。"""
        sha = self.validate_sha(sha)
        if self.exists(sha):
            return []
        d = self.chunks_dir / sha
        if not d.is_dir():
            return []
        out: list[int] = []
        for entry in d.iterdir():
            if entry.is_file() and entry.name.isdigit():
                out.append(int(entry.name))
        return sorted(out)

    def complete(self, sha: str, size: int) -> int:
        sha = self.validate_sha(sha)
        if size < 0 or size > MAX_BLOB_SIZE:
            raise BlobError("blob 大小无效")
        expected = self.chunk_count(size)
        with self._lock:
            final = self.path(sha)
            if final.is_file():
                if final.stat().st_size != size:
                    raise BlobError("同哈希的 blob 大小不一致")
                self._cleanup_chunks(sha)
                return size

            chunk_dir = self.chunks_dir / sha
            tmp = self.files_dir / f".{sha}.{os.getpid()}.tmp"
            h = hashlib.sha256()
            written = 0
            try:
                with tmp.open("wb") as out:
                    for i in range(expected):
                        chunk = chunk_dir / str(i)
                        if not chunk.is_file():
                            raise BlobError(f"缺少分块 {i}")
                        data = chunk.read_bytes()
                        if len(data) > CHUNK_SIZE:
                            raise BlobError("分块大小无效")
                        h.update(data)
                        out.write(data)
                        written += len(data)
                if written != size:
                    raise BlobError("分块总大小与声明不符")
                if h.hexdigest() != sha:
                    raise BlobError("blob 哈希校验失败")
                os.replace(tmp, final)
            finally:
                tmp.unlink(missing_ok=True)
            self._cleanup_chunks(sha)
            return size

    def _cleanup_chunks(self, sha: str) -> None:
        d = self.chunks_dir / sha
        if d.exists():
            shutil.rmtree(d, ignore_errors=True)

    def read_bytes(self, sha: str) -> bytes:
        path = self.path(sha)
        if not path.is_file():
            raise BlobError("blob 不存在")
        return path.read_bytes()

    def put_bytes(self, data: bytes) -> tuple[str, int]:
        sha = hashlib.sha256(data).hexdigest()
        with self._lock:
            final = self.path(sha)
            if not final.is_file():
                tmp = self.files_dir / f".{sha}.{os.getpid()}.tmp"
                try:
                    tmp.write_bytes(data)
                    os.replace(tmp, final)
                finally:
                    tmp.unlink(missing_ok=True)
        return sha, len(data)
