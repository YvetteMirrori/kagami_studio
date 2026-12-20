"""启动预热。

这些都是「用户点了才付」的代价，实测都很大：

- demucs 找模型时会去 HuggingFace 做检查，连不上要重试 5 次、每次等到 socket 超时，
  实测 **161 秒**（`separate._get_model` 里的离线优先已经把这条降到 2.5 秒）
- beat_this 的权重 77 MB，从 CPJKU 的 CDN 下只有约 150 KB/s，第一次要 **9 分 38 秒**
- 和弦用的 BTC 权重 12 MB
- librosa 的 numba 函数第一次调用要 JIT 编译，和弦端点因此从 **85 秒** 降到 **0.28 秒**

这里在后台线程里把这些都走一遍。任何一步失败都只记日志，不影响服务启动。

**每个模型都必须真跑一次推理，不能只加载。** `torch.backends.cudnn.benchmark = True` 会让
cuDNN 在首次遇到某个输入形状时把所有候选卷积算法跑一遍挑最快的 —— 实测音高端点因此
第一次要 44 秒、之后只要 2 秒。只加载不 forward，这笔账就落到用户第一次点「一键扒歌」上了。
"""

from __future__ import annotations

import os
import sys
import threading
import time

_started = False
_lock = threading.Lock()


def _log(msg: str) -> None:
    print(f"[warmup] {msg}", flush=True)


def _step(name: str, fn) -> None:
    t0 = time.perf_counter()
    try:
        detail = fn()
        suffix = f"（{detail}）" if detail else ""
        _log(f"{name} 完成 {time.perf_counter() - t0:.1f}s{suffix}")
    except Exception as e:  # noqa: BLE001 — 预热失败不能拖垮服务
        _log(f"{name} 失败 {time.perf_counter() - t0:.1f}s：{type(e).__name__}: {e}")


def _warm_cuda() -> str:
    try:
        import torch
    except ImportError:
        raise RuntimeError("没装 torch（纯 ONNX 模式，不需要预热 CUDA）") from None

    if not torch.cuda.is_available():
        raise RuntimeError("CUDA 不可用")
    torch.zeros(1, device="cuda")
    torch.cuda.synchronize()
    return torch.cuda.get_device_name(0)


def _warm_separate() -> str:
    """预热分轨。

    ONNX 没有 cudnn.benchmark 那套「按输入形状搜索算法」的开销，所以把 session
    加载出来就够了，不用真跑推理（htdemucs_ft 的 4 个模型跑一遍要几十秒）。
    """
    from .separate import _onnx_plan, _onnx_session

    names = [m.strip() for m in os.environ.get("KAGAMI_WARM_MODELS", "htdemucs_6s").split(",") if m.strip()]
    warmed = []
    for name in names:
        plan = _onnx_plan(name)
        if plan is None:
            continue
        for path, _pick in plan:
            _onnx_session(path)
        warmed.append(name)
    if warmed:
        return ", ".join(warmed) + "（ONNX）"
    raise RuntimeError("没有可用的 ONNX 分轨模型，跳过")


def _warm_beat() -> str:
    import numpy as np

    from .main import _run_beat, get_beat_model

    model = get_beat_model()
    # 同样要真跑一次；Beat This! 是在 22.05 kHz 上训练的
    _run_beat(model, np.random.default_rng(1).standard_normal(22050 * 10).astype(np.float32) * 0.05, 22050)
    return model[0]


def _warm_chords() -> str:
    import numpy as np

    from .chords import _onnx_path, analyze_chords

    # 噪声比纯音更能触发完整的色度/Viterbi 路径
    sr = 22050
    signal = (np.random.default_rng(0).standard_normal(sr * 6) * 0.05).astype(np.float32)
    analyze_chords(signal, sr)
    return "ONNX" if _onnx_path().is_file() else "BTC + numba"


def _warm_pitch() -> str:
    """预热音高。有 ONNX 就把 session 加载好并跑一小段，没有才动 torchcrepe。"""
    import numpy as np

    from .pitch import CREPE_SR
    from .pitch_onnx import analyze_pitch_onnx, has_onnx_model

    capacity = "full"
    if has_onnx_model(capacity):
        # 25 秒足够覆盖 Viterbi 的典型路径长度；ONNX 没有 cudnn 那套形状搜索，
        # 真跑一次主要是把 session 和 librosa 的缓存都热起来。
        noise = (np.random.default_rng(2).standard_normal(CREPE_SR * 25) * 0.05).astype(np.float32)
        analyze_pitch_onnx(noise, CREPE_SR, capacity)
        return f"onnx-cpu（{capacity}）"

    import torch
    import torchcrepe

    from .pitch import FMAX, FMIN, HOP

    device = "cuda" if torch.cuda.is_available() else "cpu"
    capacity = "full" if device == "cuda" else "tiny"
    torchcrepe.load.model(device, capacity)

    # 必须真推理一次：cudnn.benchmark 的算法搜索在首次遇到某个输入形状时进行。
    # 长度要够填满一个 batch_size=2048 的批次（2048 帧 × 10 ms ≈ 20.5 秒），
    # 否则真实歌曲用的还是另一个形状，等于没预热。
    audio = torch.from_numpy(
        (np.random.default_rng(2).standard_normal(CREPE_SR * 25) * 0.05).astype(np.float32)
    )[None]
    with torch.no_grad():
        torchcrepe.predict(
            audio, CREPE_SR, HOP, FMIN, FMAX,
            model=capacity, decoder=torchcrepe.decode.viterbi,
            return_periodicity=True, batch_size=2048, device=device, pad=True,
        )
    if device == "cuda":
        torch.cuda.synchronize()
    return device


