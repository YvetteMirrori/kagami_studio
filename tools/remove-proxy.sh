#!/usr/bin/env bash
# 去掉各包管理器里的代理配置（回到直连）
#
# 背景：这台机器在 Clash 的 TUN 镜像模式下，直连是不通的、必须走 127.0.0.1:7897；
# 但 Clash 一关，TUN 消失，直连就通了、代理反而不在。
# 两种情况都遇到过，所以这里做成可来回切换的形式。
set -uo pipefail

echo "=== 系统 ==="
. /etc/os-release 2>/dev/null || true
echo "  ${PRETTY_NAME:-?}"

echo
echo "=== 1. apt ==="
if [ -f /etc/apt/apt.conf.d/99proxy ]; then
  rm -f /etc/apt/apt.conf.d/99proxy
  echo "  已删 /etc/apt/apt.conf.d/99proxy"
else
  echo "  无"
fi

echo
echo "=== 2. dnf ==="
if [ -f /etc/dnf/dnf.conf ] && grep -q '^proxy=' /etc/dnf/dnf.conf; then
  sed -i '/^proxy=/d' /etc/dnf/dnf.conf
  echo "  已从 /etc/dnf/dnf.conf 删掉 proxy="
else
  echo "  无"
fi

echo
echo "=== 3. zypper ==="
if [ -f /etc/sysconfig/proxy ]; then
  sed -i 's/^PROXY_ENABLED=.*/PROXY_ENABLED="no"/' /etc/sysconfig/proxy
  sed -i '/^HTTP_PROXY=/d; /^HTTPS_PROXY=/d; /^FTP_PROXY=/d' /etc/sysconfig/proxy
  echo "  已把 /etc/sysconfig/proxy 改成 PROXY_ENABLED=\"no\""
else
  echo "  无"
fi

echo
echo "=== 4. pip ==="
for f in /root/.config/pip/pip.conf /etc/pip.conf; do
  if [ -f "$f" ] && grep -q '^proxy' "$f"; then
    sed -i '/^proxy/d' "$f"
    echo "  已从 $f 删掉 proxy"
  fi
done

echo
echo "=== 5. 验证直连 ==="
if command -v curl >/dev/null 2>&1; then
  for u in https://api.github.com https://mirrors.ustc.edu.cn; do
    c=$(curl -s -o /dev/null -w '%{http_code}' --noproxy '*' --max-time 20 -A 'curl/8' "$u" 2>/dev/null || echo ERR)
    printf '  %-38s %s\n' "$u" "$c"
  done
else
  echo "  (没有 curl)"
  for hp in "api.github.com:443" "mirrors.ustc.edu.cn:443"; do
    if timeout 6 bash -c "cat < /dev/null > /dev/tcp/${hp%:*}/${hp#*:}" 2>/dev/null; then
      echo "  ✓ $hp"
    else
      echo "  ✗ $hp"
    fi
  done
fi
