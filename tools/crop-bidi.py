"""重新裁平板上的阿拉伯语/希伯来语行：严格裁到输入框边框内部，去掉边框。"""

from pathlib import Path

from PIL import Image

TAB = Path(r"D:\Code\DSH\kagami_studio\kagami_studio\tablet")
img = Image.open(TAB / "shot_bidi.png").convert("RGB")

COL = 1700
rows = []
prev_in = False
start = 0
for y in range(700, 1560):
    r, g, b = img.getpixel((COL, y))
    lum = (r * 299 + g * 587 + b * 114) // 1000
    inside = lum > 40
    if inside and not prev_in:
        start = y
    if not inside and prev_in:
        if y - 1 - start > 20:
            rows.append((start, y - 1))
    prev_in = inside
if prev_in and 1559 - start > 20:
    rows.append((start, 1559))

# 输入框边框在 y=a-2 / y=b+2；左右边框在 x≈250 和 x≈2145
for name, idx in (("ar", 6), ("he", 7)):
    a, b = rows[idx - 1]
    box = (270, a + 8, 2100, b - 8)   # 严格裁到框内
    c = img.crop(box)
    # 再裁掉多余空白（按墨迹找外框）
    g = c.convert("L")
    w, h = g.size
    xs = [x for x in range(w) if any(g.getpixel((x, y)) > 110 for y in range(h))]
    if xs:
        c = c.crop((max(0, min(xs) - 6), 0, min(w, max(xs) + 7), h))
    c = c.resize((c.width * 5, c.height * 5), Image.LANCZOS)
    p = TAB / f"row_{name}.png"
    c.save(p)
    print(f"  {name}: y {a}..{b} -> {p.name} {c.size}")
