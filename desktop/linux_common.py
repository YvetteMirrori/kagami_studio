"""Linux 打包（.deb / .rpm）的公共部分。

两种格式的**内容**完全一样，只有外层清单和元数据格式不同：
    /usr/lib/kagami-studio/{app,runtime/{python,site-packages}}
    /usr/share/kagami-studio/{models,third-party-licenses}
    /usr/bin/kagami-studio
    /usr/share/applications/kagami-studio.desktop
    /usr/share/icons/hicolor/512x512/apps/kagami-studio.png
    /usr/share/doc/kagami-studio/*

所以「准备 payload」的逻辑放这里，`build-deb.py` / `build-rpm.py` 只负责
各自的控制文件和打包命令。
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DESKTOP = ROOT / "desktop"

# 构建工作区**必须**在 Linux 原生文件系统上：/mnt/d 是 9p 挂载，大小写不敏感，
# 而 Python 的 share/terminfo 里有 hp2621A / hp2621 这类只差大小写的文件。
WORK_BASE = Path(os.environ.get("KAGAMI_WORK", "/opt/kagami-build"))
DIST = DESKTOP / "dist-linux"

PY_SRC = Path(os.environ.get("KAGAMI_PY", "/opt/python312"))

APP_ID = "kagami-studio"
APP_NAME = "Kagami Studio"
MAINTAINER = "YvetteMirrori <190832611+YvetteMirrori@users.noreply.github.com>"
HOMEPAGE = "https://github.com/YvetteMirrori/kagami_studio"

UPSTREAM_VERSION = (DESKTOP / "VERSION").read_text(encoding="utf-8").strip().lstrip("\ufeff")
CHANNEL = "alpha" if int(UPSTREAM_VERSION.split(".")[0]) < 1 else "stable"

PREFIX = "/usr/lib/kagami-studio"
DATA = "/usr/share/kagami-studio"
DOC = "/usr/share/doc/kagami-studio"

# 实测依据见 tools/analyze-needed-libs.sh：扫全部 ELF 的 NEEDED，
# 排除包内自带的，剩下这些要系统提供。
# libc6 的下限 2.28 来自 onnxruntime（不是 Python 的 2.17）。
DEPENDS = ["libc6 (>= 2.28)", "libgcc-s1", "libstdc++6", "zlib1g", "libgomp1"]
RECOMMENDS = [
    "libtbb12",  # 只被 numba 的可选 TBB 线程层需要，workqueue 可替代
    "chromium",
    "google-chrome-stable",
]
RECOMMENDS_ALT = ["chromium", "chromium-browser", "google-chrome-stable", "microsoft-edge-stable"]


def run(cmd: list[str] | str, **kw) -> None:
    printable = cmd if isinstance(cmd, str) else " ".join(str(c) for c in cmd)
    print(f"  > {printable}", flush=True)
    subprocess.run(cmd, check=True, **kw)


def step(n: int | str, title: str) -> None:
    print(f"\n== {n}. {title} ==")


def du(p: Path) -> float:
    return sum(f.stat().st_size for f in p.rglob("*") if f.is_file()) / 1048576


# ───────────────────────── payload ─────────────────────────

def copy_python(stage: Path) -> Path:
    """把自带解释器放到 <stage>/usr/lib/kagami-studio/runtime/python。"""
    if not (PY_SRC / "bin" / "python3").is_file():
        sys.exit(f"找不到 {PY_SRC}/bin/python3 —— 先跑 tools/wsl-fetch-python.sh")
    dst = stage / PREFIX.lstrip("/") / "runtime" / "python"
    dst.parent.mkdir(parents=True, exist_ok=True)

    # 这几个用不上（GUI 程序），而且里面有只差大小写的文件名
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
    print(f"  Python {du(dst.parent):.0f} MB")
    return dst


def install_deps(stage: Path, python: Path) -> Path:
    site = stage / PREFIX.lstrip("/") / "runtime" / "site-packages"
    site.mkdir(parents=True, exist_ok=True)
    start = time.time()
    # 用**暂存的** Python 跑 pip —— 它 import 标准库时会往 runtime/python/ 里
    # 写 __pycache__。所以这个 env 必须传，否则打出来的包裹带上几百个 .pyc。
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1")
    run([
        str(python / "bin" / "python3"), "-m", "pip", "install",
        "--target", str(site),
        "--no-warn-script-location",
        "--no-compile",
        "-r", str(ROOT / "server" / "requirements.txt"),
    ], env=env)
    print(f"  用时 {time.time() - start:.0f}s，{du(site):.0f} MB")
    return site


def trim_deps(site: Path) -> None:
    """删测试和字节缓存。

    **不要 strip .so**：实测 `strip --strip-unneeded` 会让 OpenBLAS 报
    「ELF load command address/offset not page-aligned」，librosa 导入失败，
    而总共只省 54 MB。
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


