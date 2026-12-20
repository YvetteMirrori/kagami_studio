#!/usr/bin/env python3
"""导出「功能包」插件（type=feature）。

功能包只启用应用内置的可选功能（见 web/src/features/*.ts），不携带可执行代码。
本工具按内置功能 id 生成 manifest（JSON），可选打成一个 zip 插件包。

用法：
    python tools/export-feature-pack.py swing                         # 打到标准输出
    python tools/export-feature-pack.py swing -o swing.json
    python tools/export-feature-pack.py swing -o kagami-feature-swing.zip --zip
    python tools/export-feature-pack.py swing --label "My Swing" --version 1.2.0

导入入口：设置 → 功能包 → 导入功能包…（.zip 或 .json 都可以）。
"""

from __future__ import annotations

import argparse
import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# 当前版本认识的功能（和 web/src/features/registry.ts 注册的 id 对应）
FEATURES = {
    "swing": "Swing",
}


def main() -> int:
    ap = argparse.ArgumentParser(description="导出功能包插件（type=feature）")
    ap.add_argument("feature", help="内置功能 id（目前：swing）")
    ap.add_argument("-o", "--out", help="写到文件（缺省打到标准输出）")
    ap.add_argument("--label", help="换个显示名")
    ap.add_argument("--version", default="1.0.0", help="功能包版本（写入 manifest）")
    ap.add_argument("--zip", action="store_true", help="做成插件包（zip + manifest.json）")
    args = ap.parse_args()

    fid = args.feature
    if fid not in FEATURES:
        print(f"未知的功能：{fid}（已知：{', '.join(FEATURES)}）", file=sys.stderr)
        return 1

    manifest = {
        "format": 1,
        "type": "feature",
        "version": args.version,
        "id": fid,
        "label": args.label or FEATURES[fid],
    }
    data = json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"

    if args.out:
        out = Path(args.out)
        out.parent.mkdir(parents=True, exist_ok=True)
        if args.zip or out.suffix.lower() == ".zip":
            with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
                z.writestr("manifest.json", data.encode("utf-8"))
        else:
            out.write_text(data, encoding="utf-8")
        print(f"已写入 {out}")
    else:
        sys.stdout.write(data)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
