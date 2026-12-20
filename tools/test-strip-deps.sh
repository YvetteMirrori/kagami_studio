#!/usr/bin/env bash
# 试验：strip 掉 .so 的符号能不能省出可观体积，且不弄坏 numba。
#
# libllvmlite.so 一个就 170 MB（静态链了整个 LLVM）。如果 strip 能砍掉一半，
# AppImage 能小几十 MB。但必须验证 JIT 还能跑 —— 有些库 strip 之后
# numba 会在编译期报错，那种损失不值得。
set -uo pipefail

S=/opt/kagami-test-appimage/squashfs-root/runtime/site-packages
PY=/opt/kagami-test-appimage/squashfs-root/runtime/python/bin/python3
WORK=/opt/strip-test

echo "=== 0. 先确认未 strip 时 numba 能用 ==="
env -u PYTHONHOME -u PYTHONPATH PYTHONPATH="$S" "$PY" - <<'PY'
import time
t0 = time.time()
from numba import njit
import numpy as np

@njit
def f(x):
    s = 0.0
    for i in range(x.size):
        s += x[i] * x[i]
    return s

print(f"  numba JIT ok：f([1,2,3]) = {f(np.array([1.0, 2.0, 3.0]))}  首次编译 {time.time()-t0:.1f}s")
PY

echo
echo "=== 1. 复制一份 site-packages 到 /opt 上做实验 ==="
rm -rf "$WORK"
mkdir -p "$WORK"
cp -a "$S" "$WORK/sp"
echo "  复制前: $(du -sh "$WORK/sp" | cut -f1)"

echo
echo "=== 2. strip 所有 .so ==="
before=$(du -sm "$WORK/sp" | cut -f1)
find "$WORK/sp" -name '*.so' -type f -print0 | xargs -0 -r strip --strip-unneeded 2>/dev/null
find "$WORK/sp" -name '*.so.*' -type f -print0 | xargs -0 -r strip --strip-unneeded 2>/dev/null
after=$(du -sm "$WORK/sp" | cut -f1)
echo "  strip 后: $((after / 1024)).$((after % 1024 / 100)) GB（$after MB）"
echo "  省了 $((before - after)) MB"

echo
echo "=== 3. strip 之后 numba 还能跑吗 ==="
env -u PYTHONHOME -u PYTHONPATH PYTHONPATH="$WORK/sp" "$PY" - <<'PY'
import time
t0 = time.time()
try:
    from numba import njit
    import numpy as np

    @njit
    def f(x):
        s = 0.0
        for i in range(x.size):
            s += x[i] * x[i]
        return s

    print(f"  ✓ numba JIT ok：f([1,2,3]) = {f(np.array([1.0, 2.0, 3.0]))}  首次编译 {time.time()-t0:.1f}s")
except Exception as e:
    print(f"  ✗ 失败: {type(e).__name__}: {e}")
    raise SystemExit(1)
PY

echo
echo "=== 4. strip 之后 librosa.cqt（真正走 numba 的那条路）==="
env -u PYTHONHOME -u PYTHONPATH PYTHONPATH="$WORK/sp" "$PY" - <<'PY'
import time
import numpy as np
try:
    import librosa
    sr = 44100
    sig = (0.3 * np.sin(2 * np.pi * 440 * np.arange(sr * 2) / sr)).astype(np.float32)
    t0 = time.time()
    cqt = np.abs(librosa.cqt(sig, sr=sr, n_bins=144, bins_per_octave=24, hop_length=2205))
    print(f"  ✓ librosa.cqt ok：shape={cqt.shape}  用时 {time.time()-t0:.2f}s")
except Exception as e:
    print(f"  ✗ 失败: {type(e).__name__}: {e}")
    raise SystemExit(1)
PY

echo
echo "=== 5. strip 之后 onnxruntime 还能推理吗 ==="
env -u PYTHONHOME -u PYTHONPATH PYTHONPATH="$WORK/sp" "$PY" - <<'PY'
import numpy as np
try:
    import onnxruntime
    sess = onnxruntime.InferenceSession(
        "/opt/kagami-test-appimage/squashfs-root/runtime/models/crepe_tiny.onnx"
    )
    print(f"  ✓ onnxruntime 会话建立成功，输入 {[i.name for i in sess.get_inputs()]}")
except Exception as e:
    print(f"  ✗ 失败: {type(e).__name__}: {e}")
    raise SystemExit(1)
PY

echo
echo "=== 6. 各文件 strip 前后对比（前 8 大）==="
find "$S" -name '*.so*' -type f -printf '%s %p\n' 2>/dev/null | sort -rn | head -8 | while read -r sz p; do
  rel="${p#$S/}"
  newsz=$(stat -c %s "$WORK/sp/$rel" 2>/dev/null || echo "$sz")
  printf '  %-58s %6.0f -> %6.0f MB\n' "$rel" "$(echo "$sz/1048576" | bc -l)" "$(echo "$newsz/1048576" | bc -l)"
done
