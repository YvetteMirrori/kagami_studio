#!/usr/bin/env bash
# RHEL 系（AlmaLinux / Rocky / Oracle / RHEL）环境准备
#
# 关键点：这台机器的网络在镜像模式下**必须显式走代理** ——
# 直连全部失败，TUN 不透明转发（Ubuntu/Debian/Fedora 上都是同一个结论）。
# dnf 4 在 /etc/dnf/dnf.conf 里配 proxy 即可。
set -uo pipefail

PROXY="${PROXY:-http://127.0.0.1:7897}"

echo "=== 系统 ==="
. /etc/os-release 2>/dev/null || true
echo "  ${PRETTY_NAME:-?}"
echo "  glibc: $(ldd --version 2>/dev/null | head -1 | sed 's/.* //')"
echo "  dnf  : $(dnf --version 2>/dev/null | head -1)"

echo
echo "=== 1. 给 dnf 配代理 ==="
if grep -q '^proxy=' /etc/dnf/dnf.conf 2>/dev/null; then
  sed -i "s|^proxy=.*|proxy=${PROXY}|" /etc/dnf/dnf.conf
else
  printf 'proxy=%s\n' "$PROXY" >> /etc/dnf/dnf.conf
fi
# AlmaLinux 8 的 dnf.conf 可能没有 [main] 段
if ! grep -q '^\[main\]' /etc/dnf/dnf.conf 2>/dev/null; then
  sed -i '1i [main]' /etc/dnf/dnf.conf
fi
grep -E '^\[main\]|^proxy=' /etc/dnf/dnf.conf | sed 's/^/  /'

echo
echo "=== 2. dnf makecache ==="
if dnf -y makecache 2>&1 | tail -5 | sed 's/^/  /'; then
  echo "  仓库索引:"
  dnf repolist 2>/dev/null | head -10 | sed 's/^/    /'
else
  echo "  ✗ makecache 失败"
fi

echo
echo "=== 3. 装测试需要的工具 ==="
# python3 用来发推理请求；gawk/xz 有些精简镜像没有
pkgs="python3 gawk xz"
# rpm-build 只有真要构建时才需要，测试不需要，省时间
dnf install -y -q $pkgs 2>&1 | tail -6 | sed 's/^/  /'

echo
echo "=== 4. 验证 ==="
for c in python3 gawk xz rpm dnf; do
  printf '  %-10s %s\n' "$c" "$(command -v "$c" || echo '(缺)')"
done
printf '  %-10s %s\n' "python3" "$(python3 -V 2>&1)"
printf '  %-10s %s\n' "glibc" "$(ldd --version 2>/dev/null | head -1 | sed 's/.* //')"
