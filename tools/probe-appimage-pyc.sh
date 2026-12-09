#!/usr/bin/env bash
# 判断 AppImage 里的 .pyc 是包内自带还是运行时产生
set -uo pipefail
IMG=/mnt/d/Code/DSH/kagami_studio/kagami_studio/desktop/dist-linux/KagamiStudio-0.2.3-x86_64.AppImage
T=$(mktemp -d)

echo "=== 解压到干净目录，不做任何运行 ==="
cd "$T"
"$IMG" --appimage-extract >/dev/null 2>&1 || { echo "  解压失败"; exit 1; }
S="$T/squashfs-root"

n=$(find "$S" -name '*.pyc' 2>/dev/null | wc -l)
d=$(find "$S" -name '__pycache__' -type d 2>/dev/null | wc -l)
echo "  包内 .pyc: $n"
echo "  包内 __pycache__ 目录: $d"

if [ "$n" -gt 0 ]; then
  echo "  → 是打包时就带的（strip_bytecode 没生效？）"
  find "$S" -name '*.pyc' 2>/dev/null | sed "s|$S/||" | head -5 | sed 's/^/      /'
else
  echo "  → 包里没有，之前的 676 个是测试运行产生的（AppRun 的 PYTHONDONTWRITEBYTECODE 没拦住）"
  echo
  echo "=== 检查 AppRun 内容 ==="
  cat "$S/AppRun" | sed 's/^/    /'
  echo
  echo "=== 实测：用 AppRun 的方式启动，看会不会写 pyc ==="
  mkdir -p "$T/fb"
  printf '#!/bin/sh\nsleep 3\n' > "$T/fb/chromium"
  chmod +x "$T/fb/chromium"
  ( PATH="$T/fb:$PATH" KAGAMI_PORT=18966 KAGAMI_DATA_DIR="$T/data" \
      "$S/AppRun" >/dev/null 2>&1 & echo $! > "$T/pid" )
  sleep 8
  kill "$(cat "$T/pid")" 2>/dev/null
  wait 2>/dev/null
  n2=$(find "$S" -name '*.pyc' 2>/dev/null | wc -l)
  echo "  运行后 .pyc: $n2"
fi

rm -rf "$T"
