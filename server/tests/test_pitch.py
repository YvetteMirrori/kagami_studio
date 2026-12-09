"""音高流水线里的换算与解码。

这些函数都是「看着简单、错了很难发现」的那种：
  · bin ↔ 音分 ↔ 频率 的常数错一位，音高整体偏；
  · periodicity 用错（概率 vs logit），置信度会从 0.9 掉到 0.3；
  · viterbi 的入参形状错了，librosa 1.0 直接抛异常。

迁移到 ONNX 时踩过后面两个，所以这里都钉住。
"""

from __future__ import annotations

import numpy as np
import pytest

from app.pitch_onnx import (
    BIN_OFFSET,
    CENTS_PER_BIN,
    HOP,
    PITCH_BINS,
    _softmax,
    _transition,
    bins_to_cents,
    bins_to_frequency,
    cents_to_frequency,
    decode_viterbi,
    frequency_to_bins,
    frequency_to_cents,
    median_filter,
    periodicity,
    preprocess,
)

# ---------------------------------------------------------------- 常数

def test_constants_match_torchcrepe():
    """这几个数字直接决定音高线的绝对位置，不能随手改。"""
    assert PITCH_BINS == 360
    assert CENTS_PER_BIN == 20
    assert pytest.approx(1997.3794084376191) == BIN_OFFSET
    assert HOP == 160


# ---------------------------------------------------------------- 换算往返

def test_cents_frequency_roundtrip():
    freqs = np.array([60.0, 220.0, 440.0, 880.0, 1400.0])
    np.testing.assert_allclose(cents_to_frequency(frequency_to_cents(freqs)), freqs, rtol=1e-12)


def test_a4_cents_value():
    """A4 = 440 Hz → 6551.3179 音分。

    参考点是 **10 Hz**（不是 1 Hz）：1200 * log2(440/10) = 6551.3179。
    这个值写死在这里，是因为它一变，整条音高线就整体平移。
    """
    assert frequency_to_cents(440.0) == pytest.approx(6551.3179, abs=1e-3)


def test_bins_to_cents_is_affine_and_dither_off():
    bins = np.array([0, 1, 359])
    np.testing.assert_allclose(
        bins_to_cents(bins, dither=False),
        CENTS_PER_BIN * bins + BIN_OFFSET,
    )


def test_dither_stays_within_twenty_cents():
    """torchcrepe 的抖动是 ±20 音分的三角分布，超出就是常数写错了。"""
    bins = np.full(5000, 180, dtype=np.int64)
    diff = bins_to_cents(bins, dither=True) - bins_to_cents(bins, dither=False)
    assert np.abs(diff).max() <= CENTS_PER_BIN


def test_frequency_to_bins_floors_by_default():
    freq = 440.0
    raw = (frequency_to_cents(freq) - BIN_OFFSET) / CENTS_PER_BIN
    assert frequency_to_bins(freq) == int(np.floor(raw))
    assert frequency_to_bins(freq, ceil=True) == int(np.ceil(raw))


def test_bins_frequency_roundtrip_is_within_one_bin():
    """bin → 频率 → bin 的往返。

    不能断言完全相等：bin 正好落在整数边界上，浮点误差会让它差一点点，
    floor 之后变成 199 而不是 200。允许差 1 个 bin（20 音分）是合理的，
    而且实际使用里 bin 不会总在边界上。
    """
    bins = np.array([100, 200, 300])
    back = frequency_to_bins(bins_to_frequency(bins, dither=False))
    assert np.abs(back - bins).max() <= 1


# ---------------------------------------------------------------- softmax / 转移矩阵

def test_softmax_rows_sum_to_one():
    """注意：是**我们自己**算出来的概率行和为 1。

    迁移时我在这里犯过错：直接对模型原始输出断言行和为 1，
    结果「验证通过」，实际是拿自己 softmax 过的结果自证。
    """
    x = np.random.default_rng(0).standard_normal((10, PITCH_BINS))
    p = _softmax(x)
    np.testing.assert_allclose(p.sum(axis=1), 1.0, rtol=1e-12)


def test_transition_rows_sum_to_one():
    t = _transition()
    assert t.shape == (PITCH_BINS, PITCH_BINS)
    np.testing.assert_allclose(t.sum(axis=1), 1.0, rtol=1e-12)


def test_transition_only_allows_nearby_bins():
    t = _transition()
    # |i-j| >= 12 的转移概率必须是 0
    far = np.abs(np.arange(PITCH_BINS)[:, None] - np.arange(PITCH_BINS)[None, :]) >= 12
    assert t[far].sum() == 0.0
    # 自转移权重最大（12），比跳到相邻 bin（11）大
    assert t[0, 0] > t[0, 1]


