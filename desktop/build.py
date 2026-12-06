"""把 kagami_studio 打包成 Windows 软件（解压就能用，不用装 Python / Node）。

用法（在仓库根目录，用装好的 Python 3.12 运行；需要联网、Node.js）：
    python desktop\\build.py            打包到 desktop\\dist\\KagamiStudio
    python desktop\\build.py --zip      顺便压成 desktop\\dist\\KagamiStudio-win64.zip
    python desktop\\build.py --skip-deps  Python 依赖已经装过了，只更新程序文件（改了代码后用，快）
    python desktop\\build.py --skip-deps --release --notes "这一版更新了什么"
                                        打包、压缩并发布到 GitHub Releases（版本号在 desktop\\VERSION，发版前先改大）

自动更新（见 updater.py）：压缩时还会生成只含 app\\ 的小更新包和 latest.json。
依赖指纹（Python 版本 + requirements.txt + PyTorch 版本）没变的话，老用户只下几 MB 的小包就能更新。

打出来的文件夹：
    Kagami Studio.exe   双击启动
    启用显卡加速.bat     有 NVIDIA 显卡时运行一次，换成显卡版 PyTorch
    使用说明.txt
    runtime\\            自带的 Python（官方 embeddable 版）和所有依赖（PyTorch 是 CPU 版，任何电脑都能跑）
    app\\                启动器、后端代码、打包好的网页
"""

from __future__ import annotations

import argparse
import hashlib
import json
import platform
import shutil
import subprocess
import sys
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DESKTOP = ROOT / "desktop"
CACHE = DESKTOP / "build-cache"
DIST = DESKTOP / "dist"
OUT = DIST / "KagamiStudio"
RUNTIME = OUT / "runtime"
SITE = RUNTIME / "Lib" / "site-packages"
APP = OUT / "app"

PY_VERSION = platform.python_version()
TORCH_CPU = "https://download.pytorch.org/whl/cpu"
TORCH_GPU = "https://download.pytorch.org/whl/cu128"
REPO = "YvetteMirrori/kagami_studio"
VERSION = (DESKTOP / "VERSION").read_text(encoding="utf-8").strip()
CSC = Path(r"C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe")


def run(cmd: list[str] | str, **kw) -> None:
    print(">", cmd if isinstance(cmd, str) else " ".join(cmd), flush=True)
    subprocess.run(cmd, check=True, **kw)


def build_web() -> None:
    print("\n== 1. 打包网页 ==")
    run("npm run build", cwd=ROOT / "web", shell=True)


def setup_runtime() -> None:
    print(f"\n== 2. 自带 Python {PY_VERSION}（embeddable） ==")
    if sys.version_info[:2] != (3, 12) or platform.machine().lower() not in ("amd64", "x86_64"):
        sys.exit("请用 64 位 Python 3.12 运行这个脚本（依赖是按运行脚本的 Python 版本装的）")
    CACHE.mkdir(parents=True, exist_ok=True)
    zip_path = CACHE / f"python-{PY_VERSION}-embed-amd64.zip"
    if not zip_path.exists():
        url = f"https://www.python.org/ftp/python/{PY_VERSION}/{zip_path.name}"
        print("下载", url)
        urllib.request.urlretrieve(url, zip_path.with_suffix(".part"))
        zip_path.with_suffix(".part").replace(zip_path)
    shutil.rmtree(RUNTIME, ignore_errors=True)
    RUNTIME.mkdir(parents=True)
    with zipfile.ZipFile(zip_path) as z:
        z.extractall(RUNTIME)
    # embeddable 版默认不加载 site-packages，改 ._pth 打开
    tag = "".join(PY_VERSION.split(".")[:2])
    (RUNTIME / f"python{tag}._pth").write_text(f"python{tag}.zip\n.\nLib\\site-packages\nimport site\n", encoding="utf-8")


def constraints() -> list[str]:
    """尽量和开发用的 server\\.venv 装一样的版本（测过能一起用）。没有 venv 就用最新版"""
    venv_py = ROOT / "server" / ".venv" / "Scripts" / "python.exe"
    if not venv_py.exists():
        return []
    frozen = subprocess.run([str(venv_py), "-m", "pip", "freeze"], capture_output=True, text=True, check=True).stdout
    lines = []
    for line in frozen.splitlines():
        line = line.strip()
        if not line or line.startswith(("-e", "#")) or "@" in line or "==" not in line:
            continue
        lines.append(line.split("+")[0])  # torch==2.11.0+cu128 → torch==2.11.0（CPU 版 2.11.0+cpu 也满足）
    path = CACHE / "constraints.txt"
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return ["-c", str(path)]


