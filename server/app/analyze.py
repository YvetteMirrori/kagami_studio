"""音频分析接口：节拍、和弦、瞬变、人声音高。

四个接口的请求体统一是单声道 float32 小端 PCM，采样率由查询参数 sr 给出：

    POST /api/analyze/beats?sr=22050    节拍与小节首拍（Beat This!，见 beat_onnx.py）
    POST /api/analyze/chords?sr=22050   和弦与调性（BTC，见 chords.py）
    POST /api/analyze/onsets?sr=22050   瞬变 / 音头（librosa）
    POST /api/analyze/pitch?sr=22050    人声音高线（torchcrepe / ONNX，见 pitch.py）

模型都是懒加载、进程内只加载一次。推理是同步的，端点里把它丢到线程池执行，
避免卡住事件循环。返回的时间单位一律是秒。

应用装配、中间件、内存墙、健康检查在 main.py；分轨和音频解码在 separate.py / decode.py。
"""

from __future__ import annotations

import contextlib
import logging
import os
import threading
import time
from pathlib import Path

import numpy as np
from fastapi import APIRouter, HTTPException, Query, Request

router = APIRouter()

#: 单个请求的音频上限（20 分钟）
MAX_SECONDS = 20 * 60

# 模型只加载一次；GPU 同一时间只跑一个任务
_model_lock = threading.Lock()
_beat_model = None
_device = None

# Beat This! 的权重（final0）校验值。
# 它由 beat_this 从 CPJKU 的 CDN 下载，走 torch.hub.load_state_dict_from_url，
# **本身不做完整性校验**。网络上任何一个坏包都会变成一个能加载但输出错乱的模型，
# 而且不会有任何报错 —— 用户只会觉得「拍点怎么全歪了」。
# 所以下载完自己算一遍 sha256。
#
# 换 beat-this 版本时这个值会变，要同步更新（先正常跑一次，看日志里报的实际值）。
BEAT_WEIGHTS = "beat_this-final0.ckpt"
BEAT_WEIGHTS_SHA256 = "8c328b45f59d8dd3dff219253ff6a8d6482be57d0133a29140e2febbf8eb8331"


def _beat_weights_path():
    """torch.hub 把下载的权重放在 TORCH_HOME/hub/checkpoints 下"""
    import os

    root = os.environ.get("TORCH_HOME") or os.environ.get("XDG_CACHE_HOME")
    base = Path(root) if root else Path(os.environ.get("LOCALAPPDATA") or Path.home() / ".cache")
    # torch 在不同平台用的路径不完全一样，两个都试
    primary = base / ("" if root else "torch") / "hub" / "checkpoints" / BEAT_WEIGHTS
    fallback = Path.home() / ".cache" / "torch" / "hub" / "checkpoints" / BEAT_WEIGHTS
    return primary if primary.exists() else fallback


def verify_beat_weights() -> None:
    """权重下载好之后校验一次。不匹配就删掉并报错，让下次启动重新下。"""
    import hashlib
    import logging

    path = _beat_weights_path()
    if not path.exists():
        # 还没下载，跳过（Audio2Beats 会去下，下完下次启动再校验）
        return
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if digest == BEAT_WEIGHTS_SHA256:
        return
    logging.error(
        "Beat This! 权重校验失败：%s\n  期望 %s\n  实际 %s\n  已删除，下次会重新下载。",
        path,
        BEAT_WEIGHTS_SHA256,
        digest,
    )
    with contextlib.suppress(OSError):
        path.unlink()
    raise RuntimeError("Beat This! 权重文件损坏，已删除，请重启后端重新下载")


def get_beat_model():
    """懒加载节拍模型。

    优先用打包进来的 ONNX（`beat_final0.onnx`）：不需要 torch，启动快、内存小，
    而且结果和 torch 版**逐帧完全一致**（实测 0.0 ms 差异）。
    找不到 ONNX 文件才退回 beat_this 包。
    """
    global _beat_model, _device
    if _beat_model is None:
        from .beat_onnx import load_session
        from .model_paths import model_path

        onnx_path = model_path("beat_final0.onnx")
        if onnx_path.is_file():
            _device = "onnx-cpu"
            _beat_model = ("onnx", load_session(onnx_path))
            return _beat_model

        import torch
        from beat_this.inference import Audio2Beats

        # 已经下载过的话，先校验再加载
        verify_beat_weights()

        # Beat This! 模型小，在 Apple 芯片上 MPS 反而比 CPU 慢（30 秒片段约 2.7 秒对 0.5 秒），所以只用 CUDA 或 CPU
        _device = "cuda" if torch.cuda.is_available() else "cpu"
        _beat_model = ("torch", Audio2Beats(checkpoint_path="final0", device=_device, dbn=False))

        # 第一次下载的话，这里才刚落地，再校验一遍
        verify_beat_weights()
    return _beat_model


