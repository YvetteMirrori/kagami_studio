"""把日文测试行逐行裁出来放大，检查假名/汉字字形。"""

from pathlib import Path

from PIL import Image

TAB = Path(r"D:\Code\DSH\kagami_studio\kagami_studio\tablet")
img = Image.open(TAB / "shot_kana_03.png").convert("RGB")

# 按像素扫描定位每一行输入框（在 x=1700 这一列无文字处找亮色填充带）
COL = 1700
rows, prev, start = [], False, 0
for y in range(800, 1560):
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

print(f"检测到 {len(rows)} 行：")
for i, (a, b) in enumerate(rows, 1):
    print(f"  {i}: y {a}..{b}")

# 屏幕上从下往上第 1..7 行对应歌词第 35..29 句
labels = {
    29: "小字与长音",
    30: "半角片假名",
    31: "促音长音",
    32: "汉字字形",
    33: "叠字记号",
    34: "手动注音",
    35: "混排",
}
# 屏幕行 i (1-based) -> 歌词句号
n = len(rows)
for i, (a, b) in enumerate(rows, 1):
    no = 35 - (n - i)
    if no not in labels:
        continue
    box = (250, a + 4, 1500, b - 4)
    c = img.crop(box)
    c = c.resize((c.width * 3, c.height * 3), Image.LANCZOS)
    p = TAB / f"kana_{no}.png"
    c.save(p)
    print(f"  第 {no} 句（{labels[no]}）-> {p.name} {c.size}")
