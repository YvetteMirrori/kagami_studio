"""从最新截图里把 RTL 行裁出来，确认「右对齐 + 阅读顺序正确」。"""

from pathlib import Path

from PIL import Image

TAB = Path(r"D:\Code\DSH\kagami_studio\kagami_studio\tablet")
img = Image.open(TAB / "shot_bidi_fixed.png").convert("RGB")

COL = 1700  # 输入框内、无文字处
rows, prev, start = [], False, 0
for y in range(700, 1560):
    r, g, b = img.getpixel((COL, y))
    lum = (r * 299 + g * 587 + b * 114) // 1000
    inside = lum > 40
    if inside and not prev:
        start = y
    if not inside and prev and y - 1 - start > 20:
        rows.append((start, y - 1))
    prev = inside
if prev and 1559 - start > 20:
    rows.append((start, 1559))

print(f"找到 {len(rows)} 行")
for i, (a, b) in enumerate(rows, 1):
    print(f"  {i}: y {a}..{b}")

# 第 6 行阿拉伯语、第 7 行希伯来语
for name, idx in (("ar_fixed", 6), ("he_fixed", 7)):
    a, b = rows[idx - 1]
    # 整行都裁（要看出贴左还是贴右），只去掉边框
    box = (250, a + 6, 2145, b - 6)
    c = img.crop(box)
    c = c.resize((c.width * 2, c.height * 2), Image.LANCZOS)
    p = TAB / f"{name}.png"
    c.save(p)
    print(f"  → {name}: {p.name} {c.size}")

# 一并裁一行 LTR（中文）做对照
a, b = rows[0]
c = img.crop((250, a + 6, 2145, b - 6))
c = c.resize((c.width * 2, c.height * 2), Image.LANCZOS)
c.save(TAB / "zh_fixed.png")
print("  → zh_fixed.png")