def install_deps() -> None:
    print("\n== 3. 安装依赖（PyTorch CPU 版） ==")
    SITE.mkdir(parents=True, exist_ok=True)
    run(
        [sys.executable, "-m", "pip", "install", "--target", str(SITE), "--no-warn-script-location",
         "--index-url", TORCH_CPU, "--extra-index-url", "https://pypi.org/simple",
         "-r", str(ROOT / "server" / "requirements.txt"), "torch", "torchaudio", "pip",
         *constraints()]
    )
    # 命令行小工具（exe 里写死了打包机器上的路径，用不了）
    shutil.rmtree(SITE / "bin", ignore_errors=True)


def torch_version() -> str:
    for d in SITE.glob("torch-*.dist-info"):
        return d.name.removeprefix("torch-").removesuffix(".dist-info").split("+")[0]
    return ""


def deps_fingerprint() -> str:
    """runtime 文件夹里装的东西的指纹：变了的话老用户必须下完整包"""
    h = hashlib.sha256()
    h.update(PY_VERSION.encode())
    h.update((ROOT / "server" / "requirements.txt").read_bytes().replace(b"\r\n", b"\n"))
    h.update(torch_version().encode())
    return h.hexdigest()[:16]


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while chunk := f.read(1 << 20):
            h.update(chunk)
    return h.hexdigest()


def copy_app() -> None:
    print("\n== 4. 复制程序文件 ==")
    shutil.rmtree(APP, ignore_errors=True)
    APP.mkdir(parents=True)
    for name in ("launcher.py", "updater.py"):
        shutil.copy2(DESKTOP / name, APP / name)
    (APP / "version.json").write_text(json.dumps({"version": VERSION, "deps": deps_fingerprint()}), encoding="utf-8")
    ignore = shutil.ignore_patterns("__pycache__", "*.pyc")
    shutil.copytree(ROOT / "server" / "app", APP / "server" / "app", ignore=ignore)
    shutil.copytree(ROOT / "web" / "dist", APP / "web")


def build_exe() -> None:
    print("\n== 5. 编译 Kagami Studio.exe ==")
    if not CSC.exists():
        sys.exit(f"找不到 {CSC}（Windows 自带的 .NET Framework 4 编译器）")
    run([str(CSC), "/nologo", "/target:winexe", "/optimize", f"/win32icon:{DESKTOP / 'kagami.ico'}",
         "/r:System.Windows.Forms.dll", f"/out:{OUT / 'Kagami Studio.exe'}", str(DESKTOP / "KagamiStudio.cs")])


GPU_BAT = r"""@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo  把 PyTorch 换成 NVIDIA 显卡版，分轨、识别会快很多。
echo  需要联网下载约 3 GB，几分钟到十几分钟。请先关掉 Kagami Studio。
echo.
nvidia-smi >nul 2>&1
if errorlevel 1 (
  echo  没检测到 NVIDIA 显卡（或显卡驱动没装），不用换，CPU 版也能用。
  echo.
  pause
  exit /b 1
)
pause
runtime\python.exe -m pip install --target runtime\Lib\site-packages --upgrade --no-deps --no-warn-script-location torch=={v} torchaudio=={v} --index-url {gpu}
if errorlevel 1 (
  echo.
  echo  安装失败，检查网络后再运行一次。没换成功也不影响使用（还是 CPU 版）。
) else (
  echo.
  echo  好了，重新打开 Kagami Studio 就会用显卡。
)
echo.
pause
"""

README = """Kagami Studio（给主唱 / 唱见的扒歌工作台）

一、运行
双击「Kagami Studio.exe」。会开一个独立窗口；窗口关掉，程序就退出了。
可以右键「Kagami Studio.exe」→ 发送到 → 桌面快捷方式，以后从桌面打开。
这个文件夹整个都要留着，别只拿走 exe。

二、快速上手
1. 拖歌进来：把歌（MP3 / WAV / FLAC 等）拖进窗口。
2. 一键扒歌：点页面上方的「一键扒歌」。它会依次识别速度、把速度应用到项目（网格和节拍器跟着歌走）、分轨（人声、鼓、贝斯、吉他、钢琴、其他）、分析人声音高线。
   当前在做哪一步、进度多少，都显示在窗口最下面的状态栏里。
3. 稳定速度：打开 Flex 编辑，在速度栏里横着拖选一段，点「取平均」，这一段的速度就稳定下来了（按需要做）。
4. 歌词：从音乐软件里复制歌词，粘贴到下方的「歌词」页。播放歌曲，每句开始唱时按 L 键，按顺序给歌词打点。
5. 音高线：下方的「音高线」页能看到原唱的音高。点左下角的录音键跟着唱，能对比自己唱的和原唱。

三、更多说明

【第一次用分析 / 分轨】
速度识别、分轨、和弦、人声音高线用到的 AI 模型，第一次用时会自动下载（需要联网，几十到几百 MB），之后就不用了。

【显卡】
默认用 CPU 算，任何电脑都能跑，分轨一首歌要几分钟。
有 NVIDIA 显卡的话，关掉程序后运行一次「启用显卡加速.bat」，会快很多。

【保存】
工程随时自动保存，关掉再打开会恢复。要存成文件用 Ctrl+S（保存）/ Ctrl+Shift+S（另存为），得到 .kagami 工程文件。

【更新】
打开软件时会自动检查新版本，有的话底部状态栏会问「要更新吗」：点「更新」在后台下载，下完点「现在重启」就换上了。
新版本万一打不开，会自动换回旧版本。偶尔需要重新下载完整包时，会给你下载页的链接。

【数据放在哪】
自动保存的工程、下载的模型、日志都在 %LOCALAPPDATA%\\KagamiStudio（删掉它就是清空）。
出问题时把 %LOCALAPPDATA%\\KagamiStudio\\logs\\server.log 发给作者。

【其他系统】
目前只有 Windows 版。在线许愿好心人把源码拉下来，编译 Mac / Linux 等其他系统的版本 🙏
源码：https://github.com/YvetteMirrori/kagami_studio
"""


