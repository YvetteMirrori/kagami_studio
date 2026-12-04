"""和弦识别：BTC 模型（Bi-directional Transformer for Chord recognition，Park et al., ISMIR 2019，MIT，
https://github.com/jayg996/BTC-ISMIR19）的大词汇表版本，能分 170 类：12 个根音 × 14 种性质
（大、小、减、增、六、小六、七、大七、小七、小大七、减七、半减七、sus2、sus4）+ 无和弦。

在这之上：
- 用低音区的色度判断转位（低音是和弦内音、不是根音、并且明显比根音强时写成 C/E）
- 估计全曲的调：Krumhansl-Schmuckler 调性轮廓 + 和弦落在顺阶和弦里的比例
- 太短的段合并到相邻的段

第一次使用时从 GitHub 下载模型权重（约 12 MB，固定到某个提交并校验 SHA-256），
用 torch.load(weights_only=True) 加载，只额外放行 numpy 的标量和 dtype（文件里的均值、方差），不执行任意代码。
前端有分轨时会把人声和鼓去掉再送来，准确率会更高。
"""

from __future__ import annotations

import hashlib
import os
import threading
import urllib.request
from pathlib import Path

import numpy as np

NOTES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]

# BTC 的 14 种性质（顺序和模型输出一致）→ 显示用的后缀、相对根音的音程
BTC_QUALITIES: list[tuple[str, tuple[int, ...]]] = [
    ("m", (0, 3, 7)),
    ("", (0, 4, 7)),
    ("dim", (0, 3, 6)),
    ("aug", (0, 4, 8)),
    ("m6", (0, 3, 7, 9)),
    ("6", (0, 4, 7, 9)),
    ("m7", (0, 3, 7, 10)),
    ("mMaj7", (0, 3, 7, 11)),
    ("maj7", (0, 4, 7, 11)),
    ("7", (0, 4, 7, 10)),
    ("dim7", (0, 3, 6, 9)),
    ("m7b5", (0, 3, 6, 10)),
    ("sus2", (0, 2, 7)),
    ("sus4", (0, 5, 7)),
]

# Krumhansl-Kessler 调性轮廓
MAJOR_PROFILE = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
MINOR_PROFILE = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])

SR = 22050
HOP = 2048  # 约 93 毫秒一帧（和模型训练时一样）
TIMESTEP = 108  # 模型一次看 108 帧（约 10 秒）
MIN_SEGMENT = 0.3  # 秒；更短的段并到相邻的段里

WEIGHTS_URL = (
    "https://raw.githubusercontent.com/jayg996/BTC-ISMIR19/2682317be668032e6e4b269ded36adaa2ad57df0/test/btc_model_large_voca.pt"
)
WEIGHTS_SHA256 = "1673d23f8f9a55ae7f9e8b80a51da616debb22675b8d8b67ea6ce0ef37b0ab51"
MODEL_CONFIG = {
    "feature_size": 144,
    "timestep": TIMESTEP,
    "num_chords": 170,
    "input_dropout": 0.2,
    "layer_dropout": 0.2,
    "attention_dropout": 0.2,
    "relu_dropout": 0.2,
    "num_layers": 8,
    "num_heads": 4,
    "hidden_size": 128,
    "total_key_depth": 128,
    "total_value_depth": 128,
    "filter_size": 128,
    "loss": "ce",
    "probs_out": False,
}

_model = None
_norm: tuple[float, float] = (0.0, 1.0)
_lock = threading.Lock()


def _weights_path() -> Path:
    cache = Path(os.environ.get("KAGAMI_CACHE", Path.home() / ".cache" / "kagami_studio"))
    cache.mkdir(parents=True, exist_ok=True)
    path = cache / "btc_model_large_voca.pt"
    if path.exists() and hashlib.sha256(path.read_bytes()).hexdigest() == WEIGHTS_SHA256:
        return path
    tmp = path.with_suffix(".download")
    urllib.request.urlretrieve(WEIGHTS_URL, tmp)
    if hashlib.sha256(tmp.read_bytes()).hexdigest() != WEIGHTS_SHA256:
        tmp.unlink(missing_ok=True)
        raise RuntimeError("和弦模型文件校验失败（下载不完整或被改动），请重试")
    tmp.replace(path)
    return path


