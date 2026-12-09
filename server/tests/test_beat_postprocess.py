"""节拍后处理。

`postprocess_minimal` 是「模型输出 → 时间」之间唯一的一层，没有它对照
torch 版验证过（实测 17 拍 / 4 小节首拍完全一致）。这里把它的每一步
单独钉住，以后改这里出问题能立刻定位到是哪一步。

注意：这些测试**不需要模型文件**，喂的是构造好的 logits。
"""

from __future__ import annotations

import numpy as np

from app.beat_onnx import FPS, _deduplicate, _peaks, postprocess_minimal

# ---------------------------------------------------------------- 峰检测

def test_peaks_finds_single_peak():
    logits = np.array([-1.0, -0.5, 2.0, -0.5, -1.0])
    assert _peaks(logits).tolist() == [2]


def test_peaks_requires_positive_logit():
    """局部极大但 logit <= 0 的不算峰（模型没把握）。"""
    logits = np.array([-5.0, -3.0, -4.0])
    assert _peaks(logits).tolist() == []


def test_peaks_plateau_returns_all_equal_max_frames():
    """平台段（连续相等的最大值）会全部返回，交给去重处理。

    torch 的 max_pool1d 也是这个行为，所以不是 bug。
    """
    logits = np.array([0.0, 2.0, 2.0, 2.0, 0.0])
    assert _peaks(logits).tolist() == [1, 2, 3]


def test_peaks_window_is_seven_frames():
    """滑窗 7 帧（两侧各补 3 帧 -inf）：距离 3 以内的高点会压掉它。"""
    logits = np.zeros(20)
    logits[10] = 1.0
    # 距离 3 帧以内的更高峰 → 10 不再是局部极大
    logits[13] = 2.0
    assert 10 not in _peaks(logits).tolist()
    # 距离 4 帧 → 各自独立
    logits2 = np.zeros(20)
    logits2[10] = 1.0
    logits2[14] = 2.0
    assert 10 in _peaks(logits2).tolist()


def test_peaks_empty_input():
    assert _peaks(np.array([], dtype=np.float32)).tolist() == []


# ---------------------------------------------------------------- 去重

def test_deduplicate_keeps_first_of_close_peaks():
    peaks = np.array([10, 11, 15, 16, 100])
    assert _deduplicate(peaks, width=1).tolist() == [10, 15, 100]


def test_deduplicate_width_zero_keeps_distinct_only():
    assert _deduplicate(np.array([5, 5, 6]), width=0).tolist() == [5, 6]


def test_deduplicate_empty():
    out = _deduplicate(np.array([], dtype=np.int64))
    assert len(out) == 0


# ---------------------------------------------------------------- 端到端

def test_fps_is_50():
    """fps 换成秒的系数。改这个会让所有节拍位置整体偏移。"""
    assert FPS == 50


def test_postprocess_converts_frames_to_seconds():
    beat = np.zeros(100)
    beat[0], beat[50] = 2.0, 2.0
    down = np.zeros(100)
    down[0] = 2.0
    beat_time, down_time = postprocess_minimal(beat, down)
    assert beat_time.tolist() == [0.0, 1.0]
    assert down_time.tolist() == [0.0]


def test_downbeats_snap_to_nearest_beat():
    """首拍可能落在两拍之间，必须吸附到最近的拍点。"""
    beat = np.zeros(200)
    beat[40] = 2.0  # 0.8 s
    down = np.zeros(200)
    down[43] = 2.0  # 0.86 s —— 离 0.8 最近
    beat_time, down_time = postprocess_minimal(beat, down)
    assert down_time.tolist() == [0.8]
    assert down_time[0] in beat_time


def test_snapped_downbeats_are_unique():
    """两个首拍吸附到同一拍点时要合并成一个。"""
    beat = np.zeros(200)
    beat[40] = 2.0
    down = np.zeros(200)
    down[38] = 2.0
    down[41] = 2.0
    _, down_time = postprocess_minimal(beat, down)
    assert len(down_time) == 1


def test_empty_logits_gives_empty_result():
    """整段静音（全是负 logit）不能崩。"""
    beat_time, down_time = postprocess_minimal(np.full(50, -3.0), np.full(50, -3.0))
    assert len(beat_time) == 0
    assert len(down_time) == 0


def test_deterministic():
    """同样的输入必须得到完全一样的输出（这是 ONNX 迁移的核心诉求之一）。"""
    rng = np.random.default_rng(0)
    beat = rng.standard_normal(500).astype(np.float32) * 2
    down = rng.standard_normal(500).astype(np.float32) * 2
    r1 = postprocess_minimal(beat, down)
    r2 = postprocess_minimal(beat.copy(), down.copy())
    np.testing.assert_array_equal(r1[0], r2[0])
    np.testing.assert_array_equal(r1[1], r2[1])
