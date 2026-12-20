"""把「日文参考」「中文参考」「平板实际」三方叠放，比对汉字字形。"""

from pathlib import Path

from PIL import Image

TAB = Path(r"D:\Code\DSH\kagami_studio\kagami_studio\tablet")


def tight(im: Image.Image, dark: bool) -> Image.Image:
    """裁到墨迹外框。dark=True 表示深底浅字。"""
    g = im.convert("L")
    w, h = g.size
    thr = 110
    xs = [x for x in range(w) if any((g.getpixel((x, y)) > thr) if dark else (g.getpixel((x, y)) < thr) for y in range(h))]
    ys = [y for y in range(h) if any((g.getpixel((x, y)) > thr) if dark else (g.getpixel((x, y)) < thr) for x in range(w))]
    if not xs or not ys:
        return im
    return im.crop((min(xs), min(ys), max(xs) + 1, max(ys) + 1))


# 平板：第 32 句的汉字部分
shot = Image.open(TAB / "shot_kana_03.png").convert("RGB")
tab = shot.crop((355, 1170, 1150, 1228))
tab = tab.resize((tab.width * 4, tab.height * 4), Image.LANCZOS)
tab.save(TAB / "tab_kanji.png")
print(f"平板：tab_kanji.png {tab.size}")

# 参考：去掉标题带，只留汉字
def ref(p: Path) -> Image.Image:
    im = Image.open(p).convert("RGB")
    return im.crop((0, 50, im.width, im.height))


panels = [
    ("JP Yu Gothic", ref(TAB / "ref_kanji_jp.png"), False),
    ("CN Noto Sans SC", ref(TAB / "ref_kanji_cn.png"), False),
    ("tablet actual", tab, True),
]

H = 130
items = []
for label, im, dark in panels:
    im = tight(im, dark)
    scale = H / im.height
    items.append((label, im.resize((int(im.width * scale), H), Image.LANCZOS)))

W = max(i.width for _, i in items) + 40
canvas = Image.new("RGB", (W, H * len(items) + 20 * len(items) + 20), (245, 245, 245))
y = 10
for label, im in items:
    canvas.paste(im, (20, y))
    y += im.height + 20
canvas.save(TAB / "kanji_compare.png")
print(f"对比图：kanji_compare.png {canvas.size}")
for label, im in items:
    print(f"  {label}: {im.width}x{im.height}")
