"""内存墙。

重点钉住三件事：
  1. 跨平台读内存不抛异常（桌面版要同时在 Windows / Linux / macOS 上跑，
     这里没有 psutil，全靠 ctypes 和 /proc，任何一处写错都会让「设置」打不开）。
  2. 越限时的处置顺序：先优雅取消分轨任务，再兜底结束残留子进程，
     最后只剩主进程时**什么都不做** —— 自动把用户程序关掉是不可接受的。
  3. 冷却，避免子进程还没退出就被反复计数、反复触发。
"""

from __future__ import annotations

import os

import pytest

from app import memory


@pytest.fixture(autouse=True)
def _reset_wall(monkeypatch):
    """每个用例都从干净状态开始：内存墙默认关闭、没有冷却、没有回调。"""
    monkeypatch.setattr(memory, "_wall", memory.Wall())
    monkeypatch.setattr(memory, "_last_fire", 0.0)
    monkeypatch.setattr(memory, "_releaser", None)
    monkeypatch.setattr(memory, "_children", {})
    yield


# ---------------------------------------------------------------- 读内存


def test_system_memory_is_plausible():
    mem = memory.system_memory_mb()
    assert mem is not None, "这个平台读不到系统内存"
    total, avail = mem
    assert total > 0
    assert 0 <= avail <= total


def test_self_rss_is_positive():
    rss = memory.self_rss_mb()
    assert rss > 0, "读不到自己进程的内存"


def test_process_rss_of_self_matches():
    got = memory.process_rss_mb(os.getpid())
    assert got is not None
    assert got > 0


def test_process_rss_of_dead_pid_returns_none():
    # 999999 这种 PID 基本不可能存在；取不到必须是 None 而不是抛异常
    assert memory.process_rss_mb(999999) is None


# ---------------------------------------------------------------- 子进程登记


def test_track_and_untrack_child():
    memory.track_child(12345)
    assert 12345 in memory.child_pids()
    memory.untrack_child(12345)
    assert 12345 not in memory.child_pids()


def test_footprint_ignores_dead_children():
    """登记了但进程已经不在：计算占用时顺手清掉，不能算进总量。"""
    memory.track_child(999999)
    total = memory.footprint_mb()
    assert total >= memory.self_rss_mb() - 1
    assert 999999 not in memory.child_pids()


# ---------------------------------------------------------------- 上限设置


def test_set_limit_enables_wall():
    snap = memory.set_limit(2048, True)
    assert snap["wall"]["enabled"] is True
    assert snap["wall"]["limit_mb"] == 2048


def test_zero_limit_disables_wall():
    memory.set_limit(2048, True)
    snap = memory.set_limit(0, True)
    assert snap["wall"]["enabled"] is False


def test_enabled_false_disables_wall():
    snap = memory.set_limit(2048, False)
    assert snap["wall"]["enabled"] is False


def test_recommended_is_bounded():
    rec = memory.recommended_mb()
    total, _ = memory.system_memory_mb() or (8192.0, 0.0)
    assert memory.MIN_LIMIT_MB <= rec <= max(memory.MIN_LIMIT_MB, min(12288.0, total))


# ---------------------------------------------------------------- 越限处置


def test_disabled_wall_does_nothing(monkeypatch):
    called = []
    monkeypatch.setattr(memory, "footprint_mb", lambda: 99_999.0)
    memory.set_releaser(lambda: called.append(1) or 1)
    assert memory.check_once() is None
    assert called == []


def test_under_limit_does_nothing(monkeypatch):
    memory.set_limit(4096, True)
    monkeypatch.setattr(memory, "footprint_mb", lambda: 1000.0)
    assert memory.check_once() is None
    assert memory.snapshot()["wall"]["actions"] == 0


def test_over_limit_cancels_jobs_first(monkeypatch):
    """越限且还有在跑的任务：走优雅取消，不能直接杀进程。"""
    memory.set_limit(1000, True)
    monkeypatch.setattr(memory, "footprint_mb", lambda: 2000.0)
    memory.set_releaser(lambda: 2)

    msg = memory.check_once()
    assert msg is not None
    assert "取消 2 个分轨任务" in msg
    assert memory.snapshot()["wall"]["actions"] == 1


def test_over_limit_kills_leftover_children(monkeypatch):
    """没有在跑的任务，但有登记着的子进程：兜底结束它们。"""
    memory.set_limit(1000, True)
    monkeypatch.setattr(memory, "footprint_mb", lambda: 2000.0)
    memory.set_releaser(lambda: 0)
    memory.track_child(999998)
    killed = []
    monkeypatch.setattr(memory, "terminate_pid", lambda pid: killed.append(pid) or True)

    msg = memory.check_once()
    assert msg is not None
    assert "结束 1 个残留子进程" in msg
    assert killed == [999998]
    assert memory.child_pids() == []


def test_over_limit_without_children_does_nothing(monkeypatch):
    """只剩主进程时不动手 —— 自动结束主进程等于替用户关程序。"""
    memory.set_limit(1000, True)
    monkeypatch.setattr(memory, "footprint_mb", lambda: 2000.0)
    memory.set_releaser(lambda: 0)
    called = []
    monkeypatch.setattr(memory, "terminate_pid", lambda pid: called.append(pid) or True)

    msg = memory.check_once()
    assert msg is not None
    assert "没有可结束的子进程" in msg
    assert called == []


def test_cooldown_prevents_repeat(monkeypatch):
    """触发一次之后要等冷却，否则每 2 秒都会重复取消一遍。"""
    memory.set_limit(1000, True)
    monkeypatch.setattr(memory, "footprint_mb", lambda: 2000.0)
    memory.set_releaser(lambda: 1)

    assert memory.check_once() is not None
    assert memory.check_once() is None
    assert memory.snapshot()["wall"]["actions"] == 1


# ---------------------------------------------------------------- 快照


def test_snapshot_shape():
    snap = memory.snapshot()
    for key in ("total_mb", "available_mb", "self_mb", "children", "footprint_mb", "wall"):
        assert key in snap
    wall = snap["wall"]
    for key in ("enabled", "limit_mb", "recommended_mb", "actions", "last_action", "history"):
        assert key in wall
    assert isinstance(snap["children"], list)
