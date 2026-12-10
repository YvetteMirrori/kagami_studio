#!/usr/bin/env python3
"""把 Kagami Studio 打成 .deb。

**拆成两个包**：模型 1.1 GB，塞进主包会让每次代码更新都要重装全部数据。

    kagami-studio          程序 + 自带 Python + 依赖   约 607 MB -> 138 MB
    kagami-studio-models   10 个 .onnx                约 1.1 GB -> 615 MB

主包 Depends 模型包，`apt install kagami-studio` 一次装全。

按 FHS 布局，见 desktop/linux_common.py 的说明。用户数据在
~/.local/share/KagamiStudio（launch_io.data_dir 处理）。

用法：
    python3 desktop/build-deb.py
    python3 desktop/build-deb.py --skip-web --skip-deps
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import shutil
import sys
import time
from pathlib import Path

import linux_common as lc


def deb_version() -> str:
    """Debian 版本号规则：上游版本里不能有连字符（连字符表示 Debian 修订号）。"""
    return lc.UPSTREAM_VERSION.replace("-", "~") + "-1"


def write_control(pkg: str, version: str, arch: str, size_kb: int, *, models: bool) -> str:
    if models:
        desc = "Kagami Studio - AI models (ONNX)"
        long = (
            " 分轨、节拍、人声高音线、和弦识别用到的 10 个 ONNX 模型，约 1.1 GB。\n"
            " .\n"
            " 这是纯数据包，单独装没有意义；它由 kagami-studio 通过 Depends 拉进来。"
        )
        # 纯数据包不依赖主包（反过来才对）。留 libc6 只是避免一个完全无依赖的
        # arch:any 包，符合 dpkg 惯例。
        depends = "libc6 (>= 2.28)"
        recommends = ""
    else:
        desc = "Vocal practice and song analysis workbench"
        long = (
            " 扒歌 / 练唱工作台：一键分轨（人声、鼓、贝斯、吉他、钢琴、其他）、\n"
            " 变速变调、和弦识别、人声音高线、歌词对齐、混音导出。\n"
            " ."
        )
        # 模型是程序正常工作的前提，直接 Depends
        depends = f"kagami-studio-models (= {version}), " + ", ".join(lc.DEPENDS)
        recommends = "libtbb12, " + " | ".join(lc.RECOMMENDS_ALT) + ", zenity | kdialog | xmessage"

    lines = [
        f"Package: {pkg}",
        f"Version: {version}",
        f"Architecture: {arch}",
        f"Maintainer: {lc.MAINTAINER}",
        f"Installed-Size: {size_kb}",
        f"Depends: {depends}",
    ]
    if recommends:
        lines.append(f"Recommends: {recommends}")
    lines += [
        "Section: sound",
        "Priority: optional",
        f"Homepage: {lc.HOMEPAGE}",
        f"Description: {desc}",
        long,
    ]
    return "\n".join(lines) + "\n"


POSTINST = """#!/bin/sh
set -e
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database -q /usr/share/applications || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true
fi
exit 0
"""

POSTRM = """#!/bin/sh
set -e
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database -q /usr/share/applications || true
fi
exit 0
"""


def changelog(version: str) -> str:
    return f"""{lc.APP_ID} ({version}) unstable; urgency=low

  * Kagami Studio {lc.UPSTREAM_VERSION}（{lc.CHANNEL} 通道）
  * 分轨、节拍、和弦、人声音高线全部在本机完成，基于 ONNX Runtime
  * 详见 {lc.HOMEPAGE} 的更新日志

 -- {lc.MAINTAINER}  {time.strftime('%a, %d %b %Y %H:%M:%S %z')}
