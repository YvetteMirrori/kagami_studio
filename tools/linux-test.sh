#!/usr/bin/env bash
# Linux 一键测试：自动判断发行版，跑对应的包测试。
#
# 用法：
#   bash tools/linux-test.sh                 # 自动判断
#   bash tools/linux-test.sh deb             # 强制测 .deb
#   bash tools/linux-test.sh rpm             # 强制测 .rpm（dnf/zypper 自动区分）
#   bash tools/linux-test.sh appimage        # 强制测 AppImage
#   bash tools/linux-test.sh install         # 只跑「装完自检」（verify-install.sh）
#
# 环境变量：
#   REPO=<仓库路径>   默认 /mnt/d/Code/DSH/kagami_studio/kagami_studio
#   PORT=<端口>       默认各脚本自己的值
#
# 需要 root（要装包、改 /usr）。
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="${REPO:-/mnt/d/Code/DSH/kagami_studio/kagami_studio}"

if [ "$(id -u)" != "0" ]; then
  echo "需要 root（要装包、写 /usr）。用 sudo bash $0"
  exit 1
fi

if [ ! -d "$REPO/server" ]; then
  echo "找不到仓库：$REPO"
  echo "用 REPO=/path/to/kagami_studio bash $0 指定"
  exit 1
fi

# ── 判断发行版 ──
. /etc/os-release 2>/dev/null || true
ID_="${ID:-unknown}"
LIKE_="${ID_LIKE:-}"

detect() {
  case "$ID_ $LIKE_" in
    *debian*|*ubuntu*) echo deb ;;
    *opensuse*|*suse*) echo rpm-zypper ;;
    *rhel*|*fedora*|*centos*|*almalinux*|*rocky*) echo rpm-dnf ;;
    *arch*) echo appimage ;;
    *) echo unknown ;;
  esac
}

KIND="${1:-}"
[ -z "$KIND" ] && KIND="$(detect)"
# 允许只写 rpm，再按包管理器细分
if [ "$KIND" = "rpm" ]; then KIND="$(detect)"; fi
# appimage 是通用兜底
if [ "$KIND" = "unknown" ] || [ -z "$KIND" ]; then KIND="appimage"; fi

echo "==================================================="
echo " 发行版 : ${PRETTY_NAME:-$ID_}"
echo " glibc  : $(ldd --version 2>/dev/null | head -1 | sed 's/.* //')"
echo " 测试   : $KIND"
echo " 仓库   : $REPO"
echo "==================================================="
echo

case "$KIND" in
  deb)
    exec bash "$HERE/test-deb.sh"
    ;;
  rpm-dnf)
    exec bash "$HERE/test-rpm-fedora.sh"
    ;;
  rpm-zypper)
    exec bash "$HERE/test-rpm-opensuse.sh"
    ;;
  appimage)
    if [ "$ID_" = "arch" ]; then
      exec bash "$HERE/test-appimage-arch.sh"
    fi
    exec bash "$HERE/test-appimage.sh"
    ;;
  install)
    exec bash "$HERE/verify-install.sh"
    ;;
  *)
    echo "不认识的类型：$KIND"
    echo "手动指定：deb / rpm / appimage / install"
    exit 1
    ;;
esac
