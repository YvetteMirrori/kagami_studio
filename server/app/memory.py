"""内存墙：读系统空余内存与本程序占用，超过上限时结束自己的子进程。

为什么需要它：分轨和音高这两条路径的内存峰值很高（六轨分轨实测把服务进程从
1.8 GB 推到 6 GB 以上），机器内存小的用户在跑长歌时会撞到系统上限，表现是整个
系统卡死。分轨已经改到子进程里跑，子进程退出就能把内存整块还给系统 —— 这个模块
做的就是在占用越过用户设定的上限时，主动触发那次回收。

只处理**本程序自己启动的进程**（分轨 worker），不碰任何别的程序：
  · 优雅路径：给正在跑的分轨任务置取消标志，由 separate.py 自己 terminate 子进程
  · 兜底路径：直接 terminate 已登记但任务已不在跑的子进程
  · 主进程自己超标时不做任何事 —— 强行结束主进程等于把程序关掉，不该由这里决定

不引入 psutil：桌面版依赖是锁死版本的，多一个包就要多做一次跨平台验证。
Windows 用 kernel32 / psapi 的 API，Linux 读 /proc，macOS 退回调 ps。
"""

from __future__ import annotations

import os
import sys
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field

MB = 1048576.0

#: 检查间隔（秒）。2 秒足够及时，又不会让读内存本身变成负担。
TICK = 2.0
#: 触发一次回收后，等这么久再考虑下一次，避免子进程还没退就被反复计数。
COOLDOWN = 8.0
#: 给「关于 → 设置」推荐值的下限，防止在 2 GB 机器上算出个 512 MB 的荒唐值
MIN_LIMIT_MB = 512.0


# ───────────────────────────── 读内存 ─────────────────────────────


def system_memory_mb() -> tuple[float, float] | None:
    """(总量, 空余)，单位 MB。取不到返回 None。

    「空余」在 Linux 上用 MemAvailable（已扣掉不可回收的缓存），
    在 Windows 上用 ullAvailPhys —— 两者都接近「现在还能分配多少」。
    """
    try:
        if os.name == "nt":
            import ctypes
            from ctypes import wintypes

            class MEMORYSTATUSEX(ctypes.Structure):
                _fields_ = [
                    ("dwLength", wintypes.DWORD),
                    ("dwMemoryLoad", wintypes.DWORD),
                    ("ullTotalPhys", ctypes.c_ulonglong),
                    ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong),
                    ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong),
                    ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]

            k32 = ctypes.WinDLL("kernel32", use_last_error=True)
            k32.GlobalMemoryStatusEx.argtypes = [ctypes.POINTER(MEMORYSTATUSEX)]
            k32.GlobalMemoryStatusEx.restype = wintypes.BOOL
            st = MEMORYSTATUSEX()
            st.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
            if k32.GlobalMemoryStatusEx(ctypes.byref(st)):
                return (st.ullTotalPhys / MB, st.ullAvailPhys / MB)
            return None

        # Linux / 其它有 /proc 的系统
        total = avail = None
        with open("/proc/meminfo", encoding="ascii") as f:
            for line in f:
                if line.startswith("MemTotal:"):
                    total = int(line.split()[1]) / 1024.0
                elif line.startswith("MemAvailable:"):
                    avail = int(line.split()[1]) / 1024.0
                if total is not None and avail is not None:
                    break
        if total is not None and avail is not None:
            return (total, avail)
    except Exception:
        pass
    return _system_memory_ps()


def _system_memory_ps() -> tuple[float, float] | None:
    """macOS 等没有 /proc 也没有 Win32 API 的兜底：解析 ps 的输出。"""
    try:
        import subprocess

        if sys.platform == "darwin":
            out = subprocess.run(["sysctl", "-n", "hw.memsize"], capture_output=True, text=True, timeout=5)
            total = int(out.stdout.strip()) / MB
            vm = subprocess.run(["vm_stat"], capture_output=True, text=True, timeout=5).stdout
            page = 4096.0
            free = 0.0
            for line in vm.splitlines():
                if line.startswith("Pages free:") or line.startswith("Pages inactive:"):
                    num = line.split(":")[1].strip().rstrip(".").replace(".", "")
                    free += float(num) * page
            return (total, free / MB)
    except Exception:
        pass
    return None


