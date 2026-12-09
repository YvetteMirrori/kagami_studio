#!/usr/bin/env python3
"""把 Kagami Studio 打成 .deb。

**拆成两个包**：模型 1.1 GB，塞进主包会让每次代码更新都要重装一遍全部数据，
而且 dpkg 处理单包体积过大会很慢。

    kagami-studio          程序 + 自带 Python + 依赖   约 590 MB
    kagami-studio-models   10 个 .onnx                约 1.1 GB

主包 Depends 模型包，所以 `apt install kagami-studio` 会一次装全。

按 FHS 布局（和 AppImage 的便携布局不同）：

    /usr/lib/kagami-studio/app/                程序
    /usr/lib/kagami-studio/runtime/python/     自带解释器
    /usr/lib/kagami-studio/runtime/site-packages/
    /usr/share/kagami-studio/models/           ONNX（数据）
    /usr/share/kagami-studio/third-party-licenses/
    /usr/bin/kagami-studio                     启动脚本
    /usr/share/applications/kagami-studio.desktop
    /usr/share/icons/hicolor/512x512/apps/kagami-studio.png
    /usr/share/doc/kagami-studio/{copyright,changelog.Debian.gz}

用户数据仍然在 ~/.local/share/KagamiStudio（launch_io.data_dir 处理）。

依赖依据 tools/analyze-needed-libs.sh 的实测结果写，不是猜的：
    libc6 >= 2.28  ← 实测最高需要 GLIBC_2.28（onnxruntime）
    libgcc-s1 / libstdc++6 / zlib1g / libgomp1  ← 有 ELF 直接 NEEDED
    libtbb12 放 Recommends：只被 numba 的 TBB 线程层需要，workqueue 可替代

用法：
    python3 desktop/build-deb.py
    python3 desktop/build-deb.py --skip-deps
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DESKTOP = ROOT / "desktop"

# 构建必须在 Linux 原生文件系统上（/mnt/d 大小写不敏感，会撞文件名）
WORK = Path(os.environ.get("KAGAMI_WORK", "/opt/kagami-build/deb"))
DIST = DESKTOP / "dist-linux"

PY_SRC = Path(os.environ.get("KAGAMI_PY", "/opt/python312"))

APP_ID = "kagami-studio"
APP_NAME = "Kagami Studio"
MAINTAINER = "YvetteMirrori <190832611+YvetteMirrori@users.noreply.github.com>"
HOMEPAGE = "https://github.com/YvetteMirrori/kagami_studio"

VERSION = (DESKTOP / "VERSION").read_text(encoding="utf-8").strip().lstrip("\ufeff")
# Debian 版本号规则：上游版本里不能有连字符（连字符表示 Debian 修订号）
DEB_VERSION = VERSION.replace("-", "~") + "-1"
CHANNEL = "alpha" if int(VERSION.split(".")[0]) < 1 else "stable"

MAIN_DIR = "/usr/lib/kagami-studio"
DATA_DIR = "/usr/share/kagami-studio"
DOC_DIR = "/usr/share/doc/kagami-studio"

DEPENDS = "libc6 (>= 2.28), libgcc-s1, libstdc++6, zlib1g, libgomp1"
RECOMMENDS = (
    "libtbb12, "
    "chromium | chromium-browser | google-chrome-stable | microsoft-edge-stable, "
    "zenity | kdialog | xmessage"
)


def run(cmd: list[str] | str, **kw) -> None:
    printable = cmd if isinstance(cmd, str) else " ".join(str(c) for c in cmd)
    print(f"  > {printable}", flush=True)
    subprocess.run(cmd, check=True, **kw)


def step(n: int, title: str) -> None:
    print(f"\n== {n}. {title} ==")


def du(p: Path) -> float:
    return sum(f.stat().st_size for f in p.rglob("*") if f.is_file()) / 1048576


# ───────────────────────── 内容准备 ─────────────────────────

def copy_python(dst_root: Path) -> Path:
    if not (PY_SRC / "bin" / "python3").is_file():
        sys.exit(f"找不到 {PY_SRC}/bin/python3 —— 先跑 tools/wsl-fetch-python.sh")
    dst = dst_root / MAIN_DIR.lstrip("/") / "runtime" / "python"
    dst.parent.mkdir(parents=True, exist_ok=True)
    skip = {"terminfo", "man", "doc", "locale", "idlelib", "tkinter", "turtledemo"}

    def _ignore(dirpath: str, names: list[str]) -> set[str]:
        base = Path(dirpath)
        if base.name == "share":
            return {n for n in names if n in skip}
        if base.name == "lib" and base.parent.name == "python":
            return {n for n in names if n in skip}
        return set()

    shutil.copytree(PY_SRC, dst, symlinks=True, ignore=_ignore)
    for p in dst.rglob("__pycache__"):
        shutil.rmtree(p, ignore_errors=True)
    return dst


def install_deps(dst_root: Path, python: Path) -> Path:
    site = dst_root / MAIN_DIR.lstrip("/") / "runtime" / "site-packages"
    site.mkdir(parents=True, exist_ok=True)
    start = time.time()
    run([
        str(python / "bin" / "python3"), "-m", "pip", "install",
        "--target", str(site),
        "--no-warn-script-location",
        "--no-compile",
        "-r", str(ROOT / "server" / "requirements.txt"),
    ])
    print(f"  用时 {time.time() - start:.0f}s，{du(site):.0f} MB")
    return site


def trim_deps(site: Path) -> None:
    """删测试和字节缓存。

    不要 strip .so —— 实测 strip 会让 OpenBLAS 报
    「ELF load command address/offset not page-aligned」，librosa 导入失败。
    """
    before = du(site)
    for d in list(site.rglob("tests")):
        if d.is_dir() and d.parent != site:
            shutil.rmtree(d, ignore_errors=True)
    for d in list(site.rglob("__pycache__")):
        shutil.rmtree(d, ignore_errors=True)
    for f in list(site.rglob("*.pyc")):
        f.unlink(missing_ok=True)
    print(f"  {before:.0f} MB -> {du(site):.0f} MB")


def copy_app(dst_root: Path) -> None:
    base = dst_root / MAIN_DIR.lstrip("/")
    app = base / "app"
    (app / "server").mkdir(parents=True, exist_ok=True)

    for name in ("launcher.py", "launch_io.py", "updater.py"):
        shutil.copy2(DESKTOP / name, app / name)

    shutil.copytree(
        ROOT / "server" / "app", app / "server" / "app",
        ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
    )
    shutil.copytree(ROOT / "web" / "dist", app / "web")

    (app / "version.json").write_text(
        f'{{"version": "{VERSION}", "channel": "{CHANNEL}", "deps": "linux-deb"}}',
        encoding="utf-8",
    )


def model_files() -> list[Path]:
    keep = ("trunk", "beat_final0", "crepe_", "btc_chords")
    files = [
        p for p in sorted((ROOT / "server").glob("*.onnx"))
        if any(k in p.name for k in keep) and "int8" not in p.name
    ]
    if not files:
        sys.exit("server/ 下没有 .onnx")
    return files


# ───────────────────────── 打包元数据 ─────────────────────────

WRAPPER = """#!/bin/sh
# Kagami Studio 的启动入口（由 .deb 安装到 /usr/bin）。
#
# Python 和依赖都是自带的，不碰系统 Python；模型是数据，按 FHS 放在
# /usr/share 下，通过 KAGAMI_MODELS 告诉后端去哪找。
KAGAMI_ROOT=/usr/lib/kagami-studio
KAGAMI_MODELS_DIR=/usr/share/kagami-studio/models

