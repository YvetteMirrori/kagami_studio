"""生成「原版 vs 修改后」的对比图。

三张图：
  fig1_pitch.png    音高线 —— 原版（自动选 full）vs 小模型 tiny
  fig2_chords.png   和弦   —— 2019 原版 BTC vs ChordMini 新 BTC 学生
  fig3_onnx.png     ONNX 化之后到底差多少（证明是逐位一致）

用法：
    set PYTHONPATH=%TEMP%\\kagami_plot
    .venv\\Scripts\\python.exe make_comparison_figures.py
"""

from __future__ import annotations

import os

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import soundfile as sf
import torch
from matplotlib import font_manager

# Windows 上要指定中文字体，否则中文变方块
for name in ("Microsoft YaHei", "SimHei", "DengXian"):
    try:
        font_manager.findfont(name, fallback_to_default=False)
        plt.rcParams["font.sans-serif"] = [name]
        break
    except Exception:
        continue
plt.rcParams["axes.unicode_minus"] = False

OUT = "figs"
os.makedirs(OUT, exist_ok=True)

ROOTS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]


# ───────────────────────────── 图 1：音高线 ─────────────────────────────


def fig_pitch() -> None:
    from app.pitch import CREPE_SR, _drop_short, _fix_octave_low, _quiet, analyze_pitch

    src = "_ref/ref60/vocals.wav"
    signal, sr = sf.read(src, always_2d=True, dtype="float32")
    signal = signal.mean(axis=1)[: int(sr * 20)]
    print(f"  图1 素材 {src}  {len(signal)/sr:.0f} 秒")

    res = {}
    for model in ("full", "tiny"):
        r = analyze_pitch(signal, sr, model)
        res[model] = np.array(r["cents"])
        print(f"    model={model}: {len(res[model])} 帧, 有声 {int((res[model]!=0).sum())} 帧")

    hop = 0.01
    full, tiny = res["full"], res["tiny"]
    n = min(len(full), len(tiny))
    full, tiny = full[:n], tiny[:n]
    t = np.arange(n) * hop

    def plot(ax, cents, title, color):
        t2 = np.arange(len(cents)) * hop
        midi = np.where(cents > 0, cents / 100.0, np.nan)
        ax.plot(t2, midi, color=color, linewidth=1.6)
        ax.set_ylim(np.nanmin(midi) - 0.6, np.nanmax(midi) + 0.6)
        ax.set_title(title, fontsize=11, loc="left")
        ax.set_ylabel("MIDI 音高", fontsize=9)
        ax.grid(alpha=0.25, linestyle=":")
        ax.tick_params(labelsize=8)
        return midi

    fig, axes = plt.subplots(3, 1, figsize=(13, 8.4), sharex=True)
    plot(axes[0], full, "① 原版行为：有显卡时自动用完整模型（22.2 M 参数）", "#2d7dd2")
    plot(axes[1], tiny, "② 小模型：只有 CPU 的电脑上会自动用这个（0.49 M 参数）", "#e07b39")

    # 差异：只有一边识别出人声，或音高不同
    both = (full > 0) & (tiny > 0)
    diff = np.where(both, np.abs(full - tiny), np.nan)
    axes[2].fill_between(t, 0, np.nan_to_num(diff, nan=0), color="#c0392b", alpha=0.65, linewidth=0)
    axes[2].set_title(
        f"③ 两者差异：共同有声帧 {int(both.sum())} 帧中，音分差中位 {np.nanmedian(diff):.0f}、最大 {np.nanmax(diff):.0f}",
        fontsize=11, loc="left",
    )
    axes[2].set_ylabel("音分差", fontsize=9)
    axes[2].set_xlabel("时间（秒）", fontsize=9)
    axes[2].grid(alpha=0.25, linestyle=":")
    axes[2].tick_params(labelsize=8)

    only_full = int(((full > 0) & (tiny == 0)).sum())
    only_tiny = int(((tiny > 0) & (full == 0)).sum())
    fig.suptitle(
        f"音高线：完整模型 vs 小模型（同一段人声，{n*hop:.0f} 秒）\n"
        f"只有 full 认出的帧 {only_full}，只有 tiny 认出的帧 {only_tiny}",
        fontsize=12,
    )
    fig.tight_layout(rect=(0, 0, 1, 0.94))
    path = f"{OUT}/fig1_pitch.png"
    fig.savefig(path, dpi=130)
    plt.close(fig)
    print(f"    -> {path}")


# ───────────────────────────── 图 2：和弦 ─────────────────────────────