def process_rss_mb(pid: int) -> float | None:
    """指定进程的常驻内存（MB）。进程不存在或取不到返回 None。"""
    try:
        if os.name == "nt":
            return _win_rss(pid)
        # Linux: /proc/<pid>/statm 的第二列是常驻页数
        if os.path.isdir("/proc"):
            with open(f"/proc/{pid}/statm", encoding="ascii") as f:
                fields = f.read().split()
            return int(fields[1]) * os.sysconf("SC_PAGE_SIZE") / MB
        import subprocess

        out = subprocess.run(["ps", "-o", "rss=", "-p", str(pid)], capture_output=True, text=True, timeout=5)
        text = out.stdout.strip()
        return int(text) / 1024.0 if text else None
    except Exception:
        return None


def _win_rss(pid: int) -> float | None:
    import ctypes
    from ctypes import wintypes

    class PMC(ctypes.Structure):
        _fields_ = [
            ("cb", wintypes.DWORD),
            ("PageFaultCount", wintypes.DWORD),
            ("PeakWorkingSetSize", ctypes.c_size_t),
            ("WorkingSetSize", ctypes.c_size_t),
            ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
            ("QuotaPagedPoolUsage", ctypes.c_size_t),
            ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
            ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
            ("PagefileUsage", ctypes.c_size_t),
            ("PeakPagefileUsage", ctypes.c_size_t),
        ]

    PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    psapi = ctypes.WinDLL("psapi", use_last_error=True)
    k32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    k32.OpenProcess.restype = wintypes.HANDLE
    k32.CloseHandle.argtypes = [wintypes.HANDLE]
    psapi.GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.POINTER(PMC), wintypes.DWORD]
    psapi.GetProcessMemoryInfo.restype = wintypes.BOOL

    handle = k32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not handle:
        return None
    try:
        pmc = PMC()
        pmc.cb = ctypes.sizeof(PMC)
        if psapi.GetProcessMemoryInfo(handle, ctypes.byref(pmc), pmc.cb):
            return pmc.WorkingSetSize / MB
        return None
    finally:
        k32.CloseHandle(handle)


def self_rss_mb() -> float:
    """当前进程的常驻内存（MB）。取不到返回 -1。"""
    got = process_rss_mb(os.getpid())
    return got if got is not None else -1.0


def terminate_pid(pid: int) -> bool:
    """结束一个进程。只用于本程序自己登记过的子进程。"""
    try:
        if os.name == "nt":
            import ctypes
            from ctypes import wintypes

            PROCESS_TERMINATE = 0x0001
            k32 = ctypes.WinDLL("kernel32", use_last_error=True)
            k32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
            k32.OpenProcess.restype = wintypes.HANDLE
            k32.TerminateProcess.argtypes = [wintypes.HANDLE, wintypes.UINT]
            k32.TerminateProcess.restype = wintypes.BOOL
            k32.CloseHandle.argtypes = [wintypes.HANDLE]
            h = k32.OpenProcess(PROCESS_TERMINATE, False, pid)
            if not h:
                return False
            try:
                return bool(k32.TerminateProcess(h, 1))
            finally:
                k32.CloseHandle(h)
        os.kill(pid, 9)
        return True
    except Exception:
        return False


# ───────────────────────────── 子进程登记 ─────────────────────────────
#
# 只登记本程序自己启动的进程（目前是分轨 worker）。不遍历进程树：
# 遍历要枚举全系统进程并反推父子关系，各平台做法都不一样，收益却只是多覆盖
# 一个「本程序不会创建的进程」。

_children: dict[int, float] = {}
_children_lock = threading.Lock()


def track_child(pid: int) -> None:
    with _children_lock:
        _children[pid] = time.time()


def untrack_child(pid: int) -> None:
    with _children_lock:
        _children.pop(pid, None)


def child_pids() -> list[int]:
    with _children_lock:
        return list(_children)


# ───────────────────────────── 内存墙 ─────────────────────────────


@dataclass
class Wall:
    """内存墙的运行时状态。值由前端推送，不落盘（跟随界面设置走 localStorage）。"""

    enabled: bool = False
    limit_mb: float = 0.0
    actions: int = 0
    last_action: str = ""
    last_action_at: float = 0.0
    history: list[str] = field(default_factory=list)

    def arm(self, limit_mb: float, enabled: bool) -> None:
        self.limit_mb = max(0.0, float(limit_mb))
        self.enabled = bool(enabled and self.limit_mb > 0)


_wall = Wall()
_releaser: Callable[[], int] | None = None
_last_fire = 0.0


def set_limit(limit_mb: float, enabled: bool) -> dict:
    """设置上限。limit_mb <= 0 或 enabled=False 都等于关闭。"""
    _wall.arm(limit_mb, enabled)
    print(f"[mem] 内存墙 {'开启' if _wall.enabled else '关闭'}  上限 {_wall.limit_mb:.0f} MB", flush=True)
    return snapshot()