export PYTHONPATH="$KAGAMI_ROOT/runtime/site-packages${PYTHONPATH:+:$PYTHONPATH}"
export PYTHONDONTWRITEBYTECODE=1
export PYTHONUTF8=1
export KAGAMI_MODELS="$KAGAMI_MODELS_DIR"

# numba 的 JIT 缓存默认写在源码旁边（__pycache__），而源码在只读的 /usr/lib 下:
# 普通用户写不进去，每次启动都要重新编译 librosa 的 CQT，慢好几秒。
# 指到用户缓存目录，顺便让第二次启动变快。
NUMBA_CACHE_DIR="${XDG_CACHE_HOME:-$HOME/.cache}/kagami-studio/numba"
mkdir -p "$NUMBA_CACHE_DIR" 2>/dev/null || true
export NUMBA_CACHE_DIR

exec "$KAGAMI_ROOT/runtime/python/bin/python3" "$KAGAMI_ROOT/app/launcher.py" "$@"
"""

DESKTOP_ENTRY = f"""[Desktop Entry]
Type=Application
Name={APP_NAME}
Comment=Vocal practice and song analysis workbench
Exec={APP_ID}
Icon={APP_ID}
Terminal=false
Categories=AudioVideo;Audio;Music;
Keywords=audio;music;vocal;practice;karaoke;demucs;
StartupWMClass=KagamiStudio
"""

POSTINST = """#!/bin/sh
set -e
# 让桌面环境认出新装的图标和菜单项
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

