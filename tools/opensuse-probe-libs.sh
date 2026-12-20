#!/usr/bin/env bash
# 在 openSUSE 上查 libgomp / tbb 由哪个包提供（含未安装的仓库包）
set -uo pipefail

echo "=== 谁提供 libgomp.so.1 ==="
zypper --non-interactive search --provides 'libgomp.so.1' 2>/dev/null | head -10 | sed 's/^/  /'
echo "  --- what-provides:"
zypper --non-interactive what-provides 'libgomp.so.1()(64bit)' 2>&1 | head -8 | sed 's/^/    /'

echo
echo "=== 谁提供 libtbb.so.12 ==="
zypper --non-interactive search --provides 'libtbb.so.12' 2>/dev/null | head -10 | sed 's/^/  /'

echo
echo "=== 仓库里包名对照 ==="
for p in libgomp1 gcc libgcc_s1 libstdc++6 libz1 tbb libtbb12; do
  r=$(zypper --non-interactive search --match-exact --type package "$p" 2>/dev/null | grep -E '^\s*[a-z]' | head -1)
  printf '  %-14s %s\n' "$p" "${r:-(仓库里没有)}"
done
