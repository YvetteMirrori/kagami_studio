#!/usr/bin/env bash
# Fedora 环境自检
set -uo pipefail

echo "=== 系统 ==="
printf '  distro : %s\n' "$(. /etc/os-release; echo "$PRETTY_NAME")"
printf '  kernel : %s\n' "$(uname -r)"
printf '  arch   : %s\n' "$(uname -m)"
printf '  glibc  : %s\n' "$(ldd --version | head -1 | awk '{print $NF}')"
printf '  user   : %s (uid %s)\n' "$(id -un)" "$(id -u)"
printf '  cpu    : %s 核\n' "$(nproc)"
printf '  mem    : %s\n' "$(free -h | awk '/^Mem:/{print $2}')"
printf '  disk   : %s 可用\n' "$(df -h / | awk 'NR==2{print $4}')"

echo
echo "=== 包管理 ==="
printf '  rpm      : %s\n' "$(rpm --version)"
printf '  dnf      : %s\n' "$(dnf --version 2>/dev/null | head -1)"
printf '  rpmbuild : %s\n' "$(command -v rpmbuild || echo '(缺)')"

echo
echo "=== 现有 repo ==="
ls /etc/yum.repos.d/ 2>/dev/null | sed 's/^/  /'

echo
echo "=== python ==="
printf '  python3 : %s\n' "$(python3 -V 2>&1)"
printf '  pip     : %s\n' "$(command -v pip3 || echo '(缺)')"

echo
echo "=== 网络 ==="
c=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 https://api.github.com 2>/dev/null || echo ERR)
echo "  api.github.com 直连: $c"
c2=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 -x http://127.0.0.1:7897 https://api.github.com 2>/dev/null || echo ERR)
echo "  api.github.com 代理: $c2"