# ---------------------------------------------------------------- Viterbi

def test_decode_viterbi_returns_one_bin_per_frame():
    """librosa 1.0 要求 (n_states, n_steps)；写错形状会直接抛 ValueError。"""
    T = 25
    logits = np.zeros((T, PITCH_BINS))
    logits[:, 100] = 5.0  # 每帧都强烈倾向 bin 100
    out = decode_viterbi(logits)
    assert out.shape == (T,)
    assert out.dtype == np.int64
    assert (out == 100).all()


def test_decode_viterbi_smooths_isolated_outlier():
    """孤立的一帧跳到远处 bin，应该被转移概率压回去。"""
    T = 9
    logits = np.zeros((T, PITCH_BINS))
    logits[:, 100] = 5.0
    logits[4, 300] = 5.0  # 中间一帧突然想跳 200 个 bin
    out = decode_viterbi(logits)
    assert out[4] == 100, f"孤立跳变没被平滑：{out.tolist()}"


def test_decode_viterbi_empty():
    out = decode_viterbi(np.zeros((0, PITCH_BINS)))
    assert out.shape == (0,)


# ---------------------------------------------------------------- periodicity

def test_periodicity_uses_raw_logits_not_probabilities():
    """这是一个**曾经搞错**的点。

    torchcrepe 的 `core.periodicity` 参数名叫 probabilities，但它拿到的是
    postprocess 之前的 logits。用 softmax 后算，置信度会从 ~0.9 掉到 ~0.29。
    """
    T = 4
    logits = np.zeros((T, PITCH_BINS))
    logits[:, 42] = 9.0
    bins = np.full(T, 42, dtype=np.int64)
    got = periodicity(logits, bins)
    np.testing.assert_allclose(got, 9.0)

    # 如果误用概率，值会被压到 0..1 之间
    probs = _softmax(logits)
    wrong = probs[np.arange(T), bins]
    assert (wrong < 1.0).all()
    assert not np.allclose(got, wrong)


# ---------------------------------------------------------------- 预处理

def test_preprocess_frame_count():
    audio = np.zeros(16000, dtype=np.float32)
    frames = preprocess(audio)
    assert frames.shape == (1 + 16000 // HOP, 1024)


def test_preprocess_normalises_each_frame():
    rng = np.random.default_rng(0)
    audio = (rng.standard_normal(16000) * 0.3).astype(np.float32)
    frames = preprocess(audio)
    np.testing.assert_allclose(frames.mean(axis=1), 0.0, atol=1e-5)
    np.testing.assert_allclose(frames.std(axis=1, ddof=1), 1.0, rtol=1e-5)


def test_preprocess_std_uses_ddof_1():
    """归一化用的是**无偏**标准差（ddof=1，torch.std 的默认）。

    验证方式：归一化之后，同一批帧用 ddof=1 算标准差应该正好是 1；
    如果用 ddof=0 算，会略小于 1（系数 sqrt((n-1)/n)，n=1024 时差 1e-3 量级）。
    用随机噪声而不是冲击函数 —— 后者补零后的头尾帧几乎全是 0，会被 1e-10 兜底放大。
    """
    rng = np.random.default_rng(7)
    audio = (rng.standard_normal(16000) * 0.3).astype(np.float32)
    frames = preprocess(audio)

    np.testing.assert_allclose(frames.std(axis=1, ddof=1), 1.0, rtol=1e-4)
    # ddof=0 会明显小于 1
    biased = frames.std(axis=1, ddof=0)
    assert (biased < 0.9999).all()


def test_preprocess_silence_does_not_divide_by_zero():
    """全零输入：标准差是 0，要按 1e-10 兜底，不能出 NaN/Inf。"""
    frames = preprocess(np.zeros(1600, dtype=np.float32))
    assert np.isfinite(frames).all()


# ---------------------------------------------------------------- 中值滤波

def test_median_filter_removes_spike():
    x = np.array([0.0, 0.0, 5.0, 0.0, 0.0])
    out = median_filter(x, 3)
    assert out[2] == 0.0


def test_median_filter_keeps_step():
    x = np.array([0.0, 0.0, 0.0, 1.0, 1.0, 1.0])
    out = median_filter(x, 3)
    assert out.tolist() == [0.0, 0.0, 0.0, 1.0, 1.0, 1.0]
