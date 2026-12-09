"""Beat This! 的端到端对比：整套流水线不变，只把模型换成 ONNX。

做法：beat_this 的 split_predict_aggregate() 接受任意「可调用的模型」。
我们传一个 ONNX 包装进去，于是分块 / 边界丢弃 / 重叠聚合 / 后处理
全部还是原版代码，唯一换掉的就是那 20.25 M 参数的前向计算。

这样比「自己重新实现一遍流水线」有说服力得多 —— 差异只可能来自模型本身。
"""

from __future__ import annotations

import time

import numpy as np
import onnxruntime as ort
import soundfile as sf
import torch

from beat_this.inference import (
    LogMelSpect,
    Postprocessor,
    load_model,
    split_predict_aggregate,
)

SRC = "_ref/song/full_song.wav"
SECONDS = 60.0
ONNX = "beat_final0.onnx"


class OnnxModel:
    """伪装成 torch 模型：输入 (1, T, 128)，输出 {"beat":…, "downbeat":…}"""

    def __init__(self, path: str) -> None:
        self.sess = ort.InferenceSession(path, providers=["CPUExecutionProvider"])

    def __call__(self, spect: torch.Tensor) -> dict[str, torch.Tensor]:
        beat, downbeat = self.sess.run(None, {"spect": spect.numpy()})
        return {"beat": torch.from_numpy(beat), "downbeat": torch.from_numpy(downbeat)}


def main() -> None:
    signal, sr = sf.read(SRC, always_2d=True, dtype="float32")
    if signal.shape[1] > 1:
        signal = signal.mean(axis=1)
    signal = signal[: int(sr * SECONDS)]
    print(f"  素材 {SRC}  {len(signal)/sr:.0f} 秒 @ {sr} Hz\n")

    torch_model = load_model("final0", "cpu")
    onnx_model = OnnxModel(ONNX)
    spect_fn = LogMelSpect(device=torch.device("cpu"))

    # 音频 → 频谱（这一步不换，两边共用）
    import soxr

    sig22 = soxr.resample(signal, in_rate=sr, out_rate=22050) if sr != 22050 else signal
    spect = spect_fn(torch.tensor(sig22, dtype=torch.float32))
    print(f"  频谱形状 {tuple(spect.shape)}（时间 × 128 bins）")

    def frames(model):
        with torch.no_grad():
            return split_predict_aggregate(
                spect=spect,
                chunk_size=1500,
                overlap_mode="keep_first",
                border_size=6,
                model=model,
            )

    t0 = time.time()
    ref = frames(torch_model)
    t_torch = time.time() - t0
    t0 = time.time()
    got = frames(onnx_model)
    t_onnx = time.time() - t0
    print(f"\n  前向耗时: torch {t_torch:.2f} s   ONNX {t_onnx:.2f} s")

    for key in ("beat", "downbeat"):
        a = ref[key].numpy()
        b = got[key].numpy()
        d = float(np.abs(a - b).max())
        print(f"  {key:>9} logits: 形状 {a.shape}  最大差 {d:.2e}")

    # 再走一遍后处理，比较最终的拍点时间戳
    post = Postprocessor(type="minimal")
    ref_b, ref_d = post(ref["beat"].unsqueeze(0), ref["downbeat"].unsqueeze(0))
    got_b, got_d = post(got["beat"].unsqueeze(0), got["downbeat"].unsqueeze(0))
    ref_b = np.asarray(ref_b).ravel()
    got_b = np.asarray(got_b).ravel()
    ref_d = np.asarray(ref_d).ravel()
    got_d = np.asarray(got_d).ravel()
    print(f"\n  拍点数量: torch {len(ref_b)}   ONNX {len(got_b)}")
    print(f"  小节首拍数量: torch {len(ref_d)}   ONNX {len(got_d)}")
    if len(ref_b) == len(got_b) and len(ref_b) > 0:
        delta = np.abs(ref_b - got_b)
        print(f"  拍点时间差: 中位 {np.median(delta)*1000:.3f} ms  最大 {delta.max()*1000:.3f} ms")
    if len(ref_d) == len(got_d) and len(ref_d) > 0:
        delta = np.abs(ref_d - got_d)
        print(f"  小节首拍时间差: 中位 {np.median(delta)*1000:.3f} ms  最大 {delta.max()*1000:.3f} ms")


if __name__ == "__main__":
    main()
