#!/usr/bin/env bash
# Debian 环境准备
#
# 三个坑：
#  1. 极简镜像没有 ca-certificates，直接用 https 源会报
#     「No system certificates available」
#  2. Debian 的源域名有好几个（deb./security./ftp./ftp.<国家>.），
#     正则漏一个 backports 就报 Release 文件缺失 —— 干脆整份重写
#  3. **镜像网络模式下 apt 必须显式走 Clash 代理**。虽然 Clash 的 TUN 给了
#     默认路由、DNS 也解析成 fake-IP、TCP 握手甚至能成功，但真正的 HTTP
#     请求会超时。Ubuntu 22.04 上也是同样的结论。
set -uo pipefail

MIRROR="${MIRROR:-https://mirrors.ustc.edu.cn/debian}"
SECMIRROR="${SECMIRROR:-https://mirrors.ustc.edu.cn/debian-security}"
PROXY="${PROXY:-http://127.0.0.1:7897}"

echo "=== 0. 当前 ==="
. /etc/os-release
echo "  $PRETTY_NAME"
echo "  glibc: $(ldd --version | head -1 | awk '{print $NF}')"
echo "  ca-certificates: $(dpkg -l ca-certificates 2>/dev/null | grep -c '^ii') 个"

echo
echo "=== 1. 给 apt 配代理（$PROXY）==="
cat > /etc/apt/apt.conf.d/99proxy <<EOF
Acquire::http::Proxy "$PROXY";
Acquire::https::Proxy "$PROXY";
EOF
echo "  已写 /etc/apt/apt.conf.d/99proxy"

echo
echo "=== 2. 换镜像 ==="
[ -f /etc/apt/sources.list ] && [ ! -f /etc/apt/sources.list.bak ] && cp /etc/apt/sources.list /etc/apt/sources.list.bak
cat > /etc/apt/sources.list <<EOF
deb ${MIRROR} bullseye main
deb ${MIRROR} bullseye-updates main
deb ${SECMIRROR} bullseye-security main
EOF
sed 's/^/    /' /etc/apt/sources.list

echo
echo "=== 3. apt update ==="
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq 2>&1 | tail -8 | sed 's/^/  /'
echo "  ---"
n=$(apt-cache policy 2>/dev/null | grep -c 'Candidate:')
echo "  可安装的包索引条目: $n"

echo
echo "=== 4. 装 ca-certificates 和工具 ==="
apt-get install -y -qq --no-install-recommends \
  ca-certificates \
  curl wget \
  python3 python3-venv \
  gawk xz-utils tar \
  file binutils \
  2>&1 | tail -8 | sed 's/^/  /'

echo
echo "=== 5. 验证 ==="
for c in curl wget python3 gawk xz dpkg-deb objdump; do
  printf '  %-12s %s\n' "$c" "$(command -v "$c" || echo '(缺)')"
done
printf '  %-12s %s\n' "python3" "$(python3 -V 2>&1)"
printf '  %-12s %s\n' "glibc" "$(ldd --version | head -1 | awk '{print $NF}')"
printf '  %-12s %s\n' "https 可达" "$(curl -s -o /dev/null -w '%{http_code}' --max-time 25 -x "$PROXY" https://mirrors.ustc.edu.cn/debian/dists/bullseye/Release 2>/dev/null || echo ERR)"
