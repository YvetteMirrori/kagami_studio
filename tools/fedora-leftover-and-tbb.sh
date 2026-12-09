#!/usr/bin/env bash
set -uo pipefail
echo "=== /usr/lib/kagami-studio 残留 ==="
if [ -d /usr/lib/kagami-studio ]; then
  find /usr/lib/kagami-studio | head -20 | sed 's/^/  /'
  echo "  文件数: $(find /usr/lib/kagami-studio -type f | wc -l)"
  echo "  体积: $(du -sh /usr/lib/kagami-studio | cut -f1)"
else
  echo "  已不存在"
fi

echo
echo "=== Fedora 上 TBB 的包名 ==="
dnf repoquery --quiet --latest-limit 1 --queryformat '%{name}-%{version}\n' 'tbb*' 2>/dev/null | head -6 | sed 's/^/  /'
echo "  ---"
dnf repoquery --quiet --whatprovides 'libtbb.so.12()(64bit)' --queryformat '%{name}\n' 2>/dev/null | head -3 | sed 's/^/  提供 libtbb.so.12: /'
