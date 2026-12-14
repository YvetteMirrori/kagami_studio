"""ffmpeg 兜底解码。

浏览器只认得 WAV / MP3 / M4A / FLAC / OGG。APE、WMA、DSD 这些要靠后端转一道。
这里钉住：

  1. 端到端确实能转：拿 ffmpeg 现场造一个 WMA（浏览器解不了），再让它转成 WAV 并检查
     是合法的 44.1 kHz 16 位立体声。
  2. 坏文件要给出可读的 4xx，而不是 500 或卡死。
  3. 没有 ffmpeg 时明确返回 503 —— 前端据此提示「装个 ffmpeg 或换个格式」。
"""

from __future__ import annotations

import io
import shutil
import subprocess
import wave

import pytest
from fastapi.testclient import TestClient

from app import decode as decode_mod
from app.main import app

client = TestClient(app)


def has_ffmpeg() -> bool:
    return decode_mod.ffmpeg_path() is not None


def make_tone(suffix: str) -> bytes:
    """用 ffmpeg 生成 1 秒正弦波，编码成指定后缀的容器。

    WMA 的容器名是 asf（wma 只是编码器），所以这里单独指定 -f asf -acodec wmav2。
    """
    exe = decode_mod.ffmpeg_path()
    assert exe
    codec = ["-f", "asf", "-acodec", "wmav2"] if suffix == ".wma" else ["-f", "wav"]
    out = subprocess.run(
        [
            exe, "-hide_banner", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
            *codec, "-",
        ],
        capture_output=True,
        timeout=60,
        check=False,
    )
    assert out.returncode == 0, out.stderr
    return out.stdout


def test_info_reports_available():
    r = client.get("/api/decode/info")
    assert r.status_code == 200
    body = r.json()
    assert set(body) == {"available", "path", "version", "license"}
    if has_ffmpeg():
        assert body["available"] is True
        assert body["version"] and body["version"].startswith("ffmpeg")


@pytest.mark.skipif(not has_ffmpeg(), reason="没有 ffmpeg")
def test_license_is_reported():
    """发行前要能看出这台机器上是不是 GPL 构建。"""
    body = client.get("/api/decode/info").json()
    assert body["license"] in {"LGPL", "GPLv2", "GPLv3", "nonfree"}


@pytest.mark.skipif(not has_ffmpeg(), reason="没有 ffmpeg")
def test_transcodes_wma_to_wav():
    wma = make_tone(".wma")
    assert wma[:4] != b"RIFF"  # 确认造出来的确实不是 WAV

    r = client.post("/api/decode?name=test.wma", content=wma)
    assert r.status_code == 200, r.text
    assert r.headers["content-type"].startswith("audio/wav")

    with wave.open(io.BytesIO(r.content)) as w:
        assert w.getnchannels() == 2          # 统一转成立体声
        assert w.getframerate() == 44100      # 统一 44.1 kHz
        assert w.getsampwidth() == 2          # 16 位
        assert w.getnframes() > 20000         # 1 秒


@pytest.mark.skipif(not has_ffmpeg(), reason="没有 ffmpeg")
def test_wav_passthrough_still_works():
    wav = make_tone(".wav")
    r = client.post("/api/decode?name=test.wav", content=wav)
    assert r.status_code == 200
    with wave.open(io.BytesIO(r.content)) as w:
        assert w.getframerate() == 44100


@pytest.mark.skipif(not has_ffmpeg(), reason="没有 ffmpeg")
def test_garbage_is_4xx():
    r = client.post("/api/decode?name=broken.ape", content=b"not audio at all" * 100)
    assert 400 <= r.status_code < 500
    assert "解不了" in r.json()["detail"] or "失败" in r.json()["detail"]


def test_empty_body_is_400():
    r = client.post("/api/decode?name=x.wav", content=b"")
    assert r.status_code == 400


def test_missing_ffmpeg_is_503(monkeypatch):
    monkeypatch.setattr(decode_mod, "ffmpeg_path", lambda: None)
    r = client.post("/api/decode?name=x.ape", content=b"RIFF....")
    assert r.status_code == 503
    assert "ffmpeg" in r.json()["detail"]