def _warm_onsets() -> str:
    import librosa
    import numpy as np

    sr = 22050
    signal = np.zeros(sr * 3, dtype=np.float32)
    signal[:: sr // 4] = 1.0
    librosa.onset.onset_strength(y=signal, sr=sr, hop_length=128)
    return "librosa"


def _onnx_covers_all() -> tuple[bool, list[str]]:
    """检查分轨 / 和弦 / 音高 / 节拍是不是**都有** ONNX 模型。

    都有的话，整套流程根本不需要 torch —— 而 ``import torch`` + 建 CUDA 上下文
    在开发机上一口气就是好几个 GB（实测启动基线 7.6 GB 里大头是它）。
    打包版不带 torch，所以这个开销只在「从源码跑」时才出现；但排查内存问题时
    它是最容易被忽略的一块，不值得为一个用不上的 CUDA 上下文付这笔钱。

    返回 (是否全覆盖, 缺了哪些)。
    """
    missing: list[str] = []

    # 节拍
    try:
        from .model_paths import model_path

        if not model_path("beat_final0.onnx").is_file():
            missing.append("节拍")
    except Exception:  # noqa: BLE001
        missing.append("节拍")

    # 和弦
    try:
        from .chords import _onnx_path

        if not _onnx_path().is_file():
            missing.append("和弦")
    except Exception:  # noqa: BLE001
        missing.append("和弦")

    # 音高
    try:
        from .pitch_onnx import has_onnx_model

        if not has_onnx_model("full"):
            missing.append("音高")
    except Exception:  # noqa: BLE001
        missing.append("音高")

    # 分轨：KAGAMI_WARM_MODELS 里每个模型都要有 ONNX 计划
    try:
        from .separate import _onnx_plan

        names = [m.strip() for m in os.environ.get("KAGAMI_WARM_MODELS", "htdemucs_6s").split(",") if m.strip()]
        for name in names:
            if _onnx_plan(name) is None:
                missing.append(f"分轨/{name}")
    except Exception:  # noqa: BLE001
        missing.append("分轨")

    return (not missing, missing)


def _run() -> None:
    started = time.perf_counter()
    _log("开始")

    # ONNX 齐了就不要 torch：这一句话能省下几个 GB 的常驻内存。
    all_onnx, missing = _onnx_covers_all()
    if all_onnx:
        _log("四个模型都有 ONNX，跳过 CUDA 预热（不导入 torch）")
    else:
        _log(f"缺 ONNX（{', '.join(missing)}），按需预热 CUDA")
        _step("CUDA", _warm_cuda)

    _step("librosa 瞬变", _warm_onsets)
    _step("和弦模型", _warm_chords)
    _step("音高模型", _warm_pitch)
    _step("节拍模型", _warm_beat)
    _step("分轨模型", _warm_separate)

    # 预热期间的临时分配会留在 PyTorch 的缓存里（实测能占到 6.6 GB / 8 GB），
    # 释放掉，别让它挤占别的程序——尤其这台机器上还可能开着游戏。
    #
    # 注意用 sys.modules 判断：直接 import torch 会把 torch 拉进来，
    # 正好把上面「不导入 torch」省下的内存又花回去。
    torch_mod = sys.modules.get("torch")
    if torch_mod is not None:
        try:
            if torch_mod.cuda.is_available():
                torch_mod.cuda.empty_cache()
        except Exception:  # noqa: BLE001
            pass

    _log(f"全部完成，共 {time.perf_counter() - started:.1f}s")


def start_background() -> None:
    """起一个后台线程预热；重复调用只生效一次。

    设 KAGAMI_WARMUP=0 可以关掉（不想让它占显存时有用）。
    """
    global _started
    if os.environ.get("KAGAMI_WARMUP", "1") == "0":
        _log("KAGAMI_WARMUP=0，跳过")
        return
    with _lock:
        if _started:
            return
        _started = True
    threading.Thread(target=_run, name="kagami-warmup", daemon=True).start()
