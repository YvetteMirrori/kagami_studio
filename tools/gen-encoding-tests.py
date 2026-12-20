#!/usr/bin/env python3
"""生成不同编码的歌词文件，用于测平板上的编码兼容性。

应用端逻辑（web/src/ui/lyricsImport.ts::readTextFile）：
    先按 UTF-8（fatal）解，失败则按 GB18030 解。
所以 GBK/GB18030 应该能读，UTF-16 / Shift-JIS / Big5 应该乱码。
"""

from __future__ import annotations

from pathlib import Path

OUT = Path(r"D:\Code\DSH\kagami_studio\kagami_studio\tablet")

LINES = [
    "简体中文：月亮代表我的心",
    "繁體中文：月亮代表我的心",
    "日本語：君の名前を呼ぶよ",
    "한국어：그대의 이름을 불러",
    "Русский: Как тебя зовут",
]
stamps = ["00:01.00", "00:05.00", "00:09.00", "00:13.00", "00:17.00"]
TEXT = "\n".join(f"[{s}]{t}" for s, t in zip(stamps, LINES))

CASES = [
    ("emb_gbk.lrc", "gb18030", "GBK / GB18030（中文常见）"),
    ("emb_utf16.lrc", "utf-16", "UTF-16 带 BOM（Windows 记事本另存）"),
    ("emb_sjis.lrc", "shift_jis", "Shift-JIS（日文常见）"),
    ("emb_big5.lrc", "big5", "Big5（繁中常见）"),
    ("emb_utf8.lrc", "utf-8", "UTF-8（对照组，应该正常）"),
]


def main() -> None:
    for name, enc, label in CASES:
        p = OUT / name
        try:
            p.write_text(TEXT, encoding=enc, newline="\n")
            head = p.read_bytes()[:4]
            print(f"  {name:<16} {enc:<10} {label}")
            print(f"       {p.stat().st_size} 字节，首 4 字节 {' '.join(f'{b:02X}' for b in head)}")
        except (UnicodeEncodeError, LookupError) as e:
            print(f"  {name:<16} {enc:<10} 跳过：{e}")


if __name__ == "__main__":
    main()
