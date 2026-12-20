#!/usr/bin/env bash
# Fedora 环境准备：换国内镜像 + 装构建/测试工具
#
# Fedora 45 把 repo 定义挪到了 /usr/share/dnf5/repos.d/，44 还在
# /etc/yum.repos.d/，所以这里自动识别。
set -uo pipefail

MIRROR="${MIRROR:-https://mirrors.ustc.edu.cn/fedora}"

if ls /usr/share/dnf5/repos.d/*.repo >/dev/null 2>&1; then
  REPODIR=/usr/share/dnf5/repos.d
else
  REPODIR=/etc/yum.repos.d
fi
echo "=== 0. repo 目录: $REPODIR ==="

echo
echo "=== 1. 换镜像 -> $MIRROR ==="
if [ ! -d "$REPODIR.orig" ]; then
  cp -a "$REPODIR" "$REPODIR.orig"
  echo "  已备份到 $REPODIR.orig"
fi

# 注意 releases 仓库的 URL 必须带 /os/ 后缀，少了会 404
sed -i \
  -e "s|^metalink=https://mirrors\.fedoraproject\.org/metalink?repo=fedora-\\\$releasever&arch=\\\$basearch$|baseurl=${MIRROR}/releases/\$releasever/Everything/\$basearch/os/|" \
  -e "s|^metalink=https://mirrors\.fedoraproject\.org/metalink?repo=updates-released-f\\\$releasever&arch=\\\$basearch$|baseurl=${MIRROR}/updates/\$releasever/Everything/\$basearch/|" \
  "$REPODIR/fedora.repo" "$REPODIR/fedora-updates.repo"

grep -hE '^baseurl=' "$REPODIR"/fedora*.repo | sed 's/^/  /'
if ! grep -q '^baseurl=' "$REPODIR/fedora.repo"; then
  echo "  ✗ 替换失败，metalink 还在："
  grep -E '^metalink=' "$REPODIR/fedora.repo" | sed 's/^/    /'
  exit 1
fi

echo
echo "=== 2. dnf makecache ==="
dnf -y makecache 2>&1 | tail -5 | sed 's/^/  /'

echo
echo "=== 3. 装工具 ==="
# gawk  WSL 精简镜像没有 awk；xz 打 rpm 用；rpm-build 提供 rpmbuild
dnf install -y -q \
  gawk xz make gcc gcc-c++ \
  rpm-build \
  python3-pip python3-devel \
  tar findutils diffutils which \
  curl wget \
  2>&1 | tail -8 | sed 's/^/  /'

echo
echo "=== 4. 验证 ==="
for c in awk xz make gcc rpmbuild pip3 rpm dnf5; do
  printf '  %-10s %s\n' "$c" "$(command -v "$c" || echo '(缺)')"
done
printf '  %-10s %s\n' "distro" "$(. /etc/os-release; echo "$PRETTY_NAME")"
printf '  %-10s %s\n' "glibc" "$(ldd --version | head -1 | awk '{print $NF}')"
printf '  %-10s %s\n' "python3" "$(python3 -V 2>&1)"
printf '  %-10s %s\n' "rpm" "$(rpm --version)"
