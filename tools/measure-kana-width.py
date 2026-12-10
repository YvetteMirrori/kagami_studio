"""用真正的全角字符做基准，判断半角片假名是不是半宽。"""

from pathlib import Path

from PIL import Image

TAB = Path(r"D:\Code\DSH\kagami_studio\kagami_studio\tablet")


def groups(p: Path) -> list[tuple[int, int]]:
    g = Image.open(p).convert("L")
    w, h = g.size
    xs = [x for x in range(w) if any(g.getpixel((x, y)) > 110 for y in range(h))]
    if not xs:
        return []
    out, s, prev = [], xs[0], xs[0]
    for x in xs[1:]:
        if x - prev > 3:
            out.append((s, prev))
            s = x
        prev = x
    out.append((s, prev))
    return out


def avg(gs, a, b, label):
    sel = gs[a:b]
    total = sel[-1][1] - sel[0][0] + 1
    per = total / len(sel)
    print(f"  {label}: {len(sel)} 段，总宽 {total}px，平均 {per:.1f}px")
    return per


print("第 30 句：半角片假名：ﾊﾝｶｸｶﾀｶﾅ ﾃｽﾄ")
gs30 = groups(TAB / "kana_30.png")
print(f"  共 {len(gs30)} 个墨迹段")
for i, (a, b) in enumerate(gs30[:16]):
    print(f"    {i}: x {a}..{b}  宽 {b - a + 1}")

# 「半角片假名」这 5 个是标准全角汉字 → 基准
full = avg(gs30, 0, 5, "全角汉字（半角片假名 5 字）")
# 后面 6 段是 ﾊﾝｶｸｶﾀｶﾅ
half = avg(gs30, 6, 12, "半角片假名（ﾊﾝｶｸｶﾀｶﾅ 6 字）")
print()
print(f"  比值 {half / full:.2f}   （半宽 ≈ 0.50，全角 ≈ 1.00）")