CHANGELOG = f"""{APP_ID} ({DEB_VERSION}) unstable; urgency=low

  * Kagami Studio {VERSION}（{CHANNEL} 通道）
  * 分轨、节拍、和弦、人声音高线全部在本机完成，基于 ONNX Runtime
  * 详见 https://github.com/YvetteMirrori/kagami_studio 的更新日志

 -- {MAINTAINER}  {time.strftime('%a, %d %b %Y %H:%M:%S %z')}
"""


def copyright_text() -> str:
    """Debian DEP-5 格式的版权声明。

    Debian 要求这个文件存在且格式规范，否则会报 lintian 错误。
    """
    notices = ROOT / "docs" / "THIRD-PARTY-NOTICES.md"
    extra = ""
    if notices.is_file():
        extra = "\n随包分发的第三方组件（AI 模型、Python 依赖）各自遵守它们的许可证，\n"
        extra += "完整清单见 /usr/share/kagami-studio/third-party-licenses/ 和\n"
        extra += f"{DOC_DIR}/THIRD-PARTY-NOTICES.md\n"

    return f"""Format: https://www.debian.org/doc/packaging-manuals/copyright-format/1.0/
Upstream-Name: kagami-studio
Upstream-Contact: {MAINTAINER}
Source: {HOMEPAGE}

Files: *
Copyright: 2026 YvetteMirrori and Kagami Studio contributors
License: AGPL-3.0+
 On Debian systems the full text of the GNU Affero General Public License
 version 3 can be found in /usr/share/common-licenses/AGPL-3.
 .
 本项目以 AGPL-3.0 发布，并提供商业许可作为替代。
 详见 {DOC_DIR}/LICENSE 与 {HOMEPAGE}
{extra}"""


def write_control(pkg: str, version: str, arch: str, size_kb: int, *, models: bool) -> str:
    if models:
        desc = "Kagami Studio - AI models (ONNX)"
        long = """ 分轨、节拍、人声高音线、和弦识别用到的 10 个 ONNX 模型，约 1.1 GB。
 .
 这是纯数据包，单独装没有意义；它由 kagami-studio 通过 Depends 拉进来。"""
        # 纯数据包不依赖主包（反过来才对：主包依赖它）。
        # 单独的 libc6 只是 dpkg 的惯例，避免 arch:any 包完全没有依赖。
        depends = "libc6 (>= 2.28)"
        recommends = ""
    else:
        desc = "Vocal practice and song analysis workbench"
        long = """ 扒歌 / 练唱工作台：一键分轨（人声、鼓、贝斯、吉他、钢琴、其他）、
 变速变调、和弦识别、人声音高线、歌词对齐、混音导出。
 ."""
        # 模型是程序正常工作的前提，所以直接 Depends 而不是 Recommends
        depends = f"kagami-studio-models (= {version}), {DEPENDS}"
        recommends = RECOMMENDS

    lines = [
        f"Package: {pkg}",
        f"Version: {version}",
        f"Architecture: {arch}",
        f"Maintainer: {MAINTAINER}",
        f"Installed-Size: {size_kb}",
        f"Depends: {depends}",
    ]
    if models and recommends:
        lines.append(f"Recommends: {recommends}")
    elif recommends:
        lines.append(f"Recommends: {recommends}")
    lines += [
        "Section: sound",
        "Priority: optional",
        f"Homepage: {HOMEPAGE}",
        f"Description: {desc}",
        long,
    ]
    return "\n".join(lines) + "\n"


