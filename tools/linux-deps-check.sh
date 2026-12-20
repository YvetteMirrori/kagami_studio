#!/usr/bin/env bash
# 在 Linux 上装一遍后端依赖，验证 requirements.txt 是否可用。
# 这是「能不能做 .deb / .AppImage」的第一个硬门槛：
# 依赖装不上，后面一切免谈。
set -u

REQ="${1:-/mnt/d/Code/DSH/kagami_studio/kagami_studio/server/requirements.txt}"
WORK="${2:-/tmp/kagami-deps-test}"

rm -rf "$WORK"
mkdir -p "$WORK"

echo "=== 建 venv ==="
python3 -m venv "$WORK/venv" 2>&1 | tail -3
if [ ! -x "$WORK/venv/bin/pip" ]; then
  echo "  ✗ venv 里没有 pip"
  exit 1
fi
"$WORK/venv/bin/python" -V

echo
echo "=== 升级 pip ==="
"$WORK/venv/bin/pip" install --quiet --upgrade pip 2>&1 | tail -2

echo
echo "=== 按 requirements.txt 安装（这是关键步骤）==="
START=$(date +%s)
if "$WORK/venv/bin/pip" install -r "$REQ" 2>&1 | tee "$WORK/install.log" | tail -25; then
  echo "  ✓ 安装成功"
  STATUS=0
else
  echo "  ✗ 安装失败，下面是要点："
  grep -iE 'error|no matching distribution|not supported|requires python' "$WORK/install.log" | head -20 | sed 's/^/    /'
  STATUS=1
fi
END=$(date +%s)
echo "  用时 $((END - START)) 秒"

if [ "$STATUS" -ne 0 ]; then
  exit "$STATUS"
fi

echo
echo "=== 实际装上的版本 ==="
"$WORK/venv/bin/pip" list 2>/dev/null | grep -iE 'onnxruntime|numpy|scipy|numba|llvmlite|librosa|scikit|soundfile|fastapi|uvicorn' | sed 's/^/  /'

echo
echo "=== 能不能 import（真正的门槛）==="
"$WORK/venv/bin/python" - <<'PY'
import sys
mods = ["numpy", "scipy", "onnxruntime", "librosa", "numba", "llvmlite",
        "soundfile", "sklearn", "fastapi", "uvicorn"]
bad = []
for m in mods:
    try:
        mod = __import__(m)
        v = getattr(mod, "__version__", "?")
        print(f"  ✓ {m:<14} {v}")
    except Exception as e:
        print(f"  ✗ {m:<14} {type(e).__name__}: {e}")
        bad.append(m)
sys.exit(1 if bad else 0)
PY
RC=$?

echo
echo "=== 装完之后磁盘占用 ==="
du -sh "$WORK/venv" | sed 's/^/  venv: /'

exit $RC
