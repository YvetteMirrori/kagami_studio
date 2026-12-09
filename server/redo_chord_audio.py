"""重新生成和弦听音对比，修掉之前两个问题：

问题 1：之前的合成用的是**逐帧原始预测**，没走 App 自己的后处理。
        chords.py 里会把短于 MIN_SEGMENT=0.3 秒的段并进前一段，
        跳过这步就会出现「Fm → F → Fm → F 每秒跳一次」的鬼畜效果。
        真实 App 输出没有这个问题。

问题 2：之前的合成是三个纯正弦，根音固定 A2，换和弦时所有音一起大跳，
        听起来像故障电子琴，不像和弦。真实乐器和弦有泛音、有起落、有低音。

这一版：
  · 后处理和 App 一致（0.3 秒以下的段并掉）
  · 低音 + 和弦分两个八度铺开
  · 每个音叠 5 个泛音（比纯正弦柔和、有厚度）
  · 30 ms 起音 / 80 ms 放音，不咔哒
"""

from __future__ import annotations

import os

import numpy as np
import soundfile as sf

from app.btc.btc_model import BTC_model
from app.chords import BTC_QUALITIES, HOP, MIN_SEGMENT, MODEL_CONFIG, TIMESTEP, _label, _load_checkpoint, _weights_path

ROOTS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
SR = 22050

SONGS = [
    ("kyino_gruppa_krovi", "Группа крови - Кино.flac", "Кино — Группа крови"),
    ("melnitsa_doroga_sna", "Дорога сна - Мельница.flac", "Мельница — Дорога сна"),
    ("molchat_sudno", "Судно (Борис Рижий) - Molchat Doma.flac", "Molchat Doma — Судно"),
]


# ─────────────────────── 和后处理一致的段合并 ───────────────────────


def merge_short(preds: np.ndarray, hop_s: float) -> np.ndarray:
    """和 chords.py 里一样的逻辑：短于 MIN_SEGMENT 的段并进前一段"""
    segs: list[list[int]] = []
    for i, p in enumerate(preds):
        if segs and segs[-1][2] == p:
            segs[-1][1] = i + 1
        else:
            segs.append([i, i + 1, int(p)])
    merged: list[list[int]] = []
    for seg in segs:
        short = (seg[1] - seg[0]) * hop_s < MIN_SEGMENT
        if merged and (short or merged[-1][2] == seg[2]):
            merged[-1][1] = seg[1]
        else:
            merged.append(seg)
    if len(merged) > 1 and (merged[0][1] - merged[0][0]) * hop_s < MIN_SEGMENT:
        merged[1][0] = 0
        merged.pop(0)

    out = np.zeros(len(preds), dtype=np.int64)
    for a, b, p in merged:
        out[a:b] = p
    return out


# ─────────────────────── 更像乐器的和弦合成 ───────────────────────


def synth_note(freq: float, dur: float, sr: int, amp: float, n: int | None = None) -> np.ndarray:
    """一个带泛音的音：5 个谐波，幅度 1/n（接近锯齿波，但柔和一些）

    n 显式给样本数——用 int(dur*sr) 算会和 (s1-s0) 差一两个样本，广播就崩。
    """
    n = max(1, int(dur * sr)) if n is None else max(1, n)
    t = np.arange(n) / sr
    sig = np.zeros(n, dtype=np.float64)
    for h in range(1, 6):
        f = freq * h
        if f > sr * 0.45:  # 不超过奈奎斯特
            break
        sig += (1.0 / h) * np.sin(2 * np.pi * f * t)
    return (sig * amp).astype(np.float32)


