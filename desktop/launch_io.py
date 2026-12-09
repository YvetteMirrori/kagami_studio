"""启动器里所有和操作系统相关的部分。

`launcher.py` 只管业务流程（起后端、开窗口、等窗口关闭、退出），
凡是碰平台差异的都收在这个模块里，这样两端只有一处需要改。

支持 Windows / Linux。macOS 没有实现 —— 代码里会走到 Linux 分支，
弹窗和找浏览器大概率能用，但没有验证过，别当成已支持。
"""

from __future__ import annotations

import ctypes
import os
import shutil
import subprocess
import sys
import webbrowser
from pathlib import Path

APP_NAME = "Kagami Studio"

IS_WIN = sys.platform == "win32"
IS_LINUX = sys.platform.startswith("linux")
IS_MAC = sys.platform == "darwin"


# ───────────────────────────── 数据目录 ─────────────────────────────

def data_dir() -> Path:
    """用户数据放哪。

    Windows  : %LOCALAPPDATA%\\KagamiStudio
    Linux    : $XDG_DATA_HOME/KagamiStudio（默认 ~/.local/share/KagamiStudio）
    KAGAMI_DATA_DIR 可以覆盖（测试用，或者便携模式）。
    """
    override = os.environ.get("KAGAMI_DATA_DIR")
    if override:
        return Path(override)

    if IS_WIN:
        base = os.environ.get("LOCALAPPDATA") or str(Path.home())
        return Path(base) / "KagamiStudio"

    base = os.environ.get("XDG_DATA_HOME") or str(Path.home() / ".local" / "share")
    return Path(base) / "KagamiStudio"


# ───────────────────────────── 弹窗 ─────────────────────────────

def message(text: str, error: bool = False) -> None:
    """弹一个提示框，阻塞到用户点确定。

    Windows 用 MessageBoxW。
    Linux 依次试 zenity / kdialog / xmessage，都没有就写到 stderr ——
    从终端启动时至少能看到错误，而不是静默什么也不发生。
    """
    if IS_WIN:
        flags = 0x10 if error else 0x40  # MB_ICONERROR / MB_ICONINFORMATION
        try:
            ctypes.windll.user32.MessageBoxW(None, text, APP_NAME, flags)
            return
        except Exception:
            pass  # 落到下面用 stderr

    icon = "error" if error else "info"
    for cmd in (
        ["zenity", f"--{icon}", "--no-wrap", "--title", APP_NAME, "--text", text],
        ["kdialog", "--title", APP_NAME, "--error" if error else "--msgbox", text],
        ["xmessage", "-center", "-title", APP_NAME, text],
    ):
        if shutil.which(cmd[0]):
            try:
                subprocess.run(cmd, check=False)
                return
            except Exception:
                continue

    print(f"[{APP_NAME}] {text}", file=sys.stderr, flush=True)


# ───────────────────────────── 找浏览器 ─────────────────────────────

def find_browser() -> str | None:
    """找一个支持 `--app=` 独立窗口模式的 Chromium 系浏览器。

    Windows：Edge（系统自带）优先，其次 Chrome。
    Linux：按 PATH 找常见的几个。**必须是 Chromium 系** —— Firefox 不支持
    `--app=`，写进列表里反而会在启动时打开普通标签页，看起来像没生效。
    """
    if IS_WIN:
        roots = [os.environ.get(k) for k in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")]
        names = [r"Microsoft\Edge\Application\msedge.exe", r"Google\Chrome\Application\chrome.exe"]
        for name in names:
            for root in roots:
                if root and (p := Path(root) / name).is_file():
                    return str(p)
        return None

    for name in (
        "microsoft-edge",
        "google-chrome",
        "google-chrome-stable",
        "chromium",
        "chromium-browser",
        "brave-browser",
        "vivaldi-stable",
    ):
        if p := shutil.which(name):
            return p
    return None


def has_browser() -> bool:
    return find_browser() is not None


# ───────────────────────────── 开窗口 ─────────────────────────────

def open_window(url: str, data: Path) -> subprocess.Popen | None:
    """用独立应用窗口打开。返回浏览器进程（用来等它退出）；没有浏览器返回 None。"""
    exe = find_browser()
    if not exe:
        webbrowser.open(url)
        return None

    args = [
        exe,
        f"--app={url}",
        f"--user-data-dir={data / 'browser'}",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-mode",
        "--window-size=1440,900",
    ]
    if IS_LINUX:
        # 让窗口管理器能按名字认出来（任务栏图标 / 分组）。
        # 不加的话 X11 下显示的是 Chromium 自己的 icon 和 WM_CLASS。
        args.append(f"--class={APP_NAME.replace(' ', '')}")

    kwargs: dict = {}
    if IS_WIN:
        kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW
    return subprocess.Popen(args, **kwargs)


# ───────────────────────────── 关窗口 ─────────────────────────────

def close_windows(pid: int) -> None:
    """请浏览器关掉它的窗口。

    Windows：给窗口发 WM_CLOSE，和点右上角 × 一样，浏览器会先问「要保存吗」。
    Linux：没有等价的跨工具包办法（要发 WM_DELETE_WINDOW 得依赖 X11 库），
           这里退化成正向 SIGTERM。Chromium 收到 SIGTERM 会自己走退出流程，
           但不保证弹「未保存」确认 —— 好在工程是实时自动保存的，影响很小。
    """
    if IS_WIN:
        try:
            user32 = ctypes.windll.user32
            proc = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)

            def each(hwnd, _):
                owner = ctypes.c_ulong()
                user32.GetWindowThreadProcessId(ctypes.c_void_p(hwnd), ctypes.byref(owner))
                if owner.value == pid and user32.IsWindowVisible(ctypes.c_void_p(hwnd)):
                    user32.PostMessageW(ctypes.c_void_p(hwnd), 0x0010, 0, 0)  # WM_CLOSE
                return True

            user32.EnumWindows(proc(each), 0)
            return
        except Exception:
            pass  # 落到下面尝试通用办法

    try:
        os.kill(pid, 15)  # SIGTERM
    except Exception:
        pass


# ───────────────────────────── 重启 ─────────────────────────────

def relaunch_command(exe_dir: Path) -> list[str] | None:
    """更新装好后重启自己用的命令。

    Windows：可执行文件在安装根目录下（Kagami Studio.exe），它会先做
             app.new → app 的替换再启动 Python。
    Linux：没有 exe，直接用自己的解释器再跑一次 launcher.py。
    """
    if IS_WIN:
        exe = exe_dir / "Kagami Studio.exe"
        return [str(exe)] if exe.is_file() else None

    script = exe_dir / "app" / "launcher.py"
    if script.is_file():
        return [sys.executable, str(script)]
    return None


def detach_kwargs() -> dict:
    """让重启出来的进程不跟着当前进程一起退出。"""
    if IS_WIN:
        return {"creationflags": subprocess.DETACHED_PROCESS}
    return {"start_new_session": True}
