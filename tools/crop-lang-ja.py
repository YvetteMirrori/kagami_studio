"""对比同一句里的「骨」：有假名（lang=ja）vs 无假名（无 lang）。"""

from pathlib import Path

from PIL import Image

TAB = Path(r"D:\Code\DSH\kagami_studio\kagami_studio\tablet")
img = Image.open(TAB / "shot_lang_ja.png").convert("RGB")

cases = [
    ("行1 有假名 → lang=ja", (250, 908, 830, 968)),
    ("行2 无假名 → 无 lang", (250, 1008, 830, 1068)),
]

items = []
for label, box in cases:
    c = img.crop(box)
    c = c.resize((c.width * 5, c.height * 5), Image.LANCZOS)
    p = TAB / f"lang_{len(items)}.png"
    c.save(p)
    items.append((label, c))
    print(f"  {label}: {c.size} -> {p.name}")

H = 150
scaled = []
for label, im in items:
    s = H / im.height
    scaled.append((label, im.resize((int(im.width * s), H), Image.LANCZOS)))

W = max(i.width for _, i in scaled) + 40
canvas = Image.new("RGB", (W, H * len(scaled) + 24 * len(scaled) + 16), (245, 245, 245))
y = 8
for label, im in scaled:
    canvas.paste(im, (20, y))
    y += im.height + 24
canvas.save(TAB / "lang_compare.png")
print(f"  对比图: lang_compare.png {canvas.size}")
