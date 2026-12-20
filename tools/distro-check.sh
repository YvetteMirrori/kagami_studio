#!/usr/bin/env bash
# 通用发行版自检（不依赖 awk，极简镜像也能跑）
set -uo pipefail

echo "=== 系统 ==="
. /etc/os-release 2>/dev/null || true
echo "  ID        : ${ID:-?}"
echo "  PRETTY    : ${PRETTY_NAME:-?}"
echo "  VERSION_ID: ${VERSION_ID:-?}"
printf '  glibc     : %s\n' "$(ldd --version 2>/dev/null | head -1)"
printf '  kernel    : %s\n' "$(uname -r)"
printf '  user      : %s\n' "$(id -un)"
printf '  python3   : %s\n' "$(python3 -V 2>&1 || echo 缺)"

echo
echo "=== 包管理 ==="
printf '  rpm    : %s\n' "$(rpm --version 2>/dev/null || echo 缺)"
printf '  dnf    : %s\n' "$(dnf --version 2>/dev/null | head -1 || echo 缺)"
printf '  zypper : %s\n' "$(zypper --version 2>/dev/null | head -1 || echo 缺)"
printf '  pacman : %s\n' "$(pacman --version 2>/dev/null | head -1 || echo 缺)"
printf '  apt    : %s\n' "$(apt-get --version 2>/dev/null | head -1 || echo 缺)"
printf '  dpkg   : %s\n' "$(dpkg --version 2>/dev/null | head -1 || echo 缺)"

echo
echo "=== 仓库文件 ==="
for d in /etc/yum.repos.d /etc/zypp/repos.d /etc/apt/sources.list.d/broken; do
  if [ -d "$d" ]; then
    echo "  $d:"
    ls "$d" 2>/dev/null | head -8 | sed 's/^/    /'
  fi
done
[ -f /etc/pacman.d/mirrorlist ] && echo "  /etc/pacman.d/mirrorlist 存在"
[ -f /etc/apt/sources.list ] && echo "  /etc/apt/sources.list 存在"

echo
echo "=== 常用工具 ==="
for c in awk sed grep curl wget tar xz gzip make gcc rpm rpmbuild dpkg-deb; do
  printf '  %-10s %s\n' "$c" "$(command -v "$c" || echo '(缺)')"
done

echo
echo "=== 网络 ==="
P=http://127.0.0.1:7897
printf '  代理 %s : ' "$P"
timeout 5 bash -c "cat < /dev/null > /dev/tcp/127.0.0.1/7897" 2>/dev/null && echo "可达" || echo "不通"
if command -v curl >/dev/null 2>&1; then
  printf '  github 走代理: %s\n' "$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 -x "$P" https://api.github.com 2>/dev/null || echo ERR)"
  printf '  github 直连  : %s\n' "$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 --noproxy '*' https://api.github.com 2>/dev/null || echo ERR)"
else
  echo "  (没有 curl，跳过)"
fi