def _load_checkpoint(path: Path) -> dict:
    """受限加载：只允许张量、OrderedDict，以及 numpy 的标量和 dtype（均值、方差是 numpy 标量）"""
    import torch

    try:
        scalar = np._core.multiarray.scalar  # numpy 2
    except AttributeError:  # pragma: no cover
        scalar = np.core.multiarray.scalar
    # 文件是用旧版 numpy 存的，里面写的是 numpy.core.multiarray.scalar，按这个名字放行
    safe = [np.dtype, (scalar, "numpy.core.multiarray.scalar"), type(np.dtype("float64")), type(np.dtype("float32"))]
    with torch.serialization.safe_globals(safe):
        return torch.load(path, map_location="cpu", weights_only=True)


def _get_model():
    global _model, _norm
    with _lock:
        if _model is None:
            from .btc.btc_model import BTC_model

            checkpoint = _load_checkpoint(_weights_path())
            model = BTC_model(config=MODEL_CONFIG)
            model.load_state_dict(checkpoint["model"])
            model.eval()
            _model = model
            _norm = (float(checkpoint["mean"]), float(checkpoint["std"]))
    return _model, _norm


def _label(index: int) -> tuple[int | None, str | None]:
    """模型输出的序号 → (根音, 性质后缀)；168 是 X（无法识别），169 是 N（无和弦）"""
    if index >= 168:
        return None, None
    return index // 14, BTC_QUALITIES[index % 14][0]


# 大调的顺阶三和弦：级数（相对主音的半音）→ 大三 / 小三 / 减三
MAJOR_DIATONIC = {0: "", 2: "m", 4: "m", 5: "", 7: "", 9: "m", 11: "dim"}


def _triad(quality: str) -> str:
    """把各种性质归成三和弦的类别，用来判断是不是顺阶和弦"""
    if quality.startswith("m") and not quality.startswith("maj") and quality != "m7b5":
        return "m"
    if quality in ("dim", "dim7", "m7b5"):
        return "dim"
    return ""


def _key(chroma_mean: np.ndarray, chords: list[dict]) -> tuple[int, str, float]:
    """定调：色度和调性轮廓的相关（Krumhansl-Schmuckler），加上和弦有多少时长落在这个调的顺阶和弦里，
    再加上主和弦本身的时长。关系大小调（C 和 Am）顺阶和弦相同，靠主和弦和色度区分。"""
    total = sum(c["end"] - c["start"] for c in chords if c["root"] is not None) or 1.0
    best = (-9.0, 0, "major")
    for tonic in range(12):
        for mode, prof in (("major", MAJOR_PROFILE), ("minor", MINOR_PROFILE)):
            corr = float(np.corrcoef(chroma_mean, np.roll(prof, tonic))[0, 1])
            major_tonic = tonic if mode == "major" else (tonic + 3) % 12
            fit = home = 0.0
            for c in chords:
                if c["root"] is None:
                    continue
                d = c["end"] - c["start"]
                if MAJOR_DIATONIC.get((c["root"] - major_tonic) % 12) == _triad(c["quality"]):
                    fit += d
                if c["root"] == tonic and _triad(c["quality"]) == ("" if mode == "major" else "m"):
                    home += d
            score = corr + 1.5 * fit / total + 0.8 * home / total
            if score > best[0]:
                best = (score, tonic, mode)
    return best[1], best[2], best[0]


