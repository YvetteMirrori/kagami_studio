"""把演示截图里的注音部分放大，方便看清。"""

from pathlib import Path

from PIL import Image

TAB = Path(r"D:\Code\DSH\kagami_studio\kagami_studio\tablet")
src = TAB / "demo_ruby.png"
img = Image.open(src).convert("RGB")
print(f"  原图 {img.size}")

# 1) 编排区歌词轨（那一横条）
lane = img.crop((250, 165, 1250, 200))
lane = lane.resize((lane.width * 3, lane.height * 3), Image.LANCZOS)
lane.save(TAB / "demo_lane.png")
print(f"  歌词轨 {lane.size}")

# 2) 编辑器的前 5 行（含注音预览和不该变注音的两行）
rows = img.crop((10, 540, 1380, 800))
rows = rows.resize((int(rows.width * 1.6), int(rows.height * 1.6)), Image.LANCZOS)
rows.save(TAB / "demo_rows.png")
print(f"  编辑器行 {rows.size}")