def write_md5sums(pkg_root: Path) -> None:
    """dpkg-deb 不会自动生成 md5sums，自己算。"""
    out = []
    for f in sorted(pkg_root.rglob("*")):
        if not f.is_file():
            continue
        rel = f.relative_to(pkg_root)
        if str(rel).startswith("DEBIAN/"):
            continue
        h = hashlib.md5(f.read_bytes()).hexdigest()  # noqa: S324
        out.append(f"{h}  {rel}")
    (pkg_root / "DEBIAN" / "md5sums").write_text("\n".join(out) + "\n", encoding="utf-8")


def fix_perms(pkg_root: Path) -> None:
    """deb 里所有文件都应该是 root:root，目录 755、文件 644（可执行的 755）。

    /// 注意：python 的 bin/ 下有些文件在 Windows 上是 777（因为 /mnt/d），
    打进去会被 dpkg 警告。
    """
    for p in [pkg_root, *pkg_root.rglob("*")]:
        try:
            os.chown(p, 0, 0)
        except PermissionError:
            pass
        if p.is_dir():
            p.chmod(0o755)
        else:
            # 保留可执行位
            p.chmod(0o755 if os.access(p, os.X_OK) else 0o644)


def build_package(pkg_root: Path, out: Path) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    run(["dpkg-deb", "--build", "--root-owner-group", str(pkg_root), str(out)])


# ───────────────────────── 主流程 ─────────────────────────

