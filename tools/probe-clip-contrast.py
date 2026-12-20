"""量一下深色模式下片段底色和轨道背景的对比度。

输入是应用截图，按轨道行取片段中部的像素，和旁边的空白轨道背景对比。
"""

from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image

img_path = Path(sys.argv[1])
img = Image.open(img_path).convert("RGB")
print(f"  截图 {img.size}")

# 从 04-chords.png（1620x990 的截图缩放过）里定位轨道行：
# 主轨约 y=300..350，人声 y=360..420，鼓 y=430..470，贝斯 y=480..515
rows = {
    "主轨 Пора": (270, 340),
    "人声": (355, 425),
    "鼓": (428, 470),
}


def avg(box):
    x0, y0, x1, y1 = box
    px = [img.getpixel((x, y)) for x in range(x0, x1, 3) for y in range(y0, y1, 3)]
    n = len(px)
    return tuple(sum(c[i] for c in px) // n for i in range(3))


def lum(rgb):
    r, g, b = (c / 255 for c in rgb)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


# 轨道区从 x≈260 到 x≈1600（截图宽度按比例）
W, H = img.size
x0 = int(W * 0.16)
x1 = int(W * 0.95)
lane_bg = avg((int(W * 0.02), int(H * 0.30), int(W * 0.15), int(H * 0.33)))
print(f"\n  轨道头区域参考色: {lane_bg}")

for name, (y0, y1) in rows.items():
    box = (x0, int(y0 * H / 990), x1, int(y1 * H / 990))
    c = avg(box)
    print(f"  {name:<10} 片段平均色 {c}  相对亮度 {lum(c):.3f}")

# 片段外（片段之间的空隙）当背景
print("\n=== 结论需要看图，这里只给数值 ===")
