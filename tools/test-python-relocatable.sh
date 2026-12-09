#!/usr/bin/env bash
# 验证 python-build-standalone 是否可重定位。
#
# AppImage 会把整个 AppDir 挂到 /tmp/.mount_xxx 下运行，所以 Python 必须
# 跟着目录走 —— 不能写死安装时的绝对路径。
set -uo pipefail

SRC=/opt/python312
DST=/opt/relocate-test

echo "=== 1. 原地运行 ==="
$SRC/bin/python3 -c "import sys; print('  prefix:', sys.prefix); print('  exec:', sys.executable)"

echo
echo "=== 2. 复制到另一个路径 ==="
rm -rf "$DST"
mkdir -p "$(dirname "$DST")"
cp -a "$SRC" "$DST"
echo "  $(du -sh "$DST" | cut -f1)"

echo
echo "=== 3. 在新路径下运行（不再设任何 PYTHON* 环境变量）==="
env -u PYTHONHOME -u PYTHONPATH "$DST/bin/python3" - <<'PY'
import sys, ssl, sqlite3, json, ctypes
print("  prefix:", sys.prefix)
print("  exec  :", sys.executable)
print("  path  :", sys.path[:3])
import ensurepip  # 有它说明标准库完整
print("  ensurepip ok")
PY

echo
echo "=== 4. 在「更深的子目录」里运行（模拟 AppDir 的 runtime/python）==="
DEEP=/opt/x/y/z/runtime/python
rm -rf /opt/x
mkdir -p "$(dirname "$DEEP")"
cp -a "$SRC" "$DEEP"
env -u PYTHONHOME -u PYTHONPATH "$DEEP/bin/python3" -c "import sys; print('  prefix:', sys.prefix)"

echo
echo "=== 5. 通过符号链接调用呢 ==="
ln -sf "$DEEP/bin/python3" /tmp/pylink
env -u PYTHONHOME -u PYTHONPATH /tmp/pylink -c "import sys; print('  prefix:', sys.prefix)"
rm -f /tmp/pylink

echo
echo "=== 6. 检查有没有写死 /opt/python312 的地方 ==="
n=$(grep -rl "/opt/python312" "$DST/lib/python3.12" 2>/dev/null | head -5)
if [ -z "$n" ]; then echo "  ✓ 标准库里没有写死的路径"; else echo "  有："; echo "$n" | sed 's/^/    /'; fi

echo
echo "=== 7. 动态库依赖 ==="
ldd "$DST/bin/python3" 2>/dev/null | head -8 | sed 's/^/  /'
echo "  最高 glibc 需求: $(objdump -T "$DST/bin/python3" 2>/dev/null | grep -oE 'GLIBC_[0-9.]+' | sort -uV | tail -1)"
