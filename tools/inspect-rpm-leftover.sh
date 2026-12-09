#!/usr/bin/env bash
set -uo pipefail
D=/usr/share/kagami-studio
echo "=== 残留内容 ==="
if [ -d "$D" ]; then
  find "$D" | sed 's/^/  /'
  echo "  ---"
  echo "  文件数: $(find "$D" -type f | wc -l)"
  echo "  目录数: $(find "$D" -type d | wc -l)"
else
  echo "  已不存在"
fi