"""


def write_md5sums(pkg_root: Path) -> None:
    """dpkg-deb --build 不会自动生成 md5sums，自己算。"""
    lines = []
    for f in sorted(pkg_root.rglob("*")):
        if not f.is_file():
            continue
        rel = f.relative_to(pkg_root)
        if str(rel).startswith("DEBIAN/"):
            continue
        h = hashlib.md5(f.read_bytes()).hexdigest()  # noqa: S324
        lines.append(f"{h}  {rel}")
    (pkg_root / "DEBIAN" / "md5sums").write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> None:
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("--skip-web", action="store_true")
    ap.add_argument("--skip-deps", action="store_true")
    ap.add_argument("--arch", default="amd64")
    ap.add_argument("--keep", action="store_true", help="保留暂存目录")
    args = ap.parse_args()

    lc.check_platform()
    if not shutil.which("dpkg-deb"):
        sys.exit("找不到 dpkg-deb")

    version = deb_version()
    work = lc.WORK_BASE / "deb"
    if work.exists():
        shutil.rmtree(work)
    work.mkdir(parents=True)

    print(f"Kagami Studio {lc.UPSTREAM_VERSION}（{lc.CHANNEL}）")
    print(f"Debian 版本号：{version}")

    if not args.skip_web:
        lc.build_web()
    else:
        lc.step(1, "打包网页（跳过）")

    # ── 主包 ──
    main_root = work / lc.APP_ID
    main_root.mkdir()
    lc.prepare_payload(main_root, skip_deps=args.skip_deps, deps_tag="linux-deb")

    lc.step(6, "启动脚本 / 桌面项 / 文档")
    lc.write_wrapper(main_root)
    lc.write_desktop(main_root)
    lc.write_docs(main_root)
    doc = main_root / lc.DOC.lstrip("/")
    (doc / "copyright").write_text(lc.copyright_text(), encoding="utf-8")
    with gzip.open(doc / "changelog.Debian.gz", "wt", encoding="utf-8") as fh:
        fh.write(changelog(version))

    lc.step(7, "主包元数据")
    debian = main_root / "DEBIAN"
    debian.mkdir()
    size_kb = int(sum(f.stat().st_size for f in main_root.rglob("*") if f.is_file()) / 1024)
    (debian / "control").write_text(
        write_control(lc.APP_ID, version, args.arch, size_kb, models=False), encoding="utf-8"
    )
    (debian / "postinst").write_text(POSTINST, encoding="utf-8", newline="\n")
    (debian / "postrm").write_text(POSTRM, encoding="utf-8", newline="\n")
    (debian / "postinst").chmod(0o755)
    (debian / "postrm").chmod(0o755)
    lc.fix_perms(main_root)
    write_md5sums(main_root)
    print(f"  未压缩 {size_kb / 1024:.0f} MB")

    # ── 模型包 ──
    lc.step(8, "模型包")
    models_root = work / f"{lc.APP_ID}-models"
    models_root.mkdir()
    lc.copy_models(models_root)

    mdebian = models_root / "DEBIAN"
    mdebian.mkdir()
    msize_kb = int(sum(f.stat().st_size for f in models_root.rglob("*") if f.is_file()) / 1024)
    (mdebian / "control").write_text(
        write_control(f"{lc.APP_ID}-models", version, args.arch, msize_kb, models=True),
        encoding="utf-8",
    )
    lc.fix_perms(models_root)
    write_md5sums(models_root)

    # ── 输出 ──
    lc.step(9, "构建 .deb")
    outs = []
    for name, root in ((lc.APP_ID, main_root), (f"{lc.APP_ID}-models", models_root)):
        out = work / f"{name}_{version}_{args.arch}.deb"
        # -Zxz --uniform-compression：**必须显式指定 xz，且让 control.tar 也用同一种压缩**。
        # 构建机上的 dpkg-deb 默认拿 zstd 压 control.tar，而 zstd 支持是
        # dpkg 1.21.18（Debian 12）才加的 —— Debian 11、Ubuntu 20.04 直接报
        #   dpkg-deb: error: archive ... uses unknown compression for
        #   member 'control.tar.zst', giving up
        # 实测在 Debian 11（dpkg 1.20.9）上就装不上。
        # xz 从 Debian 6 / Ubuntu 12.04 起就支持，选它比 gzip 省一半体积。
        lc.run([
            "dpkg-deb", "--build", "--root-owner-group",
            "-Zxz", "--uniform-compression",
            str(root), str(out),
        ])
        outs.append(out)
        print(f"  {out.name}  {out.stat().st_size / 1048576:.0f} MB")

    lc.DIST.mkdir(parents=True, exist_ok=True)
    print("\n完成：")
    for out in outs:
        dst = lc.DIST / out.name
        shutil.copy2(out, dst)
        print(f"  {dst}  {dst.stat().st_size / 1048576:.0f} MB")

    if not args.keep:
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    main()
