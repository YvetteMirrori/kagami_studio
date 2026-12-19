"""独立启动协同网关（开发/真机联调用）。

    python -m app.collab.serve --host 0.0.0.0 --port 18766

host token 从 KAGAMI_COLLAB_HOST_TOKEN 读取；没设时随机生成并打印在启动日志里。
正常桌面版由主后端的 /api/collab/host/start 启动，不需要手动跑这个脚本。
"""

from __future__ import annotations

import argparse
import os
import secrets

import uvicorn

from .app import create_collab_app
from .runtime import CollabRuntime


def main() -> None:
    parser = argparse.ArgumentParser(description="Kagami Studio collab gateway")
    parser.add_argument("--host", default=os.environ.get("KAGAMI_COLLAB_BIND", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("KAGAMI_COLLAB_PORT", "18766")))
    parser.add_argument("--data-dir", default=os.environ.get("KAGAMI_COLLAB_DATA", ""))
    parser.add_argument("--host-name", default="")
    parser.add_argument("--backend-url", default=os.environ.get("KAGAMI_BACKEND_URL", "http://127.0.0.1:18765"))
    args = parser.parse_args()

    token = os.environ.get("KAGAMI_COLLAB_HOST_TOKEN") or secrets.token_urlsafe(32)
    data_dir = args.data_dir or os.path.join(os.path.expanduser("~"), ".kagami-studio", "collab")
    print(f"[collab] host token: {token}", flush=True)
    print(f"[collab] data dir: {os.path.abspath(data_dir)}", flush=True)
    runtime = CollabRuntime(data_dir, token, host_name=args.host_name, backend_url=args.backend_url)
    uvicorn.run(create_collab_app(runtime), host=args.host, port=args.port, log_level="info")


if __name__ == "__main__":
    main()
