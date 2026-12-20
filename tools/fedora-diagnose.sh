#!/usr/bin/env bash
# 查 Fedora 的仓库配置到底在哪
set -uo pipefail

echo "=== /etc/yum.repos.d ==="
ls -la /etc/yum.repos.d/ 2>&1 | sed 's/^/  /'

echo
echo "=== /etc/dnf ==="
ls -la /etc/dnf/ 2>&1 | sed 's/^/  /'

echo
echo "=== dnf repolist ==="
dnf repolist 2>&1 | head -20 | sed 's/^/  /'

echo
echo "=== 有没有 fedora-release ==="
rpm -q fedora-release fedora-repos 2>&1 | sed 's/^/  /'

echo
echo "=== 装了哪些基础包（前 20）==="
rpm -qa 2>/dev/null | wc -l | sed 's/^/  包总数: /'
rpm -qa 2>/dev/null | head -20 | sed 's/^/  /'

echo
echo "=== 常用命令在不在 ==="
for c in awk sed grep curl wget tar gzip xz make gcc python3 pip3; do
  printf '  %-8s %s\n' "$c" "$(command -v "$c" || echo '(缺)')"
done
