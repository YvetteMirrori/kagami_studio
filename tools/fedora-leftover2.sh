#!/usr/bin/env bash
set -uo pipefail
R=/mnt/d/Code/DSH/kagami_studio/kagami_studio/desktop/dist-linux/kagami-studio-0.2.3-1.x86_64.rpm

echo "=== 包里的 .pyc 数量 ==="
rpm -qlp "$R" 2>/dev/null | grep -c '\.pyc$' | sed 's/^/  .pyc: /'
rpm -qlp "$R" 2>/dev/null | grep -c '__pycache__' | sed 's/^/  __pycache__: /'

echo
echo "=== 卸载后 /usr/lib/kagami-studio 残留 ==="
if [ -d /usr/lib/kagami-studio ]; then
  echo "  文件数: $(find /usr/lib/kagami-studio -type f | wc -l)"
  echo "  目录数: $(find /usr/lib/kagami-studio -type d | wc -l)"
  echo "  体积: $(du -sh /usr/lib/kagami-studio | cut -f1)"
  echo "  按后缀:"
  find /usr/lib/kagami-studio -type f | sed 's/.*\.//' | sort | uniq -c | sort -rn | head | sed 's/^/    /'
  echo "  前 8 个:"
  find /usr/lib/kagami-studio | head -8 | sed 's/^/    /'
else
  echo "  已清除 ✓"
fi
