#!/usr/bin/env python3
"""把「编号||译文」的纯文本翻译结果，还原成 web/src/i18n/ui/<语言>.ts。

翻译方可能只会吐文字（网页版 AI 不能跑脚本、不能写文件），所以用它给的编号回填：
编号在 docs/i18n/to-translate.txt 里唯一，脚本据此查回中文原文当键，
避免人工抄写中文时出错。

用法：
    # 把 AI 回的文本存成 ja.txt（一行一条：A12||译文）
    python tools/import-i18n.py ja ja.txt

    # 分段多次回的，可以给多个文件，脚本会合并
    python tools/import-i18n.py ru ru-1.txt ru-2.txt ru-3.txt

    # 只看会写出什么，不落盘
    python tools/import-i18n.py ja ja.txt --dry-run

支持的写法（容错）：
    A12||译文            ← 推荐
    A12|译文
    A12<TAB>译文
    A12、译文
    # 开头的注释行、空行、Markdown 代码围栏都会自动忽略
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LIST = ROOT / "docs" / "i18n" / "to-translate.txt"
OUT_DIR = ROOT / "web" / "src" / "i18n" / "ui"

# 一行：编号 + 分隔符 + 译文
LINE = re.compile(r"^\s*([ABCD]\d+)\s*(?:\|\||\||\t|、|:|\s)\s*(.*?)\s*$")


def load_ids() -> dict[str, str]:
    """编号 → 中文原文（A/B 段）或 键（C 段）。"""
    text = LIST.read_text(encoding="utf-8-sig")
    mapping: dict[str, str] = {}
    for line in text.splitlines():
        if not line or line.startswith("#"):
            continue
        parts = line.split("\t")
        if not parts[0] or parts[0].startswith("##"):
            continue
        ident = parts[0].strip()
        if not re.fullmatch(r"[ABCD]\d+", ident):
            continue
        mapping[ident] = parts[1] if len(parts) > 1 else ""
    return mapping


def parse(files: list[Path]) -> dict[str, str]:
    got: dict[str, str] = {}
    for f in files:
        for raw in f.read_text(encoding="utf-8-sig").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or line.startswith("```"):
                continue
            m = LINE.match(line)
            if not m:
                continue
            ident, text = m.group(1), m.group(2)
            if not text:
                continue
            got[ident] = text
    return got


def esc(s: str) -> str:
    return s.replace("\\", "\\\\").replace("'", "\\'")


def read_existing(code: str) -> dict[str, str]:
    """读已有的 ui/<code>.ts，用于增量合并。

    分批翻译时（比如先翻 A/B 段、再补 D 段）只给新一批的文件是很自然的用法，
    这时不能把已有译文覆盖掉，所以默认与磁盘上的表合并。
    """
    path = OUT_DIR / f"{code}.ts"
    if not path.is_file():
        return {}
    text = path.read_text(encoding="utf-8")
    out: dict[str, str] = {}
    for m in re.finditer(r"^\s{2}'((?:[^'\\]|\\.)*)'\s*:\s*'((?:[^'\\]|\\.)*)',\s*$", text, re.M):
        k = m.group(1).replace("\\'", "'").replace("\\\\", "\\")
        v = m.group(2).replace("\\'", "'").replace("\\\\", "\\")
        out[k] = v
    return out


def write_ts(code: str, ui: dict[str, str], dry: bool, merge: bool = True) -> Path | None:
    if not ui:
        return None
    if merge:
        merged = read_existing(code)
        before = len(merged)
        merged.update(ui)
        if not dry and before:
            print(f"    与已有表合并：原有 {before} 条 + 新增 {len(merged) - before} 条")
        ui = merged
    path = OUT_DIR / f"{code}.ts"
    lines = [
        "/** 由 tools/import-i18n.py 生成：中文原文 → 译文。改译文请改来源文本再重跑。 */",
        "const ui: Record<string, string> = {",
    ]
    for k in sorted(ui):
        v = ui[k]
        lines.append(f"  '{esc(k)}': '{esc(v)}',")
    lines.append("}")
    lines.append("")
    lines.append("export default ui")
    body = "\n".join(lines) + "\n"
    if not dry:
        path.write_text(body, encoding="utf-8")
    return path


def write_pack(
    code: str, native: str, english: str, chrome: dict[str, str], dry: bool, direction: str = ""
) -> Path | None:
    """把 C 段（骨架文案）写成语言包，ui 从生成好的 ui/<code>.ts 里引。"""
    path = ROOT / "web" / "src" / "i18n" / "packs" / f"{code}.ts"
    lines = [
        "/** 由 tools/import-i18n.py 生成：language pack。 */",
        "import type { LangPack } from '../index'",
        f"import ui from '../ui/{code}'",
        "",
        "const pack: LangPack = {",
        f"  code: '{code}',",
        f"  nativeName: '{esc(native)}',",
        f"  englishName: '{esc(english)}',",
    ]
    if direction:
        lines.append(f"  dir: '{direction}',")
    lines.append("  messages: {")
    for k in sorted(chrome):
        lines.append(f"    '{esc(k)}': '{esc(chrome[k])}',")
    lines += ["  },", "  ui,", "}", "", "export default pack"]
    body = "\n".join(lines) + "\n"
    if not dry:
        path.write_text(body, encoding="utf-8")
    return path


def main() -> int:
    ap = argparse.ArgumentParser(description="导入纯文本翻译结果")
    ap.add_argument("code", help="语言代码，如 ja / ru")
    ap.add_argument("files", nargs="+", help="翻译结果文本文件")
    ap.add_argument("--dry-run", action="store_true", help="只统计，不写文件")
    ap.add_argument("--write-pack", action="store_true", help="把 C 段写成 packs/<code>.ts")
    ap.add_argument("--native", default="", help="语言自称，如 日本語")
    ap.add_argument("--english", default="", help="英文名，如 Japanese")
    ap.add_argument("--dir", dest="direction", default="", help="书写方向：rtl（阿拉伯语等）")
    args = ap.parse_args()

    ids = load_ids()
    if not ids:
        print(f"读不到 {LIST}，先运行生成清单的那一步")
        return 1

    got = parse([Path(f) for f in args.files])
    print(f"  清单编号 {len(ids)} 个，收到译文 {len(got)} 个")

    ui: dict[str, str] = {}
    chrome: dict[str, str] = {}
    unknown = []
    for ident, text in got.items():
        key = ids.get(ident)
        if key is None:
            unknown.append(ident)
            continue
        if ident.startswith("C"):
            chrome[key] = text
        else:
            ui[key] = text

    if unknown:
        print(f"  ⚠ 不认识的编号 {len(unknown)} 个：{', '.join(sorted(unknown)[:10])}")

    missing = [i for i in ids if i not in got]
    if missing:
        print(f"  未收到 {len(missing)} 个（会回落到中文）：{', '.join(sorted(missing)[:10])}")

    path = write_ts(args.code, ui, args.dry_run)
    if path:
        print(("  将写出: " if args.dry_run else "  已写出: ") + str(path.relative_to(ROOT)) + f"（{len(ui)} 条）")

    if chrome and args.write_pack:
        pack = write_pack(
            args.code, args.native or args.code, args.english or args.code, chrome, args.dry_run, args.direction
        )
        if pack:
            print(
                ("  将写出: " if args.dry_run else "  已写出: ")
                + str(pack.relative_to(ROOT))
                + f"（{len(chrome)} 条骨架文案）"
            )
    elif chrome:
        print(f"  另有 {len(chrome)} 条骨架文案（C 段）—— 加 --write-pack 可一并生成语言包")
        for k, v in list(chrome.items())[:5]:
            print(f"    '{k}': '{v}',")

    print()
    print("  下一步：python tools/check-i18n.py " + args.code)
    return 0


if __name__ == "__main__":
    sys.exit(main())
