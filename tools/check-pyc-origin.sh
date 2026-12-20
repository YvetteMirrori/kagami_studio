#!/usr/bin/env bash
# 判断残留的 .pyc 是打包时就在包里，还是运行时生成的
set -uo pipefail
D=/mnt/d/Code/DSH/kagami_studio/kagami_studio/desktop/dist-linux
R="$D/kagami-studio-0.2.3-1.x86_64.rpm"

echo "=== rpm 里有多少 __pycache__ / .pyc ==="
n_pyc=$(rpm -qlp "$R" 2>/dev/null | grep -c '\.pyc$')
n_cache=$(rpm -qlp "$R" 2>/dev/null | grep -c '__pycache__')
echo "  .pyc 文件: $n_pyc"
echo "  __pycache__ 目录: $n_cache"

if [ "$n_pyc" -gt 0 ]; then
  echo "  → 是打包时就带的（trim 没生效）"
  rpm -qlp "$R" 2>/dev/null | grep '\.pyc$' | head -5 | sed 's/^/      /'
else
  echo "  → 包里没有，说明是**运行时**生成的"
fi

echo
echo "=== 验证 PYTHONDONTWRITEBYTECODE 是否真的传到进程 ==="
if [ -x /usr/bin/kagami-studio ]; then
  echo "  当前没装，跳过（下面用解包内容验证）"
else
  tmp=$(mktemp -d)
  cd "$tmp"
  rpm2cpio "$R" 2>/dev/null | cpio -idm --quiet 2>/dev/null
  w="$tmp/usr/bin/kagami-studio"
  echo "  wrapper 里的相关行:"
  grep -nE 'PYTHONDONTWRITEBYTECODE|NUMBA_CACHE_DIR|exec' "$w" | sed 's/^/      /'
  rm -rf "$tmp"
fi

echo
echo "=== 直接试：带 env 跑一个会写 pyc 的 import ==="
tmp2=$(mktemp -d)
mkdir -p "$tmp2/lib"
echo 'x = 1' > "$tmp2/lib/mymod.py"
PYTHONDONTWRITEBYTECODE=1 python3 -c "import sys; sys.path.insert(0,'$tmp2/lib'); import mymod" 2>/dev/null
if [ -d "$tmp2/lib/__pycache__" ]; then
  echo "  ✗ 设了 PYTHONDONTWRITEBYTECODE=1 还是写了 pyc"
else
  echo "  ✓ PYTHONDONTWRITEBYTECODE=1 生效（没写 pyc）"
fi
rm -rf "$tmp2"
