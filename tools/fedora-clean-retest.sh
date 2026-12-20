#!/usr/bin/env bash
# 从干净状态验证：新包里没有 .pyc，运行时也不会生成
set -uo pipefail
R=/mnt/d/Code/DSH/kagami_studio/kagami_studio/desktop/dist-linux
ROOT=/usr/lib/kagami-studio

echo "=== 0. 彻底清干净 ==="
dnf remove -y kagami-studio kagami-studio-models >/dev/null 2>&1 || true
rm -rf "$ROOT" /usr/share/kagami-studio /usr/bin/kagami-studio /usr/share/applications/kagami-studio.desktop
rpm -qa | grep kagami | sed 's/^/  还剩: /' || echo "  rpm 里没有 kagami 了"
[ -d "$ROOT" ] && echo "  ✗ 目录还在" || echo "  ✓ 目录已清"

echo
echo "=== 1. 装（只装不跑）==="
dnf install -y -q "$R/kagami-studio-models-0.2.3-1.x86_64.rpm" "$R/kagami-studio-0.2.3-1.x86_64.rpm" 2>&1 | tail -3 | sed 's/^/  /'
echo "  装完 .pyc: $(find "$ROOT" -name '*.pyc' 2>/dev/null | wc -l)"

echo
echo "=== 2. 跑一次程序 ==="
mkdir -p /tmp/fb2
printf '#!/bin/sh\nsleep 4\n' > /tmp/fb2/chromium
chmod +x /tmp/fb2/chromium
PATH="/tmp/fb2:$PATH" KAGAMI_PORT=18955 KAGAMI_DATA_DIR=/tmp/pyc2-data \
  /usr/bin/kagami-studio > /tmp/pyc2.log 2>&1 &
PID=$!
sleep 10
kill "$PID" 2>/dev/null
wait "$PID" 2>/dev/null

echo "  跑完 .pyc: $(find "$ROOT" -name '*.pyc' 2>/dev/null | wc -l)"
echo "  用户缓存里的 numba 缓存: $(find "${XDG_CACHE_HOME:-$HOME/.cache}/kagami-studio" -type f 2>/dev/null | wc -l) 个文件"

echo
echo "=== 3. 卸载 ==="
dnf remove -y -q kagami-studio kagami-studio-models >/dev/null 2>&1
for p in /usr/bin/kagami-studio /usr/lib/kagami-studio /usr/share/kagami-studio; do
  [ -e "$p" ] && echo "  ✗ 残留: $p（$(find "$p" -type f 2>/dev/null | wc -l) 个文件）" || echo "  ✓ 已清除: $p"
done
rpm -qa | grep -q kagami && echo "  ✗ rpm 记录还在" || echo "  ✓ rpm 记录已清除"
