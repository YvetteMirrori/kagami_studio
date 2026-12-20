#!/usr/bin/env bash
# 找出谁需要 libtbb.so.12，判断它是不是必需。
set -uo pipefail
R=/opt/kagami-test-appimage/squashfs-root

echo "=== 谁链接了 libtbb ==="
find "$R" -name '*.so*' -type f -print0 2>/dev/null | while IFS= read -r -d '' f; do
  if objdump -p "$f" 2>/dev/null | grep -q 'NEEDED.*libtbb'; then
    echo "  $(basename "$f")"
    objdump -p "$f" 2>/dev/null | grep 'NEEDED.*libtbb' | sed 's/^/      /'
  fi
done

echo
echo "=== numba 的线程层（TBB 是可选的替代实现）==="
env -u PYTHONHOME -u PYTHONPATH \
  PYTHONPATH="$R/runtime/site-packages" \
  "$R/runtime/python/bin/python3" - <<'PY'
import numba
print("  numba", numba.__version__)
try:
    print("  可用线程层:", numba.threading_layer())
except Exception as e:
    print("  threading_layer 查询失败:", type(e).__name__, e)
try:
    numba.config.THREADING_LAYER = "workqueue"
    @numba.njit(parallel=True)
    def f(x):
        s = 0.0
        for i in numba.prange(x.size):
            s += x[i]
        return s
    import numpy as np
    print("  workqueue 并行 JIT ok:", f(np.arange(1000.0)))
except Exception as e:
    print("  并行 JIT 失败:", type(e).__name__, e)
PY

echo
echo "=== sklearn 能不能正常 fit（它是另一个可能用 TBB 的）==="
env -u PYTHONHOME -u PYTHONPATH \
  PYTHONPATH="$R/runtime/site-packages" \
  "$R/runtime/python/bin/python3" - <<'PY'
import numpy as np
try:
    from sklearn.decomposition import NMF
    X = np.abs(np.random.default_rng(0).standard_normal((30, 20)))
    m = NMF(n_components=3, init="random", random_state=0, max_iter=50).fit(X)
    print("  ✓ sklearn NMF fit ok，重构误差", round(float(m.reconstruction_err_), 4))
except Exception as e:
    print("  ✗ 失败:", type(e).__name__, e)
PY
