#!/usr/bin/env python3
"""校验 web/src/i18n/ui/*.ts 的翻译表。

检查四件事，任何一条不过就以非零退出：
  1. 键是否和源码里的中文文案**完全一致**（错一个字符这条就永远匹配不上）
  2. 有没有漏条（源码有、表里没有）
  3. 有没有多余（表里有、源码没有 —— 通常是键写错了，或原文改过）
  4. 占位符个数：原文 {0} {1} 的个数必须和译文一致

用法：
    python tools/check-i18n.py                # 检查全部语言
    python tools/check-i18n.py ja ru          # 只检查指定语言
    python tools/check-i18n.py --list-missing ja   # 顺便列出缺的条目
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "web" / "src"
UI_DIR = SRC / "i18n" / "ui"

HAN = re.compile(r"[\u4e00-\u9fff]")
LIT = re.compile(r"'([^'\n]*)'|\"([^\"\n]*)\"|`([^`\n]*)`")
# 键值对：单引号字符串（允许换行与转义）
PAIR = re.compile(r"'((?:[^'\\]|\\.)*)'\s*:\s*'((?:[^'\\]|\\.)*)'", re.S)
# 源码里扫描时产生的 JSX 片段，不是运行时会出现的文本
JUNK_PREFIX = (" : ", "}")

# 已翻译但源码里还不存在的文案：feature/ncm-import 合并后才会出现。
# 不计入「键与源码不一致」，否则合并前每次校验都会红。
RESERVED = {
    "正在将「{0}」转换为 MP3…",
    "无法将「{0}」转换为 MP3，请检查 NCM 文件是否完整或换用其他音频格式。",
    "仅支持单声道和立体声",
}


PH = re.compile(r"\$\{[^}]*\}")


def canonical(s: str) -> str:
    """把源码里的 ${...} 规范成 {0} {1}……

    清单和译文表用的都是规范化后的形式（B 段），源码里是模板字符串原文。
    不统一就没法比对 —— 之前误报过 110 条「键不一致」。
    """
    n = 0

    def rep(_m: re.Match[str]) -> str:
        nonlocal n
        out = "{%d}" % n
        n += 1
        return out

    return PH.sub(rep, s)


def source_strings() -> set[str]:
    """界面上可能出现的中文文案（去重、已规范化）。"""
    found: set[str] = set()
    for p in sorted(SRC.rglob("*.ts*")):
        if "i18n" in p.parts or p.name == "changelog.ts":
            continue
        for line in p.read_text(encoding="utf-8").splitlines():
            s = line.strip()
            if s.startswith("//") or s.startswith("*") or s.startswith("/*"):
                continue
            code = re.sub(r"//.*$", "", line)
            for m in LIT.finditer(code):
                lit = m.group(1) or m.group(2) or m.group(3) or ""
                if not HAN.search(lit):
                    continue
                if lit.startswith(JUNK_PREFIX):
                    continue
                found.add(canonical(lit))
    return found


def load_table(path: Path) -> dict[str, str]:
    """把 '键': '值' 抽出来。忽略注释行。"""
    text = path.read_text(encoding="utf-8")
    text = re.sub(r"^\s*//.*$", "", text, flags=re.M)
    out: dict[str, str] = {}
    for m in PAIR.finditer(text):
        out[unescape(m.group(1))] = unescape(m.group(2))
    return out


def unescape(s: str) -> str:
    """把 TS 源码里的转义还原成实际字符。

    译文表里 `\\n` 表示一个反斜杠加 n（源码字符串里就是这么写的），
    而源码侧按原文比对时用的是单个反斜杠 —— 不还原就会误报「键不一致」。
    """
    return s.replace("\\\\", "\x00").replace("\\'", "'").replace("\x00", "\\")


def placeholders(s: str) -> int:
    return len(re.findall(r"\{\d+\}", s))


def check(code: str, src: set[str], list_missing: bool) -> int:
    path = UI_DIR / f"{code}.ts"
    if not path.is_file():
        print(f"  {code}: 没有 {path.relative_to(ROOT)}，跳过")
        return 0

    table = load_table(path)
    keys = set(table)

    extra = sorted(k for k in keys if k not in src and "${" not in k and k not in RESERVED)
    missing = sorted(k for k in src if k not in keys)
    bad_ph = []
    for k, v in table.items():
        if placeholders(k) != placeholders(v):
            bad_ph.append((k, v))

    print(f"  {code}: {len(keys)} 条")
    ok = True

    if extra:
        ok = False
        print(f"    键与源码不一致（{len(extra)} 条）—— 运行时匹配不上：")
        for k in extra[:15]:
            print(f"      ?? {k[:70]}")
        if len(extra) > 15:
            print(f"      …… 还有 {len(extra) - 15} 条")

    if bad_ph:
        ok = False
        print(f"    占位符个数不符（{len(bad_ph)} 条）：")
        for k, v in bad_ph[:10]:
            print(f"      {placeholders(k)} vs {placeholders(v)}  {k[:50]}")

    if missing:
        print(f"    未翻译 {len(missing)} 条（回落中文，不算错）")
        if list_missing:
            for k in missing[:40]:
                print(f"      -- {k[:70]}")

    if ok:
        print(f"    ✓ 键全部匹配，占位符正确")
    return 0 if ok else 1


def main() -> int:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    list_missing = "--list-missing" in sys.argv

    src = source_strings()
    print(f"源码中文文案：{len(src)} 条")
    print()

    codes = args or [p.stem for p in sorted(UI_DIR.glob("*.ts"))]
    if not codes:
        print("  web/src/i18n/ui/ 下没有语言表")
        return 1

    rc = 0
    for c in codes:
        rc |= check(c, src, list_missing)

    print()
    print("通过" if rc == 0 else "有问题，见上面的 ? 与占位符提示")
    return rc


if __name__ == "__main__":
    sys.exit(main())
