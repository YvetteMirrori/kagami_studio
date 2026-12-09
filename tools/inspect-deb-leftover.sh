#!/usr/bin/env bash
set -uo pipefail
D=/usr/lib/kagami-studio

if [ ! -d "$D" ]; then echo "  /usr/lib/kagami-studio 已不存在"; exit 0; fi
echo "=== 残留内容 ==="
find "$D" -maxdepth 3 | head -30 | sed 's/^/  /'

echo
echo "=== 残留文件按类型 ==="
find "$D" -type f | sed 's/.*\.//' | sort | uniq -c | sort -rn | head -10 | sed 's/^/  /'

echo
echo "=== 是不是运行时生成的 __pycache__ ==="
n=$(find "$D" -name '__pycache__' -type d | wc -l)
echo "  __pycache__ 目录: $n 个"
find "$D" -name '*.pyc' | head -5 | sed 's/^/    /'

echo
echo "=== 时间戳最新的几个（能看出是不是运行时产生的）==="
find "$D" -type f -printf '%T@ %p\n' 2>/dev/null | sort -rn | head -8 | \
  awk '{cmd="date -d @"$1" +%H:%M:%S"; cmd|getline t; close(cmd); printf "  %s  %s\n", t, $2}'

echo
echo "=== 总体积 ==="
du -sh "$D" 2>/dev/null | sed 's/^/  /'
