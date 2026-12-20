#!/usr/bin/env python3
"""把 Kagami Studio 打成 AppImage。

产物布局（和 Windows 包保持同一套「app/ + runtime/」结构，
这样 launcher.py 不用为 Linux 单独改路径逻辑）：

    AppDir/
      AppRun
      kagami-studio.desktop
      kagami-studio.png
      app/
        launcher.py  launch_io.py  updater.py
        server/app/         后端
        web/                前端（web/dist）
      runtime/
        python/             python-build-standalone 3.12
        site-packages/      pip --target 装的依赖
        models/             10 个 .onnx（约 1.1 GB）

为什么不用系统 Python：AppImage 要能在任何发行版上跑。
自带的解释器只依赖 glibc 2.17（实测），比大多数发行版都老。

用法：
    python3 desktop/build-linux.py
    python3 desktop/build-linux.py --skip-deps      # 依赖已装好，只重打
    python3 desktop/build-linux.py --skip-models    # 快速验证（不含模型）
    python3 desktop/build-linux.py --out /tmp/x.AppImage
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DESKTOP = ROOT / "desktop"

# 构建工作区**必须**在 Linux 原生文件系统上。
# 在 /mnt/d（Windows 的 9p 挂载）上建 AppDir 会失败：那里大小写不敏感，
# 而 Python 的 share/terminfo 里有 hp2621A / hp2621 这类只差大小写的文件，
# 复制时会互相覆盖然后报 File exists。符号链接在 9p 上也问题很多。
WORK = Path(os.environ.get("KAGAMI_WORK", "/opt/kagami-build/appimage"))
# 最终产物放回仓库目录（只有一个文件，没有符号链接，/mnt/d 上没问题）
DIST = DESKTOP / "dist-linux"

# python-build-standalone 的安装位置（tools/wsl-fetch-python.sh 装的）
PY_SRC = Path(os.environ.get("KAGAMI_PY", "/opt/python312"))
# appimagetool 缓存在这里，避免每次重新下
TOOL_CACHE = Path(os.environ.get("KAGAMI_TOOL_CACHE", "/opt/kagami-tools"))
APPIMAGETOOL_URL = (
    "https://github.com/AppImage/AppImageKit/releases/download/continuous/"
    "appimagetool-x86_64.AppImage"
)

APP_ID = "kagami-studio"
APP_NAME = "Kagami Studio"

VERSION = (DESKTOP / "VERSION").read_text(encoding="utf-8").strip().lstrip("\ufeff")
CHANNEL = "alpha" if int(VERSION.split(".")[0]) < 1 else "stable"


def run(cmd: list[str] | str, **kw) -> None:
    printable = cmd if isinstance(cmd, str) else " ".join(str(c) for c in cmd)
    print(f"  > {printable}", flush=True)
    subprocess.run(cmd, check=True, **kw)


def step(n: int, title: str) -> None:
    print(f"\n== {n}. {title} ==")


# ───────────────────────── 1. 前端 ─────────────────────────

def build_web() -> None:
    step(1, "打包网页")
    if not shutil.which("npm"):
        sys.exit("找不到 npm")
    run("npm run build", cwd=ROOT / "web", shell=True)
    if not (ROOT / "web" / "dist" / "index.html").is_file():
        sys.exit("web/dist 里没有 index.html")


# ───────────────────────── 2. 自带的 Python ─────────────────────────

def copy_python(appdir: Path) -> Path:
    step(2, "复制自带的 Python")
    if not (PY_SRC / "bin" / "python3").is_file():
        sys.exit(f"找不到 {PY_SRC}/bin/python3 —— 先跑 tools/wsl-fetch-python.sh")
    dst = appdir / "runtime" / "python"
    dst.parent.mkdir(parents=True, exist_ok=True)

    # share/terminfo 和 share/man 用不上（这是个 GUI 程序），
    # 而且它们里面有大量只差大小写的文件名，在大小写不敏感的文件系统上会撞。
    skip = {"terminfo", "man", "doc", "locale", "idlelib", "tkinter", "turtledemo"}

    def _ignore(dirpath: str, names: list[str]) -> set[str]:
        base = Path(dirpath)
        if base.name == "share":
            return {n for n in names if n in skip}
        if base.name == "lib" and base.parent.name == "python":
            return {n for n in names if n in skip}
        return set()

    shutil.copytree(PY_SRC, dst, symlinks=True, ignore=_ignore)
    # 清掉 pyc：既省体积，也避免带上构建机的路径
    for p in dst.rglob("__pycache__"):
        shutil.rmtree(p, ignore_errors=True)
    print(f"  {du(dst):.0f} MB")
    run([str(dst / "bin" / "python3"), "-c", "import sys; print('  python', sys.version.split()[0])"])
    return dst


# ───────────────────────── 3. 依赖 ─────────────────────────

def install_deps(appdir: Path, python: Path) -> Path:
    step(3, "安装 Python 依赖")
    site = appdir / "runtime" / "site-packages"
    site.mkdir(parents=True, exist_ok=True)
    start = time.time()
    # 用**打进去的**那个 Python 跑 pip —— 它 import 标准库时会往
    # runtime/python/ 里写 __pycache__，所以必须关掉字节码写入。
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1")
    run([
        str(python / "bin" / "python3"), "-m", "pip", "install",
        "--target", str(site),
        "--no-warn-script-location",
        "--no-compile",              # 不生成 pyc，减小体积
        "-r", str(ROOT / "server" / "requirements.txt"),
    ], env=env)
    print(f"  用时 {time.time() - start:.0f}s，体积 {du(site):.0f} MB")
    return site


def strip_bytecode(appdir: Path) -> None:
    """把 AppDir 里的 __pycache__ / *.pyc 全清掉。

    为什么要在最后统一清一次：pip 运行期间会往 runtime/python/ 里写字节码，
    只在 copy_python 之后清一次不够 —— 实测那样打出来的包会多背几百个 .pyc。
    （.deb / .rpm 那边是同一个问题，见 linux_common.strip_bytecode。）
    """
    before = du(appdir)
    n = 0
    for d in list(appdir.rglob("__pycache__")):
        if d.is_dir():
            shutil.rmtree(d, ignore_errors=True)
            n += 1
    for f in list(appdir.rglob("*.pyc")):
        f.unlink(missing_ok=True)
        n += 1
    print(f"  清掉 {n} 项字节码，{before:.0f} MB -> {du(appdir):.0f} MB")


# ───────────────────────── 3.5 精简依赖 ─────────────────────────

def trim_deps(site: Path) -> None:
    """删掉运行时用不到的东西。

    **不要 strip .so**。实测 `strip --strip-unneeded` 会让 OpenBLAS 的动态库
    报 `ELF load command address/offset not page-aligned`，librosa（依赖 scipy）
    直接导入失败，而总共只省 54 MB。numba 和 onnxruntime 倒是没事，但没用。

    只删这三类，都是零风险的：
      · 各包自带的 tests/ 目录（运行时不 import）
      · __pycache__ / *.pyc（AppImage 是只读的，运行时也写不进去）
      · .dist-info 保留 —— importlib.metadata 要用（pip list、部分包查版本）
    """
    before = du(site)
    removed = 0

    for d in list(site.rglob("tests")):
        if d.is_dir() and d.parent != site:
            shutil.rmtree(d, ignore_errors=True)
            removed += 1

    for d in list(site.rglob("__pycache__")):
        shutil.rmtree(d, ignore_errors=True)
        removed += 1

    for f in list(site.rglob("*.pyc")):
        f.unlink(missing_ok=True)
        removed += 1

    after = du(site)
    print(f"  删除 {removed} 项，{before:.0f} MB -> {after:.0f} MB（省 {before - after:.0f} MB）")

# ───────────────────────── 4. 程序文件 ─────────────────────────

def copy_app(appdir: Path) -> None:
    step(4, "复制程序文件")
    app = appdir / "app"
    (app / "server").mkdir(parents=True, exist_ok=True)

    for name in ("launcher.py", "launch_io.py", "updater.py"):
        shutil.copy2(DESKTOP / name, app / name)

    # 后端（跳过缓存和研究目录）
    src = ROOT / "server" / "app"
    ignore = shutil.ignore_patterns("__pycache__", "*.pyc")
    shutil.copytree(src, app / "server" / "app", ignore=ignore)

    # 前端
    shutil.copytree(ROOT / "web" / "dist", app / "web")

    # 版本信息（更新器会读）
    (app / "version.json").write_text(
        f'{{"version": "{VERSION}", "channel": "{CHANNEL}", "deps": "linux-appimage"}}',
        encoding="utf-8",
    )


# ───────────────────────── 5. 模型 ─────────────────────────

def copy_models(appdir: Path) -> None:
    step(5, "复制 ONNX 模型")
    keep = ("trunk", "beat_final0", "crepe_", "btc_chords")
    srcs = [
        p for p in sorted((ROOT / "server").glob("*.onnx"))
        if any(k in p.name for k in keep) and "int8" not in p.name
    ]
    if not srcs:
        sys.exit("server/ 下没有 .onnx —— 先用 export_onnx*.py 导出")
    dst = appdir / "runtime" / "models"
    dst.mkdir(parents=True, exist_ok=True)
    total = 0
    for p in srcs:
        shutil.copy2(p, dst / p.name)
        total += p.stat().st_size
    print(f"  {len(srcs)} 个模型，{total / 1048576:.0f} MB")


# ───────────────────────── 6. 启动脚本 / 图标 ─────────────────────────

APPRUN = """#!/bin/sh
# AppImage 的入口。AppImage 运行时会把它解到只读目录，所以所有路径都要
# 从 $APPDIR 推导，不能写死。
HERE="${APPDIR:-$(dirname "$(readlink -f "$0")")}"

