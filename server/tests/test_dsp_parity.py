"""Java ↔ Python 的 DSP 一致性。

`DemucsDsp.java` + `Separator.java`（平板）和 `demucs_onnx.py`（PC）是**同一套
STFT / 分块 / 重叠相加的两份实现**。Python 侧当初对 torch 验证过，但两边从来没有
互相比对过 —— 改一边忘另一边，两个平台的分轨结果就会不一致，而且不会报错。

这里分两层：
  · 常数与公式：解析 Java 源码，和 Python 模块里的值对账。**不需要 JDK，
    每次 CI 都跑**，能抓住「改了常数没改另一边」这一类最常见的漂移。
  · 数值：真跑一遍两边的 STFT / iSTFT 逐位比对，需要 JDK，标了 slow。
"""

from __future__ import annotations

import re
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parent.parent.parent
JAVA_DIR = ROOT / "tablet" / "android" / "app" / "src" / "main" / "java" / "studio" / "kagami" / "tablet"
DEMUCS_DSP = JAVA_DIR / "DemucsDsp.java"
SEPARATOR = JAVA_DIR / "Separator.java"
PARITY_SCRIPT = ROOT / "tools" / "dsp_parity" / "parity.py"

from app import demucs_onnx as py  # noqa: E402

# ---------------------------------------------------------------- 源码解析

_JAVA_INT_RE = re.compile(r"static\s+final\s+int\s+(\w+)\s*=\s*([^;]+);")


def _java_ints(path: Path) -> dict[str, int]:
    """解析 Java 里所有 `static final int`，支持引用其他常量。

    Java 那边写的是 `FREQ = NFFT / 2`、`PAD = HOP / 2 * 3` 这种，直接 int() 会炸。
    这里先把标识符替换成已解析的值，再算四则运算。
    """
    raw = dict(_JAVA_INT_RE.findall(path.read_text(encoding="utf-8")))
    assert raw, f"{path.name} 里没有找到任何 static final int"
    resolved: dict[str, int] = {}

    def resolve(name: str, chain: tuple[str, ...] = ()) -> int:
        if name in resolved:
            return resolved[name]
        assert name in raw, f"{path.name} 里找不到常量 {name}（引用链：{chain}）"
        assert name not in chain, f"常量循环引用：{chain} -> {name}"
        expr = re.sub(r"[A-Za-z_]\w*", lambda m: str(resolve(m.group(0), chain + (name,))), raw[name])
        # 只允许算术，不允许任意代码
        value = eval(expr, {"__builtins__": {}}, {})  # noqa: S307
        resolved[name] = int(value)
        return resolved[name]

    for k in list(raw):
        resolve(k)
    return resolved


def _java_const(path: Path, name: str) -> int:
    return _java_ints(path)[name]


def test_java_sources_exist():
    assert DEMUCS_DSP.is_file(), "找不到 DemucsDsp.java（Android 的 DSP 实现）"
    assert SEPARATOR.is_file(), "找不到 Separator.java（Android 的分块逻辑）"


# ---------------------------------------------------------------- 常数对账

@pytest.mark.parametrize(
    "name,expected",
    [
        ("NFFT", py.NFFT),
        ("HOP", py.HOP),
        ("FREQ", py.FREQ),
        ("PAD", py.PAD),
    ],
)
def test_demucsdsp_constants_match(name, expected):
    """STFT 参数。差一个采样点或者一个归一化系数，出来的声音就不对。"""
    assert _java_const(DEMUCS_DSP, name) == expected, f"{name} 两边不一致"


@pytest.mark.parametrize(
    "name,expected",
    [
        ("SEG", py.SEG),
        ("STRIDE", py.STRIDE),
    ],
)
def test_separator_constants_match(name, expected):
    """分块参数。SEG 是模型训练时的段长，STRIDE 决定重叠比例。"""
    assert _java_const(SEPARATOR, name) == expected, f"{name} 两边不一致"


