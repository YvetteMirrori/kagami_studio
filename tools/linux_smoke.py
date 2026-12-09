#!/usr/bin/env python3
"""Linux 冒烟测试：不只是 import，而是真的算一遍。

Windows 上跑得好不代表 Linux 上跑得好 —— numpy/onnxruntime/librosa 的
版本组合、BLAS 后端、浮点行为都可能不同。这里的每一步都真的做计算，
并检查结果是否有限、量级是否合理。

不需要模型文件（那些是 1.1 GB，不进仓库）。
需要模型的端到端验证见 server/tests 里标了 golden 的部分。
"""

from __future__ import annotations

import sys
import time

import numpy as np

sys.path.insert(0, "server")

from app import beat_onnx, demucs_onnx, pitch_onnx  # noqa: E402

SR = 44100
FAIL = []


def check(name: str, ok: bool, detail: str = "") -> None:
    mark = "✓" if ok else "✗"
    print(f"  {mark} {name}" + (f"  {detail}" if detail else ""))
    if not ok:
        FAIL.append(name)


def timed(label: str, fn):
    t0 = time.perf_counter()
    out = fn()
    dt = time.perf_counter() - t0
    return out, dt


def main() -> int:
    print(f"  Python {sys.version.split()[0]}")
    print(f"  numpy {np.__version__}")
    print()

    # 一段有内容的测试信号：440 Hz + 880 Hz + 白噪声，3 秒
    t = np.arange(SR * 3) / SR
    rng = np.random.default_rng(0)
    sig = (
        0.3 * np.sin(2 * np.pi * 440.0 * t)
        + 0.15 * np.sin(2 * np.pi * 880.0 * t)
        + 0.01 * rng.standard_normal(t.size)
    ).astype(np.float32)

    # ---- 节拍：log-mel 频谱（librosa STFT + mel 滤波器）----
    try:
        spect, dt = timed("logmel", lambda: beat_onnx.logmel(sig))
        check(
            "beat_onnx.logmel",
            spect.ndim == 2 and np.isfinite(spect).all() and spect.size > 0,
            f"shape={spect.shape} {dt * 1000:.0f}ms",
        )
    except Exception as e:  # noqa: BLE001
        check("beat_onnx.logmel", False, f"{type(e).__name__}: {e}")

    # ---- 分轨：STFT（自写 FFT + 窗）----
    try:
        mag, dt = timed("stft", lambda: demucs_onnx.stft_channel(sig, sig.size))
        check(
            "demucs_onnx.stft_channel",
            mag.shape[0] == 2 and mag.shape[1] == demucs_onnx.FREQ and np.isfinite(mag).all(),
            f"shape={mag.shape} {dt * 1000:.0f}ms",
        )
        # 谱的峰值频点应该落在 440 Hz 附近
        peak_bin = int(np.argmax(np.abs(mag[0] + 1j * mag[1]).mean(axis=1)))
        peak_hz = peak_bin * SR / demucs_onnx.NFFT
        check("STFT 峰值频率", abs(peak_hz - 440.0) < 25.0, f"{peak_hz:.1f} Hz（期望 440）")
    except Exception as e:  # noqa: BLE001
        check("demucs_onnx.stft_channel", False, f"{type(e).__name__}: {e}")

    # ---- 音高：CREPE 预处理（分帧 + 逐帧归一化）----
    try:
        frames, dt = timed("preprocess", lambda: pitch_onnx.preprocess(sig))
        ok = frames.shape[1] == pitch_onnx.WIN and np.isfinite(frames).all()
        check("pitch_onnx.preprocess", ok, f"shape={frames.shape} {dt * 1000:.0f}ms")
        sd = frames.std(axis=1, ddof=1)
        check("逐帧标准差为 1", np.allclose(sd, 1.0, rtol=1e-4), f"min={sd.min():.6f} max={sd.max():.6f}")
    except Exception as e:  # noqa: BLE001
        check("pitch_onnx.preprocess", False, f"{type(e).__name__}: {e}")

    # ---- 和弦：CQT 特征（librosa 的 CQT 用 numba 加速）----
    # 参数必须和 chords.analyze_chords 里的一模一样：
    #   n_bins=144, bins_per_octave=24 → 6 个八度，从 C1(32.7Hz) 到 2093Hz
    # 写成 bins_per_octave=12 会变成 12 个八度，最高频 126kHz，直接超过 Nyquist。
    try:
        import librosa

        from app import chords

        cqt, dt = timed(
            "cqt",
            lambda: np.abs(
                librosa.cqt(sig, sr=SR, n_bins=144, bins_per_octave=24, hop_length=chords.HOP)
            ),
        )
        check(
            "librosa.cqt（走 numba）",
            cqt.ndim == 2 and cqt.shape[0] == 144 and np.isfinite(cqt).all(),
            f"shape={cqt.shape} {dt:.2f}s",
        )
        # 生产路径用的就是这组归一化常数
        feature = (np.log(cqt + 1e-6).T - chords.MEAN) / chords.STD
        check(
            "CQT 归一化特征",
            np.isfinite(feature).all(),
            f"shape={feature.shape} mean={feature.mean():.3f}",
        )
    except Exception as e:  # noqa: BLE001
        check("librosa.cqt", False, f"{type(e).__name__}: {e}")

    # ---- onnxruntime：能不能建会话（用一个极小的模型）----
    try:
        import onnx
        import onnxruntime

        # 现造一个 y = x + 1 的迷你模型，不依赖任何外部文件
        from onnx import TensorProto, helper

        node = helper.make_node("Add", ["x", "one"], ["y"])
        graph = helper.make_graph(
            [node],
            "tiny",
            [helper.make_tensor_value_info("x", TensorProto.FLOAT, [1, 4])],
            [helper.make_tensor_value_info("y", TensorProto.FLOAT, [1, 4])],
            [helper.make_tensor("one", TensorProto.FLOAT, [1, 4], [1.0, 1.0, 1.0, 1.0])],
        )
        model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 17)])
        sess = onnxruntime.InferenceSession(model.SerializeToString())
        out = sess.run(None, {"x": np.zeros((1, 4), dtype=np.float32)})[0]
        check(
            "onnxruntime 推理",
            np.allclose(out, 1.0),
            f"providers={sess.get_providers()}",
        )
    except ImportError as e:
        check("onnxruntime 推理", True, f"跳过（没装 onnx 模块，只测了 import：{e}）")
    except Exception as e:  # noqa: BLE001
        check("onnxruntime 推理", False, f"{type(e).__name__}: {e}")

    # ---- 用真模型跑一次端到端（模型存在才做）----
    from pathlib import Path

    beat_model = Path("server/beat_final0.onnx")
    if beat_model.is_file():
        try:
            sess, dt_load = timed("load", lambda: beat_onnx.load_session(beat_model))
            beats, downbeats = timed("analyze", lambda: beat_onnx.analyze(sig, SR, sess))[0]
            check(
                "beat_onnx 端到端（真模型）",
                len(beats) > 0 and bool(np.all(np.diff(beats) > 0)),
                f"{len(beats)} 拍 / {len(downbeats)} 小节首拍，"
                f"加载 {dt_load:.2f}s，模型 {beat_model.stat().st_size / 1e6:.0f} MB",
            )
            if len(beats) > 1:
                ioi = np.diff(beats)
                check(
                    "拍间隔合理",
                    bool(np.all(ioi > 0.1) and np.all(ioi < 5.0)),
                    f"min={ioi.min():.3f}s max={ioi.max():.3f}s",
                )
        except Exception as e:  # noqa: BLE001
            check("beat_onnx 端到端", False, f"{type(e).__name__}: {e}")
    else:
        check("beat_onnx 端到端", True, "跳过（没有 beat_final0.onnx）")

    print()
    if FAIL:
        print(f"  失败 {len(FAIL)} 项：{', '.join(FAIL)}")
        return 1
    print("  全部通过 —— 后端在 Linux 上真的能算。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
