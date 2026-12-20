"""把每个模型的「改前 / 改后」结果渲染成可以听的音频。

四个模型各出一组：
  1_demucs_*   分轨   torch（PC 后端）   vs  平板端 ONNX
  2_pitch_*    音高   full（原版自动选的）vs  tiny（只有 CPU 时自动选的）
  3_beats_*    拍点   torch              vs  ONNX
  4_chords_*   和弦   2019 原版 BTC       vs  ChordMini BTC 学生

每组三个文件：
  *_before.wav   改之前
  *_after.wav    改之后
  *_LR.wav       左右声道对比（左=改前，右=改后），戴耳机最容易听出差别

音高 / 和弦本身不是音频，这里用合成音把分析结果「弹」出来：
  · 音高线 → 跟着每帧的频率发一个正弦音
  · 和弦   → 跟着每段和弦弹一个三音和弦垫
  · 拍点   → 在拍点位置叠一个咔哒

用法：
    .venv\\Scripts\\python.exe make_listening_comparison.py
"""

from __future__ import annotations

import os

import numpy as np
import soundfile as sf

OUT = "listen"
os.makedirs(OUT, exist_ok=True)

SR = 22050


# ─────────────────────────── 合成工具 ───────────────────────────


def write(path: str, audio: np.ndarray, sr: int = SR) -> None:
    audio = np.asarray(audio, dtype=np.float32)
    peak = float(np.abs(audio).max()) or 1.0
    audio = audio / peak * 0.85  # 统一到 -1.4 dBFS 左右，避免 A/B 时响度误导
    sf.write(path, audio, sr, subtype="PCM_16")
    print(f"    {path}  {len(audio)/sr:.1f} 秒")


def ab_pair(name: str, before: np.ndarray, after: np.ndarray, sr: int = SR) -> None:
    n = min(len(before), len(after))
    b, a = before[:n], after[:n]
    write(f"{OUT}/{name}_before.wav", b, sr)
    write(f"{OUT}/{name}_after.wav", a, sr)
    # 左右声道对比
    lr = np.stack([b, a], axis=1)
    write(f"{OUT}/{name}_LR.wav", lr, sr)


def synth_pitch(cents: np.ndarray, hop: float, sr: int = SR) -> np.ndarray:
    """按音高线合成连续正弦音；0 表示这一帧不是人声，留空"""
    times = np.arange(len(cents)) * hop
    n = int(len(cents) * hop * sr)
    out = np.zeros(n, dtype=np.float32)
    phase = 0.0
    for i, c in enumerate(cents):
        s0 = int(i * hop * sr)
        s1 = int((i + 1) * hop * sr)
        if s1 > n:
            break
        if c <= 0:
            continue
        f = 440.0 * 2 ** ((c / 100 - 69) / 12)
        t = np.arange(s1 - s0) / sr
        out[s0:s1] = 0.30 * np.sin(2 * np.pi * f * t + phase)
        phase = (phase + 2 * np.pi * f * (s1 - s0) / sr) % (2 * np.pi)
    # 轻微淡入淡出，避免咔哒
    k = int(0.01 * sr)
    if n > 2 * k:
        out[:k] *= np.linspace(0, 1, k)
        out[-k:] *= np.linspace(1, 0, k)
    return out


