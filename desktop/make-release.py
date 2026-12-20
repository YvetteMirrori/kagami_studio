#!/usr/bin/env python3
"""把 dist-linux 里的产物整理成一个可发布的目录。

    desktop/dist-linux/release-0.2.3/
        kagami-studio_0.2.3-1_amd64.deb
        kagami-studio-models_0.2.3-1_amd64.deb
        kagami-studio-0.2.3-1.x86_64.rpm
        kagami-studio-models-0.2.3-1.x86_64.rpm
        KagamiStudio-0.2.3-x86_64.AppImage
        INSTALL.md            安装说明
        verify-install.sh     装完自检
        SHA256SUMS

用法：
    python3 desktop/make-release.py
    python3 desktop/make-release.py --out /tmp/rel
"""

from __future__ import annotations

import argparse
import hashlib
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DESKTOP = ROOT / "desktop"
DIST = DESKTOP / "dist-linux"
VERSION = (DESKTOP / "VERSION").read_text(encoding="utf-8").strip().lstrip("\ufeff")

# 文件名里带版本号，改版本时这里自动跟着走
ARTIFACTS = [
    f"kagami-studio_{VERSION}-1_amd64.deb",
    f"kagami-studio-models_{VERSION}-1_amd64.deb",
    f"kagami-studio-{VERSION}-1.x86_64.rpm",
    f"kagami-studio-models-{VERSION}-1.x86_64.rpm",
    f"KagamiStudio-{VERSION}-x86_64.AppImage",
]

EXTRA = [
    (ROOT / "docs" / "LINUX-INSTALL.md", "INSTALL.md"),
    (ROOT / "tools" / "verify-install.sh", "verify-install.sh"),
]


def sha256(p: Path) -> str:
    h = hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> None:
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("--out", type=Path, help="输出目录（默认 dist-linux/release-<版本>）")
    ap.add_argument("--no-verify-docs", action="store_true", help="缺文档时不算失败")
    args = ap.parse_args()

    out = args.out or (DIST / f"release-{VERSION}")
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)

    missing = []
    total = 0
    print(f"Kagami Studio {VERSION} 发布目录：{out}\n")

    for name in ARTIFACTS:
        src = DIST / name
        if not src.is_file():
            missing.append(name)
            print(f"  ✗ 缺 {name}")
            continue
        shutil.copy2(src, out / name)
        size = src.stat().st_size
        total += size
        print(f"  ✓ {name:<46} {size / 1048576:6.0f} MB")

    for src, name in EXTRA:
        if not src.is_file():
            if args.no_verify_docs:
                print(f"  · 跳过 {name}（源文件不存在：{src}）")
                continue
            missing.append(str(src))
            print(f"  ✗ 缺源文件 {src}")
            continue
        shutil.copy2(src, out / name)
        if name.endswith(".sh"):
            (out / name).chmod(0o755)
        print(f"  ✓ {name}")

    if missing:
        print(f"\n缺 {len(missing)} 个文件，先构建再打包：")
        for m in missing:
            print(f"  {m}")
        sys.exit(1)

    # 校验和：用户下载后可以先验完整性
    print("\n生成 SHA256SUMS …")
    lines = []
    for f in sorted(out.iterdir()):
        if f.name in ("SHA256SUMS",):
            continue
        lines.append(f"{sha256(f)}  {f.name}")
        print(f"  {f.name}")
    (out / "SHA256SUMS").write_text("\n".join(lines) + "\n", encoding="utf-8")

    print(f"\n完成：{out}")
    print(f"  产物合计 {total / 1048576:.0f} MB（不含文档）")
    print("\n用户拿到后先跑：")
    print("  sha256sum -c SHA256SUMS")
    print("  装完之后：bash verify-install.sh")


if __name__ == "__main__":
    main()
