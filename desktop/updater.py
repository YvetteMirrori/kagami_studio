"""桌面版自动更新（只在打包好的 Windows 版里用，开发环境没有这些接口）。

发版（desktop/build.py --release）时 GitHub Releases 上有三个文件：
    latest.json                 最新版本号、依赖指纹、两个包的地址和 SHA-256
    kagami-app-<版本>.zip       只有 app\\ 文件夹（程序和网页，几 MB）
    KagamiStudio-win64.zip      完整包（带 Python 和 PyTorch，几百 MB）

流程：
1. 软件打开后在后台读 latest.json，比本地 app\\version.json 新就在状态栏问「要更新吗」
2. 依赖（Python、PyTorch 等）没变：点「更新」下载小包、校验、解压到 app.new\\，写 .ready
   依赖变了：只能去发布页下载完整包
3. 点「现在重启」：关窗口、退出，由「Kagami Studio.exe」在启动 Python 之前把 app.new 换成 app（旧的留成 app.old）
4. 新版本启动成功后删掉 app.old；没启动成功的话，下次打开时 exe 自动换回旧版
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import threading
import urllib.request
import zipfile
from pathlib import Path
from typing import Callable

from fastapi import APIRouter, HTTPException

REPO = "YvetteMirrori/kagami_studio"
UPDATE_URL = os.environ.get("KAGAMI_UPDATE_URL", f"https://github.com/{REPO}/releases/latest/download/latest.json")
RELEASES_PAGE = f"https://github.com/{REPO}/releases/latest"

HERE = Path(__file__).resolve().parent  # app\
ROOT = HERE.parent  # 解压出来的那个文件夹
NEW = ROOT / "app.new"


def local_version() -> dict:
    try:
        return json.loads((HERE / "version.json").read_text(encoding="utf-8"))
    except Exception:
        return {"version": "0.0.0", "deps": ""}


def _ver(v: str) -> tuple[int, ...]:
    try:
        return tuple(int(x) for x in v.strip().lstrip("v").split("."))
    except ValueError:
        return (0,)


class Updater:
    def __init__(self, restart: Callable[[], None]):
        self.restart_cb = restart
        self.local = local_version()
        self.state = "idle"  # idle / checking / latest / available / full / downloading / ready / error
        self.latest: dict = {}
        self.progress = 0.0
        self.error = ""
        self._lock = threading.Lock()

    # —— 启动后在后台检查 ——
    def check_async(self) -> None:
        threading.Thread(target=self.check, daemon=True).start()

    def check(self) -> None:
        self.state = "checking"
        try:
            with urllib.request.urlopen(UPDATE_URL, timeout=15) as r:
                latest = json.load(r)
        except Exception as e:  # 没网、仓库没开放、还没发过版：当作没有更新
            print("检查更新失败：", e, flush=True)
            self.state = "latest"
            return
        self.latest = latest

        # 发布通道必须一致才考虑更新。
        #
        # 历史原因：早前发过一个标着 v1.0.0 的 release，后来版本方案改回 0.x。
        # 那个 release 的 latest.json 里没有 channel 字段，读出来是 ""，
        # 和本地的 "alpha" 不一致 —— 于是 0.2.x 的用户不会被提示「更新到 1.0.0」，
        # 也就不会发生一次实质上的降级。等旧版本下架后，这个字段继续用来
        # 隔离以后可能出现的 beta / stable 两条线。
        remote_channel = latest.get("channel") or ""
        local_channel = self.local.get("channel") or ""
        if remote_channel != local_channel:
            print(
                "检查更新：发布通道不一致，忽略。",
                f"本地 {local_channel or '(无)'} vs 远端 {remote_channel or '(无)'}",
                flush=True,
            )
            self.state = "latest"
            return

        if _ver(latest.get("version", "0")) <= _ver(self.local.get("version", "0")):
            self.state = "latest"
        elif latest.get("deps") != self.local.get("deps"):
            self.state = "full"  # Python / PyTorch 等变了，小包换不了
        elif (NEW / ".ready").exists() and json.loads((NEW / "version.json").read_text(encoding="utf-8")).get("version") == latest["version"]:
            self.state = "ready"  # 上次下好了还没重启
        else:
            self.state = "available"
        print("检查更新：", self.state, latest.get("version"), flush=True)

    # —— 下载小包 ——
    def download_async(self) -> None:
        with self._lock:
            if self.state not in ("available", "error"):
                return
            self.state = "downloading"
            self.progress = 0.0
        threading.Thread(target=self._download, daemon=True).start()

    def _download(self) -> None:
        info = self.latest.get("app", {})
        tmp = ROOT / "app.download"
        try:
            with urllib.request.urlopen(info["url"], timeout=30) as r, open(tmp, "wb") as f:
                total = int(r.headers.get("Content-Length") or info.get("size") or 0)
                got = 0
                h = hashlib.sha256()
                while chunk := r.read(256 * 1024):
                    f.write(chunk)
                    h.update(chunk)
                    got += len(chunk)
                    if total:
                        self.progress = got / total
            if h.hexdigest() != info.get("sha256"):
                raise RuntimeError("下载的文件校验不对（可能没下完整），请重试")
            shutil.rmtree(NEW, ignore_errors=True)
            with zipfile.ZipFile(tmp) as z:
                z.extractall(NEW)
            if not (NEW / "launcher.py").exists():
                raise RuntimeError("更新包内容不对")
            (NEW / ".ready").write_text(self.latest["version"], encoding="utf-8")
            self.state = "ready"
        except Exception as e:
            print("下载更新失败：", e, flush=True)
            shutil.rmtree(NEW, ignore_errors=True)
            self.error = str(e) or type(e).__name__
            self.state = "error"
        finally:
            tmp.unlink(missing_ok=True)

    def status(self) -> dict:
        return {
            "state": self.state,
            "current": self.local.get("version"),
            "version": self.latest.get("version"),
            "notes": self.latest.get("notes", ""),
            "size": self.latest.get("app", {}).get("size"),
            "fullSize": self.latest.get("full", {}).get("size"),
            "page": RELEASES_PAGE,
            "progress": round(self.progress, 3),
            "error": self.error,
        }


def make_router(updater: Updater) -> APIRouter:
    router = APIRouter(prefix="/api/app")

    @router.get("/info")
    def info():
        return {"desktop": True, "version": updater.local.get("version")}

    @router.get("/update")
    def update_status():
        return updater.status()

    @router.post("/update")
    def update_start():
        updater.download_async()
        return updater.status()

    @router.post("/restart")
    def restart():
        if updater.state != "ready":
            raise HTTPException(409, "更新还没下载好")
        updater.restart_cb()
        return {"ok": True}

    return router


def confirm_started() -> None:
    """新版本正常启动了：去掉「待确认」标记，删掉旧版本"""
    pending = HERE / ".pending"
    if pending.exists():
        pending.unlink(missing_ok=True)
        print("更新成功，删除旧版本", flush=True)
    for d in ("app.old", "app.bad"):
        shutil.rmtree(ROOT / d, ignore_errors=True)