# 自带 Python 的依赖目录
export PYTHONPATH="$HERE/runtime/site-packages${PYTHONPATH:+:$PYTHONPATH}"
# 让 Python 不往只读目录里写字节码
export PYTHONDONTWRITEBYTECODE=1

# numba 的 JIT 缓存默认写在源码旁边（__pycache__），AppImage 是只读挂载，
# 写不进去就每次都重新编译 librosa 的 CQT。指到用户缓存目录，第二次启动就快了。
NUMBA_CACHE_DIR="${XDG_CACHE_HOME:-$HOME/.cache}/kagami-studio/numba"
mkdir -p "$NUMBA_CACHE_DIR" 2>/dev/null || true
export NUMBA_CACHE_DIR
# 不要用系统的编码探测，中文日志会乱
export PYTHONUTF8=1

exec "$HERE/runtime/python/bin/python3" "$HERE/app/launcher.py" "$@"
"""

DESKTOP_ENTRY = """[Desktop Entry]
Type=Application
Name={name}
Comment=Vocal practice and song analysis workbench
Exec={app_id} %U
Icon={app_id}
Terminal=false
Categories=AudioVideo;Audio;Music;
Keywords=audio;music;vocal;practice;karaoke;demucs;
StartupWMClass=KagamiStudio
X-AppImage-Version={version}
X-AppImage-Channel={channel}
"""


def write_meta(appdir: Path) -> None:
    step(6, "写启动脚本和图标")
    apprun = appdir / "AppRun"
    apprun.write_text(APPRUN, encoding="utf-8", newline="\n")
    apprun.chmod(0o755)

    (appdir / f"{APP_ID}.desktop").write_text(
        DESKTOP_ENTRY.format(name=APP_NAME, app_id=APP_ID, version=VERSION, channel=CHANNEL),
        encoding="utf-8",
    )

    # 图标：用深色那张（黑底白 K），在浅色和深色任务栏上都能看清
    icon_src = ROOT / "web" / "public" / "app-icon-dark.png"
    if not icon_src.is_file():
        sys.exit(f"找不到图标 {icon_src}")
    shutil.copy2(icon_src, appdir / f"{APP_ID}.png")
    # 有些桌面环境要求放在 hicolor 目录下
    icons = appdir / "usr" / "share" / "icons" / "hicolor" / "512x512" / "apps"
    icons.mkdir(parents=True, exist_ok=True)
    shutil.copy2(icon_src, icons / f"{APP_ID}.png")
    apps = appdir / "usr" / "share" / "applications"
    apps.mkdir(parents=True, exist_ok=True)
    shutil.copy2(appdir / f"{APP_ID}.desktop", apps / f"{APP_ID}.desktop")

    # 许可证：分发合规
    for src, name in (
        (ROOT / "LICENSE", "LICENSE"),
        (ROOT / "docs" / "THIRD-PARTY-NOTICES.md", "THIRD-PARTY-NOTICES.md"),
    ):
        if src.is_file():
            shutil.copy2(src, appdir / name)
    tp = DESKTOP / "third-party"
    if tp.is_dir():
        dst = appdir / "runtime" / "third-party-licenses"
        dst.mkdir(parents=True, exist_ok=True)
        for p in sorted(tp.glob("*.txt")):
            shutil.copy2(p, dst / p.name)


# ───────────────────────── 7. appimagetool ─────────────────────────

def get_appimagetool() -> Path:
    """拿 appimagetool。

    它本身也是个 AppImage，正常跑需要 FUSE。但 `--appimage-extract` 不需要，
    所以这里解压出来直接用里面的 AppRun —— 这样在容器/WSL 里也能用。
    """
    TOOL_CACHE.mkdir(parents=True, exist_ok=True)
    extracted = TOOL_CACHE / "squashfs-root" / "AppRun"
    if extracted.is_file():
        return extracted

    blob = TOOL_CACHE / "appimagetool.AppImage"
    if not blob.is_file():
        print(f"  下载 appimagetool …", flush=True)
        try:
            urllib.request.urlretrieve(APPIMAGETOOL_URL, blob)
        except Exception as e:
            sys.exit(f"下载 appimagetool 失败：{e}\n可以先手动下到 {blob}")
    blob.chmod(0o755)
    run([str(blob), "--appimage-extract"], cwd=TOOL_CACHE)
    if not extracted.is_file():
        sys.exit("解压 appimagetool 失败")
    return extracted


def make_appimage(appdir: Path, out: Path) -> None:
    step(7, "打 AppImage")
    tool = get_appimagetool()
    out.parent.mkdir(parents=True, exist_ok=True)
    start = time.time()
    env = dict(os.environ)
    # appimagetool 会尝试用 file 猜架构；显式给它，免得在没有 /usr/bin/file 的环境里失败
    env["ARCH"] = "x86_64"
    env["APPIMAGE_EXTRACT_AND_RUN"] = "1"
    run([str(tool), "--no-appstream", str(appdir), str(out)], env=env)
    print(f"  用时 {time.time() - start:.0f}s，{out.stat().st_size / 1048576:.0f} MB")


# ───────────────────────── 工具 ─────────────────────────

def du(p: Path) -> float:
    """目录大小，MB。"""
    return sum(f.stat().st_size for f in p.rglob("*") if f.is_file()) / 1048576


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--skip-web", action="store_true", help="不重新构建前端")
    ap.add_argument("--skip-deps", action="store_true", help="复用已有的 site-packages")
    ap.add_argument("--skip-models", action="store_true", help="不打包模型（快速验证布局）")
    ap.add_argument("--out", type=Path, help="输出路径")
    ap.add_argument("--keep-appdir", action="store_true", help="保留 AppDir 方便排查")
    args = ap.parse_args()

    if not sys.platform.startswith("linux"):
        sys.exit("这个脚本只能在 Linux 上跑（要在 WSL 或 Linux 机器上执行）")

    print(f"Kagami Studio {VERSION}（通道 {CHANNEL}）")
    print(f"源目录：{ROOT}")

    appdir = WORK / "KagamiStudio.AppDir"
    if appdir.exists():
        shutil.rmtree(appdir)
    appdir.mkdir(parents=True)

    if not args.skip_web:
        build_web()
    else:
        step(1, "打包网页（跳过）")

    python = copy_python(appdir)
    if not args.skip_deps:
        site = install_deps(appdir, python)
        trim_deps(site)
    else:
        step(3, "安装依赖（跳过）")
        if not (appdir / "runtime" / "site-packages").is_dir():
            sys.exit("--skip-deps 但 site-packages 不存在")

    copy_app(appdir)
    if not args.skip_models:
        copy_models(appdir)
    else:
        step(5, "复制模型（跳过）")

    step("5b", "清理字节码")
    strip_bytecode(appdir)

    write_meta(appdir)

    native_out = args.out or (WORK / f"KagamiStudio-{VERSION}-x86_64.AppImage")
    make_appimage(appdir, native_out)

    # 产物是单个文件，拷到仓库目录没问题（/mnt/d 上符号链接才有麻烦）
    DIST.mkdir(parents=True, exist_ok=True)
    out = DIST / native_out.name
    if native_out.resolve() != out.resolve():
        shutil.copy2(native_out, out)
        native_out.unlink(missing_ok=True)

    print(f"\n完成：{out}")
    print(f"  {out.stat().st_size / 1048576:.0f} MB")
    if not args.keep_appdir:
        shutil.rmtree(appdir, ignore_errors=True)


if __name__ == "__main__":
    main()
