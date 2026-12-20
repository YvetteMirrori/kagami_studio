"""自动更新的版本判断。

重点钉住两件事：
  1. 版本号比较（`_ver`）—— 写错会导致永远不更新，或者每月弹一次同样的更新。
  2. **发布通道隔离** —— 2026-12-06 发过一个标着 v1.0.0 的 release，
     后来版本方案改回 0.x。那个 release 的 latest.json 里没有 `channel` 字段，
     所以 0.2.x 的用户不能被提示「更新到 1.0.0」（那其实是一次降级）。

第 2 条是这次「隔离原始项目」的核心，最容易被以后的人误删，所以单独测。
"""

from __future__ import annotations

import io
import json

import pytest
import updater as up

# ---------------------------------------------------------------- 版本比较

@pytest.mark.parametrize(
    "a,b,expected",
    [
        ("0.2.3", "0.2.2", True),
        ("0.2.2", "0.2.3", False),
        ("0.2.3", "0.2.3", False),  # 相等不算「有更新」
        ("v0.2.3", "0.2.3", False),  # 带不带 v 都一样
        ("0.10.0", "0.9.0", True),  # 按数字比，不是按字符串
        ("1.0.0", "0.2.3", True),
    ],
)
def test_version_greater(a, b, expected):
    assert (up._ver(a) > up._ver(b)) is expected


def test_version_parsing_is_numeric():
    """字符串比较会把 "0.10.0" 判成小于 "0.9.0"，必须按整数段比。"""
    assert up._ver("0.10.0") == (0, 10, 0)
    assert up._ver("v1.2.3") == (1, 2, 3)


def test_version_garbage_does_not_raise():
    assert up._ver("not-a-version") == (0,)


# ---------------------------------------------------------------- 通道隔离

def _make_updater(tmp_path, monkeypatch, local: dict):
    """造一个 Updater，本地版本固定，不碰真实文件系统。"""
    monkeypatch.setattr(up, "HERE", tmp_path)
    monkeypatch.setattr(up, "NEW", tmp_path / "app.new")
    monkeypatch.setattr(up, "local_version", lambda: local)
    return up.Updater(lambda: None)


def _fake_fetch(monkeypatch, payload: dict):
    body = json.dumps(payload).encode("utf-8")

    class _Resp(io.BytesIO):
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    monkeypatch.setattr(up.urllib.request, "urlopen", lambda *a, **k: _Resp(body))


def test_legacy_release_without_channel_is_ignored(tmp_path, monkeypatch):
    """**这是隔离 v1.0.0 的回归测试。**

    旧 release 的 latest.json 里没有 channel 字段 → 读出来是 ""，
    和本地的 "alpha" 不一致 → 直接当「已是最新」，绝不提示更新。
    """
    u = _make_updater(tmp_path, monkeypatch, {"version": "0.2.3", "deps": "d1", "channel": "alpha"})
    _fake_fetch(monkeypatch, {"version": "1.0.0", "deps": "d0"})  # 老版 latest.json
    u.check()
    assert u.state == "latest"


def test_channel_mismatch_is_ignored(tmp_path, monkeypatch):
    u = _make_updater(tmp_path, monkeypatch, {"version": "0.2.3", "deps": "d1", "channel": "alpha"})
    _fake_fetch(monkeypatch, {"version": "1.0.0", "deps": "d1", "channel": "stable"})
    u.check()
    assert u.state == "latest"


def test_same_channel_newer_version_is_offered(tmp_path, monkeypatch):
    """同通道的新版本仍然要正常提示。"""
    u = _make_updater(tmp_path, monkeypatch, {"version": "0.2.3", "deps": "d1", "channel": "alpha"})
    _fake_fetch(monkeypatch, {"version": "0.2.4", "deps": "d1", "channel": "alpha"})
    u.check()
    assert u.state == "available"
    assert u.latest["version"] == "0.2.4"


def test_same_channel_older_version_is_latest(tmp_path, monkeypatch):
    u = _make_updater(tmp_path, monkeypatch, {"version": "0.2.3", "deps": "d1", "channel": "alpha"})
    _fake_fetch(monkeypatch, {"version": "0.2.2", "deps": "d1", "channel": "alpha"})
    u.check()
    assert u.state == "latest"


def test_deps_change_requires_full_package(tmp_path, monkeypatch):
    """依赖指纹变了，小包换不了，要提示下完整包。"""
    u = _make_updater(tmp_path, monkeypatch, {"version": "0.2.3", "deps": "d1", "channel": "alpha"})
    _fake_fetch(monkeypatch, {"version": "0.2.4", "deps": "d2", "channel": "alpha"})
    u.check()
    assert u.state == "full"


def test_network_failure_is_not_an_error(tmp_path, monkeypatch):
    """没网、仓库私有、还没发过版 —— 都要安静地当「已是最新」。"""
    u = _make_updater(tmp_path, monkeypatch, {"version": "0.2.3", "deps": "d1", "channel": "alpha"})

    def _boom(*a, **k):
        raise OSError("no network")

    monkeypatch.setattr(up.urllib.request, "urlopen", _boom)
    u.check()
    assert u.state == "latest"
    assert u.error == ""
