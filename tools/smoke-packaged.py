"""打包产物冒烟测试：用**打包出来的 runtime** 跑一遍，不碰开发用的 venv。

确认三件事：
  1. 四个模型都有 ONNX，所以不需要 torch（打包版本来就没装）
  2. 节拍分析能真跑出拍点
  3. 分轨子进程链路能起来（separate_worker 可导入、能出 stem）

用法（在打包目录里，用打包的 python 跑）：
    runtime\\python.exe ..\\..\\tools\\smoke-packaged.py
"""

from __future__ import annotations

import os
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path(r"D:\Code\DSH\kagami_studio\kagami_studio\desktop\dist\KagamiStudio")
APP = HERE / "app"
MODELS = HERE / "runtime" / "models"

os.environ.setdefault("KAGAMI_MODELS", str(MODELS))
sys.path.insert(0, str(APP / "server"))
sys.path.insert(0, str(APP))

print(f"  python     : {sys.executable}")
print(f"  打包目录   : {HERE}")
print(f"  KAGAMI_MODELS = {os.environ['KAGAMI_MODELS']}")

ok = True

# 1. 模型齐不齐 / 需不需要 torch
from app import warmup  # noqa: E402

covers, missing = warmup._onnx_covers_all()
print(f"\n  ONNX 覆盖全部模型: {covers}   缺: {missing or '无'}")
print(f"  torch 是否被导入 : {'torch' in sys.modules}")
if not covers:
    ok = False

# 2. 节拍分析真跑一次
#
# 注意：**别用合成点击声测**。实测 120 BPM 的纯点击在开发环境下也是 0 拍 ——
# Beat This! 是在真音乐上训练的，纯点击不算它的分布内输入。
# 所以优先用真实音频；没有就给个明确的「跳过」而不是误报失败。
import numpy as np  # noqa: E402

from app.main import _run_beat, get_beat_model  # noqa: E402

REAL = Path(r"F:\MP3\Пора - Кино.flac")
sr = 22050
if REAL.is_file():
    import soundfile as sf

    data, fs = sf.read(str(REAL), always_2d=True, dtype="float32")
    sig = data[: int(fs * 30)].mean(axis=1).astype(np.float32)
    use_sr = fs
    label = f"真歌前 30 秒（{REAL.name}）"
else:
    sig = None
    use_sr = sr
    label = "（找不到测试音频，跳过）"
    print("\n  节拍分析: 跳过（没有真实音频可测；合成点击声测不出拍点）")

if sig is not None:
    t0 = time.perf_counter()
    model = get_beat_model()
    beats, _down = _run_beat(model, sig, use_sr)
    el = time.perf_counter() - t0
    print(f"\n  节拍分析 [{label}]: {len(beats)} 拍，{el:.2f}s，前 5 拍 {[round(float(b), 2) for b in beats[:5]]}")
    if len(beats) < 20:
        ok = False
        print("  ✗ 拍点太少")
    sig8 = sig[: int(use_sr * 8)]
else:
    sig8 = (np.random.default_rng(0).standard_normal(sr * 8) * 0.05).astype(np.float32)

# 3. 分轨子进程链路 —— 直接调应用真正用的 _run_via_child。
#    不要自己拼命令行：自己拼就会漏掉「打包版是 embeddable Python、
#    sys.path 被 python312._pth 接管，-m 找不到 app 包」这个差异。
from app.separate import Job, _onnx_plan, _run_via_child  # noqa: E402

plan = _onnx_plan("htdemucs_6s")
print(f"\n  分轨 ONNX 计划: {'有' if plan else '没有'}")
if not plan:
    ok = False
else:
    mix = np.stack([sig8, sig8]).astype(np.float32)
    job = Job(id="smoke", model="htdemucs_6s", duration=len(sig8) / use_sr)
    t0 = time.perf_counter()
    _run_via_child(job, mix)
    el = time.perf_counter() - t0
    print(f"  分轨: 状态 {job.state}，{el:.1f}s，产出 {len(job.stems)} 条 {sorted(job.stems)}")
    if job.state != "done" or len(job.stems) != 6:
        ok = False
        print("  ✗ 分轨没成:", job.error)

print()
print(f"  {'✓ 冒烟测试通过' if ok else '✗ 冒烟测试失败'}")
sys.exit(0 if ok else 1)
