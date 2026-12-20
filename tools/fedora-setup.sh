#!/usr/bin/env bash
# Fedora 环境准备：换国内镜像 + 装构建/测试工具
set -uo pipefail

MIRROR="${MIRROR:-https://mirrors.ustc.edu.cn/fedora}"
REPODIR=/usr/share/dnf5/repos.d

echo "=== 1. 换镜像 -> $MIRROR ==="
if [ ! -f "$REPODIR/fedora.repo.orig" ]; then
  cp -a "$REPODIR" "$REPODIR.orig"
fi
# dnf5 用 metalink 做重定向，换成直连 baseurl
sed -i \
  -e "s|^metalink=https://mirrors\.fedoraproject\.org/metalink?repo=fedora-\\\$releasever&arch=\\\$basearch$|baseurl=${MIRROR}/releases/\$releasever/Everything/\$basearch/os/|" \
  -e "s|^metalink=https://mirrors\.fedoraproject\.org/metalink?repo=updates-released-f\\\$releasever&arch=\\\$basearch$|baseurl=${MIRROR}/updates/\$releasever/Everything/\$basearch/|" \
  "$REPODIR/fedora.repo" "$REPODIR/fedora-updates.repo"

grep -E '^baseurl=' "$REPODIR"/fedora*.repo | sed 's/^/  /'
if ! grep -q '^baseurl=' "$REPODIR/fedora.repo"; then
  echo "  ✗ 替换失败，metalink 还在："
  grep -E '^metalink=' "$REPODIR/fedora.repo" | sed 's/^/    /'
  exit 1
fi

echo
echo "=== 2. dnf makecache ==="
dnf -y makecache 2>&1 | tail -6 | sed 's/^/  /'

echo
echo "=== 3. 装工具 ==="
# gawk     WSL 精简镜像没有 awk
# xz       打 rpm 用
# rpm-build rpmbuild
# python3-pip / devel  测试用
dnf install -y -q \
  gawk xz make gcc gcc-c++ \
  rpm-build \
  python3-pip python3-devel \
  tar findutils diffutils which \
  curl wget \
  2>&1 | tail -12 | sed 's/^/  /'

echo
echo "=== 4. 验证 ==="
for c in awk xz make gcc rpmbuild pip3 rpm dnf5; do
  printf '  %-10s %s\n' "$c" "$(command -v "$c" || echo '(缺)')"
done
printf '  %-10s %s\n' "python3" "$(python3 -V 2>&1)"
printf '  %-10s %s\n' "glibc" "$(ldd --version | head -1 | awk '{print $NF}')"
printf '  %-10s %s\n' "rpm" "$(rpm --version)"