def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--skip-web", action="store_true")
    ap.add_argument("--skip-deps", action="store_true")
    ap.add_argument("--arch", default="amd64")
    ap.add_argument("--keep", action="store_true", help="保留暂存目录")
    args = ap.parse_args()

    if not sys.platform.startswith("linux"):
        sys.exit("只能在 Linux 上跑")
    if not shutil.which("dpkg-deb"):
        sys.exit("找不到 dpkg-deb")

    print(f"Kagami Studio {VERSION}（{CHANNEL}）")
    print(f"Debian 版本号：{DEB_VERSION}")

    if WORK.exists():
        shutil.rmtree(WORK)
    WORK.mkdir(parents=True)

    # ── 主包 ──
    main_root = WORK / APP_ID
    main_root.mkdir()

    if not args.skip_web:
        step(1, "打包网页")
        run("npm run build", cwd=ROOT / "web", shell=True)
    else:
        step(1, "打包网页（跳过）")

    step(2, "自带 Python")
    python = copy_python(main_root)
    print(f"  {du(python.parent):.0f} MB")

    if not args.skip_deps:
        step(3, "依赖")
        site = install_deps(main_root, python)
        step(4, "精简")
        trim_deps(site)
    else:
        step(3, "依赖（跳过）")
        if not (main_root / MAIN_DIR.lstrip("/") / "runtime" / "site-packages").is_dir():
            sys.exit("--skip-deps 但 site-packages 不存在")

    step(5, "程序文件")
    copy_app(main_root)

    step(6, "启动脚本 / 桌面项 / 文档")
    binp = main_root / "usr" / "bin"
    binp.mkdir(parents=True, exist_ok=True)
    w = binp / APP_ID
    w.write_text(WRAPPER, encoding="utf-8", newline="\n")
    w.chmod(0o755)

    apps = main_root / "usr" / "share" / "applications"
    apps.mkdir(parents=True, exist_ok=True)
    (apps / f"{APP_ID}.desktop").write_text(DESKTOP_ENTRY, encoding="utf-8")

    icons = main_root / "usr" / "share" / "icons" / "hicolor" / "512x512" / "apps"
    icons.mkdir(parents=True, exist_ok=True)
    icon = ROOT / "web" / "public" / "app-icon-dark.png"
    if not icon.is_file():
        sys.exit(f"找不到图标 {icon}")
    shutil.copy2(icon, icons / f"{APP_ID}.png")

    doc = main_root / DOC_DIR.lstrip("/")
    doc.mkdir(parents=True, exist_ok=True)
    shutil.copy2(ROOT / "LICENSE", doc / "LICENSE")
    if (ROOT / "docs" / "THIRD-PARTY-NOTICES.md").is_file():
        shutil.copy2(ROOT / "docs" / "THIRD-PARTY-NOTICES.md", doc / "THIRD-PARTY-NOTICES.md")
    (doc / "copyright").write_text(copyright_text(), encoding="utf-8")
    with gzip.open(doc / "changelog.Debian.gz", "wt", encoding="utf-8") as fh:
        fh.write(CHANGELOG)

    tp = DESKTOP / "third-party"
    if tp.is_dir():
        dst = main_root / DATA_DIR.lstrip("/") / "third-party-licenses"
        dst.mkdir(parents=True, exist_ok=True)
        for p in sorted(tp.glob("*.txt")):
            shutil.copy2(p, dst / p.name)

    step(7, "主包元数据")
    debian = main_root / "DEBIAN"
    debian.mkdir()
    size_kb = int(sum(f.stat().st_size for f in main_root.rglob("*") if f.is_file()) / 1024)
    (debian / "control").write_text(
        write_control(APP_ID, DEB_VERSION, args.arch, size_kb, models=False), encoding="utf-8"
    )
    (debian / "postinst").write_text(POSTINST, encoding="utf-8", newline="\n")
    (debian / "postrm").write_text(POSTRM, encoding="utf-8", newline="\n")
    (debian / "postinst").chmod(0o755)
    (debian / "postrm").chmod(0o755)
    fix_perms(main_root)
    write_md5sums(main_root)
    print(f"  未压缩 {size_kb / 1024:.0f} MB")

    # ── 模型包 ──
    step(8, "模型包")
    models_root = WORK / f"{APP_ID}-models"
    models_root.mkdir()
    mdir = models_root / DATA_DIR.lstrip("/") / "models"
    mdir.mkdir(parents=True)
    total = 0
    for p in model_files():
        shutil.copy2(p, mdir / p.name)
        total += p.stat().st_size
    print(f"  {len(model_files())} 个，{total / 1048576:.0f} MB")

    mdebian = models_root / "DEBIAN"
    mdebian.mkdir()
    msize_kb = int(sum(f.stat().st_size for f in models_root.rglob("*") if f.is_file()) / 1024)
    (mdebian / "control").write_text(
        write_control(f"{APP_ID}-models", DEB_VERSION, args.arch, msize_kb, models=True),
        encoding="utf-8",
    )
    fix_perms(models_root)
    write_md5sums(models_root)

    # ── 输出 ──
    step(9, "构建 .deb")
    outs = []
    for name, root in ((APP_ID, main_root), (f"{APP_ID}-models", models_root)):
        out = WORK / f"{name}_{DEB_VERSION}_{args.arch}.deb"
        build_package(root, out)
        outs.append(out)
        print(f"  {out.name}  {out.stat().st_size / 1048576:.0f} MB")

    DIST.mkdir(parents=True, exist_ok=True)
    for out in outs:
        shutil.copy2(out, DIST / out.name)
        print(f"  -> {DIST / out.name}")
        out.unlink()

    print("\n完成：")
    for p in outs:
        print(f"  {DIST / p.name}  {(DIST / p.name).stat().st_size / 1048576:.0f} MB")
    if not args.keep:
        shutil.rmtree(WORK, ignore_errors=True)


if __name__ == "__main__":
    main()
