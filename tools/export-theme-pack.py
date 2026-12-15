#!/usr/bin/env python3
"""把内置主题包导出成可导入的 JSON。

「设置 → 外观 → 导入主题包…」要的是 `web/src/ui/themes/packs/<id>.ts` 里的那个对象：
id / label / hint / dark / tokens。这个工具把它转换成 JSON —— 方便把现有主题改个名字
当自己的主题起步，也顺便当作格式样例。

用法：
    python tools/export-theme-pack.py sakura                # 打到标准输出（旧版裸 JSON）
    python tools/export-theme-pack.py sakura -o sakura.json
    python tools/export-theme-pack.py sakura --id ocean --label 海洋 --hint "深海蓝绿"
    python tools/export-theme-pack.py sakura -o kagami-theme-ocean.zip --id ocean --label 海洋 --zip

--zip 生成新格式：zip 里是 manifest.json（format: 1 / type: theme / version + 原字段）。
裸 JSON 仍可导入（旧格式兼容）；zip 可以带别的资源文件（目前本工具只写清单）。
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PACKS = ROOT / "web" / "src" / "ui" / "themes" / "packs"

PAIR = re.compile(r"'((?:[^'\\]|\\.)*)'\s*:\s*'((?:[^'\\]|\\.)*)'")


def unescape(s: str) -> str:
    return s.replace("\\'", "'").replace("\\\\", "\\")


def read_string(text: str, key: str) -> str | None:
    m = re.search(rf"^\s*{key}:\s*'((?:[^'\\]|\\.)*)'", text, re.M)
    return unescape(m.group(1)) if m else None


def read_bool(text: str, key: str) -> bool | None:
    m = re.search(rf"^\s*{key}:\s*(true|false)", text, re.M)
    return (m.group(1) == "true") if m else None


def read_tokens(text: str) -> dict[str, str]:
    """只抽 tokens: { ... } 里那一块，不受文件里其它字符串字面量影响。"""
    m = re.search(r"tokens:\s*\{(.*?)\}", text, re.S)
    if not m:
        return {}
    return {unescape(k): unescape(v) for k, v in PAIR.findall(m.group(1))}


def main() -> int:
    ap = argparse.ArgumentParser(description="把内置主题包导出成可导入的 JSON")
    ap.add_argument("code", help="内置主题的 id（themes/packs/<id>.ts）")
    ap.add_argument("-o", "--out", help="写到文件（缺省打到标准输出）")
    ap.add_argument("--id", dest="new_id", help="换个 id（默认沿用文件名）")
    ap.add_argument("--label", help="换个显示名")
    ap.add_argument("--hint", help="换个说明")
    ap.add_argument("--zip", action="store_true", help="导出成插件包（zip + manifest.json）")
    ap.add_argument("--version", default="1.0.0", help="插件包版本（--zip 时写入 manifest）")
    args = ap.parse_args()

    path = PACKS / f"{args.code}.ts"
    if not path.is_file():
        print(f"找不到 {path}", file=sys.stderr)
        return 1

    text = path.read_text(encoding="utf-8")
    pack: dict[str, object] = {
        "id": args.new_id or read_string(text, "id") or args.code,
        "label": args.label or read_string(text, "label") or args.code,
        "hint": args.hint if args.hint is not None else (read_string(text, "hint") or ""),
        "dark": read_bool(text, "dark") if read_bool(text, "dark") is not None else False,
    }
    tokens = read_tokens(text)
    if tokens:
        pack["tokens"] = tokens

    if args.zip:
        manifest = {
            "format": 1,
            "type": "theme",
            "version": args.version,
            **pack,
        }
        body = json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
        out = args.out or f"kagami-theme-{pack['id']}.zip"
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr("manifest.json", body)
        print(f"  {out}：{len(tokens)} 个颜色变量（插件包）", file=sys.stderr)
        return 0

    body = json.dumps(pack, ensure_ascii=False, indent=2) + "\n"
    if args.out:
        Path(args.out).write_text(body, encoding="utf-8")
        print(
            f"  {args.out}：{len(tokens)} 个颜色变量，{len(body.encode()) / 1024:.1f} KB",
            file=sys.stderr,
        )
    else:
        sys.stdout.write(body)
    return 0


if __name__ == "__main__":
    sys.exit(main())
