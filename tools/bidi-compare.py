"""把「正确参考」和平板实际渲染拼成一张对比图。

正确参考用 Windows GDI+（走 Uniscribe 的 bidi）画，逻辑字符串和平板上的完全一样。
"""

from pathlib import Path

from PIL import Image

TAB = Path(r"D:\Code\DSH\kagami_studio\kagami_studio\tablet")

panels = [
    ("正确（GDI+ bidi，基准 RTL）", TAB / "ref_ar_rtl.png", "light"),
    ("平板实际", TAB / "row_ar.png", "dark"),
    ("正确（GDI+ bidi，基准 RTL）", TAB / "ref_he_rtl.png", "light"),
    ("平板实际", TAB / "row_he.png", "dark"),
]

H = 110  # 每条统一高度
LABEL_W = 380

imgs = []
for label, p, bg in panels:
    if not p.is_file():
        print(f"跳过 {p.name}")
        continue
    im = Image.open(p).convert("RGB")
    # 裁掉上下空白，只留文字
    gray = im.convert("L")
    w, h = im.size
    ys = [y for y in range(h) if any(gray.getpixel((x, y)) > (60 if bg == "light" else 150) for x in range(0, w, 4))]
    if not ys:
        print(f"{p.name} 没有内容")
        continue
    top, bot = max(0, min(ys) - 6), min(h, max(ys) + 7)
    im = im.crop((0, top, w, bot))
    scale = H / im.height
    im = im.resize((int(im.width * scale), H), Image.LANCZOS)
    imgs.append((label, im))

total_w = LABEL_W + max(i.width for _, i in imgs) + 40
total_h = sum(i.height for _, i in imgs) + 20 * len(imgs) + 20
canvas = Image.new("RGB", (total_w, total_h), (245, 245, 245))

y = 10
for label, im in imgs:
    canvas.paste(im, (LABEL_W, y))
    y += im.height + 20

canvas.save(TAB / "bidi_compare.png")
print(f"对比图: bidi_compare.png  {canvas.size}")
for i, (label, im) in enumerate(imgs):
    print(f"  {i + 1}. {label}  ({im.width}x{im.height})")
