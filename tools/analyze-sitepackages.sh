#!/usr/bin/env bash
set -uo pipefail
S=/opt/kagami-test-appimage/squashfs-root/runtime/site-packages

echo "=== site-packages 里最大的 15 项 ==="
du -sh "$S"/* 2>/dev/null | sort -rh | head -15 | sed 's/^/  /'

echo
echo "=== 合计 ==="
du -sh "$S" | sed 's/^/  /'

echo
echo "=== 有没有测试/文档/类型桩可以删 ==="
for pat in tests test docs doc examples *.dist-info; do
  n=$(find "$S" -maxdepth 1 -name "$pat" 2>/dev/null | wc -l)
  echo "  顶层 $pat: $n"
done
echo "  嵌套 __pycache__: $(find "$S" -name __pycache__ -type d 2>/dev/null | wc -l)"
echo "  .pyi 文件: $(find "$S" -name '*.pyi' 2>/dev/null | wc -l)"
echo "  测试目录: $(find "$S" -type d \( -name test -o -name tests \) 2>/dev/null | wc -l)"
