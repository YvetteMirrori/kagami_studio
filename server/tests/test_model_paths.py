"""模型路径查找。

这一块看着无聊，但它曾经导致过一次真实故障：
模型从 `app/server/` 搬到 `runtime/models/` 之后，只有 separate.py 认
KAGAMI_MODELS，另外三个模型仍是硬编码路径，结果「和弦识别」在打包版里
悄悄退回了 PyTorch 分支，报 `No module named 'torch'`。

所以这几个函数的语义值得钉住。
"""

from __future__ import annotations

from pathlib import Path

from app.model_paths import has_model, model_dir, model_path


def test_defaults_to_server_dir(server_dir: Path):
    """没有 KAGAMI_MODELS 时，回退到 server/（从源码跑的情形）。"""
    assert model_dir() == server_dir
    assert model_path("btc_chords.onnx") == server_dir / "btc_chords.onnx"


def test_honours_kagami_models(fake_models):
    """打包版由启动器把 KAGAMI_MODELS 指到 runtime/models/。"""
    d = fake_models("btc_chords.onnx")
    assert model_dir() == d
    assert model_path("btc_chords.onnx") == d / "btc_chords.onnx"


def test_ignores_nonexistent_dir(monkeypatch, server_dir: Path):
    """环境变量指向一个不存在的目录时不能崩，要回退。

    这条很实用：用户只拷了 exe 没拷 runtime/ 时就是这种情形，
    与其抛异常不如回退到 server/ 再让上层报「模型不存在」。
    """
    monkeypatch.setenv("KAGAMI_MODELS", "Z:/definitely/not/here")
    assert model_dir() == server_dir


def test_has_model(fake_models):
    fake_models("a.onnx")
    assert has_model("a.onnx")
    assert not has_model("b.onnx")


def test_all_four_model_families_resolve_through_the_same_helper():
    """四个模型族都走 model_paths —— 这是那次故障的回归测试。

    如果以后有人又在某个模块里写死 `Path(__file__).parent.parent / "xxx.onnx"`，
    这个测试抓不到；但只要他是调用本模块，就保证语义一致。
    """
    names = [
        "htdemucs6s_trunk.onnx",
        "htdemucs_trunk.onnx",
        "htdemucs_ft_trunk0.onnx",
        "beat_final0.onnx",
        "crepe_full.onnx",
        "crepe_tiny.onnx",
        "btc_chords.onnx",
    ]
    root = model_dir()
    for n in names:
        assert model_path(n) == root / n


def test_pitch_and_chords_use_the_helper(monkeypatch, fake_models):
    """反向验证：设置 KAGAMI_MODELS 后，各模块解析出来的路径跟着变。"""
    d = fake_models()

    from app import chords, pitch_onnx

    monkeypatch.setattr(pitch_onnx, "_sessions", {}, raising=False)
    assert pitch_onnx.onnx_model_path("full") == d / "crepe_full.onnx"
    assert chords._onnx_path() == d / "btc_chords.onnx"
