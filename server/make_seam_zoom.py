"""放大看 15 秒分段边界附近（14.5–16.5 秒）的细节，C 和 A 并排对比。"""

import os
import struct
import zlib

import numpy as np
import soundfile as sf

BASE = r"F:\kagami-stems\模型对比"
OUT = os.path.join(BASE, "边界细节_15s.png")
SR = 44100
NFFT = 1024          # 频率分辨率换成时间分辨率，放大看细节
HOP = 128
T0, T1 = 14.0, 16.0

PANELS = [
    ("A htdemucs", r"A_htdemucs_6s\vocals.wav"),
    ("C uvr28", r"C_uvr_28mb\vocals.wav"),
    ("C2 uvr28 crossfade", r"C2_uvr28_交叉淡化\vocals.wav"),
]


def write_png(path, rgb):
    h, w, _ = rgb.shape
    raw = b"".join(b"\x00" + rgb[y].tobytes() for y in range(h))

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(raw, 6))
    png += chunk(b"IEND", b"")
    open(path, "wb").write(png)


def panel(rel, height=260):
    d, _ = sf.read(os.path.join(BASE, rel), always_2d=True, dtype="float32")
    m = d.mean(axis=1)
    a, b = int(T0 * SR), int(T1 * SR)
    seg = m[a:b]
    win = np.hanning(NFFT).astype(np.float32)
    n = 1 + (len(seg) - NFFT) // HOP
    S = np.empty((NFFT // 2 + 1, n), dtype=np.float32)
    for i in range(n):
        S[:, i] = np.abs(np.fft.rfft(seg[i * HOP : i * HOP + NFFT] * win))
    db = 20 * np.log10(S + 1e-6)
    # 只看 0–11 kHz
    freqs = np.fft.rfftfreq(NFFT, 1 / SR)
    db = db[freqs <= 11000]
    lo, hi = np.percentile(db, 5), np.percentile(db, 99.5)
    x = np.clip((db - lo) / (hi - lo + 1e-9), 0, 1)
    r = np.clip(x * 2.5, 0, 1)
    g = np.clip(x * 2.5 - 0.9, 0, 1)
    bl = np.clip(x * 4.0 - 2.6, 0, 1)
    img = (np.stack([r, g, bl], axis=-1) * 255).astype(np.uint8)[::-1]
    idx = np.linspace(0, img.shape[0] - 1, height).astype(int)
    img = img[idx]

    # 把 15.0 秒位置标成白色竖线
    t15 = int((15.0 - T0) / (T1 - T0) * img.shape[1])
    if 0 <= t15 < img.shape[1]:
        img[:, max(0, t15 - 1) : t15 + 1] = 255
    return img


panels = []
for label, rel in PANELS:
    img = panel(rel)
    sep = np.full((3, img.shape[1], 3), 40, dtype=np.uint8)
    panels += [img, sep]
    print(f"  {label}: {img.shape[1]}x{img.shape[0]}")

h = sum(p.shape[0] for p in panels)
w = max(p.shape[1] for p in panels)
canvas = np.zeros((h, w, 3), dtype=np.uint8)
y = 0
for p in panels:
    canvas[y : y + p.shape[0], : p.shape[1]] = p
    y += p.shape[0]
write_png(OUT, canvas)
print(f"\n已写 {OUT} ({w}x{h})")
print(f"时间范围 {T0}–{T1} 秒，白线 = 15.0 秒（sherpa UVR 的分段边界）")
print("从上到下：" + " / ".join(l for l, _ in PANELS))
