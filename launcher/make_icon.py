"""生成桌面图标 kagami.ico（莫兰迪色：一面小镜子，镜子里是声波）。用法：python launcher/make_icon.py"""

from pathlib import Path

from PIL import Image, ImageDraw

S = 1024  # 先画大图再缩小，边缘更平滑
ROSE = (196, 154, 146)
OAT = (242, 236, 223)
BLUE = (143, 163, 181)
SAGE = (147, 168, 145)
MAUVE = (163, 151, 181)
INK = (90, 78, 72)


def lerp(a, b, t):
    return tuple(round(x + (y - x) * t) for x, y in zip(a, b))


def draw() -> Image.Image:
    # 圆角方块底：豆沙粉 → 燕麦 → 雾霾蓝 斜向渐变
    bg = Image.new("RGB", (S, S))
    px = bg.load()
    for y in range(S):
        for x in range(S):
            t = (x + y) / (2 * S)
            px[x, y] = lerp((236, 214, 209), OAT, t * 2) if t < 0.5 else lerp(OAT, (214, 224, 233), (t - 0.5) * 2)
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, S - 1, S - 1), radius=230, fill=255)
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    img.paste(bg, (0, 0), mask)
    d = ImageDraw.Draw(img)
    # 镜子：外框 + 镜面
    cx, cy, r = S // 2, S // 2 - 30, 330
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=INK)
    r2 = r - 38
    d.ellipse((cx - r2, cy - r2, cx + r2, cy + r2), fill=(250, 247, 243))
    # 镜柄
    d.rounded_rectangle((cx - 46, cy + r - 10, cx + 46, cy + r + 150), radius=40, fill=INK)
    # 镜面里的声波：几根圆头竖条，莫兰迪色
    heights = [120, 230, 330, 230, 150]
    colors = [BLUE, ROSE, MAUVE, SAGE, BLUE]
    w, gap = 58, 34
    x0 = cx - (len(heights) * w + (len(heights) - 1) * gap) // 2
    for i, (h, c) in enumerate(zip(heights, colors)):
        x = x0 + i * (w + gap)
        d.rounded_rectangle((x, cy - h // 2, x + w, cy + h // 2), radius=w // 2, fill=c)
    # 镜面高光
    d.arc((cx - r2 + 40, cy - r2 + 40, cx + r2 - 40, cy + r2 - 40), 200, 245, fill=(255, 255, 255), width=22)
    return img


if __name__ == "__main__":
    out = Path(__file__).with_name("kagami.ico")
    big = draw().resize((256, 256), Image.LANCZOS)
    big.save(out, sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (24, 24), (16, 16)])
    big.save(out.with_suffix(".png"))
    print(out)
