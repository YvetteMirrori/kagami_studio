"""用真实歌曲测四个模型，生成「改前 / 改后」的听音对比。

每首歌都走完整管线：
    FLAC 96kHz
      -> 重采样 44.1kHz
      -> demucs htdemucs_6s 分出人声（这一步用 torch，平板上是 ONNX，已有对照）
      -> 音高：full vs tiny             （方向 1）
      -> 拍点：torch vs ONNX            （方向 3）
      -> 和弦：2019 BTC vs ChordMini    （方向 4）

每首歌输出三个 LR 文件（左=改前，右=改后），戴耳机听。

用法：
    .venv\\Scripts\\python.exe test_with_songs.py
    .venv\\Scripts\\python.exe test_with_songs.py --seconds 60     # 每首取多长
    .venv\\Scripts\\python.exe test_with_songs.py --song 0         # 只测第几首
"""

from __future__ import annotations

import argparse
import os
import time

import numpy as np
import soundfile as sf

MP3_DIR = r"F:\MP3"
OUT = "listen_songs"

# 三首风格不同的，覆盖不同的嗓音情况
SONGS = [
    ("kyino_gruppa_krovi", "Группа крови - Кино.flac", "Кино — Группа крови（男声，经典俄摇）"),
    ("melnitsa_doroga_sna", "Дорога сна - Мельница.flac", "Мельница — Дорога сна（女声，民谣摇滚）"),
    ("molchat_sudno", "Судно (Борис Рижий) - Molchat Doma.flac", "Molchat Doma — Судно（低沉男声，后朋克）"),
]

DEMUCS_SR = 44100


def write(path: str, audio: np.ndarray, sr: int) -> None:
    audio = np.asarray(audio, dtype=np.float32)
    peak = float(np.abs(audio).max()) or 1.0
    sf.write(path, audio / peak * 0.85, sr, subtype="PCM_16")


def ab(name: str, before: np.ndarray, after: np.ndarray, outdir: str, sr: int) -> None:
    n = min(len(before), len(after))
    b, a = np.asarray(before[:n], np.float32), np.asarray(after[:n], np.float32)
    # 左右声道分别归一化到同一峰值，避免响度差干扰判断
    pb = float(np.abs(b).max()) or 1.0
    pa = float(np.abs(a).max()) or 1.0
    g = 0.85 / max(pb, pa)
    b, a = b * g, a * g
    sf.write(f"{outdir}/{name}_LR.wav", np.stack([b, a], axis=1), sr, subtype="PCM_16")
    print(f"    {outdir}/{name}_LR.wav  {n/sr:.0f} 秒")


def load_song(fname: str, seconds: float, offset: float = 20.0):
    path = os.path.join(MP3_DIR, fname)
    info = sf.info(path)
    start = min(offset, max(0.0, info.duration - seconds - 1))
    data, sr = sf.read(path, start=int(start * info.samplerate),
                       frames=int(seconds * info.samplerate), dtype="float32")
    mono = data.mean(axis=1)
    print(f"    {fname[:46]}")
    print(f"    取 {start:.0f}s 起 {len(data)/sr:.0f} 秒，原始 {sr} Hz")
    return mono, sr


def resample(x: np.ndarray, sr_in: int, sr_out: int) -> np.ndarray:
    if sr_in == sr_out:
        return x
    import soxr

    return soxr.resample(x, in_rate=sr_in, out_rate=sr_out).astype(np.float32)


# ───────────────────────── 1) 分轨（拿人声给音高用）─────────────────────────


def separate_vocals(mono: np.ndarray, sr: int) -> np.ndarray:
    import torch
    from demucs.apply import apply_model
    from demucs.pretrained import get_model

    # demucs 要立体声；单声道复制成两路
    wav = torch.from_numpy(np.ascontiguousarray(mono)[None].repeat(2, axis=0)[None])
    model = get_model("htdemucs_6s")
    model.eval()
    device = "cuda" if torch.cuda.is_available() else "cpu"
    with torch.no_grad():
        out = apply_model(model, wav, device=device, progress=False)[0]
    names = list(model.sources)
    idx = names.index("vocals")
    return out[idx].mean(dim=0).cpu().numpy()