def copy_app(stage: Path, deps_tag: str) -> None:
    base = stage / PREFIX.lstrip("/")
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
        f'{{"version": "{UPSTREAM_VERSION}", "channel": "{CHANNEL}", "deps": "{deps_tag}"}}',
        encoding="utf-8",
    )
    print(f"  app {du(app):.0f} MB")


def model_files() -> list[Path]:
    keep = ("trunk", "beat_final0", "crepe_", "btc_chords")
    files = [
        p for p in sorted((ROOT / "server").glob("*.onnx"))
        if any(k in p.name for k in keep) and "int8" not in p.name
    ]
    if not files:
        sys.exit("server/ 下没有 .onnx —— 先用 export_onnx*.py 导出")
    return files


def copy_models(stage: Path) -> list[Path]:
    dst = stage / DATA.lstrip("/") / "models"
    dst.mkdir(parents=True, exist_ok=True)
    files = model_files()
    for p in files:
        shutil.copy2(p, dst / p.name)
    total = sum(p.stat().st_size for p in files)
    print(f"  {len(files)} 个模型，{total / 1048576:.0f} MB")
    return files


# ───────────────────────── 启动脚本 / 桌面项 ─────────────────────────

WRAPPER = """#!/bin/sh
# Kagami Studio 的启动入口（安装到 /usr/bin）。
#
# Python 和依赖都自带，不碰系统 Python；模型按 FHS 放在 /usr/share，
# 通过 KAGAMI_MODELS 告诉后端去哪找。
KAGAMI_ROOT=/usr/lib/kagami-studio
KAGAMI_MODELS_DIR=/usr/share/kagami-studio/models

export PYTHONPATH="$KAGAMI_ROOT/runtime/site-packages${PYTHONPATH:+:$PYTHONPATH}"
export PYTHONDONTWRITEBYTECODE=1
export PYTHONUTF8=1
export KAGAMI_MODELS="$KAGAMI_MODELS_DIR"

# numba 的 JIT 缓存默认写在源码旁边（__pycache__），而源码在只读的 /usr/lib 下：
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


def write_wrapper(stage: Path) -> None:
    binp = stage / "usr" / "bin"
    binp.mkdir(parents=True, exist_ok=True)
    w = binp / APP_ID
    w.write_text(WRAPPER, encoding="utf-8", newline="\n")
    w.chmod(0o755)


def write_desktop(stage: Path) -> None:
    apps = stage / "usr" / "share" / "applications"
    apps.mkdir(parents=True, exist_ok=True)
    (apps / f"{APP_ID}.desktop").write_text(DESKTOP_ENTRY, encoding="utf-8")

    icons = stage / "usr" / "share" / "icons" / "hicolor" / "512x512" / "apps"
    icons.mkdir(parents=True, exist_ok=True)
    icon = ROOT / "web" / "public" / "app-icon-dark.png"
    if not icon.is_file():
        sys.exit(f"找不到图标 {icon}")
    shutil.copy2(icon, icons / f"{APP_ID}.png")


def write_docs(stage: Path) -> None:
    doc = stage / DOC.lstrip("/")
    doc.mkdir(parents=True, exist_ok=True)
    shutil.copy2(ROOT / "LICENSE", doc / "LICENSE")
    notices = ROOT / "docs" / "THIRD-PARTY-NOTICES.md"
    if notices.is_file():
        shutil.copy2(notices, doc / "THIRD-PARTY-NOTICES.md")

    tp = DESKTOP / "third-party"
    if tp.is_dir():
        dst = stage / DATA.lstrip("/") / "third-party-licenses"
        dst.mkdir(parents=True, exist_ok=True)
        for p in sorted(tp.glob("*.txt")):
            shutil.copy2(p, dst / p.name)


def copyright_text() -> str:
    """Debian DEP-5 格式。rpm 用不上，但放同一份省得维护两处。"""
    return f"""Format: https://www.debian.org/doc/packaging-manuals/copyright-format/1.0/
