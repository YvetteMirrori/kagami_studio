#!/usr/bin/env bash
# 把 Linux 构建环境准备好。
#
# 在 Ubuntu 22.04 上跑（glibc 2.35，打出来的包能覆盖 22.04+ 和 Debian 12+）。
# 必须 root。
set -euo pipefail

MIRROR="${MIRROR:-https://mirrors.ustc.edu.cn/ubuntu}"

echo "=== 1. 换 apt 源 -> $MIRROR ==="
if [ ! -f /etc/apt/sources.list.bak ]; then
  cp /etc/apt/sources.list /etc/apt/sources.list.bak
  echo "  已备份到 /etc/apt/sources.list.bak"
fi
sed -i -E "s#https?://(archive|security)\.ubuntu\.com/ubuntu/?#${MIRROR}/#g" /etc/apt/sources.list
grep -cE "^deb " /etc/apt/sources.list | sed 's/^/  deb 行数: /'

echo
echo "=== 2. apt update ==="
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
echo "  ok"

echo
echo "=== 3. 安装构建工具 ==="
# 逐个列出来，用不上的可以删：
#   ca-certificates curl wget  下载
#   build-essential            编译器（万一某个依赖没有轮子）
#   python3 python3-venv       兜底，主要用 standalone Python
#   dpkg-dev                   打 .deb
#   rpm                        打 .rpm
#   file patchelf              AppImage 需要改 RPATH
#   squashfs-tools zsync       AppImage 的打包工具依赖
#   libfuse2                   AppImage 运行时（容器里测试用）
#   rsync jq                   杂项
apt-get install -y -qq --no-install-recommends \
  ca-certificates curl wget unzip xz-utils \
  build-essential \
  python3 python3-venv python3-dev \
  dpkg-dev fakeroot \
  rpm \
  file patchelf \
  squashfs-tools zsync \
  libfuse2 \
  rsync jq git

echo "  ok"

echo
echo "=== 4. 环境摘要 ==="
printf '  %-16s %s\n' "distro"  "$(. /etc/os-release; echo "$PRETTY_NAME")"
printf '  %-16s %s\n' "glibc"   "$(ldd --version | head -1 | awk '{print $NF}')"
printf '  %-16s %s\n' "python3" "$(python3 -V 2>&1)"
for c in gcc make dpkg-deb rpmbuild patchelf mksquashfs; do
  printf '  %-16s %s\n' "$c" "$(command -v "$c" >/dev/null 2>&1 && echo 有 || echo 缺)"
done
