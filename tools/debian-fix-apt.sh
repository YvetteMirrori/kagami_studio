#!/usr/bin/env bash
# 修 Debian 11 (bullseye) 的 apt
#
# 问题：bullseye 已经 EOL，镜像上的 bullseye-security pool 被回收了，
# 所有 security 包 404。镜像还残留旧索引，所以 apt 一直去那些死链。
#
# 处理：清掉镜像自带的索引缓存，源只留 main + updates（这两个还在），
# 从 main 里拿 ca-certificates / curl / python3 等。
set -uo pipefail

PROXY="${PROXY:-http://127.0.0.1:7897}"
MIRROR="${MIRROR:-http://mirrors.ustc.edu.cn/debian}"

echo "=== 1. 清掉旧的索引缓存 ==="
rm -rf /var/lib/apt/lists/*
mkdir -p /var/lib/apt/lists/partial
echo "  已清"

echo
echo "=== 2. 写 sources.list（只用 main + updates）==="
printf '%s\n' \
  "deb ${MIRROR} bullseye main" \
  "deb ${MIRROR} bullseye-updates main" \
  > /etc/apt/sources.list
sed 's/^/    /' /etc/apt/sources.list

echo
echo "=== 3. 代理 ==="
printf 'Acquire::http::Proxy "%s";\nAcquire::https::Proxy "%s";\n' "$PROXY" "$PROXY" \
  > /etc/apt/apt.conf.d/99proxy
echo "  $PROXY"

echo
echo "=== 4. apt update ==="
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq 2>&1 | tail -6 | sed 's/^/  /'
echo "  ---"
echo "  索引文件数: $(ls /var/lib/apt/lists/*_Packages 2>/dev/null | wc -l)"
apt-cache policy 2>/dev/null | grep -c 'Candidate:' | sed 's/^/  包条目: /'

echo
echo "=== 5. 装 ca-certificates ==="
apt-get install -y -qq --no-install-recommends ca-certificates 2>&1 | tail -5 | sed 's/^/  /'
echo "  已装: $(dpkg -l ca-certificates 2>/dev/null | grep -c '^ii')"

echo
echo "=== 6. 装其它工具 ==="
apt-get install -y -qq --no-install-recommends \
  curl wget python3 gawk xz-utils tar file binutils 2>&1 | tail -8 | sed 's/^/  /'

echo
echo "=== 7. 验证 ==="
for c in curl wget python3 gawk xz dpkg-deb objdump; do
  printf '  %-12s %s\n' "$c" "$(command -v "$c" || echo '(缺)')"
done
printf '  %-12s %s\n' "python3" "$(python3 -V 2>&1)"
printf '  %-12s %s\n' "glibc" "$(ldd --version | head -1 | awk '{print $NF}')"
