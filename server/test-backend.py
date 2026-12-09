"""后端自测：直接打 app.main 的接口，不经过网页，用来验证 GPU 和推理耗时。

用法（在 server 目录下，用 venv 的 python）：
    .venv\\Scripts\\python.exe test-backend.py --wav path\\to\\song.wav
    .venv\\Scripts\\python.exe test-backend.py --wav path\\to\\song.wav --only beats,separate
    .venv\\Scripts\\python.exe test-backend.py --wav ... --base http://127.0.0.1:18765

只用标准库 + numpy，不引入额外依赖。
"""

from __future__ import annotations

import argparse
import json
import struct
import sys
import time
import urllib.error
import urllib.request

import numpy as np


def http(method: str, url: str, body: bytes | None = None, timeout: float = 600.0):
    req = urllib.request.Request(url, data=body, method=method)
    if body is not None:
        req.add_header("Content-Type", "application/octet-stream")
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read()
            return r.status, raw, time.perf_counter() - t0
    except urllib.error.HTTPError as e:
        return e.code, e.read(), time.perf_counter() - t0


def read_wav_mono(path: str) -> tuple[np.ndarray, int]:
    """读 PCM WAV → (单声道 float32, 采样率)。不依赖 scipy。"""
    with open(path, "rb") as f:
        data = f.read()
    if data[:4] != b"RIFF" or data[8:12] != b"WAVE":
        raise SystemExit("不是 WAV 文件")
    pos = 12
    fmt = None
    while pos + 8 <= len(data):
        cid = data[pos : pos + 4]
        size = struct.unpack("<I", data[pos + 4 : pos + 8])[0]
        payload = data[pos + 8 : pos + 8 + size]
        if cid == b"fmt ":
            fmt = payload
        elif cid == b"data":
            if fmt is None:
                raise SystemExit("WAV 没有 fmt 块")
            channels, sr = struct.unpack("<H", fmt[2:4])[0], struct.unpack("<I", fmt[4:8])[0]
            bits = struct.unpack("<H", fmt[14:16])[0]
            if bits != 16:
                raise SystemExit(f"只支持 16 位 WAV，这个是 {bits} 位")
            pcm = np.frombuffer(payload, dtype="<i2").astype(np.float32) / 32768.0
            pcm = pcm.reshape(-1, channels).mean(axis=1)
            return pcm, sr
        pos += 8 + size + (size & 1)
    raise SystemExit("WAV 里没有 data 块")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--wav", required=True, help="测试用的 WAV（16 位）")
    ap.add_argument("--base", default="http://127.0.0.1:18765")
    ap.add_argument("--seconds", type=float, default=30.0, help="只取前 N 秒，0 = 全曲")
    ap.add_argument("--model", default="htdemucs_6s")
    ap.add_argument("--only", default="", help="逗号分隔：beats,chords,onsets,pitch,separate")
    args = ap.parse_args()

    only = {s.strip() for s in args.only.split(",") if s.strip()}

    def want(name: str) -> bool:
        return not only or name in only

    base = args.base.rstrip("/")

    # —— 存活与设备 ——
    code, raw, dt = http("GET", base + "/api/ping")
    print(f"[ping]   {code}  {dt*1000:.0f} ms  {raw.decode(errors='replace')}")
    code, raw, dt = http("GET", base + "/api/health")
    health = {}
    try:
        health = json.loads(raw)
    except Exception:
        pass
    print(f"[health] {code}  {json.dumps(health, ensure_ascii=False)}")

    pcm, sr = read_wav_mono(args.wav)
    if args.seconds > 0:
        pcm = pcm[: int(args.seconds * sr)]
    dur = len(pcm) / sr
    print(f"[输入]   {args.wav}  {dur:.1f} 秒 @ {sr} Hz  单声道")

    mono = np.ascontiguousarray(pcm, dtype="<f4").tobytes()

    for name, path in (
        ("beats", f"/api/analyze/beats?sr={sr}"),
        ("chords", f"/api/analyze/chords?sr={sr}"),
        ("onsets", f"/api/analyze/onsets?sr={sr}"),
        ("pitch", f"/api/analyze/pitch?sr={sr}"),
    ):
        if not want(name):
            continue
        code, raw, dt = http("POST", base + path, mono)
        if code != 200:
            print(f"[{name:6}] {code}  失败：{raw[:300].decode(errors='replace')}")
            continue
        body = json.loads(raw)
        if name == "beats":
            print(f"[beats]  {code}  {dt:.2f} s  拍点 {len(body['beats'])} 个 / 小节首拍 {len(body['downbeats'])} 个  device={body.get('device')}  后端耗时={body.get('elapsed')}s")
        elif name == "chords":
            print(f"[chords] {code}  {dt:.2f} s  和弦段 {len(body.get('chords', []))} 个  调={body.get('key')}  后端耗时={body.get('elapsed')}s")
        elif name == "onsets":
            print(f"[onsets] {code}  {dt:.2f} s  瞬变 {len(body.get('onsets', []))} 个  后端耗时={body.get('elapsed')}s")
        elif name == "pitch":
            frames = len(body.get("cents", []))
            print(f"[pitch]  {code}  {dt:.2f} s  帧 {frames}  device={body.get('device')}  后端耗时={body.get('elapsed')}s")

    if want("separate"):
        # 分轨要 44.1 kHz 立体声，按声道依次排列
        stereo = np.stack([pcm[: int(dur * sr)], pcm[: int(dur * sr)]])
        planar = np.ascontiguousarray(stereo, dtype="<f4").tobytes()
        url = f"{base}/api/separate?model={args.model}&channels=2"
        upload_mb = len(planar) / 1048576
        code, raw, dt = http("POST", url, planar)
        if code != 200:
            print(f"[separate] {code} 失败：{raw[:300].decode(errors='replace')}")
            return
        job = json.loads(raw)
        print(f"[separate] 已提交 job={job['id']}  上传 {upload_mb:.1f} MB 用时 {dt:.2f} s")
        t0 = time.perf_counter()
        while True:
            time.sleep(0.5)
            code, raw, _ = http("GET", f"{base}/api/separate/{job['id']}")
            job = json.loads(raw)
            if job["state"] in ("done", "error", "cancelled"):
                break
            if time.perf_counter() - t0 > 1800:
                print("[separate] 超时")
                return
        wall = time.perf_counter() - t0
        if job["state"] != "done":
            print(f"[separate] 状态 {job['state']}：{job.get('error')}")
            return
        print(f"[separate] 完成  device={job.get('device')}  后端 elapsed={job.get('elapsed')} s  轮询总耗时={wall:.1f} s")
        print(f"[separate] 分离出 {len(job['stems'])} 轨：{', '.join(job['stems'])}")
        first = job["stems"][0]
        code, raw, dt = http("GET", f"{base}/api/separate/{job['id']}/{first}")
        print(f"[separate] 下载「{first}」{len(raw)/1048576:.1f} MB  {dt:.2f} s")
        http("DELETE", f"{base}/api/separate/{job['id']}")


if __name__ == "__main__":
    sys.exit(main())