def set_releaser(fn: Callable[[], int]) -> None:
    """注册「释放内存」回调，由 main.py 接到分轨模块上。返回被取消的任务数。"""
    global _releaser
    _releaser = fn


def recommended_mb() -> float:
    """推荐上限。

    按「总内存的一半，最多 12 GB」来给：这个程序的内存峰值主要来自分轨
    （六轨约 3–4 GB，高质量四子模型更高），给一半已经足够宽裕；
    封顶 12 GB 是为了在 32 GB / 64 GB 的大机器上不让「上限」形同虚设 ——
    实测那次把 32 GB 吃干的情况就是没有上限时一路涨上去的。
    """
    mem = system_memory_mb()
    if not mem:
        return 4096.0
    total, _ = mem
    return max(MIN_LIMIT_MB, min(12288.0, total * 0.5))


def footprint_mb() -> float:
    """本程序的占用：主进程 + 已登记且还活着的子进程。"""
    total = max(0.0, self_rss_mb())
    for pid in child_pids():
        rss = process_rss_mb(pid)
        if rss is None:
            untrack_child(pid)
        else:
            total += rss
    return total


def _record(action: str) -> None:
    _wall.actions += 1
    _wall.last_action = action
    _wall.last_action_at = time.time()
    _wall.history.insert(0, action)
    del _wall.history[8:]
    print(f"[mem] {action}", flush=True)


def snapshot() -> dict:
    """给前端的一份完整状态。"""
    mem = system_memory_mb()
    total, avail = (mem if mem else (0.0, 0.0))
    kids = []
    for pid in child_pids():
        rss = process_rss_mb(pid)
        if rss is None:
            untrack_child(pid)
        else:
            kids.append({"pid": pid, "rss_mb": round(rss, 1)})
    self_mb = self_rss_mb()
    return {
        "total_mb": round(total, 1),
        "available_mb": round(avail, 1),
        "self_mb": round(max(0.0, self_mb), 1),
        "children": kids,
        "footprint_mb": round(max(0.0, self_mb) + sum(k["rss_mb"] for k in kids), 1),
        "wall": {
            "enabled": _wall.enabled,
            "limit_mb": round(_wall.limit_mb, 1),
            "recommended_mb": round(recommended_mb(), 1),
            "actions": _wall.actions,
            "last_action": _wall.last_action,
            "last_action_at": _wall.last_action_at,
            "history": list(_wall.history),
        },
    }


def check_once() -> str | None:
    """检查一次。越过上限时触发回收，返回做了什么；没做事返回 None。"""
    global _last_fire

    if not _wall.enabled or _wall.limit_mb <= 0:
        return None
    if time.time() - _last_fire < COOLDOWN:
        return None

    used = footprint_mb()
    if used <= _wall.limit_mb:
        return None

    _last_fire = time.time()

    # 优先走优雅路径：置取消标志，由分轨模块自己收尾（它会 terminate 子进程并清理临时目录）
    cancelled = _releaser() if _releaser else 0
    if cancelled:
        msg = f"占用 {used:.0f} MB 超过上限 {_wall.limit_mb:.0f} MB，已取消 {cancelled} 个分轨任务"
        _record(msg)
        return msg

    # 没有在跑的任务，但还有登记着的子进程：直接结束（可能是卡死的 worker）
    pids = child_pids()
    killed = 0
    for pid in pids:
        if terminate_pid(pid):
            killed += 1
        untrack_child(pid)
    if killed:
        msg = f"占用 {used:.0f} MB 超过上限 {_wall.limit_mb:.0f} MB，已结束 {killed} 个残留子进程"
        _record(msg)
        return msg

    # 只剩主进程 —— 这里不动手。结束主进程等于替用户关程序，不该由自动逻辑决定。
    msg = f"占用 {used:.0f} MB 超过上限 {_wall.limit_mb:.0f} MB，但没有可结束的子进程"
    _record(msg)
    return msg


async def guard_loop() -> None:
    """后台检查循环，由 main.py 的 lifespan 启动一次。"""
    import asyncio

    while True:
        try:
            await asyncio.sleep(TICK)
            check_once()
        except asyncio.CancelledError:
            raise
        except Exception as e:  # noqa: BLE001 - 监控线程不能因为一次异常就死掉
            print(f"[mem] 检查失败: {type(e).__name__}: {e}", flush=True)
