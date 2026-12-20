"""平板探针用的最小后端：只用标准库，不依赖 torch / fastapi / numpy。

目的只有一个 —— 让 tablet/www/index.html 那几项网络测试有东西可打：
    GET  /api/ping           存活
    GET  /api/health         假装一个设备信息
    POST /api/probe/echo     收下 POST 体，回报字节数（用来量上传吞吐）

起法（在仓库根目录）：
    python tablet/probe-server.py --port 18765

平板通过 USB 隧道访问：
    adb reverse tcp:18765 tcp:18765
    平板里的地址填 localhost:18765
"""

from __future__ import annotations

import argparse
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

CORS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "*",
    "Access-Control-Max-Age": "86400",
}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args) -> None:  # noqa: A003 — 只打印我们关心的
        if self.path.startswith("/api/probe/echo"):
            return  # 每秒几十个字节的日志会刷屏
        print(f"[probe] {self.address_string()} {self.command} {self.path}", flush=True)

    def _send(self, code: int, body: bytes, ctype: str = "application/json") -> None:
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        for k, v in CORS.items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:  # noqa: N802
        # application/octet-stream 会触发预检
        self._send(204, b"")

    def do_GET(self) -> None:  # noqa: N802
        path = self.path.split("?", 1)[0]
        if path == "/api/ping":
            self._send(200, b'{"app":"kagami_studio","probe":true}')
        elif path == "/api/health":
            self._send(200, b'{"ok":true,"cuda":false,"mps":false,"gpu":null,"probe":true}')
        else:
            self._send(404, b'{"detail":"not found"}')

    def do_POST(self) -> None:  # noqa: N802
        path = self.path.split("?", 1)[0]
        length = int(self.headers.get("Content-Length") or 0)
        started = time.perf_counter()
        # 分块读，免得一次性 read(85MB) 卡住
        remaining = length
        while remaining > 0:
            chunk = self.rfile.read(min(remaining, 1 << 20))
            if not chunk:
                break
            remaining -= len(chunk)
        elapsed = time.perf_counter() - started
        if path == "/api/probe/echo":
            body = f'{{"bytes":{length},"seconds":{elapsed:.4f}}}'.encode()
            self._send(200, body)
        else:
            self._send(404, b'{"detail":"not found"}')


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=18765)
    ap.add_argument("--host", default="0.0.0.0")
    args = ap.parse_args()
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    print(f"[probe] 监听 http://{args.host}:{args.port}  （Ctrl+C 停止）", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[probe] 停止", flush=True)


if __name__ == "__main__":
    main()
