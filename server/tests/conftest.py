"""测试用的公共夹具。

原则：
  · 不碰模型文件的测试必须能在 CI 里跑（模型 1.1 GB，不进仓库）
  · 需要模型的测试用 @pytest.mark.golden 标出来，没模型时自动 skip
"""

from __future__ import annotations

import os
from pathlib import Path

import pytest

SERVER_DIR = Path(__file__).resolve().parent.parent


def has_model(name: str) -> bool:
    """模型在不在。测试和线上走同一套查找逻辑（model_paths）。"""
    from app.model_paths import has_model as _has

    return _has(name)


def require_model(name: str) -> None:
    """没模型就 skip，而不是 fail —— 本地跑测试不该要求先下载 1 GB。"""
    if not has_model(name):
        pytest.skip(f"缺少模型 {name}（模型不进仓库，见 docs/THIRD-PARTY-NOTICES.md）")


@pytest.fixture(scope="session")
def server_dir() -> Path:
    return SERVER_DIR


@pytest.fixture(autouse=True)
def _clean_model_env(monkeypatch):
    """每个测试都从「没有 KAGAMI_MODELS」开始，避免测试之间互相污染。"""
    monkeypatch.delenv("KAGAMI_MODELS", raising=False)
    yield


@pytest.fixture
def fake_models(tmp_path: Path, monkeypatch):
    """造一个假的模型目录，用于测路径查找逻辑。"""

    def _make(*names: str) -> Path:
        d = tmp_path / "models"
        d.mkdir(exist_ok=True)
        for n in names:
            (d / n).write_bytes(b"not a real model")
        monkeypatch.setenv("KAGAMI_MODELS", str(d))
        return d

    return _make


@pytest.fixture(scope="session")
def is_ci() -> bool:
    return os.environ.get("KAGAMI_CI") == "1"
