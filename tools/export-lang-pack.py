#!/usr/bin/env python3
"""把内置语言包导出成可导入的 JSON。

内置语言包由两个文件组成：
    web/src/i18n/packs/<code>.ts   → code / nativeName / englishName / dir / messages
    web/src/i18n/ui/<code>.ts      → ui（中文原文 → 译文）

「设置 → 语言 → 导入语言包」要的是两者合起来的 JSON，所以这里做一个转换：
既方便把已有的内置语言改个 code 当自定义包用，也方便拿现有译文当模板起步。

用法：
    python tools/export-lang-pack.py de                 # 打到标准输出（旧版裸 JSON）
    python tools/export-lang-pack.py de -o de.json      # 写文件
    python tools/export-lang-pack.py ja --code de --native Deutsch --english German
    python tools/export-lang-pack.py ja -o kagami-lang-de.zip --zip   # 插件包（zip + manifest.json）

--zip 生成新格式：zip 里是 manifest.json（format: 1 / type: lang / version + 原字段）。
裸 JSON 仍可导入（旧格式兼容）。
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PACKS = ROOT / "web" / "src" / "i18n" / "packs"
UI = ROOT / "web" / "src" / "i18n" / "ui"

PAIR = re.compile(r"'((?:[^'\\]|\\.)*)'\s*:\s*'((?:[^'\\]|\\.)*)'", re.S)


def unescape(s: str) -> str:
    return s.replace("\\'", "'").replace("\\\\", "\\").replace("\\n", "\n")


def read_pairs(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    for m in PAIR.finditer(path.read_text(encoding="utf-8")):
        out[unescape(m.group(1))] = unescape(m.group(2))
    return out


def read_field(text: str, field: str) -> str | None:
    m = re.search(rf"^\s*{field}:\s*'((?:[^'\\]|\\.)*)',\s*$", text, re.M)
    return unescape(m.group(1)) if m else None


def main() -> int:
    ap = argparse.ArgumentParser(description="导出内置语言包为可导入的 JSON")
    ap.add_argument("code", help="源语言代码，如 ja")
    ap.add_argument("-o", "--out", help="输出文件；省略则打到标准输出")
    ap.add_argument("--code", dest="new_code", help="导出后用的 code（默认沿用）")
    ap.add_argument("--native", help="覆盖 nativeName")
    ap.add_argument("--english", help="覆盖 englishName")
    ap.add_argument("--dir", dest="direction", choices=["ltr", "rtl"], help="覆盖书写方向")
    ap.add_argument("--zip", action="store_true", help="导出成插件包（zip + manifest.json）")
    ap.add_argument("--version", default="1.0.0", help="插件包版本（--zip 时写入 manifest）")
    args = ap.parse_args()

    pack_path = PACKS / f"{args.code}.ts"
    if not pack_path.is_file():
        print(f"找不到 {pack_path}", file=sys.stderr)
        return 1
    text = pack_path.read_text(encoding="utf-8")

    pack: dict[str, object] = {
        "code": args.new_code or args.code,
        "nativeName": args.native or read_field(text, "nativeName") or args.code,
        "englishName": args.english or read_field(text, "englishName") or args.code,
    }
    direction = args.direction or read_field(text, "dir")
    if direction:
        pack["dir"] = direction

    pack["messages"] = read_pairs(pack_path)

    ui_path = UI / f"{args.code}.ts"
    if ui_path.is_file():
        pack["ui"] = read_pairs(ui_path)

    if args.zip:
        manifest = {
            "format": 1,
            "type": "lang",
            "version": args.version,
            **pack,
        }
        body = json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
        out = args.out or f"kagami-lang-{pack['code']}.zip"
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr("manifest.json", body)
        print(
            f"  {out}：{len(pack['messages'])} 条 messages、"
            f"{len(pack.get('ui', {}))} 条 ui（插件包）",
            file=sys.stderr,
        )
        return 0

    body = json.dumps(pack, ensure_ascii=False, indent=2) + "\n"
    if args.out:
        Path(args.out).write_text(body, encoding="utf-8")
        print(
            f"  {args.out}：{len(pack['messages'])} 条 messages、"
            f"{len(pack.get('ui', {}))} 条 ui，{len(body.encode()) / 1024:.1f} KB",
            file=sys.stderr,
        )
    else:
        sys.stdout.write(body)
    return 0


if __name__ == "__main__":
    sys.exit(main())
