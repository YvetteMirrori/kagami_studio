"""用「墨迹列分布」客观判断 bidi 方向，不依赖认阿拉伯字母。

思路：字符串逻辑顺序是  العربية : ما اسمك
  · "العربية" 是一个词
  · "ما اسمك" 是两个词（中间有空格）
所以渲染出来从左往右看，词簇和间隙的排列只有两种：

  正确（RTL 基准）：[اسمك] 小间隙 [ما] 大间隙(:) [العربية]
                    → 左边两个词挨得近，右边单个词
  反向（LTR 逻辑序）：[العربية] 大间隙(:) [ما] 小间隙 [اسمك]
                    → 左边单个词，右边两个词挨得近

只要测出「最宽的两个间隙在左边还是右边」就能判断，不需要认出哪个词是哪个。
"""

from pathlib import Path

from PIL import Image


def ink_profile(path: Path, dark_bg: bool) -> list[int]:
    im = Image.open(path).convert("L")
    w, h = im.size
    thr = 120 if dark_bg else 120
    cols = []
    for x in range(w):
        n = 0
        for y in range(h):
            v = im.getpixel((x, y))
            if (v > thr) if dark_bg else (v < thr):
                n += 1
        cols.append(n)
    return cols


def analyze(name: str, cols: list[int]) -> None:
    ink = [1 if c > 0 else 0 for c in cols]
    # 找到第一/最后一个有墨迹的列
    try:
        first = ink.index(1)
        last = len(ink) - 1 - ink[::-1].index(1)
    except ValueError:
        print(f"  {name}: 没有墨迹")
        return
    seg = ink[first:last + 1]
    # 统计连续的空白段（词与词之间的间隙）
    gaps = []
    run = 0
    for v in seg:
        if v == 0:
            run += 1
        else:
            if run > 0:
                gaps.append(run)
            run = 0
    if run > 0:
        gaps.append(run)

    text_w = last - first + 1
    big = sorted(gaps, reverse=True)[:2]
    print(f"  {name}")
    print(f"    文字宽度 {text_w} px，间隙 {len(gaps)} 段: {gaps}")
    if len(gaps) >= 2:
        left_gap = gaps[0] if gaps[0] in big else (gaps[-1] if gaps[-1] in big else 0)
        # 判断最宽的间隙偏向哪边
        widest_idx = gaps.index(max(gaps))
        pos = "左侧" if widest_idx < len(gaps) / 2 else "右侧"
        print(f"    最宽间隙 {max(gaps)} px，位于 {pos}（第 {widest_idx + 1}/{len(gaps)} 段）")
        if len(gaps) >= 3:
            print(f"    最左间隙 {gaps[0]} px，最右间隙 {gaps[-1]} px")
            verdict = "正确（RTL）" if gaps[0] < gaps[-1] else "反向（LTR 逻辑序）"
            print(f"    → 判定: {verdict}")


TAB = Path(r"D:\Code\DSH\kagami_studio\kagami_studio\tablet")

print("=== 阿拉伯语 ===")
analyze("参考 GDI+ RTL（应正确）", ink_profile(TAB / "ref_ar_rtl.png", dark_bg=False))
analyze("平板实际", ink_profile(TAB / "row_ar.png", dark_bg=True))

print()
print("=== 希伯来语 ===")
analyze("参考 GDI+ RTL（应正确）", ink_profile(TAB / "ref_he_rtl.png", dark_bg=False))
analyze("平板实际", ink_profile(TAB / "row_he.png", dark_bg=True))
