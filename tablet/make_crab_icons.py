"""生成小螃蟹版的 Android 启动图标资源。

两套前景：
  · 日间（mipmap-*/）：紫色螃蟹，配白色背景
  · 夜间（mipmap-night-*/）：灰色螃蟹，配黑色背景

和 App 内的逻辑一致——浅色主题用紫螃蟹、深色主题用灰螃蟹。
"""

import os

from PIL import Image, ImageDraw

RES = "D:/Code/DSH/kagami_studio/kagami_studio/tablet/android/app/src/main/res/"
WEB = "D:/Code/DSH/kagami_studio/kagami_studio/web/public/"

crab_day = Image.open(WEB + "logo-crab-light.png").convert("RGBA")  # 紫色
crab_night = Image.open(WEB + "logo.png").convert("RGBA")  # 灰色

# 传统图标尺寸 / 自适应前景画布尺寸
DENS = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
FG = {"mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}


def fit(src, box):
    """等比缩放到 box 见方以内"""
    c = src.crop(src.getbbox())
    r = min(box / c.width, box / c.height)
    return c.resize((max(1, round(c.width * r)), max(1, round(c.height * r))), Image.LANCZOS)


def rounded_square(size, radius_ratio=0.22, bg=(255, 255, 255, 255)):
    im = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 0, size - 1, size - 1], radius=int(size * radius_ratio), fill=bg)
    return im


def circle(size, bg=(255, 255, 255, 255)):
    im = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.ellipse([0, 0, size - 1, size - 1], fill=bg)
    return im


def paste_center(canvas, art, ratio):
    box = int(canvas.width * ratio)
    a = fit(art, box)
    canvas.alpha_composite(a, ((canvas.width - a.width) // 2, (canvas.height - a.height) // 2))
    return canvas


made = []
for dens, px in DENS.items():
    d = RES + f"mipmap-{dens}/"

    # 1) 传统方形图标（Android 8 以下，或启动器不支持自适应图标）
    sq = rounded_square(px)
    paste_center(sq, crab_day, 0.62)
    sq.save(d + "ic_launcher_crab.png")
    made.append(f"mipmap-{dens}/ic_launcher_crab.png")

    # 2) 圆形图标
    rd = circle(px)
    paste_center(rd, crab_day, 0.58)
    rd.save(d + "ic_launcher_crab_round.png")
    made.append(f"mipmap-{dens}/ic_launcher_crab_round.png")

    # 3) 自适应前景 · 日间
    fg = Image.new("RGBA", (FG[dens], FG[dens]), (0, 0, 0, 0))
    paste_center(fg, crab_day, 0.52)  # 安全区 66%，留余量避免圆形遮罩切到
    fg.save(d + "ic_launcher_crab_foreground.png")
    made.append(f"mipmap-{dens}/ic_launcher_crab_foreground.png")

    # 4) 自适应前景 · 夜间
    nd = RES + f"mipmap-night-{dens}/"
    os.makedirs(nd, exist_ok=True)
    fg2 = Image.new("RGBA", (FG[dens], FG[dens]), (0, 0, 0, 0))
    paste_center(fg2, crab_night, 0.52)
    fg2.save(nd + "ic_launcher_crab_foreground.png")
    made.append(f"mipmap-night-{dens}/ic_launcher_crab_foreground.png")

print(f"生成 {len(made)} 个文件")
for m in made:
    print("  " + m)
