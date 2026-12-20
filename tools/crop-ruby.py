"""裁出注音的实际渲染，确认读音对位和汉字字形。"""

from pathlib import Path

from PIL import Image

TAB = Path(r"D:\Code\DSH\kagami_studio\kagami_studio\tablet")
img = Image.open(TAB / "shot_ruby_03.png").convert("RGB")

cases = {
    # 编排区歌词轨的第一块（带注音）
    "lane_ruby": (455, 375, 900, 465, 5),
    # 编辑器第 36 行（输入框 + 下方注音预览）
    "editor_ruby": (250, 1350, 1200, 1490, 3),
    # 编辑器第 34 行（手写注音）
    "editor_ruby2": (250, 1195, 1200, 1330, 3),
}

for name, (x0, y0, x1, y1, scale) in cases.items():
    c = img.crop((x0, y0, x1, y1))
    c = c.resize((c.width * scale, c.height * scale), Image.LANCZOS)
    p = TAB / f"{name}.png"
    c.save(p)
    print(f"  {name}: {c.size}")
