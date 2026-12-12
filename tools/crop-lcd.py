"""把 LCD 区的「调」那一格裁出来放大：对比移调前后的字号。"""

from pathlib import Path

from PIL import Image

TAB = Path(r"D:\Code\DSH\kagami_studio\kagami_studio\tablet")

# LCD 区在设备坐标大约 y 165..250，调性那一格 x 约 1130..1290
BOX = (1100, 160, 1330, 255)

for name in ("shot_transpose_0.png", "shot_transpose_2.png"):
    p = TAB / name
    if not p.is_file():
        print(f"  {name} 不存在")
        continue
    im = Image.open(p).convert("RGB")
    c = im.crop(BOX)
    c = c.resize((c.width * 6, c.height * 6), Image.LANCZOS)
    out = TAB / ("lcd_" + ("before" if "_0" in name else "after") + ".png")
    c.save(out)
    print(f"  {name} -> {out.name} {c.size}")