# ───────────────────────── 2) 音高 ─────────────────────────


def do_pitch(mono16k: np.ndarray, outdir: str) -> None:
    from app.pitch import analyze_pitch

    res = {}
    for m in ("full", "tiny"):
        t0 = time.time()
        r = analyze_pitch(mono16k, 16000, m)
        res[m] = np.array(r["cents"])
        print(f"    {m:<5} {time.time()-t0:5.1f}s  有声 {int((res[m]!=0).sum())}/{len(res[m])} 帧")

    # 合成音：每帧一个正弦（跟 make_listening_comparison 一样）
    def synth(cents, hop=0.01, sr=16000):
        n = int(len(cents) * hop * sr)
        o = np.zeros(n, np.float32)
        for i, c in enumerate(cents):
            s0, s1 = int(i * hop * sr), int((i + 1) * hop * sr)
            if s1 > n or c <= 0:
                continue
            f = 440.0 * 2 ** ((c / 100 - 69) / 12)
            o[s0:s1] = 0.3 * np.sin(2 * np.pi * f * np.arange(s1 - s0) / sr)
        return o

    ab("2_pitch", synth(res["full"]), synth(res["tiny"]), outdir, 16000)

    both = (res["full"] > 0) & (res["tiny"] > 0)
    if both.any():
        d = np.abs(res["full"][both] - res["tiny"][both])
        octave = int((d > 1000).sum())
        print(f"    共同有声帧 {int(both.sum())}，音分差中位 {np.median(d):.0f}，"
              f"差 >1000 音分（八度级错误）的帧 {octave}")


# ───────────────────────── 3) 拍点 ─────────────────────────


def do_beats(mono22k: np.ndarray, outdir: str) -> None:
    import onnxruntime as ort
    import torch
    from beat_this.inference import LogMelSpect, Postprocessor, load_model, split_predict_aggregate

    spect = LogMelSpect(device=torch.device("cpu"))(torch.tensor(mono22k, dtype=torch.float32))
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
    t0 = time.time()
    ref = frames(model)
    t_t = time.time() - t0
    t0 = time.time()
    got = frames(OnnxModel())
    t_o = time.time() - t0
    rb = np.asarray(post(ref["beat"].unsqueeze(0), ref["downbeat"].unsqueeze(0))[0]).ravel()
    gb = np.asarray(post(got["beat"].unsqueeze(0), got["downbeat"].unsqueeze(0))[0]).ravel()
    same = len(rb) == len(gb) and (len(rb) == 0 or np.abs(rb - gb).max() == 0)
    print(f"    torch {len(rb)} 个拍点 / {t_t:.2f}s，ONNX {len(gb)} 个 / {t_o:.2f}s")
    print(f"    完全一致: {same}")

    click = (np.sin(2 * np.pi * 1500 * np.arange(int(0.012 * 22050)) / 22050)
             * np.exp(-np.arange(int(0.012 * 22050)) / (0.003 * 22050)) * 0.9).astype(np.float32)

    def with_clicks(times):
        o = mono22k.astype(np.float32).copy()
        for t in times:
            s = int(t * 22050)
            e = min(len(o), s + len(click))
            if 0 <= s < len(o):
                o[s:e] += click[: e - s]
        return o

    ab("3_beats", with_clicks(rb), with_clicks(gb), outdir, 22050)


# ───────────────────────── 4) 和弦 ─────────────────────────


