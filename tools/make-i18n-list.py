#!/usr/bin/env python3
"""维护界面翻译清单 docs/i18n/to-translate.txt。

界面上的中文有三种来源，**三种都要扫**：

  1. 字符串字面量     `say(s, '正在导入…')`、`title="保存"`、`` `分轨（${x}）` ``
  2. JSX 文本节点     `请在下方「歌词」里粘贴` —— 直接写在标签之间的文案
  3. 跨行 / 嵌套模板  `` `${a ? `原调 ${b}` : ''}` `` —— 正则处理不了，要用词法器

第 2、3 类容易漏（本项目最初就漏了 200 多处，导致译文覆盖率虚高，
阿拉伯语界面里还夹着中文）。

**重要：编号是稳定契约。** 翻译方回填的是「编号||译文」，编号一移，
所有已完成的翻译就会错位。所以这个脚本只做增量：

  · 已有的 A/B/C/D 条目原样保留（编号、顺序都不动）
  · 新发现的文案追加到 D 段末尾
  · 源码里删掉的文案保留在清单里，方便人工清理
  · 不做任何重排

用法：
    python tools/make-i18n-list.py            # 增量更新
    python tools/make-i18n-list.py --check    # 只报告差异，不写文件
    python tools/make-i18n-list.py --rebuild-d  # 重建 D 段（D 段还没有译文时才用）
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
#: 逐行扫的普通字符串字面量。反引号不在这里收 —— 模板字符串统一交给
#: template_literals()，否则遇到嵌套模板时逐行正则会在内层反引号处截断，
#: 产出「项目速度已跟随「{0}」{1}」这种残缺键。
LIT = re.compile(r"'([^'\n]*)'|\"([^\"\n]*)\"")
ID = re.compile(r"^([ABCD])(\d+)$")
JUNK_PREFIX = (" : ", "}")
JSX_EXT = {".tsx"}


def _skip_string(text: str, i: int) -> int:
    """i 指向引号（' " `），返回闭合引号之后的下标。"""
    quote = text[i]
    j = i + 1
    while j < len(text):
        c = text[j]
        if c == "\\":
            j += 2
            continue
        if c == quote:
            return j + 1
        j += 1
    return j


def _skip_expression(text: str, i: int) -> int:
    """i 指向 `${`，返回匹配的 `}` 之后的下标。

    表达式里可能有字符串、嵌套模板、嵌套花括号，逐个跳过。
    """
    j = i + 2
    depth = 1
    while j < len(text) and depth > 0:
        c = text[j]
        if c in "\"'`":
            j = _skip_string(text, j)
            continue
        if c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
        j += 1
    return j


def template_literals(text: str) -> list[tuple[int, str]]:
    """扫出文件里所有模板字符串，返回 [(起始下标, 内容)]。

    正则做不到的两件事：
      · 跨行模板（闭合反引号在几行之后）
      · `${...}` 里嵌套模板（`` `${a ? `原调 ${b}` : ''}` ``）
    """
    out: list[tuple[int, str]] = []
    i, n = 0, len(text)
    while i < n:
        if text[i] != "`":
            i += 1
            continue
        start = i
        j = i + 1
        while j < n:
            c = text[j]
            if c == "\\":
                j += 2
                continue
            if c == "`":
                break
            if c == "$" and j + 1 < n and text[j + 1] == "{":
                j = _skip_expression(text, j)
                continue
            j += 1
        if j < n:
            out.append((start, text[start + 1 : j]))
        i = j + 1
    return out


def canonical(s: str) -> str:
    """${...} → {0} {1}……，与清单、译文表保持一致。

    用词法器跳表达式而不是正则：表达式里可能有嵌套花括号或嵌套模板，
    `$\\{[^}]*\\}` 会在第一个 `}` 处截断，把后半截留进键里
    （实测产出过 `发现新版本 {0}{1}{2}` : ''}` 这种垃圾键）。
    """
    out: list[str] = []
    n = 0
    i = 0
    while i < len(s):
        if s[i] == "$" and i + 1 < len(s) and s[i + 1] == "{":
            i = _skip_expression(s, i)
            out.append("{%d}" % n)
            n += 1
            continue
        out.append(s[i])
        i += 1
    return "".join(out)


def strip_comments(text: str) -> str:
    """去掉 JSX 注释 {/* ... */} 与普通块注释 /* ... */，保留原有行数。

    不处理会漏进半截注释被当成界面文案，也会把注释里的示例当成真文案。
    替换成等量换行，行号才不会错位。
    """

    def rep(m: re.Match[str]) -> str:
        return "\n" * m.group(0).count("\n")

    text = re.sub(r"\{/\*.*?\*/\}", rep, text, flags=re.S)
    text = re.sub(r"/\*.*?\*/", rep, text, flags=re.S)
    return text


