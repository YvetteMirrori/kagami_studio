"""对比 BTC（2019 原版）和 ChordMini ChordNet（BTC + 2E1D 蒸馏）的和弦识别。

两者规格完全一致（22050 Hz / hop 2048 / 144 bins CQT / 108 帧一块 / 170 类），
理论上可以直接替换。这里在同一段音乐上跑，看它们认出来的和弦差多少。

注意两者的输出形式不同：
    BTC        → 直接给类别序号 (1, 108)
    ChordMini  → 给 logits (16, 108, 170)，要自己 argmax

用法：
    .venv\\Scripts\\python.exe compare_chords_models.py
    .venv\\Scripts\\python.exe compare_chords_models.py --seconds 60
"""

from __future__ import annotations

import argparse
import json
import os
from collections import Counter

import numpy as np
import onnxruntime as ort
import soundfile as sf
import torch

from app.chords import HOP, SR, TIMESTEP, _get_model, _label

CHORDMINI_DIR = "_chordmini"
ROOTS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
ENHARMONIC = {"Db": "C#", "Eb": "D#", "Gb": "F#", "Ab": "G#", "Bb": "A#", "Cb": "B", "Fb": "E"}


def canon(root: str, quality: str) -> str:
    """统一成 (规范根音 + 性质)，消掉同音异名的写法差异"""
    root = ENHARMONIC.get(root, root)
    return f"{root}{quality}"


def btc_name(index: int) -> str:
    root, quality = _label(int(index))
    if root is None:
        return "N"
    return canon(ROOTS[root], quality or "")


def chordmini_name(index: int, vocab: list[str]) -> str:
    raw = vocab[int(index)]
    if raw in ("X", "N"):
        return "N"
    root, _, quality = raw.partition(":")
    # 模型词表里的后缀是 :min / :7 / :sus4 这种，归一化成显示用的写法
    suffix = {
        "min": "m", "": "", "dim": "dim", "aug": "aug", "min6": "m6", "maj6": "6",
        "min7": "m7", "minmaj7": "mmaj7", "maj7": "maj7", "7": "7", "dim7": "dim7",
        "hdim7": "m7b5", "sus2": "sus2", "sus4": "sus4",
    }.get(quality, quality)
    return canon(root, suffix)


def run_btc(cqt: np.ndarray, frames: int) -> np.ndarray:
    model, (mean, std) = _get_model()
    feature = (np.log(cqt + 1e-6).T - mean) / std  # (帧, 144)
    feature = np.pad(feature, ((0, (-frames) % TIMESTEP), (0, 0)))
    x = torch.tensor(feature, dtype=torch.float32).unsqueeze(0)
    preds: list[int] = []
    with torch.no_grad():
        for t in range(x.shape[1] // TIMESTEP):
            out, _ = model.self_attn_layers(x[:, t * TIMESTEP : (t + 1) * TIMESTEP, :])
            pred, _ = model.output_layer(out)
            preds.extend(int(v) for v in pred.reshape(-1).tolist())
    return np.array(preds[:frames])


def run_chordmini(cqt: np.ndarray, frames: int) -> np.ndarray:
    cfg = json.load(open(os.path.join(CHORDMINI_DIR, "config.json"), encoding="utf-8"))
    vocab = cfg["chordVocab"]
    seq = cfg["seqLen"]  # 108
    batch = 16  # 模型是静态的：一次必须 16 个窗口

    sess = ort.InferenceSession(os.path.join(CHORDMINI_DIR, "chordnet.onnx"), providers=["CPUExecutionProvider"])

    # log(|CQT| + 1e-6)，和 README 里的特征一致；归一化在模型内部
    feature = np.log(np.abs(cqt) + 1e-6).T.astype(np.float32)  # (帧, 144)
    n_win = int(np.ceil(frames / seq))
    pad_win = (-n_win) % batch
    feature = np.pad(feature, ((0, (n_win + pad_win) * seq - feature.shape[0]), (0, 0)))
    windows = feature.reshape(n_win + pad_win, seq, 144)
    if pad_win:
        windows[-pad_win:] = 0.0  # 用零窗口补齐，README 说窗口之间互不影响

    logits = []
    for g in range((n_win + pad_win) // batch):
        chunk = windows[g * batch : (g + 1) * batch]
        out = sess.run(None, {"features": chunk})[0]  # (16, 108, 170)
        logits.append(out)
    logits = np.concatenate(logits, axis=0).reshape(-1, cfg["numChords"])[:frames]

    preds = np.argmax(logits, axis=-1)

    # README 说要先做 9 帧平滑再 argmax；这里两种都算，看差多少
    from scipy.ndimage import median_filter

    k = int(cfg.get("smoothingKernel", 9))
    smooth_logits = np.stack(
        [median_filter(logits[:, c], size=k, mode="nearest") for c in range(logits.shape[1])], axis=1
    )
    return preds, np.argmax(smooth_logits, axis=-1), vocab


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seconds", type=float, default=60.0)
    ap.add_argument("--wav", default="_ref/song/full_song.wav")
    args = ap.parse_args()

    import librosa

    signal, sr = sf.read(args.wav, always_2d=True, dtype="float32")
    signal = signal.mean(axis=1)[: int(sr * args.seconds)]
    if sr != SR:
        signal = librosa.resample(signal, orig_sr=sr, target_sr=SR)
        sr = SR
    print(f"  素材 {args.wav}  {len(signal)/sr:.0f} 秒 @ {sr} Hz")

    cqt = np.abs(librosa.cqt(signal, sr=sr, n_bins=144, bins_per_octave=24, hop_length=HOP))
    frames = cqt.shape[1]
    print(f"  CQT {cqt.shape}，共 {frames} 帧（每帧 {HOP/sr*1000:.0f} ms）\n")

    btc = run_btc(cqt, frames)
    cm_raw, cm_smooth, vocab = run_chordmini(cqt, frames)

    btc_names = [btc_name(i) for i in btc]
    cm_names = [chordmini_name(i, vocab) for i in cm_raw]
    cms_names = [chordmini_name(i, vocab) for i in cm_smooth]

    def agreement(a: list[str], b: list[str]) -> None:
        n = min(len(a), len(b))
        same = sum(1 for i in range(n) if a[i] == b[i])
        print(f"  逐帧一致: {same}/{n}  ({100*same/n:.1f}%)")
        # 只看双方都识别出和弦的帧
        both = [(a[i], b[i]) for i in range(n) if a[i] != "N" and b[i] != "N"]
        if both:
            s2 = sum(1 for x, y in both if x == y)
            print(f"  仅两边都非 N 的 {len(both)} 帧: {s2}/{len(both)}  ({100*s2/len(both):.1f}%)")
        # 根音一致的比例（和弦性质不同但根音相同算什么水平）
        def root_of(name: str) -> str:
            return name.rstrip("m")[:2] if name != "N" else "N"
        r_same = sum(1 for x, y in both if root_of(x) == root_of(y))
        print(f"  其中根音相同的: {r_same}/{len(both)} ({100*r_same/len(both):.1f}%)")

    print("  === BTC vs ChordMini（原始 argmax）===")
    agreement(btc_names, cm_names)
    print("\n  === BTC vs ChordMini（9 帧平滑后）===")
    agreement(btc_names, cms_names)

    print("\n  === 各自识别出的和弦分布（前 6）===")
    print(f"    BTC:       {Counter(n for n in btc_names if n != 'N').most_common(6)}")
    print(f"    ChordMini: {Counter(n for n in cms_names if n != 'N').most_common(6)}")


if __name__ == "__main__":
    main()