def synth_chords(indices: np.ndarray, hop_s: float, sr: int = SR) -> np.ndarray:
    """按段合成和弦：低音在八度 2，和弦音在八度 3～4"""
    n = int(len(indices) * hop_s * sr)
    out = np.zeros(n, dtype=np.float32)

    start = 0
    for i in range(1, len(indices) + 1):
        if i == len(indices) or indices[i] != indices[start]:
            cls = int(indices[start])
            s0 = int(start * hop_s * sr)
            s1 = min(n, int(i * hop_s * sr))
            dur = (s1 - s0) / sr
            if s1 > s0 and cls < 168:
                root = cls // 14
                ivs = BTC_QUALITIES[cls % 14][1]
                seg = np.zeros(s1 - s0, dtype=np.float32)

                # 低音：根音，八度 2（C2 = 65.41 Hz）
                bass = 65.406 * 2 ** (root / 12)
                seg += synth_note(bass, dur, sr, 0.30, s1 - s0)

                # 和弦音：根音在八度 3（C3 = 130.81），向上叠音程
                base3 = 130.813 * 2 ** (root / 12)
                for iv in ivs:
                    f = base3 * 2 ** (iv / 12)
                    seg += synth_note(f, dur, sr, 0.16, s1 - s0)

                # 包络：30 ms 起音、80 ms 放音
                a = min(int(0.03 * sr), (s1 - s0) // 3)
                r = min(int(0.08 * sr), (s1 - s0) // 3)
                if a > 0:
                    seg[:a] *= np.linspace(0, 1, a)
                if r > 0:
                    seg[-r:] *= np.linspace(1, 0, r)
                out[s0:s1] = seg
            start = i
    return out


# ─────────────────────── 跑 ───────────────────────


def predict_both(cqt: np.ndarray, frames: int):
    import torch as T

    def load(which):
        if which == "old":
            ck = _load_checkpoint(_weights_path())
            m = BTC_model(config=MODEL_CONFIG)
            m.load_state_dict(ck["model"])
            norm = (float(ck["mean"]), float(ck["std"]))
        else:
            ck = T.load("_chordmini/btc_model_best.pth", map_location="cpu", weights_only=False)
            m = BTC_model(config=MODEL_CONFIG)
            m.load_state_dict(ck["model_state_dict"])
            n2 = ck["normalization"]
            norm = (float(n2["mean"]), float(n2["std"]))
        m.eval()
        return m, norm

    def run(m, norm):
        feat = (np.log(cqt + 1e-6).T - norm[0]) / norm[1]
        feat = np.pad(feat, ((0, (-frames) % TIMESTEP), (0, 0)))
        x = T.tensor(feat, dtype=T.float32).unsqueeze(0)
        o = []
        with T.no_grad():
            for i in range(x.shape[1] // TIMESTEP):
                h, _ = m.self_attn_layers(x[:, i * TIMESTEP : (i + 1) * TIMESTEP, :])
                p, _ = m.output_layer(h)
                o.extend(int(v) for v in p.reshape(-1).tolist())
        return np.array(o[:frames])

    return run(*load("old")), run(*load("new"))


def save_ab(path: str, before: np.ndarray, after: np.ndarray, sr: int) -> None:
    n = min(len(before), len(after))
    b, a = before[:n], after[:n]
    g = 0.85 / max(float(np.abs(b).max()) or 1, float(np.abs(a).max()) or 1)
    sf.write(path, np.stack([b * g, a * g], axis=1), sr, subtype="PCM_16")
    print(f"    {path}")


def main() -> None:
    import librosa

    print("=== 用 App 的真实后处理重做（0.3 秒以下的段并掉）===\n")

    for key, fname, desc in SONGS:
        print(f"  --- {desc} ---")
        data, sr0 = sf.read(os.path.join(r"F:\MP3", fname), dtype="float32",
                            start=int(20 * 96000), frames=int(60 * 96000))
        import soxr

        mono = soxr.resample(data.mean(axis=1), in_rate=sr0, out_rate=SR).astype(np.float32)
        cqt = np.abs(librosa.cqt(mono, sr=SR, n_bins=144, bins_per_octave=24, hop_length=HOP))
        frames = cqt.shape[1]
        hop_s = HOP / SR

        old, new = predict_both(cqt, frames)
        old_m, new_m = merge_short(old, hop_s), merge_short(new, hop_s)

        def segs_of(p):
            s, out = 0, []
            for i in range(1, len(p) + 1):
                if i == len(p) or p[i] != p[s]:
                    out.append((s, i, int(p[s])))
                    s = i
            return out

        so = segs_of(old_m)
        sn = segs_of(new_m)
        print(f"    合并前 原版 {len(segs_of(old))} 段 / 新版 {len(segs_of(new))} 段")
        print(f"    合并后 原版 {len(so)} 段 / 新版 {len(sn)} 段")
        print(f"    逐帧一致(合并后) {int((old_m==new_m).sum())}/{frames}")

        # 打印合并后的和弦表
        def nm(i):
            r, q = _label(i)
            return "N" if r is None else f"{ROOTS[r]}{q}"
        print(f"    原版和弦表: {' → '.join(nm(p) for _, _, p in so)}")
        print(f"    新版和弦表: {' → '.join(nm(p) for _, _, p in sn)}")
        print()

        outdir = f"listen_songs/{key}"
        os.makedirs(outdir, exist_ok=True)
        save_ab(f"{outdir}/4_chords_LR.wav",
                synth_chords(old_m, hop_s), synth_chords(new_m, hop_s), SR)
        print()

    print("  完成")


if __name__ == "__main__":
    main()