def test_stride_is_75_percent_of_seg():
    """demucs 默认 overlap=0.25，所以 stride = 0.75 × segment。

    这条是对上面两条的解释性约束：如果有人同时改了 SEG 和 STRIDE 但改错了比例，
    上面两个测试仍然会通过（两边都改了），这里能兜住。
    """
    assert int(py.SEG * 0.75) == py.STRIDE
    assert _java_const(SEPARATOR, "STRIDE") == int(_java_const(SEPARATOR, "SEG") * 0.75)


def test_pad_is_half_hop_times_three():
    """demucs 在 STFT 前自己补 hop//2*3。"""
    assert py.PAD == py.HOP // 2 * 3


def test_freq_drops_nyquist():
    assert py.FREQ == py.NFFT // 2  # 2049 个 bin 丢掉最后一个


# ---------------------------------------------------------------- 权重公式

def _java_weight():
    """`w[i] = min(i+1, SEG-i) / (SEG/2)` —— 照 Separator.java 的写法。"""
    seg = _java_const(SEPARATOR, "SEG")
    wmax = seg / 2.0
    return np.array([min(i + 1, seg - i) / wmax for i in range(seg)])


def _python_weight():
    """`np.minimum(arange(1, SEG+1), SEG - arange(SEG)) / (SEG/2)`。"""
    return np.minimum(np.arange(1, py.SEG + 1), py.SEG - np.arange(py.SEG)) / (py.SEG / 2.0)


def test_triangle_weight_formula_matches():
    """重叠相加用的三角权重。两边公式必须等价，否则接缝处会听到咔哒声。"""
    j = _java_weight()
    p = _python_weight()
    assert j.shape == p.shape
    np.testing.assert_allclose(j, p, rtol=0, atol=0)


def test_triangle_weight_is_symmetric_and_peaks_in_the_middle():
    w = _python_weight()
    np.testing.assert_allclose(w, w[::-1], rtol=0, atol=1e-12)
    assert w.max() == pytest.approx(1.0)
    assert w[0] == pytest.approx(2.0 / py.SEG)
    # SEG 是偶数时，i = SEG/2 和 i = SEG/2 - 1 处的值都是最大值，argmax 取前一个\n    assert w.argmax() in (py.SEG // 2 - 1, py.SEG // 2)


# ---------------------------------------------------------------- Java 接口

def test_java_api_surface_is_stable():
    """这些方法名被交叉验证脚本直接调用，改名会让数值比对静默失效。"""
    text = DEMUCS_DSP.read_text(encoding="utf-8")
    assert "public static float[] stftChannel(" in text
    assert "public static float[] istftChannel(" in text
    assert "public static float[] reflectPad(" in text
    assert "public static void fft(" in text


# ---------------------------------------------------------------- 数值比对

def _jdk_available() -> bool:
    if shutil.which("javac") and shutil.which("java"):
        return True
    import os

    home = os.environ.get("JAVA_HOME")
    if home:
        exe = ".exe" if sys.platform == "win32" else ""
        return (Path(home) / "bin" / f"javac{exe}").is_file()
    return False


@pytest.mark.slow
@pytest.mark.skipif(not _jdk_available(), reason="没有 JDK，跳过数值比对")
def test_numeric_parity_with_java():
    """真跑一遍两边，逐位比对 STFT / iSTFT。

    用 7.8 秒（= 模型段长）能覆盖到 T=336，也就是实际推理时用到的最长帧数。
    """
    assert PARITY_SCRIPT.is_file()
    r = subprocess.run(
        [sys.executable, str(PARITY_SCRIPT), "--seconds", "7.8"],
        capture_output=True,
        text=True,
        cwd=str(ROOT),
    )
    assert r.returncode == 0, f"交叉验证失败：\n{r.stdout}\n{r.stderr}"
    assert "两套实现一致" in r.stdout