def jsx_text_key(segment: str) -> str | None:
    """把一段 JSX 文本变成可以查表的键。

    两件事：
      1. 表达式变占位符 —— `{n} 条轨` 渲染成「3 条轨」，键是 `{0} 条轨`；
         直接删表达式会得到「条轨」，永远匹配不上。
      2. 折叠换行与多余空格 —— 多行写的 JSX 文本在运行时是一个文本节点。
    """
    if not HAN.search(segment):
        return None

    text = re.sub(r"\s+", " ", canonical(segment)).strip()
    if not text or not HAN.search(text):
        return None
    # 表达式已换成占位符，剩下这些字符说明是代码而不是界面文案
    probe = re.sub(r"\{\d+\}", "", text)
    if re.search(r"[()=;\[\]!<>`'\"?$&|{}]", probe):
        return None
    if text.startswith(("/*", "*", "//")):
        return None
    return text


def scan_sources() -> dict[str, str]:
    """扫出所有可能是界面文案的中文，返回 {规范化文本: 首次出现位置}。"""
    found: dict[str, str] = {}

    for p in sorted(SRC.rglob("*.ts*")):
        # 测试文件的 it('…') 描述也是中文字符串，但那不是界面文案，别收进翻译清单
        if p.name == "changelog.ts" or ".test." in p.name:
            continue
        # i18n 目录里只有翻译表（packs/ 的骨架键、ui/ 的原文→译文）不是界面文案；
        # 其余文件（customPacks.ts 的校验错误、index.tsx 等）里的中文才是要给用户看的。
        rel = p.relative_to(SRC).parts
        if len(rel) >= 2 and rel[0] == "i18n" and rel[1] in ("packs", "ui"):
            continue
        rel = p.relative_to(SRC).as_posix()
        raw = p.read_text(encoding="utf-8")
        is_jsx = p.suffix in JSX_EXT
        # 注释里的中文是给开发者看的，不是界面文案
        text = strip_comments(raw)

        # 1) 逐行的字符串字面量
        for i, line in enumerate(text.splitlines(), 1):
            s = line.strip()
            if s.startswith("//") or s.startswith("*"):
                continue
            code = re.sub(r"//.*$", "", line)
            for m in LIT.finditer(code):
                lit = m.group(1) or m.group(2) or ""
                if HAN.search(lit) and not lit.startswith(JUNK_PREFIX):
                    found.setdefault(canonical(lit), f"{rel}:{i}")

        # 2) 模板字符串（跨行、可嵌套）—— 逐行扫看不到跨行模板的闭合反引号
        for start, lit in template_literals(text):
            if not HAN.search(lit) or lit.startswith(JUNK_PREFIX):
                continue
            key = canonical(lit)
            if not key:
                continue
            found.setdefault(key, f"{rel}:{text.count(chr(10), 0, start) + 1}")

        # 3) JSX 文本节点：跨行匹配 > ... <，多行写的文案才不会被切成碎片
        if is_jsx:
            for m in re.finditer(r">([^<>]*?)<", text, re.S):
                line_no = text.count(chr(10), 0, m.start()) + 1
                key = jsx_text_key(m.group(1))
                if key:
                    found.setdefault(key, f"{rel}:{line_no}")
                # JSX 里的 {表达式} 在 DOM 里是**独立文本节点**，
                # `<span>{n} 条轨</span>` 会渲染成 "3" 和 " 条轨" 两个节点。
                # 翻译层按文本节点查表，所以每个字面片段也要单独收。
                for run in re.split(r"\{[^{}]*\}", m.group(1), flags=re.S):
                    frag = jsx_text_key(run)
                    if frag:
                        found.setdefault(frag, f"{rel}:{line_no}")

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
    return re.findall(
        r"^\s{4}'([\w.]+)':\s*'((?:[^'\\]|\\.)*)',\s*$", ZH_PACK.read_text(encoding="utf-8"), re.M
    )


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
    rebuild_d = "--rebuild-d" in sys.argv
    scanned = scan_sources()
    old_lines, existing = load_existing()
    en = load_en()
    chrome = load_chrome()

    if rebuild_d:
        # D 段还没有任何译文时才用：整体重建，A/B/C 保持不动
        existing = {k: v for k, v in existing.items() if not k.startswith("D")}
        old_lines = [ln for ln in old_lines if not (ln[:1] == "D" and "\t" in ln)]
        while old_lines and old_lines[-1].strip() == "":
            old_lines.pop()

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

    missing_from_src = [
        ident
        for ident, (key, _) in existing.items()
        if ID.match(ident).group(1) != "C" and key not in scanned
    ]
    new_chrome = [(k, v) for k, v in chrome if k not in known_chrome]

    print(f"  源码里扫到文案 : {len(scanned)}")
    print(f"  清单已有编号   : {len(existing)}")
    print(f"  新增待翻译     : {len(added)}")
    print(f"  已在清单但源码已无 : {len(missing_from_src)}（保留，不重排）")
    print(f"  新增骨架键     : {len(new_chrome)}")

    if check_only:
        for ident, key, where in added[:20]:
            print(f"    + {ident}  {key[:60]}   ({where})")
        return 0

    if not added and not new_chrome:
        print("  清单已是最新，无需改动")
        return 0

    lines = list(old_lines)
    if added:
        lines += ["", f"## D 段追加：新增文案（{added[0][0]} 起）", ""]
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
