"""把「旧固定 0.32 透明度」和「新的自适应对比度」画成色块对照图。

颜色和透明度都用真实算法算出来，不是手调的。
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

OUT = Path(r"D:\Code\DSH\kagami_studio\kagami_studio\tablet\contrast-demo\swatches.png")

LANE = "#202125"
TRACK_COLORS = ["#4fb3a9", "#d9a441", "#c86b8f", "#6c8fd9", "#8bbf5a", "#b07ad9", "#d97757", "#5bb5d9"]
STEM = {"人声": "#e0708a", "鼓": "#d9a441", "贝斯": "#6c8fd9", "吉他": "#8bbf5a", "钢琴": "#b07ad9", "其他": "#5bb5a9"}

MIN_CONTRAST = 2.2
MAX_ALPHA = 0.62


def rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i : i + 2], 16) for i in (0, 2, 4))


def lum(c):
    def f(x):
        s = x / 255
        return s / 12.92 if s <= 0.03928 else ((s + 0.055) / 1.055) ** 2.4

    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2])


def contrast(a, b):
    la, lb = lum(a), lum(b)
    return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)


def blend(c, bg, a):
    return tuple(round(bg[i] + (c[i] - bg[i]) * a) for i in range(3))


def pick_alpha(c, bg, base=0.32):
    a = base
    while a <= MAX_ALPHA + 1e-9:
        if contrast(blend(c, bg, a), bg) >= MIN_CONTRAST:
            return round(a, 2)
        a += 0.02
    return MAX_ALPHA


bg = rgb(LANE)
try:
    font = ImageFont.truetype("C:/Windows/Fonts/msyh.ttc", 15)
    small = ImageFont.truetype("C:/Windows/Fonts/msyh.ttc", 12)
except Exception:
    font = small = ImageFont.load_default()

W, ROW = 900, 46
items = list(STEM.items()) + [(f"轨道 {i + 1}", c) for i, c in enumerate(TRACK_COLORS)]
H = 60 + ROW * len(items) + 30
img = Image.new("RGB", (W, H), (26, 26, 31))
d = ImageDraw.Draw(img)

d.text((20, 16), "深色主题下片段底色：固定 0.32 透明度  vs  自适应对比度", font=font, fill=(230, 232, 238))
d.text((20, 40), f"泳道 {LANE} · 目标对比度 ≥ {MIN_CONTRAST} · 透明度上限 {MAX_ALPHA}", font=small, fill=(150, 155, 168))

y = 66
for name, hexc in items:
    c = rgb(hexc)
    a_old = 0.32
    a_new = pick_alpha(c, bg)
    old_c = blend(c, bg, a_old)
    new_c = blend(c, bg, a_new)

    d.text((20, y + 14), name, font=font, fill=(200, 204, 214))
    d.text((90, y + 15), hexc, font=small, fill=(130, 135, 148))

    # 旧
    d.rectangle((170, y + 6, 470, y + 40), fill=old_c, outline=(70, 74, 84))
    d.text((180, y + 15), f"0.32  →  {contrast(old_c, bg):.2f} : 1", font=small, fill=(240, 240, 245))

    # 新
    d.rectangle((500, y + 6, 800, y + 40), fill=new_c, outline=(70, 74, 84))
    d.text((510, y + 15), f"{a_new:.2f}  →  {contrast(new_c, bg):.2f} : 1", font=small, fill=(240, 240, 245))

    y += ROW

img.save(OUT)
print(f"  {OUT}  {img.size}")
