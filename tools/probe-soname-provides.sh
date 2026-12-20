#!/usr/bin/env bash
# 查各发行版 glibc 等包提供的 soname 形式是否一致
set -uo pipefail

echo "=== 系统 ==="
. /etc/os-release 2>/dev/null || true
echo "  ${PRETTY_NAME:-?}"

echo
echo "=== glibc 提供的 libc.so.6 相关 ==="
rpm -q --provides glibc 2>/dev/null | grep -E 'libc\.so\.6' | head -8 | sed 's/^/  /' || echo "  (查不到)"

echo
echo "=== 有没有 GLIBC_2.28 / 2.34 这样的版本化 provide ==="
rpm -q --provides glibc 2>/dev/null | grep -E 'GLIBC_2\.(2[0-9]|3[0-9])' | sort -u | tail -8 | sed 's/^/  /' || echo "  (没有)"

echo
echo "=== 各库的包名和 soname provide ==="
for lib in libgcc_s.so.1 libstdc++.so.6 libz.so.1 libgomp.so.1; do
  echo "  --- $lib"
  owner=$(rpm -q --whatprovides "$lib()(64bit)" 2>/dev/null | head -1)
  echo "      包: ${owner:-(无)}"
done

echo
echo "=== 包名层面的对照 ==="
for p in libgcc libgcc_s1 libstdc++ libstdc++6 zlib libz1 libgomp libgomp1 tbb libtbb12; do
  v=$(rpm -q "$p" --qf '%{NAME}-%{VERSION}' 2>/dev/null | head -1)
  [ -n "$v" ] && printf '  %-14s %s\n' "$p" "$v"
done
