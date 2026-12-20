"""把「正确参考」和「平板实际」上下叠放，同一右对齐基准，直接比对。"""

from pathlib import Path

from PIL import Image

TAB = Path(r"D:\Code\DSH\kagami_studio\kagami_studio\tablet")


def tight(p: Path, light_on_dark: bool) -> Image.Image:
    im = Image.open(p).convert("RGB")
    g = im.convert("L")
    w, h = g.size
    xs = [x for x in range(w) if any((g.getpixel((x, y)) > 110) if light_on_dark else (g.getpixel((x, y)) < 110) for y in range(h))]
    ys = [y for y in range(h) if any((g.getpixel((x, y)) > 110) if light_on_dark else (g.getpixel((x, y)) < 110) for x in range(w))]
    if not xs or not ys:
        return im
    return im.crop((min(xs), min(ys), max(xs) + 1, max(ys) + 1))


pairs = [
    ("正确 RTL（GDI+ 参考）  ← 右端是 العربية", "ref_ar_rtl.png", False),
    ("平板实际              ← 右端也是 العربية", "row_ar.png", True),
]

items = []
for label, name, light in pairs:
    im = tight(TAB / name, light)
    scale = 140 / im.height
    im = im.resize((int(im.width * scale), 140), Image.LANCZOS)
    items.append((label, im))

W = max(i.width for _, i in items) + 60
H = sum(i.height for _, i in items) + 60
canvas = Image.new("RGB", (W, H), (30, 30, 34))
y = 15
for label, im in items:
    # 右对齐粘贴，方便比对右端
    canvas.paste(im, (W - 30 - im.width, y))
    y += im.height + 30

canvas.save(TAB / "bidi_stack.png")
print(f"bidi_stack.png {canvas.size}")
for label, im in items:
    print(f"  {label}  {im.width}x{im.height}")
