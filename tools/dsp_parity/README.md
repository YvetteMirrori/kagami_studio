# Java ↔ Python 的 DSP 交叉验证

平板和 PC 各有一份 **Demucs 的 STFT / iSTFT / 分块重叠**实现：

| 平台 | 文件 |
|---|---|
| Android 平板 | `tablet/android/.../DemucsDsp.java`、`Separator.java` |
| Windows 桌面 | `server/app/demucs_onnx.py` |

Python 侧当初为了 ONNX 迁移，逐位对齐验证过（对 torch，≤1e-5）。
**但两边从来没有互相比对过。**

这意味着：改一边忘了另一边，两个平台的分轨结果就会不一致 —— 而且不会报错。
用户只会觉得「平板上听着正常，PC 上接缝有咔哒声」。

这个目录就是补这一块。

---

## 怎么跑

```bash
python tools/dsp_parity/parity.py
python tools/dsp_parity/parity.py --seconds 7.8   # 用真实段长（T=336）
python tools/dsp_parity/parity.py --keep          # 保留中间文件排查
```

需要 JDK（`javac` / `java` 在 `PATH` 或 `JAVA_HOME` 下）。

它做的事：

1. 用固定种子生成输入（**保证两边拿到完全相同的 float32**）
2. 编译 Java —— **直接用 Android 的源码路径**，不保留副本
3. 跑 Java 版，把结果写成裸 little-endian float32
4. 跑 Python 版，逐位比对
5. 有差异就非零退出

```
输入：343980 样本（7.8 秒）, 16 帧谱
编译 Java（直接用 Android 源码，不用副本）…
运行 Java…

链路上：Java T=336   Python T=336
✓ STFT: max abs 1.863e-09  mean abs 2.030e-15  相对 8.053e-09  (阈值 1.0e-05)
✓ iSTFT: max abs 0.000e+00  mean abs 0.000e+00  相对 0.000e+00  (阈值 1.0e-05)

两套实现一致。
```

---

## 覆盖范围

**数值比对**（`parity.py`）：

- `DemucsDsp.stftChannel` ↔ `demucs_onnx.stft_channel`
- `DemucsDsp.istftChannel` ↔ `demucs_onnx.istft_channel`

**常数与公式**（`server/tests/test_dsp_parity.py`，不需要 JDK，每次 CI 都跑）：

- `NFFT` / `HOP` / `FREQ` / `PAD`（STFT 参数）
- `SEG` / `STRIDE`（分块参数），并检查 `STRIDE == 0.75 × SEG`
- 三角重叠权重的公式等价性（两边逐个采样点比）
- Java 侧的公开方法名（改名会让数值比对静默失效）

---

## 没有覆盖到的

**`Separator.java` 的分块循环本体**没法直接跑 —— 它依赖 `ai.onnxruntime.*`
的 Java 绑定和真实模型。目前只验证了它的**常数和权重公式**与 Python 一致。

要做到完整覆盖，需要用一个小型的假 ONNX 模型同时驱动两边（比如输出 = 输入的
确定性函数），再比对重叠相加的结果。这是下一步可以做的，但成本明显更高。

就现在的风险而言，最容易出错的部分（STFT 的边界处理、帧对齐、归一化）
已经被逐位比对覆盖了。

---

## 曾经踩过的坑

**第一版工具本身写错了**，误判成「两份实现不相关」（相对误差 1.295）：

```python
# 错：.T 之后变成帧优先，和 Java 的 [freq][frame] 排布对不上
stft_py = np.concatenate([py[0].T.ravel(), py[1].T.ravel()])

# 对：py[0] 形状是 (FREQ, T)，直接 ravel 就是 [freq][frame]
stft_py = np.concatenate([py[0].ravel(), py[1].ravel()])
```

教训：**先怀疑工具，再怀疑被测代码**。当时 iSTFT 是 0 误差，说明窗、
归一化、Hermitian 全都对 —— 那就只剩布局问题。

---

## 为什么不保留 `server/_dsp/DemucsDsp.java` 副本

那个副本和 Android 源码字节相同，是**手动同步**的。手动同步的副本一定会漂，
而且漂了没人知道。

现在 `parity.py` 直接编译 `tablet/android/.../DemucsDsp.java`，只有一份源码。
`server/_dsp/` 已加进 `.gitignore`。
