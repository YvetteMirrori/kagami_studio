"""用模板匹配判断平板上的阿拉伯语/希伯来语行是不是镜像了。

做法：
  1. 把「参考（GDI+ 正确 RTL）」和平板实际都二值化成墨迹图，裁到文字外框，
     统一缩放到同一尺寸
  2. 参考分别取「原样」和「水平镜像」两份
  3. 算平板与两份的重合度（IoU），谁高就是哪种方向

不依赖认字，只看墨迹形状分布。
"""

from pathlib import Path

from PIL import Image

TAB = Path(r"D:\Code\DSH\kagami_studio\kagami_studio\tablet")
SIZE = (1000, 120)


def ink_mask(path: Path, light_on_dark: bool, inset: int = 0) -> Image.Image:
    im = Image.open(path).convert("L")
    w, h = im.size
    if inset:
        im = im.crop((inset, inset, w - inset, h - inset))
    w, h = im.size
    px = im.load()
    # 二值化
    mask = Image.new("L", (w, h), 0)
    mp = mask.load()
    thr = 110
    for y in range(h):
        for x in range(w):
            v = px[x, y]
            on = (v > thr) if light_on_dark else (v < thr)
            if on:
                mp[x, y] = 255
    # 裁到外框
    bbox = mask.getbbox()
    if not bbox:
        return mask.resize(SIZE)
    mask = mask.crop(bbox)
    return mask.resize(SIZE, Image.LANCZOS)


def iou(a: Image.Image, b: Image.Image) -> float:
    pa, pb = a.load(), b.load()
    w, h = a.size
    inter = union = 0
    for y in range(h):
        for x in range(w):
            va = pa[x, y] > 128
            vb = pb[x, y] > 128
            if va or vb:
                union += 1
                if va and vb:
                    inter += 1
    return inter / union if union else 0.0


def check(lang: str, ref: str, tablet: str, inset: int) -> None:
    r = ink_mask(TAB / ref, light_on_dark=False)
    t = ink_mask(TAB / tablet, light_on_dark=True, inset=inset)
    r_mirror = r.transpose(Image.FLIP_LEFT_RIGHT)

    s_same = iou(t, r)
    s_mirror = iou(t, r_mirror)

    print(f"  {lang}")
    print(f"    与「正确 RTL」重合度 : {s_same:.3f}")
    print(f"    与「镜像」重合度     : {s_mirror:.3f}")
    if s_same > s_mirror:
        print(f"    → 平板渲染 正确（与 RTL 参考一致）")
    else:
        print(f"    → 平板渲染 镜像了（和正确 RTL 相反）")


print("=== 阿拉伯语 ===")
check("ar", "ref_ar_rtl.png", "row_ar.png", inset=8)

print()
print("=== 希伯来语 ===")
check("he", "ref_he_rtl.png", "row_he.png", inset=8)
