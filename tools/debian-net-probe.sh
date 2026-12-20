#!/usr/bin/env bash
# 极简 Debian 镜像的网络诊断（没有 curl / python，用 bash 内建）
set -uo pipefail

echo "=== /etc/resolv.conf ==="
cat /etc/resolv.conf 2>/dev/null | sed 's/^/  /' || echo "  (无)"

echo
echo "=== 路由 ==="
ip route show 2>/dev/null | sed 's/^/  /' || echo "  (没有 ip 命令)"
ip -4 addr show 2>/dev/null | grep -E 'inet ' | sed 's/^/  /'

echo
echo "=== 能不能连宿主网关的 7897 ==="
gw=$(ip route show default 2>/dev/null | awk '{print $3}' | head -1)
echo "  默认网关: ${gw:-(无)}"
for target in "127.0.0.1:7897" "${gw:-127.0.0.1}:7897"; do
  if timeout 5 bash -c "cat < /dev/null > /dev/tcp/${target%:*}/${target#*:}" 2>/dev/null; then
    echo "  ✓ $target 可达"
  else
    echo "  ✗ $target 不通"
  fi
done

echo
echo "=== 直连（TCP 80，绕过 DNS 用 IP）==="
for hp in "198.18.0.55:80" "91.189.91.38:80" "mirrors.ustc.edu.cn:80"; do
  if timeout 6 bash -c "cat < /dev/null > /dev/tcp/${hp%:*}/${hp#*:}" 2>/dev/null; then
    echo "  ✓ $hp"
  else
    echo "  ✗ $hp"
  fi
done

echo
echo "=== DNS 解析 ==="
for h in mirrors.ustc.edu.cn deb.debian.org; do
  if command -v getent >/dev/null 2>&1; then
    r=$(getent hosts "$h" 2>/dev/null | head -1)
    echo "  $h -> ${r:-(解析失败)}"
  fi
done

echo
echo "=== 有没有 /etc/apt/apt.conf.d 里的代理配置 ==="
grep -ril 'proxy' /etc/apt/apt.conf.d/ 2>/dev/null | sed 's/^/  /' || echo "  (无)"

echo
echo "=== 对比：同一时刻 Ubuntu-22.04 能不能连 ==="
echo "  （下面在宿主侧测，这里只记录本机状态）"
cat /proc/net/route 2>/dev/null | head -3 | sed 's/^/  /'
