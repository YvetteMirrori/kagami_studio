#!/usr/bin/env python3
"""维护界面翻译清单 docs/i18n/to-translate.txt。

界面上的中文有两种来源，**两种都要扫**：

  1. 字符串字面量     `say(s, '正在导入…')`、`title="保存"`、`` `分轨（${x}）` ``
  2. JSX 文本节点     `请在下方「歌词」里粘贴` —— 直接写在标签之间的文案

第二类容易漏（本项目最初就漏了 200 多处，译文覆盖率虚高，阿拉伯语界面里还夹着中文）。

**重要：编号是稳定契约。** 翻译方回填的是「编号||译文」，编号一移，
所有已完成的翻译就会错位。所以这个脚本只做增量：

  · 已有的 A/B/C/D 条目原样保留（编号、顺序都不动）
  · 新发现的文案追加到 D 段末尾（D 段专用于 JSX 文本，但也可以接新增字面量）
  · 源码里删掉的文案保留在清单里，标成 `[已从源码移除]`，方便人工清理
  · 不做任何重排

用法：
    python tools/make-i18n-list.py            # 增量更新
    python tools/make-i18n-list.py --check    # 只报告差异，不写文件
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "web" / "src"
OUT = ROOT / "docs" / "i18n" / "to-translate.txt"
ZH_PACK = SRC / "i18n" / "packs" / "zh-CN.ts"
EN_UI = SRC / "i18n" / "ui" / "en.ts"

HAN = re.compile(r"[\u4e00-\u9fff]")
LIT = re.compile(r"'([^'\n]*)'|\"([^\"\n]*)\"|`([^`\n]*)`")
QUOTED = re.compile(r"'[^'\n]*'|\"[^\"\n]*\"|`[^`]*`")
PLACEHOLDER = re.compile(r"\$\{[^}]*\}")
ID = re.compile(r"^([ABCD])(\d+)$")
JUNK_PREFIX = (" : ", "}")
JSX_EXT = {".tsx"}


def canonical(s: str) -> str:
    """${...} → {0} {1}……，与清单、译文表保持一致"""
    n = 0

    def rep(_m: re.Match[str]) -> str:
        nonlocal n
        out = "{%d}" % n
        n += 1
        return out

    return PLACEHOLDER.sub(rep, s)


def scan_sources() -> dict[str, str]:
    """扫出所有可能是界面文案的中文，返回 {规范化文本: 首次出现位置}。"""
    found: dict[str, str] = {}
    for p in sorted(SRC.rglob("*.ts*")):
        if "i18n" in p.parts or p.name == "changelog.ts":
            continue
        rel = p.relative_to(SRC).as_posix()
        for i, line in enumerate(p.read_text(encoding="utf-8").splitlines(), 1):
            s = line.strip()
            if s.startswith("//") or s.startswith("*") or s.startswith("/*"):
                continue
            where = f"{rel}:{i}"
            code = re.sub(r"//.*$", "", line)

            for m in LIT.finditer(code):
                lit = m.group(1) or m.group(2) or m.group(3) or ""
                if HAN.search(lit) and not lit.startswith(JUNK_PREFIX):
                    found.setdefault(canonical(lit), where)

            if p.suffix in JSX_EXT:
                # 去掉 JSX 注释块、字符串字面量、以及 {表达式}
                cleaned = re.sub(r"\{/\*.*?\*/\}", "", code)
                cleaned = QUOTED.sub("", cleaned)
                cleaned = re.sub(r"\{[^{}]*\}", "", cleaned)
                # 按标签切开，剩下的每一段才是标签之间的文本
                for seg in re.split(r"<[^>]*>", cleaned):
                    text = seg.strip()
                    if not text or not HAN.search(text):
                        continue
                    # 混进代码的片段（函数调用、赋值、比较）不要
                    if re.search(r"[()=;?\[\]!>]", text):
                        continue
                    if text.startswith(("/*", "*", "//")):
                        continue
                    if text.startswith(JUNK_PREFIX):
                        continue
                    found.setdefault(canonical(text), where)
    return found


def load_existing() -> tuple[list[str], dict[str, tuple[str, str]]]:
    """返回 (原文件的行, {编号: (文本, 出处)})。"""
    if not OUT.is_file():
        return [], {}
    lines = OUT.read_text(encoding="utf-8").splitlines()
    entries: dict[str, tuple[str, str]] = {}
    for line in lines:
        if not line or line.startswith("#"):
            continue
        parts = line.split("\t")
        if len(parts) < 2 or not ID.match(parts[0].strip()):
            continue
        entries[parts[0].strip()] = (parts[1], parts[2] if len(parts) > 2 else "")
    return lines, entries


def load_chrome() -> list[tuple[str, str]]:
    return re.findall(r"^\s{4}'([\w.]+)':\s*'((?:[^'\\]|\\.)*)',\s*$", ZH_PACK.read_text(encoding="utf-8"), re.M)


def load_en() -> dict[str, str]:
    if not EN_UI.is_file():
        return {}
    text = EN_UI.read_text(encoding="utf-8")
    out: dict[str, str] = {}
    for m in re.finditer(r"'((?:[^'\\]|\\.)*)'\s*:\s*'((?:[^'\\]|\\.)*)'", text, re.S):
        out.setdefault(m.group(1), m.group(2))
    return out


def main() -> int:
    check_only = "--check" in sys.argv
    scanned = scan_sources()
    old_lines, existing = load_existing()
    en = load_en()
    chrome = load_chrome()

    known = {key for key, _ in existing.values()}
    known_chrome = {k for k, _ in chrome}

    # 新发现的文案 → 追加编号（D 段之后统一用 D，保证只增不改）
    next_id = 1
    for ident in existing:
        m = ID.match(ident)
        if m and m.group(1) == "D":
            next_id = max(next_id, int(m.group(2)) + 1)

    added: list[tuple[str, str, str]] = []
    for key, where in scanned.items():
        if key in known:
            continue
        added.append((f"D{next_id}", key, where))
        known.add(key)
        next_id += 1

    missing_from_src = [ident for ident, (key, _) in existing.items() if not ID.match(ident).group(1) == "C" and key not in scanned]
    new_chrome = [(k, v) for k, v in chrome if k not in known_chrome]

    print(f"  源码里扫到文案 : {len(scanned)}")
    print(f"  清单已有编号   : {len(existing)}")
    print(f"  新增待翻译     : {len(added)}")
    print(f"  已在清单但源码已无 : {len(missing_from_src)}（保留，不重排）")
    print(f"  新增骨架键     : {len(new_chrome)}")

    if check_only:
        for ident, key, where in added[:20]:
            print(f"    + {ident}  {key[:50]}   ({where})")
        return 0

    if not added and not new_chrome:
        print("  清单已是最新，无需改动")
        return 0

    lines = list(old_lines)
    if added:
        lines += ["", f"## D 段追加：新增文案（D{added[0][0][1:]} 起）", ""]
        for ident, key, where in added:
            lines.append(f"{ident}\t{key}\t{where}\t{en.get(key, '')}")
    if new_chrome:
        lines += ["", "## C 段追加：新增骨架键", ""]
        n = len(chrome) + 1
        for k, v in new_chrome:
            lines.append(f"C{n}\t{k}\t{v}\t")
            n += 1

    OUT.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"  已更新: {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
