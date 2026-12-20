#!/usr/bin/env python3
"""生成 docs/readme/*.svg —— README 各章节的横幅。

横幅是纯字母数字 + 中文的文字排版，手改容易漏掉编号、配色或字号。这里用一张数据表
描述全部横幅，SVG 由脚本渲染。改文案或配色只改下面的表，然后重新生成：

    python tools/make-readme-banners.py           # 写入文件
    python tools/make-readme-banners.py --check   # 只校验，不写（提交前 / CI 用）

三种规格：

    Section   1000×112  章节横幅（编号 + 标题 + 副题 + 右侧英文标签）
    Sub       1000×56   章节内的小标题条
    Hero      1000×220  顶部横幅（渐变 + 标题 + 副题 + 六个色点）

配色约定：一节一个低饱和色相，背景是同色相的高明度版本。
`main` 已有的横幅必须能逐字节复现 —— 改这里的排版参数会改动全部文件。
"""

from __future__ import annotations

import argparse
import sys
from dataclasses import dataclass
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "docs" / "readme"

#: 全仓库统一的中文字体栈（各平台依次回退）
FONT = (
    "'PingFang SC','Microsoft YaHei','Noto Sans SC',"
    "'Noto Sans CJK SC','Source Han Sans SC',sans-serif"
)


@dataclass(frozen=True)
class Palette:
    """一个章节的四个颜色。"""

    bg: str  # 背景
    accent: str  # 左侧竖条 / 编号 / 装饰圆 / 右侧标签
    title: str  # 标题文字
    sub: str  # 副题文字


BLUE = Palette("#E6ECF1", "#8FA3B5", "#3E5062", "#6F8293")
ROSE = Palette("#F3E6E3", "#C49A92", "#6B453F", "#9A7069")
GREEN = Palette("#E5ECE3", "#93A891", "#42563E", "#6E8269")
GOLD = Palette("#F2ECDF", "#C2AD86", "#625438", "#8F7D5B")
PURPLE = Palette("#EAE6EF", "#A397B5", "#4E4567", "#776D8F")
TEAL = Palette("#E3EDEC", "#7EA5A3", "#354B4A", "#6A8583")
OLIVE = Palette("#EAEDE4", "#9AA87F", "#3F4A31", "#6F7D57")
WARM = Palette("#EEE8E3", "#ADA096", "#574B42", "#857669")
COBALT = Palette("#E6EAF6", "#7F92C8", "#37426B", "#6B77A0")


@dataclass(frozen=True)
class Section:
    """1000×112 章节横幅。"""

    file: str
    num: str
    title: str
    subtitle: str
    tag: str
    palette: Palette


@dataclass(frozen=True)
class Sub:
    """1000×56 章节内小标题条。"""

    file: str
    title: str
    note: str
    palette: Palette


@dataclass(frozen=True)
class Hero:
    """1000×220 顶部横幅。"""

    file: str
    title: str
    subtitle: str
    gradient: tuple[str, str, str]
    blobs: tuple[tuple[int, int, int, str], ...]
    dots: tuple[str, ...]
    title_color: str
    sub_color: str


# ───────────────────────────── 数据表 ─────────────────────────────
# 改横幅文案 / 配色改这里，然后运行脚本。

SECTIONS = [
    Section("01-ui.svg", "01", "界面", "按 DAW 的布局，一屏放下所有东西", "INTERFACE", BLUE),
    Section("02-singer.svg", "02", "面向主唱 / 唱见", "不懂编曲、不会 DAW 也能扒歌、练歌", "FOR SINGERS", ROSE),
    Section("03-features.svg", "03", "功能", "分析 · 变速移调 · 跟唱歌词 · 编辑导出", "FEATURES", GREEN),
    Section("04-shortcuts.svg", "04", "快捷键", "尽量和 Logic Pro 一样", "SHORTCUTS", GOLD),
    Section("05-run.svg", "05", "本地运行/构建", "Node.js LTS + Python 3.12，按步骤构建各平台安装包", "BUILD", PURPLE),
    Section("06-models.svg", "06", "模型格式调整", "ONNX 的导出、替换与重训", "MODELS", TEAL),
    Section("07-toc.svg", "07", "目录", "仓库结构与各目录职责", "STRUCTURE", OLIVE),
    Section("08-credits.svg", "08", "开源致谢", "用到的开源项目都在这里", "CREDITS", WARM),
    Section("09-release.svg", "09", "本版本功能更新", "本分支相对 main 的新增与改进", "WHAT'S NEW", COBALT),
]

SUBS = [
    Sub("03a-analyze.svg", "分析", "速度 · 分轨 · 人声音高线 · 和弦", GREEN),
    Sub("03b-stretch.svg", "变速 · 移调", "Flex · 升降调", GREEN),
    Sub("03c-sing.svg", "跟唱 · 歌词", "跟唱录音 · 歌词打点", GREEN),
    Sub("03d-edit.svg", "编辑 · 混音 · 导出", "剪辑 · 调音台 · 节拍器 · 工程文件", GREEN),
]

