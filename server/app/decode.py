"""用 ffmpeg 解码浏览器解不了的音频格式。

浏览器（Web Audio 的 `decodeAudioData`）只认得 WAV / MP3 / M4A / FLAC / OGG 这些常见格式。
APE、WMA、AIFF、DSD(.dsf/.dff)、AMR、CAF 等它一律解不了 —— 而这些恰恰是扒歌时
偶尔会遇到的（尤其是从无损播放器、老录音里导出来的）。

所以前端解不开时，把**原始字节**发到这里，用 ffmpeg 转成 16 位 WAV 再送回前端解码。
整条链路仍然是本机处理，不上传任何数据。

    POST /api/decode?name=xxx.ape   请求体是原始文件字节，返回 audio/wav（44.1 kHz 立体声）
    GET  /api/decode/info           前端用来判断「这个格式我解不了，后端能不能救」

ffmpeg 从哪找（按顺序）：
    1. 环境变量 KAGAMI_FFMPEG
    2. 打包目录里的 runtime/ffmpeg(.exe)
    3. PATH 里的 ffmpeg                    —— 开发机 / 用户自己装过
找不到就返回 503，前端给出「装个 ffmpeg 或换个格式」的提示。

⚠ 许可证：ffmpeg 默认是 LGPL-2.1+，加 `--enable-gpl` 编译就变成 GPL（再加 version3
就是 GPLv3），加 `--enable-nonfree` 则**不可再分发**。

本项目的定位是「必须能按需分发」：
  · 当前实现**不打包 ffmpeg**，只调用用户自己装的那份 —— 我们不承担再分发义务，
    这也是唯一对「AGPL-3.0 / 另有商业授权」双许可最干净的方案：一旦把 GPLv3 的 ffmpeg
    装进发行包，那个包就不能再作为闭源商业许可的一部分发出了。
  · 如果要打包，只能用 **LGPL 构建**（不带 --enable-gpl），并且随包放 LICENSE、
    提供对应源码、保证可替换。
  · `/api/decode/info` 会把检测到的许可级别一并报出来，方便发行前核对。
详见 docs/THIRD-PARTY.md。
"""

from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
from pathlib import Path

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import Response

router = APIRouter()

#: 单个文件的上限。比分轨的 20 分钟宽松些：这里只是转码，不吃内存。
MAX_BYTES = 300 * 1024 * 1024
#: 转码超时。无损整轨（几十分钟）在慢机器上也就几十秒。
TIMEOUT = 180

#: ffmpeg 的输出统一成这个格式，前端拿到就能直接 decodeAudioData
OUT_ARGS = ["-f", "wav", "-acodec", "pcm_s16le", "-ar", "44100", "-ac", "2"]

_BIN = "ffmpeg.exe" if os.name == "nt" else "ffmpeg"


def ffmpeg_path() -> str | None:
    """找 ffmpeg 可执行文件；找不到返回 None。"""
    env = os.environ.get("KAGAMI_FFMPEG")
    if env and Path(env).is_file():
        return env

    # 打包结构：<安装目录>/runtime/ffmpeg(.exe)，server 在 <安装目录>/server
    for base in (Path(__file__).resolve().parent.parent.parent, Path(__file__).resolve().parent.parent):
        for rel in ("runtime", "desktop/runtime"):
            cand = base / rel / _BIN
            if cand.is_file():
                return str(cand)

    return shutil.which("ffmpeg")


def _license_of(version_line: str, config_line: str) -> str:
    """从 ffmpeg -version 的两行里判断许可级别。

    这个值只用于发行前核对 —— 打包发行包时不能用 GPL 构建（那会把整个包拖进 GPL，
    与「AGPL-3.0 / 另有商业授权」的双许可冲突）。
    """
    if "--enable-nonfree" in config_line:
        return "nonfree"  # 不可再分发
    if "--enable-gpl" in config_line:
        return "GPLv3" if "--enable-version3" in config_line else "GPLv2"
    return "LGPL"


@router.get("/api/decode/info")
def decode_info() -> dict:
    """前端启动时问一句：后端能不能救浏览器解不了的格式。

    license 字段顺带告诉开发者这台机器上的是哪种构建，发行打包前要确认不是 GPL。
    """
    path = ffmpeg_path()
    version = None
    license_name = None
    if path:
        try:
            out = subprocess.run(
                [path, "-version"], capture_output=True, text=True, timeout=10, check=False
            )
            lines = (out.stdout or "").splitlines()
            version = lines[0] if lines else None
            config = next((x for x in lines if x.startswith("configuration:")), "")
            if version:
                license_name = _license_of(version, config)
        except (OSError, subprocess.SubprocessError):
            version = None
    return {"available": bool(path), "path": path, "version": version, "license": license_name}


@router.post("/api/decode")
async def decode(request: Request, name: str = Query("input.bin")) -> Response:
    """把任意音频转成 44.1 kHz 16 位立体声 WAV。

    请求体就是文件原始字节；name 只用来给 ffmpeg 一个扩展名提示（它对有些容器
    靠扩展名判断格式）。
    """
    body = await request.body()
    if not body:
        raise HTTPException(400, "请求体为空")
    if len(body) > MAX_BYTES:
        raise HTTPException(413, f"文件太大，最多 {MAX_BYTES // (1024 * 1024)} MB")

    exe = ffmpeg_path()
    if not exe:
        raise HTTPException(503, "没找到 ffmpeg，无法解码这个格式；装个 ffmpeg 或先转成 WAV/FLAC")

    # 保留扩展名（ffmpeg 依赖它判断容器），文件名本身用临时名避免注入
    suffix = Path(name).suffix[:12] or ".bin"
    with tempfile.TemporaryDirectory(prefix="kagami-decode-") as tmp:
        src = Path(tmp) / f"in{suffix}"
        dst = Path(tmp) / "out.wav"
        src.write_bytes(body)

        try:
            proc = subprocess.run(
                [exe, "-hide_banner", "-loglevel", "error", "-y", "-i", str(src), *OUT_ARGS, str(dst)],
                capture_output=True,
                timeout=TIMEOUT,
                check=False,
            )
        except subprocess.TimeoutExpired:
            raise HTTPException(504, "解码超时，文件可能损坏") from None
        except OSError as e:
            raise HTTPException(500, f"启动 ffmpeg 失败：{e}") from e

        if proc.returncode != 0 or not dst.is_file():
            detail = (proc.stderr or b"").decode("utf-8", "replace").strip().splitlines()
            msg = detail[-1] if detail else "ffmpeg 返回失败"
            raise HTTPException(400, f"这个文件解不了：{msg}")

        data = dst.read_bytes()

    if not data:
        raise HTTPException(400, "转换结果为空，文件可能损坏")
    return Response(content=data, media_type="audio/wav")
