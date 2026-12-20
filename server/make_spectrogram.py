"""生成四模型分离结果的频谱对比图（PNG），用来「看」出差异和瑕疵。

没有 matplotlib / PIL，所以手写一个最小 PNG 编码器（zlib + CRC）。
"""

from __future__ import annotations

import os
import struct
import zlib

import numpy as np
import soundfile as sf

BASE = r"F:\kagami-stems\模型对比"
OUT = os.path.join(BASE, "频谱对比.png")

NFFT = 2048
HOP = 512
MAX_FREQ = 22050.0

PANELS = [
    ("A htdemucs_6s", r"A_htdemucs_6s\vocals.wav"),
    ("B Spleeter", r"B_spleeter\vocals.wav"),
    ("C UVR 28MB", r"C_uvr_28mb\vocals.wav"),
    ("C2 UVR 28MB crossfade", r"C2_uvr28_交叉淡化\vocals.wav"),
    ("D UVR Inst_HQ_3", r"D_uvr_hq3\vocals.wav"),
]


def write_png(path: str, rgb: np.ndarray) -> None:
    h, w, _ = rgb.shape
    raw = b"".join(b"\x00" + rgb[y].tobytes() for y in range(h))

    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(raw, 6))
    png += chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)


def spectrogram(rel: str) -> np.ndarray:
    d, sr = sf.read(os.path.join(BASE, rel), always_2d=True, dtype="float32")
    mono = d.mean(axis=1)
    win = np.hanning(NFFT).astype(np.float32)
    n = 1 + (len(mono) - NFFT) // HOP
    S = np.empty((NFFT // 2 + 1, n), dtype=np.float32)
    for i in range(n):
        seg = mono[i * HOP : i * HOP + NFFT] * win
        S[:, i] = np.abs(np.fft.rfft(seg))
    db = 20 * np.log10(S + 1e-6)
    # 只留 0..MAX_FREQ，并做时间降采样以免图太宽
    freqs = np.fft.rfftfreq(NFFT, 1 / sr)
    keep = freqs <= MAX_FREQ
    db = db[keep]
    target_w = 1200
    step = max(1, db.shape[1] // target_w)
    db = db[:, ::step]
    return db


def colorize(db: np.ndarray, height: int = 170) -> np.ndarray:
    # 每面板按自身分布自动定标，否则人声这种能量集中的内容会整片过曝
    lo = float(np.percentile(db, 5))
    hi = float(np.percentile(db, 99.9))
    if hi - lo < 6:
        hi = lo + 6
    x = np.clip((db - lo) / (hi - lo), 0, 1)
    # 简易「热力」映射：黑 → 深红 → 橙 → 黄 → 白
    r = np.clip(x * 2.5, 0, 1)
    g = np.clip(x * 2.5 - 0.9, 0, 1)
    b = np.clip(x * 4.0 - 2.6, 0, 1)
    img = (np.stack([r, g, b], axis=-1) * 255).astype(np.uint8)
    img = img[::-1]     # 高频在上
    if img.shape[0] != height:
        idx = np.linspace(0, img.shape[0] - 1, height).astype(int)
        img = img[idx]
    return img


def main() -> None:
    panels = []
    for label, rel in PANELS:
        db = spectrogram(rel)
        img = colorize(db)
        # 面板之间加一条白线分隔
        sep = np.full((2, img.shape[1], 3), 255, dtype=np.uint8)
        # 11 kHz 处画一条灰线，标出 Spleeter 的截止频率
        h = img.shape[0]
        y11 = int(h * (1 - 11000 / MAX_FREQ))
        if 0 <= y11 < h:
            img[max(0, y11 - 1) : y11 + 1, :, :] = np.array([80, 80, 80], dtype=np.uint8)
        panels.append(img)
        panels.append(sep)
        print(f"  {label:26} 帧数 {db.shape[1]}")

    h = sum(p.shape[0] for p in panels)
    w = max(p.shape[1] for p in panels)
    canvas = np.zeros((h, w, 3), dtype=np.uint8)
    y = 0
    for p in panels:
        canvas[y : y + p.shape[0], : p.shape[1]] = p
        y += p.shape[0]

    write_png(OUT, canvas)
    print(f"\n已写 {OUT}  ({w}x{h})")
    print("从上到下依次是：" + " / ".join(l for l, _ in PANELS))
    print("每条面板里灰色横线是 11 kHz（Spleeter 的截止频率）")


if __name__ == "__main__":
    main()