def do_chords(mono22k: np.ndarray, outdir: str) -> None:
    import librosa

    from app.btc.btc_model import BTC_model
    from app.chords import BTC_QUALITIES, HOP, MODEL_CONFIG, TIMESTEP, _load_checkpoint, _weights_path

    SR = 22050
    cqt = np.abs(librosa.cqt(mono22k, sr=SR, n_bins=144, bins_per_octave=24, hop_length=HOP))
    frames_n = cqt.shape[1]

    def load(which):
        if which == "old":
            ck = _load_checkpoint(_weights_path())
            import torch as T

            m = BTC_model(config=MODEL_CONFIG)
            m.load_state_dict(ck["model"])
            norm = (float(ck["mean"]), float(ck["std"]))
        else:
            import torch as T

            ck = T.load("_chordmini/btc_model_best.pth", map_location="cpu", weights_only=False)
            m = BTC_model(config=MODEL_CONFIG)
            m.load_state_dict(ck["model_state_dict"])
            n2 = ck["normalization"]
            norm = (float(n2["mean"]), float(n2["std"]))
        m.eval()
        return m, norm

    def predict(m, norm):
        import torch as T

        feat = (np.log(cqt + 1e-6).T - norm[0]) / norm[1]
        feat = np.pad(feat, ((0, (-frames_n) % TIMESTEP), (0, 0)))
        x = T.tensor(feat, dtype=T.float32).unsqueeze(0)
        o = []
        with T.no_grad():
            for i in range(x.shape[1] // TIMESTEP):
                h, _ = m.self_attn_layers(x[:, i * TIMESTEP : (i + 1) * TIMESTEP, :])
                p, _ = m.output_layer(h)
                o.extend(int(v) for v in p.reshape(-1).tolist())
        return np.array(o[:frames_n])

    t0 = time.time()
    old = predict(*load("old"))
    t_o = time.time() - t0
    t0 = time.time()
    new = predict(*load("new"))
    t_n = time.time() - t0
    hop_s = HOP / SR
    agree = int((old == new).sum())
    print(f"    {frames_n} 帧，原版 {t_o:.2f}s / 新版 {t_n:.2f}s，逐帧一致 {agree}/{frames_n} ({100*agree/frames_n:.1f}%)")

    def synth(idxs):
        n = int(len(idxs) * hop_s * SR)
        o = np.zeros(n, np.float32)
        start = 0
        for i in range(1, len(idxs) + 1):
            if i == len(idxs) or idxs[i] != idxs[start]:
                cls = int(idxs[start])
                s0, s1 = int(start * hop_s * SR), min(n, int(i * hop_s * SR))
                if s1 > s0 and cls < 168:
                    root = cls // 14
                    ivs = BTC_QUALITIES[cls % 14][1]
                    base = 110.0 * 2 ** (root / 12)
                    t = np.arange(s1 - s0) / SR
                    seg = sum(0.22 * np.sin(2 * np.pi * base * 2 ** (iv / 12) * t) for iv in ivs)
                    k = min(int(0.015 * SR), (s1 - s0) // 2)
                    if k > 0:
                        seg[:k] *= np.linspace(0, 1, k)
                        seg[-k:] *= np.linspace(1, 0, k)
                    o[s0:s1] = seg
                start = i
        return o

    ab("4_chords", synth(old), synth(new), outdir, SR)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seconds", type=float, default=60.0)
    ap.add_argument("--offset", type=float, default=20.0, help="从第几秒开始取（跳过前奏）")
    ap.add_argument("--song", type=int, default=None, help="只测第几首（0 开始）")
    args = ap.parse_args()

    os.makedirs(OUT, exist_ok=True)
    todo = SONGS if args.song is None else [SONGS[args.song]]

    for key, fname, desc in todo:
        outdir = f"{OUT}/{key}"
        os.makedirs(outdir, exist_ok=True)
        print(f"\n{'='*70}\n  {desc}\n{'='*70}")
        mono, sr = load_song(fname, args.seconds, args.offset)

        m44 = resample(mono, sr, DEMUCS_SR)
        m22 = resample(mono, sr, 22050)
        m16 = resample(mono, sr, 16000)

        print("\n  [分轨] 用 demucs htdemucs_6s 分出人声（音高要用）")
        t0 = time.time()
        vocals44 = separate_vocals(m44, DEMUCS_SR)
        vocals16 = resample(vocals44, DEMUCS_SR, 16000)
        print(f"    完成 {time.time()-t0:.1f}s，人声 {len(vocals16)/16000:.0f} 秒")
        sf.write(f"{outdir}/0_vocals.wav", vocals44, DEMUCS_SR, subtype="PCM_16")

        print("\n  [音高] full vs tiny")
        do_pitch(vocals16, outdir)

        print("\n  [拍点] torch vs ONNX")
        do_beats(m22, outdir)

        print("\n  [和弦] 2019 原版 vs ChordMini")
        do_chords(m22, outdir)

    print(f"\n  完成，音频在 {OUT}/")


if __name__ == "__main__":
    main()