Upstream-Name: {APP_ID}
Upstream-Contact: {MAINTAINER}
Source: {HOMEPAGE}

Files: *
Copyright: 2026 YvetteMirrori and Kagami Studio contributors
License: AGPL-3.0+
 On Debian systems the full text of the GNU Affero General Public License
 version 3 can be found in /usr/share/common-licenses/AGPL-3.
 .
 本项目以 AGPL-3.0 发布，并提供商业许可作为替代。
 详见 {DOC}/LICENSE 与 {HOMEPAGE}
 .
 随包分发的第三方组件（AI 模型、Python 依赖）各自遵守它们的许可证，
 完整清单见 {DATA}/third-party-licenses/ 和 {DOC}/THIRD-PARTY-NOTICES.md
"""


def fix_perms(stage: Path) -> None:
    """统一 root:root，目录 755、文件 644（保留可执行位）。

    /mnt/d 上拷来的文件权限是 777，不修会被 dpkg / rpm 警告。
    """
    for p in [stage, *stage.rglob("*")]:
        try:
            os.chown(p, 0, 0)
        except PermissionError:
            pass
        if p.is_dir():
            p.chmod(0o755)
        else:
            p.chmod(0o755 if os.access(p, os.X_OK) else 0o644)


def check_platform() -> None:
    if not sys.platform.startswith("linux"):
        sys.exit("只能在 Linux 上跑（WSL 或真机）")
    if os.geteuid() != 0:
        sys.exit("需要 root（要 chown/chmod 整个 payload）")


def build_web() -> None:
    step(1, "打包网页")
    if not shutil.which("npm"):
        sys.exit("找不到 npm")
    run("npm run build", cwd=ROOT / "web", shell=True)


def strip_bytecode(stage: Path) -> None:
    """把整个 stage 里的 __pycache__ / *.pyc 清掉。

    为什么需要兜底：`install_deps` 用**暂存的** Python 跑 pip，pip 自己
    import 标准库就会往 runtime/python/ 里写字节码。只在 copy_python 之后
    清一次是不够的 —— 实测那样打出来的 rpm 里带着 495 个 .pyc、多了 7.9 MB，
    而且卸载后还会剩下一堆运行期生成的，`rmdir` 清不掉那个目录。
    """
    before = du(stage)
    n = 0
    for d in list(stage.rglob("__pycache__")):
        if d.is_dir():
            shutil.rmtree(d, ignore_errors=True)
            n += 1
    for f in list(stage.rglob("*.pyc")):
        f.unlink(missing_ok=True)
        n += 1
    print(f"  清掉 {n} 项字节码，{before:.0f} MB -> {du(stage):.0f} MB")


def prepare_payload(stage: Path, *, skip_deps: bool, deps_tag: str) -> None:
    """填好 <stage>/usr/... 下的所有内容（不含模型）。"""
    step(2, "自带 Python")
    python = copy_python(stage)

    if skip_deps:
        step(3, "依赖（跳过）")
        if not (stage / PREFIX.lstrip("/") / "runtime" / "site-packages").is_dir():
            sys.exit("--skip-deps 但 site-packages 不存在")
    else:
        step(3, "依赖")
        site = install_deps(stage, python)
        step(4, "精简")
        trim_deps(site)

    step(5, "程序文件")
    copy_app(stage, deps_tag)

    # 最后统一清一次：pip 运行期间会在 runtime/python/ 里写字节码
    step("5b", "清理字节码")
    strip_bytecode(stage)
