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
THIRD_RUN_MIN = 3  # 同根音「只差三度」的段，连续出现这么多段才算抖动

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


#: 特征归一化常数（逐帧的 log-CQT 减均值、除标准差）。
#:
#: 原本在 checkpoint 里（``checkpoint["mean"]`` / ``checkpoint["std"]``），
#: 为了不再依赖 torch 读 .pt 文件，把这两个数固化在这里。
#:
#: 来源：btc_model_large_voca.pt。用这组常数算出的特征喂给 ONNX 模型，
#: 预测结果和 torch 版**逐帧完全相同**（实测 100% 一致，最大差 0）。
MEAN = -2.2279878897355596
STD = 1.7191329394436938

_onnx_session = None


def _onnx_path() -> Path:
    from .model_paths import model_path

    return model_path("btc_chords.onnx")


def _predict(feature: np.ndarray, frames: int) -> list[int]:
    """(补齐后帧数, 144) 的特征 → 每帧的和弦类别下标（170 类）。

    优先走 ONNX（``btc_chords.onnx``，每块 108 帧），没有就退回 torch。
    两种方式的结果逐帧相同，区别只在于要不要装 torch。
    """
    path = _onnx_path()
    if path.is_file():
        global _onnx_session
        if _onnx_session is None:
            import onnxruntime as ort

            _onnx_session = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
        preds: list[int] = []
        for t in range(feature.shape[0] // TIMESTEP):
            chunk = feature[t * TIMESTEP : (t + 1) * TIMESTEP][None].astype(np.float32)
            out = _onnx_session.run(None, {"cqt": chunk})[0]
            preds.extend(int(v) for v in out[0].tolist())
        return preds[:frames]

    import torch

    model, _ = _get_model()
    x = torch.tensor(feature, dtype=torch.float32).unsqueeze(0)
    preds = []
    with torch.no_grad():
        for t in range(x.shape[1] // TIMESTEP):
            out, _ = model.self_attn_layers(x[:, t * TIMESTEP : (t + 1) * TIMESTEP, :])
            pred, _ = model.output_layer(out)
            preds.extend(int(v) for v in pred.reshape(-1).tolist())
    return preds[:frames]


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


# 「只差三度」的和弦性质对：把集合里的 3 换成 4 就变成对方。
# 也就是 m→大三、m7→7、m6→6、mMaj7→maj7 这四对；
# dim / aug / sus 没有这种对子（换成大三度之后表里根本没有这个和弦）。
_THIRD_PARTNER: dict[int, int] | None = None


def _third_partners() -> dict[int, int]:
    global _THIRD_PARTNER
    if _THIRD_PARTNER is None:
        sets = {i: set(ivs) for i, (_, ivs) in enumerate(BTC_QUALITIES)}
        table: dict[int, int] = {}
        for i, a in sets.items():
            for j, b in sets.items():
                if i == j:
                    continue
                # 「把 3 换成 4 就变成对方」只在小的那一侧成立（大的那一侧换完还是自己），
                # 所以要双向登记，否则从小三度查大三度会查不到。
                if {4 if x == 3 else x for x in a} == b:
                    table[i] = j
                    table[j] = i
        _THIRD_PARTNER = table
    return _THIRD_PARTNER


def _is_third_pair(q1: str, q2: str) -> bool:
    """两个性质后缀是不是「只差三度」"""
    names = [q for q, _ in BTC_QUALITIES]
    if q1 not in names or q2 not in names:
        return False
    return _third_partners().get(names.index(q1)) == names.index(q2)


def _settle_thirds(merged: list[list[int]], hop_s: float) -> list[list[int]]:
    """同根音、只差三度的相邻段，来回跳太多次就按总时长压成一段。

    为什么需要这一步：`MIN_SEGMENT` 只能并掉短于 0.3 秒的段。但模型在低沉、
    失真、混响重的混音里（比如后朋克），三度音被埋在失真里分不清，
    会出现「Fm 1.4s → F 1.1s → Fm 1.9s → F 1.2s」这种每段都足够长、却反复横跳的情况，
    短段合并救不了，界面上看着就是和弦在抖。

    只在**真的来回跳**（连续 ≥ THIRD_RUN_MIN 段）时才合并 ——
    单次 m → 大三 的切换可能是真的，不能一刀切。
    """
    n = len(merged)
    out: list[list[int]] = []
    i = 0
    while i < n:
        start, end, p = merged[i]
        root, suffix = _label(p)
        if root is None:
            out.append([start, end, p])
            i += 1
            continue

        # 往后收：同一根音，且每一段都和已收到的某一段是「只差三度」的关系
        run = [[start, end, p]]
        qualities = {suffix}
        j = i + 1
        while j < n:
            qa, qb, q = merged[j]
            qroot, qsuf = _label(q)
            if qroot != root or qsuf is None:
                break
            if not all(qsuf == r or _is_third_pair(qsuf, r) for r in qualities):
                break
            run.append([qa, qb, q])
            qualities.add(qsuf)
            j += 1

        if len(run) >= THIRD_RUN_MIN and len(qualities) > 1:
            # 按总帧数投票，选占得多的那个性质
            weight: dict[int, int] = {}
            for a, b, q in run:
                weight[q] = weight.get(q, 0) + (b - a)
            winner = max(weight, key=weight.get)
            out.append([run[0][0], run[-1][1], winner])
            i = j
        else:
            out.append([start, end, p])
            i += 1

    return out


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

    if sr != SR:
        signal = librosa.resample(signal, orig_sr=sr, target_sr=SR)
        sr = SR
    duration = len(signal) / sr

    cqt = np.abs(librosa.cqt(signal, sr=sr, n_bins=144, bins_per_octave=24, hop_length=HOP))
    frames = cqt.shape[1]
    feature = (np.log(cqt + 1e-6).T - MEAN) / STD  # (帧, 144)
    feature = np.pad(feature, ((0, (-frames) % TIMESTEP), (0, 0)))
    preds = _predict(feature, frames)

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

    # 短段合并完之后，再收拾「同一根音在小三度/大三度之间反复跳」的情况
    merged = _settle_thirds(merged, hop_s)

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
        for x0, x1 in zip(cuts, cuts[1:], strict=False):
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