def _tempo_evidence(signal, sr, beats):
    """独立于 Beat This 的速度证据。

    Beat This 偶尔会整首按一半或两倍速度跟踪；仅凭拍点本身很难分辨「真的慢歌」与
    「半速误判」。这里用 librosa 的帧级速度估计（带常用速度先验）统计落在 Beat This
    中位速度、两倍、一半附近的帧数，交给前端只在高置信度时用来翻倍/减半。
    失败时返回 None，不影响拍点识别本身。
    """
    try:
        import librosa

        if beats is None or len(beats) < 4:
            return None
        gaps = np.diff(np.asarray(beats, dtype=float))
        gaps = gaps[np.isfinite(gaps) & (gaps > 1e-6)]
        if gaps.size < 3:
            return None
        bpm = float(60.0 / np.median(gaps))
        if not np.isfinite(bpm) or bpm <= 0:
            return None
        onset = librosa.onset.onset_strength(y=signal, sr=sr, hop_length=512)
        if onset.size == 0 or not np.isfinite(onset).any():
            return None
        frames = librosa.feature.tempo(onset_envelope=onset, sr=sr, hop_length=512, aggregate=None)
        frames = np.asarray(frames, dtype=float)
        frames = frames[np.isfinite(frames) & (frames > 20) & (frames < 400)]

        def votes(target):
            if frames.size == 0 or not np.isfinite(target):
                return 0
            return int(((frames >= target * 0.92) & (frames <= target * 1.08)).sum())

        return {
            "bpm": round(bpm, 2),
            "votes": votes(bpm),
            "votesDouble": votes(bpm * 2.0),
            "votesHalf": votes(bpm * 0.5),
        }
    except Exception:  # 速度提示只是辅助信息
        logging.warning("tempo evidence failed", exc_info=True)
        return None


def _run_beat(model, signal, sr):
    """统一两种后端的调用方式，都返回 (beats, downbeats)。"""
    kind, impl = model
    if kind == "onnx":
        from .beat_onnx import analyze

        return analyze(signal, sr, impl)
    return impl(signal, sr)


# 兼容原来的私有名字
_get_beat_model = get_beat_model


def beat_model_loaded() -> bool:
    """节拍模型是否已经加载（/api/health 用）。"""
    return _beat_model is not None


def _analyze_pitch(signal, sr, model: str | None):
    """音高识别：有 ONNX 模型就走 ONNX，没有退回 torchcrepe。

    ONNX 版和 torch 版的差距，和 torch 自己跑两次的差距是同一个量级
    （音分差中位 8、90% 分位 18~20）—— 那个噪声来自 torchcrepe 的 dither，
    不是移植引入的。
    """
    from .pitch_onnx import analyze_pitch_onnx, has_onnx_model

    # 音高后端：auto（默认）/ onnx / torch。
    #
    # auto 原来的判断是「ONNX 的 CPU 推理比 torch 的 CUDA 还快」，那是在**小模型 +
    # 短输入**下的结论。实测这首 107 秒的歌走 ONNX-CPU 要 134 秒、32 核 CPU 跑满、
    # GPU 全程闲着；torch 版能上 CUDA（见 pitch.analyze_pitch 里的 device 选择）。
    # 打包版不带 torch，所以默认仍然保持 auto。
    backend = os.environ.get("KAGAMI_PITCH_BACKEND", "auto").strip().lower()
    picked = model if model in ("tiny", "full") else "full"
    if backend in ("auto", "onnx") and has_onnx_model(picked):
        return analyze_pitch_onnx(signal, sr, picked)
    if backend == "onnx":
        raise HTTPException(500, "没有 ONNX 音高模型")

    from .pitch import analyze_pitch

    return analyze_pitch(signal, sr, model)


async def _read_pcm(request: Request, sr: int) -> np.ndarray:
    """请求体：单声道 float32 小端 PCM；sr 是它的采样率"""
    body = await request.body()
    if len(body) == 0 or len(body) % 4 != 0:
        raise HTTPException(400, "请求体必须是 float32 PCM")
    signal = np.frombuffer(body, dtype="<f4").astype(np.float32)
    duration = len(signal) / sr
    if duration < 2:
        raise HTTPException(400, "音频太短，至少需要 2 秒")
    if duration > MAX_SECONDS:
        raise HTTPException(400, "音频太长，最多 20 分钟")
    return signal


