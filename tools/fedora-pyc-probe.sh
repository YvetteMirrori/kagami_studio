#!/usr/bin/env bash
# 定位 .pyc 到底是谁写的
set -uo pipefail
R=/mnt/d/Code/DSH/kagami_studio/kagami_studio/desktop/dist-linux
ROOT=/usr/lib/kagami-studio
PY=$ROOT/runtime/python/bin/python3

echo "=== 0. 装包 ==="
dnf install -y "$R/kagami-studio-models-0.2.3-1.x86_64.rpm" "$R/kagami-studio-0.2.3-1.x86_64.rpm" >/dev/null 2>&1
echo "  已装"

echo
echo "=== 1. 装完立刻数 .pyc（没跑过程序）==="
n0=$(find "$ROOT" -name '*.pyc' 2>/dev/null | wc -l)
echo "  .pyc: $n0"

echo
echo "=== 2. 直接用自带 Python 测 PYTHONDONTWRITEBYTECODE ==="
tmp=$(mktemp -d)
mkdir -p "$tmp/mods"
printf 'y = 2\n' > "$tmp/mods/probe_mod.py"
env PYTHONDONTWRITEBYTECODE=1 "$PY" -c "import sys; sys.path.insert(0,'$tmp/mods'); import probe_mod; print('  sys.dont_write_bytecode =', sys.dont_write_bytecode)"
if [ -f "$tmp/mods/__pycache__/probe_mod.cpython-312.pyc" ]; then
  echo "  ✗ 还是写了 pyc（这个 Python 不认这个环境变量？）"
else
  echo "  ✓ 没写 pyc"
fi
rm -rf "$tmp"

echo
echo "=== 3. 数跑之前的 .pyc，再跑一次程序 ==="
n1=$(find "$ROOT" -name '*.pyc' 2>/dev/null | wc -l)
echo "  跑之前: $n1"

mkdir -p /tmp/fb
printf '#!/bin/sh\nsleep 4\n' > /tmp/fb/chromium
chmod +x /tmp/fb/chromium
export PATH="/tmp/fb:$PATH"
export KAGAMI_PORT=18944
export KAGAMI_DATA_DIR=/tmp/pyc-probe-data
"/usr/bin/kagami-studio" > /tmp/pyc-probe.log 2>&1 &
PID=$!
sleep 8
kill "$PID" 2>/dev/null
wait "$PID" 2>/dev/null

n2=$(find "$ROOT" -name '*.pyc' 2>/dev/null | wc -l)
echo "  跑之后: $n2  （增加 $((n2 - n1))）"

echo
echo "=== 4. 如果增加了，看看是哪些模块 ==="
if [ "$n2" -gt "$n1" ]; then
  find "$ROOT" -name '*.pyc' 2>/dev/null | sed "s|$ROOT/||" | head -10 | sed 's/^/    /'
fi

echo
echo "=== 5. 清理 ==="
unset KAGAMI_PORT KAGAMI_DATA_DIR
dnf remove -y kagami-studio kagami-studio-models >/dev/null 2>&1
rmdir "$ROOT" 2>/dev/null
echo "  卸载后剩: $( [ -d "$ROOT" ] && find "$ROOT" -type f | wc -l || echo 0 ) 个文件"
