"""把两个「骨」和两个「直」单独放大，并排比对日/中字形。"""

from pathlib import Path

from PIL import Image

TAB = Path(r"D:\Code\DSH\kagami_studio\kagami_studio\tablet")
img = Image.open(TAB / "shot_lang_ja.png").convert("RGB")

# 行1 文字起点大约 x=262，每个汉字约 26px
# 行1：骨(ほね)と直(なお)き心 → 骨 是第 1 字，直 在第 6 个字符位左右
# 行2：骨 直 化 … 每个字后面有空格的宽度
CH = 27  # 单字宽约

def cut(y0, y1, idx, pad=2):
    x0 = 258 + idx * CH - pad
    return img.crop((x0, y0, x0 + CH + pad * 2, y1))

pairs = [
    ("行1 lang=ja 骨", cut(908, 968, 0)),
    ("行2 无lang 骨", cut(1008, 1068, 0)),
    ("行1 lang=ja 直", cut(908, 968, 6)),
    ("行2 无lang 直", cut(1008, 1068, 2)),
]

S = 220
scaled = []
for label, im in pairs:
    im = im.resize((S, S), Image.LANCZOS)
    scaled.append((label, im))
    print(f"  {label}")

gap = 40
W = (S + gap) * 2 + 40
H = (S + 30) * 2 + 40
canvas = Image.new("RGB", (W, H), (245, 245, 245))
canvas.paste(scaled[0][1], (20, 20))
canvas.paste(scaled[1][1], (20 + S + gap, 20))
canvas.paste(scaled[2][1], (20, 20 + S + 30))
canvas.paste(scaled[3][1], (20 + S + gap, 20 + S + 30))
canvas.save(TAB / "glyph_compare.png")
print(f"  对比图 glyph_compare.png {canvas.size}")
print("  左列 = lang=ja（行1），右列 = 无 lang（行2）")
print("  上排 = 骨，下排 = 直")
