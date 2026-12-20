#!/usr/bin/env python3
"""生成跨语言 × 跨编码的歌词测试文件。

用于验证 Kagami Studio 的「导入歌词」到底能吃哪些语言和编码。

应用端的解码逻辑（web/src/ui/lyricsImport.ts::readTextFile）是：
    先按 UTF-8（fatal 模式，出错就抛）
    失败则按 GB18030

所以：UTF-8 和 GB18030 能覆盖的编码都能读，其它编码会变成乱码（不会报错，
因为 GB18030 几乎不会解码失败 —— 它会把任意字节序列映射成某些汉字）。
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else r"D:\Code\DSH\kagami_studio\kagami_studio\tools\_lyrics_test")

# 每个语言给一段三行的 LRC（带时间），以及期望的「正确解码后应该出现的字」
LANGS = {
    "zh-Hans": ("中文（简体）", ["月亮代表我的心", "你问我爱你有多深", "我爱你有几分"]),
    "zh-Hant": ("中文（繁体）", ["月亮代表我的心", "你問我愛你有多深", "我愛你有幾分"]),
    "ja": ("日本語", ["君の名前を呼ぶよ", "夜の向こうへ", "光が差す"]),
    "ko": ("한국어", ["그대의 이름을 불러", "밤의 저편으로", "빛이 비쳐"]),
    "ru": ("Русский", ["Как тебя зовут", "Я слышу голос твой", "В ночной тиши"]),
    "ar": ("العربية", ["ما اسمك", "أسمع صوتك", "في الليل"]),
    "he": ("עברית", ["מה שמך", "אני שומע את קולך", "בשקט הלילה"]),
    "th": ("ไทย", ["คุณชื่ออะไร", "ฉันได้ยินเสียงของคุณ", "ในยามค่ำคืน"]),
    "hi": ("हिन्दी", ["तुम्हारा नाम क्या है", "मैं तुम्हारी आवाज़ सुनता हूँ", "रात की खामोशी में"]),
    "el": ("Ελληνικά", ["Πώς σε λένε", "Ακούω τη φωνή σου", "Μέσα στη νύχτα"]),
    "vi": ("Tiếng Việt", ["Tên bạn là gì", "Tôi nghe thấy giọng bạn", "Trong đêm vắng"]),
    "tr": ("Türkçe", ["Adın ne", "Sesini duyuyorum", "Gecenin sessizliğinde"]),
    "emoji": ("Emoji", ["🎤 Kagami 🎶", "✨ 練習中 ✨", "🌙 夜 🎧"]),
    "combining": ("组合字符", ["e\u0301a\u0300i\u0302o\u0303u\u0308", "日本語＋English＋123", "① ② ③ ④"]),
}

# (编码名, 说明)。utf-16 在 Python 里会带 BOM。
ENCODINGS = [
    ("utf-8", "UTF-8（无 BOM）"),
    ("utf-8-sig", "UTF-8（带 BOM）"),
    ("gb18030", "GB18030（中文超集，含 GBK/GB2312）"),
    ("big5", "Big5（繁中）"),
    ("shift_jis", "Shift-JIS（日文）"),
    ("euc-kr", "EUC-KR（韩文）"),
    ("cp1251", "Windows-1251（西里尔）"),
    ("cp1256", "Windows-1256（阿拉伯）"),
    ("cp1255", "Windows-1255（希伯来）"),
    ("cp874", "Windows-874（泰文）"),
    ("cp1253", "Windows-1253（希腊）"),
    ("utf-16-le", "UTF-16LE（无 BOM）"),
    ("utf-16", "UTF-16（带 BOM）"),
    ("utf-32", "UTF-32（带 BOM）"),
]

# 哪些编码对哪些语言「本来就是对口的」—— 只有对口的才算公平测试，
# 不口对的必然乱码，那是编码问题不是应用问题。
NATIVE = {
    "utf-8": None,           # 所有语言
    "utf-8-sig": None,
    "gb18030": {"zh-Hans", "zh-Hant"},
    "big5": {"zh-Hant"},
    "shift_jis": {"ja"},
    "euc-kr": {"ko"},
    "cp1251": {"ru"},
    "cp1256": {"ar"},
    "cp1255": {"he"},
    "cp874": {"th"},
    "cp1253": {"el"},
    "utf-16-le": None,
    "utf-16": None,
    "utf-32": None,
}


def lrc(lines: list[str]) -> str:
    stamps = ["00:05.00", "00:10.50", "00:16.00"]
    return "\n".join(f"[{s}]{t}" for s, t in zip(stamps, lines))


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    manifest = []

    for enc, enc_label in ENCODINGS:
        for lang, (lang_label, lines) in LANGS.items():
            native = NATIVE[enc]
            is_native = native is None or lang in native

            text = lrc(lines)
            path = OUT / f"{lang}__{enc}.lrc"
            try:
                # newline="\n" 保证不被转成 CRLF，测的是编码不是换行
                path.write_text(text, encoding=enc, newline="\n")
            except (UnicodeEncodeError, LookupError):
                continue  # 这个编码表示不了这种语言，跳过（正常现象）

            manifest.append({
                "file": path.name,
                "lang": lang,
                "lang_label": lang_label,
                "enc": enc,
                "enc_label": enc_label,
                "native": is_native,
                "expect": lines,          # 正确解码后应该包含这些行
            })

    (OUT / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8"
    )

    print(f"生成 {len(manifest)} 个文件到 {OUT}")
    by_enc: dict[str, int] = {}
    for m in manifest:
        by_enc[m["enc"]] = by_enc.get(m["enc"], 0) + 1
    for enc, n in by_enc.items():
        print(f"  {enc:<12} {n} 个")
    print("\n其中「编码与语言对口」的：", sum(1 for m in manifest if m["native"]), "个")


if __name__ == "__main__":
    main()
