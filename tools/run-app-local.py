#!/usr/bin/env python3
"""在本机把「后端 + 打包好的网页」起在一个端口上（和桌面版启动器的行为一致）。

只给测试用 —— 桌面版是从安装目录跑的 launcher.py，这个脚本从源码跑。

用法：
    python tools/run-app-local.py                 # 默认 127.0.0.1:18765
    python tools/run-app-local.py --port 18800
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SERVER = ROOT / "server"
WEB = ROOT / "web" / "dist"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=18765)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--no-web", action="store_true", help="只起 API，不挂网页")
    args = ap.parse_args()

    if not args.no_web and not (WEB / "index.html").is_file():
        sys.exit(f"找不到 {WEB}/index.html —— 先跑 npm run build")

    sys.path.insert(0, str(SERVER))

    import uvicorn

    from app.main import app, mount_web

    if not args.no_web:
        mount_web(str(WEB))
        print(f"网页: {WEB}")

    print(f"地址: http://{args.host}:{args.port}/")
    uvicorn.run(app, host=args.host, port=args.port, log_level="info")


if __name__ == "__main__":
    main()