def analyze_chords(signal: np.ndarray, sr: int) -> dict:
    import librosa
    import torch

    if sr != SR:
        signal = librosa.resample(signal, orig_sr=sr, target_sr=SR)
        sr = SR
    duration = len(signal) / sr
    model, (mean, std) = _get_model()

    cqt = np.abs(librosa.cqt(signal, sr=sr, n_bins=144, bins_per_octave=24, hop_length=HOP))
    frames = cqt.shape[1]
    feature = (np.log(cqt + 1e-6).T - mean) / std  # (帧, 144)
    feature = np.pad(feature, ((0, (-frames) % TIMESTEP), (0, 0)))
    x = torch.tensor(feature, dtype=torch.float32).unsqueeze(0)
    preds: list[int] = []
    with torch.no_grad():
        for t in range(x.shape[1] // TIMESTEP):
            out, _ = model.self_attn_layers(x[:, t * TIMESTEP : (t + 1) * TIMESTEP, :])
            pred, _ = model.output_layer(out)
            preds.extend(int(v) for v in pred.reshape(-1).tolist())
    preds = preds[:frames]

    # 色度（定调）和低音色度（转位）：从同一个 CQT 折叠（每半音 2 个 bin，最低是 C1）
    pcs = np.zeros((12, frames))
    bass = np.zeros((12, frames))
    for b in range(144):
        pc = (b // 2) % 12
        pcs[pc] += cqt[b]
        if b < 60:  # C1–F#3（贝斯的音域）；低音的泛音（五度）靠下面的强度比较排除
            bass[pc] += cqt[b]

    hop_s = HOP / sr
    segments: list[list[int]] = []
    for i, p in enumerate(preds):
        if segments and segments[-1][2] == p:
            segments[-1][1] = i + 1
        else:
            segments.append([i, i + 1, p])
    merged: list[list[int]] = []
    for seg in segments:
        short = (seg[1] - seg[0]) * hop_s < MIN_SEGMENT
        if merged and (short or merged[-1][2] == seg[2]):
            merged[-1][1] = seg[1]
        else:
            merged.append(seg)
    if len(merged) > 1 and (merged[0][1] - merged[0][0]) * hop_s < MIN_SEGMENT:
        merged[1][0] = 0
        merged.pop(0)

    # 每帧低音最强的音级（中值滤波去抖动）：模型不分转位，同一个和弦里低音换了（C → C/E）要再切开
    from scipy.ndimage import median_filter

    bass_frame = median_filter(np.argmax(bass, axis=0), size=5, mode="nearest")
    min_bass = max(1, int(round(0.5 / hop_s)))

    def slash_of(root: int, tones: set[int], a: int, b: int) -> int | None:
        low = bass[:, a:b].mean(axis=1)
        pc = int(np.argmax(low))
        # 低音明显比根音强（不只是根音的泛音）才算转位
        return pc if pc != root and pc in tones and low[pc] > 1.4 * low[root] else None

    out = []
    for a, b, p in merged:
        root, suffix = _label(p)
        if root is None:
            out.append({"start": round(a * hop_s, 3), "end": round(min(b * hop_s, duration), 3), "label": "N", "root": None, "quality": None, "bass": None})
            continue
        intervals = next(iv for q, iv in BTC_QUALITIES if q == suffix)
        tones = {(root + iv) % 12 for iv in intervals}
        # 按低音切段：低音持续 0.5 秒以上的变化才切
        cuts = [a]
        run_start = a
        for i in range(a + 1, b):
            if bass_frame[i] != bass_frame[i - 1]:
                run_start = i
            if i - run_start == min_bass and run_start - cuts[-1] >= min_bass and bass_frame[run_start] != bass_frame[cuts[-1]]:
                cuts.append(run_start)
        cuts.append(b)
        prev = None
        for x0, x1 in zip(cuts, cuts[1:]):
            slash = slash_of(root, tones, x0, x1)
            if prev is not None and prev["bass"] == slash:  # 切开后转位一样，就合回去
                prev["end"] = round(min(x1 * hop_s, duration), 3)
                continue
            label = NOTES[root] + suffix + (f"/{NOTES[slash]}" if slash is not None else "")
            prev = {"start": round(x0 * hop_s, 3), "end": round(min(x1 * hop_s, duration), 3), "label": label, "root": root, "quality": suffix, "bass": slash}
            out.append(prev)

    key_root, key_mode, key_r = _key(pcs.mean(axis=1), out)
    return {
        "chords": out,
        "key": {
            "root": key_root,
            "mode": key_mode,
            "name": NOTES[key_root] + ("" if key_mode == "major" else "m"),
            "score": round(key_r, 3),
        },
        "duration": duration,
        "model": "BTC large-vocabulary (ISMIR 2019)",
    }