@router.post("/api/analyze/beats")
async def analyze_beats(request: Request, sr: int = Query(..., ge=8000, le=192000)):
    """返回每一拍和每个小节首拍（downbeat）的时间（秒）。速度轨道由前端根据拍点计算，
    这样调整平滑程度时不用重新分析。
    """
    signal = await _read_pcm(request, sr)
    duration = len(signal) / sr

    def run():
        with _model_lock:
            model = get_beat_model()
            started = time.perf_counter()
            beats, downbeats = _run_beat(model, signal, sr)
            evidence = _tempo_evidence(signal, sr, beats)
            return beats, downbeats, time.perf_counter() - started, evidence

    # 推理是同步的，放到线程里，避免卡住事件循环
    from starlette.concurrency import run_in_threadpool

    beats, downbeats, elapsed, evidence = await run_in_threadpool(run)
    return {
        "beats": [round(float(t), 4) for t in beats],
        "downbeats": [round(float(t), 4) for t in downbeats],
        "duration": duration,
        "device": _device,
        "elapsed": round(elapsed, 3),
        "tempoEvidence": evidence,
    }


@router.post("/api/analyze/chords")
async def analyze_chords_endpoint(request: Request, sr: int = Query(..., ge=8000, le=192000)):
    """和弦识别（BTC 模型，见 chords.py）。返回每段和弦的起止时间、名称和全曲的调。"""
    signal = await _read_pcm(request, sr)

    def run():
        from .chords import analyze_chords

        started = time.perf_counter()
        result = analyze_chords(signal, sr)
        result["elapsed"] = round(time.perf_counter() - started, 3)
        return result

    from starlette.concurrency import run_in_threadpool

    return await run_in_threadpool(run)


# 瞬变分析的时间分辨率：22.05 kHz 下 128 个采样约 5.8 毫秒
ONSET_HOP = 128


@router.post("/api/analyze/onsets")
async def analyze_onsets(request: Request, sr: int = Query(..., ge=8000, le=192000)):
    """瞬变（音头）检测，用 librosa（ISC 许可）。

    返回每个瞬变的时间（已回退到起音开始的位置，适合当 Flex 标记）和强度（0~1）。
    灵敏度由前端按强度筛选，所以调灵敏度时不用重新分析。
    """
    signal = await _read_pcm(request, sr)

    def run():
        import librosa

        started = time.perf_counter()
        env = librosa.onset.onset_strength(y=signal, sr=sr, hop_length=ONSET_HOP)
        peak = float(env.max()) or 1.0
        env = env / peak
        frames = librosa.onset.onset_detect(
            onset_envelope=env, sr=sr, hop_length=ONSET_HOP, normalize=False, delta=0.02, backtrack=False
        )
        strengths = env[frames]
        starts = librosa.onset.onset_backtrack(frames, env)
        times = librosa.frames_to_time(starts, sr=sr, hop_length=ONSET_HOP)
        return times, strengths, time.perf_counter() - started

    from starlette.concurrency import run_in_threadpool

    times, strengths, elapsed = await run_in_threadpool(run)
    # 回退后可能有两个瞬变落到同一位置，只保留强的那个
    onsets: dict[float, float] = {}
    for t, s in zip(times, strengths, strict=False):
        key = round(float(t), 4)
        onsets[key] = max(onsets.get(key, 0.0), round(float(s), 3))
    return {
        "onsets": [{"time": t, "strength": s} for t, s in sorted(onsets.items())],
        "duration": len(signal) / sr,
        "elapsed": round(elapsed, 3),
    }


@router.post("/api/analyze/pitch")
async def analyze_pitch_endpoint(
    request: Request,
    sr: int = Query(..., ge=8000, le=192000),
    model: str = Query("auto"),
):
    """人声音高线（torchcrepe，见 pitch.py）。返回每 hop 秒一个 MIDI 音分（0 = 不是人声）。

    model=auto（默认）按有没有显卡自动选：有显卡 full，只有 CPU 用 tiny。
    也可以强制 tiny / full —— 两者参数量差 45 倍，精度和速度都不一样，
    用户可以在「个性化」里指定。
    """
    signal = await _read_pcm(request, sr)
    want = model if model in ("tiny", "full") else None

    def run():
        started = time.perf_counter()
        with _model_lock:
            result = _analyze_pitch(signal, sr, want)
        result["elapsed"] = round(time.perf_counter() - started, 3)
        result["duration"] = len(signal) / sr
        return result

    from starlette.concurrency import run_in_threadpool

    return await run_in_threadpool(run)