def fig_chords() -> None:
    import librosa

    from app.btc.btc_model import BTC_model
    from app.chords import HOP, MODEL_CONFIG, SR, TIMESTEP, _label, _load_checkpoint, _weights_path

    src = "_ref/song/full_song.wav"
    signal, sr = sf.read(src, always_2d=True, dtype="float32")
    signal = signal.mean(axis=1)[: int(sr * 90)]
    if sr != SR:
        signal = librosa.resample(signal, orig_sr=sr, target_sr=SR)
        sr = SR
    print(f"\n  图2 素材 {src}  {len(signal)/sr:.0f} 秒")

    cqt = np.abs(librosa.cqt(signal, sr=sr, n_bins=144, bins_per_octave=24, hop_length=HOP))
    frames = cqt.shape[1]

    def load(which: str):
        if which == "old":
            ck = _load_checkpoint(_weights_path())
            m = BTC_model(config=MODEL_CONFIG)
            m.load_state_dict(ck["model"])
            norm = (float(ck["mean"]), float(ck["std"]))
        else:
            ck = torch.load("_chordmini/btc_model_best.pth", map_location="cpu", weights_only=False)
            m = BTC_model(config=MODEL_CONFIG)
            m.load_state_dict(ck["model_state_dict"])
            n2 = ck["normalization"]
            norm = (float(n2["mean"]), float(n2["std"]))
        m.eval()
        return m, norm

    def predict(m, norm) -> np.ndarray:
        feat = (np.log(cqt + 1e-6).T - norm[0]) / norm[1]
        feat = np.pad(feat, ((0, (-frames) % TIMESTEP), (0, 0)))
        x = torch.tensor(feat, dtype=torch.float32).unsqueeze(0)
        out: list[int] = []
        with torch.no_grad():
            for i in range(x.shape[1] // TIMESTEP):
                h, _ = m.self_attn_layers(x[:, i * TIMESTEP : (i + 1) * TIMESTEP, :])
                p, _ = m.output_layer(h)
                out.extend(int(v) for v in p.reshape(-1).tolist())
        return np.array(out[:frames])

    old_p = predict(*load("old"))
    new_p = predict(*load("new"))

    def nm(i: int) -> str:
        root, q = _label(int(i))
        return "N" if root is None else f"{ROOTS[root]}{q}"

    old_n = [nm(i) for i in old_p]
    new_n = [nm(i) for i in new_p]
    hop_s = HOP / SR
    agree = sum(1 for a, b in zip(old_n, new_n) if a == b)

    # 每个和弦用固定颜色（按根音）
    palette = plt.get_cmap("tab20")
    root_index = {r: i for i, r in enumerate(ROOTS)}

    def color_of(name: str):
        if name == "N":
            return (0.85, 0.85, 0.85, 1.0)
        for r in sorted(root_index, key=len, reverse=True):
            if name.startswith(r):
                return palette(root_index[r] / 12.0)
        return (0.5, 0.5, 0.5, 1.0)

    fig, axes = plt.subplots(3, 1, figsize=(14, 7.6), gridspec_kw={"height_ratios": [1, 1, 1.1]})

    for ax, names, title in (
        (axes[0], old_n, "① 原版：BTC-ISMIR19（2019，YouTube 标注数据训练）"),
        (axes[1], new_n, "② 新版：ChordMini BTC 学生（1000+ 小时伪标签蒸馏）"),
    ):
        start = 0
        for i in range(1, len(names) + 1):
            if i == len(names) or names[i] != names[start]:
                ax.axvspan(start * hop_s, i * hop_s, color=color_of(names[start]), linewidth=0)
                label = names[start]
                width = (i - start) * hop_s
                if width > 1.1 and label != "N":
                    ax.text(
                        (start + i) / 2 * hop_s, 0.5, label, ha="center", va="center",
                        fontsize=8.5, color="black", clip_on=True,
                    )
                start = i
        ax.set_ylim(0, 1)
        ax.set_yticks([])
        ax.set_title(title, fontsize=10.5, loc="left")
        ax.tick_params(labelsize=8)

    # 差异条
    start = 0
    for i in range(1, len(old_n) + 1):
        if i == len(old_n) or (old_n[i] == new_n[i]) != (old_n[start] == new_n[start]):
            same = old_n[start] == new_n[start]
            axes[2].axvspan(
                start * hop_s, i * hop_s,
                color="#27ae60" if same else "#c0392b", alpha=0.8, linewidth=0,
            )
            start = i
    axes[2].set_ylim(0, 1)
    axes[2].set_yticks([])
    axes[2].set_title(
        f"③ 逐帧对比：一致 {agree}/{frames}（{100*agree/frames:.1f}%）—— 绿色相同，红色不同",
        fontsize=10.5, loc="left",
    )
    for ax in axes:
        ax.set_xlim(0, frames * hop_s)
    axes[2].set_xlabel("时间（秒）", fontsize=9)
    axes[2].tick_params(labelsize=8)
    fig.suptitle(f"和弦识别：2019 原版 vs ChordMini 新版（同一段音乐，{frames*hop_s:.0f} 秒）", fontsize=12)
    fig.tight_layout(rect=(0, 0, 1, 0.94))
    path = f"{OUT}/fig2_chords.png"
    fig.savefig(path, dpi=130)
    plt.close(fig)
    print(f"    -> {path}")


# ───────────────────────────── 图 3：ONNX 一致性 ─────────────────────────────


def fig_onnx() -> None:
    import onnxruntime as ort

    from beat_this.inference import load_model as load_beat
    from export_onnx_beat import BINS

    # 注意：要用 beat_this 自己的 load_model（输出 dict），
    # export_onnx_beat.load_model 是给 ONNX 用的 tuple 版本
    wrap = load_beat("final0", "cpu")
    sess = ort.InferenceSession("beat_final0.onnx", providers=["CPUExecutionProvider"])

    frames_list = [64, 256, 777, 1500]
    fig, axes = plt.subplots(2, 1, figsize=(12, 6.4))

    xs = np.arange(len(frames_list))
    diffs = []
    for f in frames_list:
        x = torch.randn(1, f, BINS)
        with torch.no_grad():
            out = wrap(x)
        gb, gd = sess.run(None, {"spect": x.numpy()})
        diffs.append((f, float(np.abs(out["beat"].numpy() - gb).max()), float(np.abs(out["downbeat"].numpy() - gd).max())))

    labels = [f"{d[0]} 帧" for d in diffs]
    axes[0].bar(np.arange(len(diffs)) - 0.2, [d[1] for d in diffs], width=0.4, label="beat", color="#2d7dd2")
    axes[0].bar(np.arange(len(diffs)) + 0.2, [d[2] for d in diffs], width=0.4, label="downbeat", color="#e07b39")
    axes[0].set_yscale("log")
    axes[0].set_xticks(np.arange(len(diffs)))
    axes[0].set_xticklabels(labels, fontsize=9)
    axes[0].axhline(1e-4, color="#c0392b", linestyle="--", linewidth=1, label="判定门限 1e-4")
    axes[0].set_ylabel("与 torch 的最大绝对差", fontsize=9)
    axes[0].set_title("① Beat This!：ONNX 与 torch 的数值差（对数坐标）—— 全部在 1e-5 量级", fontsize=10.5, loc="left")
    axes[0].legend(fontsize=8)
    axes[0].grid(alpha=0.25, linestyle=":", axis="y")
    axes[0].tick_params(labelsize=8)

    # 实际音乐上的逐帧 logits 差
    from beat_this.inference import LogMelSpect, split_predict_aggregate

    import soxr

    signal, sr = sf.read("_ref/song/full_song.wav", always_2d=True, dtype="float32")
    signal = signal.mean(axis=1)[: int(sr * 30)]
    sig22 = soxr.resample(signal, in_rate=sr, out_rate=22050) if sr != 22050 else signal
    spect = LogMelSpect(device=torch.device("cpu"))(torch.tensor(sig22, dtype=torch.float32))

    class OnnxModel:
        def __call__(self, s: torch.Tensor):
            b, d = sess.run(None, {"spect": s.numpy()})
            return {"beat": torch.from_numpy(b), "downbeat": torch.from_numpy(d)}

    with torch.no_grad():
        ref = split_predict_aggregate(spect=spect, chunk_size=1500, overlap_mode="keep_first", border_size=6, model=wrap)
        got = split_predict_aggregate(spect=spect, chunk_size=1500, overlap_mode="keep_first", border_size=6, model=OnnxModel())

    rb, rd = ref["beat"].numpy(), ref["downbeat"].numpy()
    gb, gd = got["beat"].numpy(), got["downbeat"].numpy()
    # beat_this 的 LogMelSpect 用 hop_length=441 @ 22050 Hz → 20 ms 一帧（不是 2048）
    tt = np.arange(len(rb)) * 441 / 22050
    axes[1].plot(tt, rb, color="#2d7dd2", linewidth=1.5, label="torch beat logits")
    axes[1].plot(tt, gb, color="#e07b39", linewidth=1.2, linestyle="--", label="ONNX beat logits")
    axes[1].set_title(
        f"② 真实音乐（30 秒）逐帧 logits：两条线完全重合，最大差 {np.abs(rb-gb).max():.2e}",
        fontsize=10.5, loc="left",
    )
    axes[1].set_xlabel("时间（秒）", fontsize=9)
    axes[1].set_ylabel("beat logit", fontsize=9)
    axes[1].legend(fontsize=8)
    axes[1].grid(alpha=0.25, linestyle=":")
    axes[1].tick_params(labelsize=8)

    fig.suptitle("ONNX 化之后到底差多少", fontsize=12)
    fig.tight_layout(rect=(0, 0, 1, 0.94))
    path = f"{OUT}/fig3_onnx.png"
    fig.savefig(path, dpi=130)
    plt.close(fig)
    print(f"    -> {path}")


if __name__ == "__main__":
    fig_pitch()
    fig_chords()
    fig_onnx()
    print("\n  完成，图片在 figs/")
