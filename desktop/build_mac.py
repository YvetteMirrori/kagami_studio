"""把 kagami_studio 打包成 macOS 软件（Apple 芯片，Kagami Studio.app，不用装 Python / Node）。

用法（在仓库根目录；需要联网、Node.js 和 uv）：
    uv run --no-project python desktop/build_mac.py          打包到 desktop/dist/Kagami Studio.app
    uv run --no-project python desktop/build_mac.py --zip    顺便压成 desktop/dist/KagamiStudio-macos-arm64.zip

.app 里带一份 uv 管理的 Python 3.12（python-build-standalone）和所有依赖（PyTorch 默认版，Apple 芯片分轨自动用 MPS）。
没有签名和公证：第一次打开要右键 → 打开，或运行 xattr -dr com.apple.quarantine "Kagami Studio.app"。
"""

from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DESKTOP = ROOT / "desktop"
DIST = DESKTOP / "dist"
APP_DIR = DIST / "Kagami Studio.app"
RES = APP_DIR / "Contents" / "Resources"
RUNTIME = RES / "runtime"
VERSION = (DESKTOP / "VERSION").read_text(encoding="utf-8").strip()
ZIP = DIST / "KagamiStudio-macos-arm64.zip"

INFO_PLIST = """<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Kagami Studio</string>
  <key>CFBundleDisplayName</key><string>Kagami Studio</string>
  <key>CFBundleIdentifier</key><string>io.github.yvettemirrori.kagamistudio</string>
  <key>CFBundleExecutable</key><string>KagamiStudio</string>
  <key>CFBundleIconFile</key><string>kagami.icns</string>
  <key>CFBundleVersion</key><string>{version}</string>
  <key>CFBundleShortVersionString</key><string>{version}</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
"""

LAUNCH_SH = """#!/bin/bash
DIR="$(cd "$(dirname "$0")/../Resources" && pwd)"
export PYTHONDONTWRITEBYTECODE=1
exec "$DIR/runtime/bin/python3" "$DIR/app/launcher_mac.py"
"""


def run(cmd: list[str], **kw) -> None:
    print(">", " ".join(cmd), flush=True)
    subprocess.run(cmd, check=True, **kw)


def build_web() -> None:
    print("\n== 1. 打包网页 ==")
    run(["npm", "ci"], cwd=ROOT / "web")
    run(["npm", "run", "build"], cwd=ROOT / "web")


def setup_runtime() -> None:
    print("\n== 2. 自带 Python 3.12 + 依赖 ==")
    run(["uv", "python", "install", "3.12"])
    found = subprocess.run(["uv", "python", "find", "3.12", "--managed-python"], capture_output=True, text=True, check=True).stdout.strip()
    src = Path(found).resolve().parent.parent  # .../cpython-3.12.x/bin/python3.12 → cpython-3.12.x
    shutil.rmtree(APP_DIR, ignore_errors=True)
    RES.mkdir(parents=True)
    shutil.copytree(src, RUNTIME, symlinks=True)
    (RUNTIME / "lib" / "python3.12" / "EXTERNALLY-MANAGED").unlink(missing_ok=True)
    py = str(RUNTIME / "bin" / "python3")
    run(["uv", "pip", "install", "--python", py, "-r", str(ROOT / "server" / "requirements.txt"), "torch", "torchaudio"])
    # 用不到的东西，瘦身
    for pat in ("**/__pycache__", "**/tests", "**/test"):
        for d in RUNTIME.glob(pat):
            shutil.rmtree(d, ignore_errors=True)
    shutil.rmtree(RUNTIME / "include", ignore_errors=True)


def copy_app() -> None:
    print("\n== 3. 拷贝程序文件 ==")
    app = RES / "app"
    app.mkdir()
    shutil.copy2(DESKTOP / "launcher_mac.py", app / "launcher_mac.py")
    ignore = shutil.ignore_patterns("__pycache__", "*.pyc")
    shutil.copytree(ROOT / "server" / "app", app / "server" / "app", ignore=ignore)
    shutil.copytree(ROOT / "web" / "dist", app / "web")
    macos = APP_DIR / "Contents" / "MacOS"
    macos.mkdir(parents=True)
    sh = macos / "KagamiStudio"
    sh.write_text(LAUNCH_SH, encoding="utf-8")
    sh.chmod(0o755)
    (APP_DIR / "Contents" / "Info.plist").write_text(INFO_PLIST.format(version=VERSION), encoding="utf-8")
    make_icon()


def make_icon() -> None:
    """kagami.ico 里取最大一张，转成 icns；失败就没有图标，不影响使用"""
    try:
        from PIL import Image  # noqa: F401
    except ImportError:
        print("没有 Pillow，跳过图标")
        return
    from PIL import Image

    img = Image.open(DESKTOP / "kagami.ico")
    sizes = sorted(img.ico.sizes()) if hasattr(img, "ico") else []
    if sizes:
        img.size = sizes[-1]
    img = img.convert("RGBA").resize((1024, 1024), Image.LANCZOS)
    iconset = DIST / "kagami.iconset"
    shutil.rmtree(iconset, ignore_errors=True)
    iconset.mkdir(parents=True)
    for s in (16, 32, 128, 256, 512):
        img.resize((s, s), Image.LANCZOS).save(iconset / f"icon_{s}x{s}.png")
        img.resize((s * 2, s * 2), Image.LANCZOS).save(iconset / f"icon_{s}x{s}@2x.png")
    run(["iconutil", "-c", "icns", str(iconset), "-o", str(RES / "kagami.icns")])
    shutil.rmtree(iconset, ignore_errors=True)


def make_zip() -> None:
    print("\n== 4. 压缩 ==")
    ZIP.unlink(missing_ok=True)
    run(["ditto", "-c", "-k", "--keepParent", str(APP_DIR), str(ZIP)])
    print(f"{ZIP}  {ZIP.stat().st_size / 1e6:.0f} MB")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--zip", action="store_true")
    args = ap.parse_args()
    if sys.platform != "darwin":
        sys.exit("这个脚本只能在 macOS 上运行（Windows 版用 desktop/build.py）")
    DIST.mkdir(exist_ok=True)
    build_web()
    setup_runtime()
    copy_app()
    if args.zip:
        make_zip()
    print(f"\n完成：{APP_DIR}")


if __name__ == "__main__":
    main()