def write_extras() -> None:
    print("\n== 6. 说明和显卡脚本 ==")
    v = torch_version()
    bat = GPU_BAT.replace("{v}", v).replace("{gpu}", TORCH_GPU)
    (OUT / "启用显卡加速.bat").write_bytes(bat.replace("\n", "\r\n").encode("utf-8"))
    (OUT / "使用说明.txt").write_bytes(("\ufeff" + README).replace("\n", "\r\n").encode("utf-8"))


def zip_dir(src: Path, target: Path, prefix: Path) -> None:
    target.unlink(missing_ok=True)
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for p in sorted(src.rglob("*")):
            if p.is_file():
                z.write(p, prefix / p.relative_to(src))
    print(f"{target}（{target.stat().st_size / 1024 / 1024:.1f} MB）")


def make_zip(notes: str = "") -> list[Path]:
    print("\n== 7. 压缩 ==")
    full = DIST / "KagamiStudio-win64.zip"
    zip_dir(OUT, full, Path("KagamiStudio"))
    # 自动更新用的小包：只有 app 文件夹（解压后直接就是 launcher.py 等）
    for old in DIST.glob("kagami-app-*.zip"):
        old.unlink()
    app = DIST / f"kagami-app-{VERSION}.zip"
    zip_dir(APP, app, Path("."))
    base = f"https://github.com/{REPO}/releases/download/v{VERSION}"
    latest = {
        "version": VERSION,
        "deps": deps_fingerprint(),
        "notes": notes,
        "app": {"url": f"{base}/{app.name}", "size": app.stat().st_size, "sha256": sha256(app)},
        "full": {"url": f"{base}/{full.name}", "size": full.stat().st_size, "sha256": sha256(full)},
    }
    (DIST / "latest.json").write_text(json.dumps(latest, ensure_ascii=False, indent=2), encoding="utf-8")
    return [DIST / "latest.json", app, full]


def release(files: list[Path], notes: str) -> None:
    print(f"\n== 8. 发布 v{VERSION} 到 GitHub Releases ==")
    run(["gh", "release", "create", f"v{VERSION}", *map(str, files), "--repo", REPO,
         "--title", f"Kagami Studio {VERSION}", "--notes", notes or f"Kagami Studio {VERSION}"])


def main() -> None:
    ap = argparse.ArgumentParser(description="打包 Kagami Studio Windows 版")
    ap.add_argument("--skip-web", action="store_true", help="不重新打包网页（用现有的 web/dist）")
    ap.add_argument("--skip-deps", action="store_true", help="不重装 Python 和依赖（用现有的 runtime）")
    ap.add_argument("--zip", action="store_true", help="打完压成 zip（完整包 + 自动更新用的小包 + latest.json）")
    ap.add_argument("--release", action="store_true", help="压缩后发布到 GitHub Releases（tag 是 v + desktop\\VERSION）")
    ap.add_argument("--notes", default="", help="这一版更新了什么（显示在更新提示和发布页上）")
    a = ap.parse_args()
    print(f"Kagami Studio {VERSION}")

    if not a.skip_web:
        build_web()
    if not a.skip_deps or not SITE.exists():
        setup_runtime()
        install_deps()
    copy_app()
    build_exe()
    write_extras()
    if a.zip or a.release:
        files = make_zip(a.notes)
        if a.release:
            release(files, a.notes)
    print(f"\n完成：{OUT}")


if __name__ == "__main__":
    main()
