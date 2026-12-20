#!/usr/bin/env bash
# 探测 WSL 能不能走 Windows 上的代理，并测 GitHub。
set -uo pipefail

PORT="${PORT:-7897}"

echo "=== WSL 网络模式 ==="
if [ -f /mnt/c/Users/*/.wslconfig ] 2>/dev/null; then
  cat /mnt/c/Users/*/.wslconfig 2>/dev/null | sed 's/^/  /'
else
  echo "  (没有 .wslconfig，用默认 NAT 模式)"
fi
hostip=$(ip route show default 2>/dev/null | awk '{print $3}' | head -1)
echo "  WSL 自己的 IP : $(hostname -I | awk '{print $1}')"
echo "  Windows 宿主 IP: ${hostip:-未识别}"

echo
echo "=== 候选代理地址 ==="
for hp in "127.0.0.1:$PORT" "${hostip}:$PORT"; do
  printf '  %-24s ' "$hp"
  if timeout 5 bash -c "cat < /dev/null > /dev/tcp/${hp%:*}/${hp#*:}" 2>/dev/null; then
    echo "可达 ✓"
  else
    echo "不通"
  fi
done