def synth_chords(indices: np.ndarray, hop_s: float, intervals_table, sr: int = SR) -> np.ndarray:
    """按每帧的和弦类别序号合成和弦垫"""
    n = int(len(indices) * hop_s * sr)
    out = np.zeros(n, dtype=np.float32)

    # 先合成类别分段
    start = 0
    for i in range(1, len(indices) + 1):
        if i == len(indices) or indices[i] != indices[start]:
            cls = int(indices[start])
            s0, s1 = int(start * hop_s * sr), min(n, int(i * hop_s * sr))
            if s1 > s0 and cls < 168:
                root = cls // 14
                intervals = intervals_table[cls % 14][1]
                t = np.arange(s1 - s0) / sr
                base = 110.0 * 2 ** (root / 12)  # 根音落在 A2 附近，听感舒服
                seg = np.zeros(s1 - s0, dtype=np.float32)
                for iv in intervals:
                    f = base * 2 ** (iv / 12)
                    seg += 0.22 * np.sin(2 * np.pi * f * t)
                # 每段 15 ms 淡入淡出
                k = min(int(0.015 * sr), (s1 - s0) // 2)
                if k > 0:
                    seg[:k] *= np.linspace(0, 1, k)
                    seg[-k:] *= np.linspace(1, 0, k)
                out[s0:s1] = seg
            start = i
    return out


def clicks_on(music: np.ndarray, times: np.ndarray, sr: int = SR) -> np.ndarray:
    """在给定时间点叠咔哒声（底噪是原曲）"""
    out = music.copy()
    click = (np.sin(2 * np.pi * 1500 * np.arange(int(0.012 * sr)) / sr)
             * np.exp(-np.arange(int(0.012 * sr)) / (0.003 * sr)) * 0.9).astype(np.float32)
    for t in times:
        s = int(t * sr)
        e = min(len(out), s + len(click))
        if s < 0 or s >= len(out):
            continue
        out[s:e] += click[: e - s]
    return out


# ─────────────────────────── 每个模型 ───────────────────────────


def do_demucs(seconds: float = 20.0) -> None:
    print("\n[1/4] 分轨：torch（PC 后端） vs 平板 ONNX")
    a, sr_a = sf.read("_ref/ref60/vocals.wav", always_2d=True, dtype="float32")
    b, sr_b = sf.read("_ref/from_device60/4_vocals.wav", always_2d=True, dtype="float32")
    a = a[: int(sr_a * seconds), 0]
    b = b[: int(sr_b * seconds), 0]
    print(f"    torch  {len(a)/sr_a:.1f} 秒 @ {sr_a} Hz")
    print(f"    ONNX   {len(b)/sr_b:.1f} 秒 @ {sr_b} Hz")
    n = min(len(a), len(b))
    d = np.abs(a[:n] - b[:n])
    print(f"    两者最大差 {d.max():.4f}  平均差 {d.mean():.5f}")
    ab_pair("1_demucs", a[:n], b[:n], sr_a)


def do_pitch(seconds: float = 20.0) -> None:
    print("\n[2/4] 音高：full（原版） vs tiny（只有 CPU 时的行为）")
    from app.pitch import analyze_pitch

    sig, sr = sf.read("_ref/ref60/vocals.wav", always_2d=True, dtype="float32")
    sig = sig.mean(axis=1)[: int(sr * seconds)]
    hop = 0.01
    res = {}
    for m in ("full", "tiny"):
        r = analyze_pitch(sig, sr, m)
        res[m] = np.array(r["cents"])
        print(f"    {m:<5} 有声 {int((res[m]!=0).sum())}/{len(res[m])} 帧")
    full = synth_pitch(res["full"], hop)
    tiny = synth_pitch(res["tiny"], hop)
    ab_pair("2_pitch", full, tiny)
    diff = int(((res["full"] != res["tiny"]) & ((res["full"] > 0) | (res["tiny"] > 0))).sum())
    print(f"    两者结果不同的帧 {diff}/{len(res['full'])}")


def do_beats(seconds: float = 30.0) -> None:
    print("\n[3/4] 拍点：torch vs ONNX")
    import onnxruntime as ort
    import soxr
    import torch
    from beat_this.inference import LogMelSpect, Postprocessor, load_model, split_predict_aggregate

    sig, sr = sf.read("_ref/song/full_song.wav", always_2d=True, dtype="float32")
    sig = sig.mean(axis=1)[: int(sr * seconds)]
    sig22 = soxr.resample(sig, in_rate=sr, out_rate=22050) if sr != 22050 else sig
    spect = LogMelSpect(device=torch.device("cpu"))(torch.tensor(sig22, dtype=torch.float32))

    model = load_model("final0", "cpu")
    sess = ort.InferenceSession("beat_final0.onnx", providers=["CPUExecutionProvider"])

    class OnnxModel:
        def __call__(self, x: torch.Tensor):
            b, d = sess.run(None, {"spect": x.numpy()})
            return {"beat": torch.from_numpy(b), "downbeat": torch.from_numpy(d)}

    def frames(m):
        with torch.no_grad():
            return split_predict_aggregate(
                spect=spect, chunk_size=1500, overlap_mode="keep_first", border_size=6, model=m
            )

    post = Postprocessor(type="minimal")
    ref = frames(model)
    got = frames(OnnxModel())
    rb = np.asarray(post(ref["beat"].unsqueeze(0), ref["downbeat"].unsqueeze(0))[0]).ravel()
    gb = np.asarray(post(got["beat"].unsqueeze(0), got["downbeat"].unsqueeze(0))[0]).ravel()
    print(f"    torch 拍点 {len(rb)} 个，ONNX 拍点 {len(gb)} 个")
    if len(rb) == len(gb) and len(rb):
        print(f"    时间差 最大 {np.abs(rb-gb).max()*1000:.4f} ms")

    music = sig22.astype(np.float32)
    ab_pair("3_beats", clicks_on(music, rb), clicks_on(music, gb))


def do_chords(seconds: float = 30.0) -> None:
    print("\n[4/4] 和弦：2019 原版 BTC vs ChordMini BTC 学生")
    import librosa
    import torch as T

    from app.btc.btc_model import BTC_model
    from app.chords import BTC_QUALITIES, HOP, MODEL_CONFIG, SR as CH_SR, TIMESTEP, _load_checkpoint, _weights_path

    sig, sr = sf.read("_ref/song/full_song.wav", always_2d=True, dtype="float32")
    sig = sig.mean(axis=1)[: int(sr * seconds)]
    if sr != CH_SR:
        sig = librosa.resample(sig, orig_sr=sr, target_sr=CH_SR)
        sr = CH_SR
    cqt = np.abs(librosa.cqt(sig, sr=sr, n_bins=144, bins_per_octave=24, hop_length=HOP))
    frames_n = cqt.shape[1]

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

    def predict(m, norm):
        feat = (np.log(cqt + 1e-6).T - norm[0]) / norm[1]
        feat = np.pad(feat, ((0, (-frames_n) % TIMESTEP), (0, 0)))
        x = T.tensor(feat, dtype=T.float32).unsqueeze(0)
        out = []
        with T.no_grad():
            for i in range(x.shape[1] // TIMESTEP):
                h, _ = m.self_attn_layers(x[:, i * TIMESTEP : (i + 1) * TIMESTEP, :])
                p, _ = m.output_layer(h)
                out.extend(int(v) for v in p.reshape(-1).tolist())
        return np.array(out[:frames_n])

    old = predict(*load("old"))
    new = predict(*load("new"))
    hop_s = HOP / CH_SR
    print(f"    {frames_n} 帧，每帧 {hop_s*1000:.0f} ms")
    print(f"    逐帧一致 {int((old==new).sum())}/{frames_n}")

    ab_pair("4_chords", synth_chords(old, hop_s, BTC_QUALITIES), synth_chords(new, hop_s, BTC_QUALITIES))


if __name__ == "__main__":
    do_demucs()
    do_pitch()
    do_beats()
    do_chords()
    print(f"\n  完成，音频在 {OUT}/")