HERO = Hero(
    file="hero.svg",
    title="kagami_studio",
    subtitle="给主唱 / 唱见的扒歌工作台",
    gradient=("#F3E6E3", "#F2ECDF", "#E6ECF1"),
    blobs=((90, 40, 90, "#C49A92"), (920, 200, 110, "#8FA3B5"), (770, 30, 40, "#93A891")),
    dots=("#8FA3B5", "#C49A92", "#93A891", "#C2AD86", "#A397B5", "#ADA096"),
    title_color="#4A4340",
    sub_color="#7A6D66",
)


# ───────────────────────────── 渲染 ─────────────────────────────


def _svg_open(height: int) -> str:
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="{height}" viewBox="0 0 1000 {height}">'


def render_section(s: Section) -> str:
    p = s.palette
    return "\n".join(
        [
            _svg_open(112),
            f'  <rect x="0" y="0" width="1000" height="112" rx="16" fill="{p.bg}"/>',
            f'  <rect x="0" y="0" width="10" height="112" rx="5" fill="{p.accent}"/>',
            f'  <circle cx="930" cy="56" r="64" fill="{p.accent}" opacity="0.13"/>',
            f'  <circle cx="850" cy="104" r="34" fill="{p.accent}" opacity="0.10"/>',
            f'  <text x="40" y="70" font-family="{FONT}" font-size="44" font-weight="700" fill="{p.accent}">{s.num}</text>',
            f'  <text x="112" y="52" font-family="{FONT}" font-size="30" font-weight="700" fill="{p.title}">{s.title}</text>',
            f'  <text x="114" y="82" font-family="{FONT}" font-size="15" fill="{p.sub}">{s.subtitle}</text>',
            f'  <text x="964" y="61" text-anchor="end" font-family="{FONT}" font-size="14" font-weight="600" letter-spacing="3" fill="{p.accent}">{s.tag}</text>',
            "</svg>",
        ]
    )


def render_sub(s: Sub) -> str:
    p = s.palette
    return "\n".join(
        [
            _svg_open(56),
            f'  <rect x="0" y="0" width="1000" height="56" rx="12" fill="{p.bg}"/>',
            f'  <circle cx="30" cy="28" r="7" fill="{p.accent}"/>',
            f'  <text x="50" y="36" font-family="{FONT}" font-size="21" font-weight="700" fill="{p.title}">{s.title}</text>',
            f'  <text x="972" y="35" text-anchor="end" font-family="{FONT}" font-size="14" fill="{p.sub}">{s.note}</text>',
            "</svg>",
        ]
    )


def render_hero(h: Hero) -> str:
    a, b, c = h.gradient
    lines = [
        _svg_open(220),
        "  <defs>",
        '    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">',
        f'      <stop offset="0" stop-color="{a}"/>',
        f'      <stop offset="0.5" stop-color="{b}"/>',
        f'      <stop offset="1" stop-color="{c}"/>',
        "    </linearGradient>",
        "  </defs>",
        '  <rect x="0" y="0" width="1000" height="220" rx="20" fill="url(#g)"/>',
    ]
    for cx, cy, r, fill in h.blobs:
        lines.append(f'  <circle cx="{cx}" cy="{cy}" r="{r}" fill="{fill}" opacity="0.14"/>')
    lines += [
        f'  <text x="500" y="96" text-anchor="middle" font-family="{FONT}" font-size="58" font-weight="800" letter-spacing="2" fill="{h.title_color}">{h.title}</text>',
        f'  <text x="500" y="140" text-anchor="middle" font-family="{FONT}" font-size="22" letter-spacing="4" fill="{h.sub_color}">{h.subtitle}</text>',
    ]
    for i, fill in enumerate(h.dots):
        # 六个色点等距排开（间距 30、半径 8），整体左右对称于中线
        lines.append(f'  <circle cx="{425 + i * 30}" cy="182" r="8" fill="{fill}"/>')
    lines.append("</svg>")
    return "\n".join(lines)


def all_banners() -> list[tuple[str, str]]:
    out = [(HERO.file, render_hero(HERO))]
    out += [(s.file, render_section(s)) for s in SECTIONS]
    out += [(s.file, render_sub(s)) for s in SUBS]
    return out


# ───────────────────────────── 入口 ─────────────────────────────


def main() -> int:
    ap = argparse.ArgumentParser(description="生成 docs/readme/*.svg")
    ap.add_argument("--check", action="store_true", help="只校验，不写文件")
    args = ap.parse_args()

    banners = all_banners()
    # 工作区是 CRLF（core.autocrlf=true，git 里存 LF），保持一致
    newline = "\r\n"
    bad: list[str] = []
    written = 0
    for name, text in banners:
        path = OUT / name
        body = text.replace("\n", newline) + newline
        data = body.encode("utf-8")
        if args.check:
            current = path.read_bytes() if path.is_file() else b""
            if current != data:
                bad.append(name)
        else:
            path.write_bytes(data)
            written += 1

    if args.check:
        if bad:
            print(f"{len(bad)} 个横幅与数据表不一致：")
            for name in bad:
                print(f"  {name}")
            print("\n运行 python tools/make-readme-banners.py 重新生成。")
            return 1
        print(f"{len(banners)} 个横幅与数据表一致。")
        return 0

    print(f"已生成 {written} 个横幅到 {OUT}")
    for name, _ in banners:
        print(f"  {name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
