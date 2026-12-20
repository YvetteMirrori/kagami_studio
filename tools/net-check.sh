#!/usr/bin/env bash
# 检查当前网络：直连 / 代理 分别能不能用
set -uo pipefail

echo "  发行版: $(. /etc/os-release 2>/dev/null && echo "$PRETTY_NAME" || echo ?)"

if ! command -v curl >/dev/null 2>&1; then
  echo "  (没有 curl，用 bash /dev/tcp 测)"
  for hp in "api.github.com:443" "mirrors.ustc.edu.cn:443" "127.0.0.1:7897"; do
    h="${hp%:*}"; p="${hp#*:}"
    if timeout 6 bash -c "cat < /dev/null > /dev/tcp/$h/$p" 2>/dev/null; then
      echo "  ✓ $hp"
    else
      echo "  ✗ $hp"
    fi
  done
  exit 0
fi

echo "  --- 直连（--noproxy '*'）"
for u in https://api.github.com https://mirrors.ustc.edu.cn https://mirrors.tuna.tsinghua.edu.cn; do
  c=$(curl -s -o /dev/null -w '%{http_code}' --noproxy '*' --max-time 20 -A 'curl/8' "$u" 2>/dev/null || echo ERR)
  printf '    %-40s %s\n' "$u" "$c"
done

echo "  --- 走代理 127.0.0.1:7897"
for u in https://api.github.com https://mirrors.ustc.edu.cn; do
  c=$(curl -s -o /dev/null -w '%{http_code}' -x http://127.0.0.1:7897 --max-time 20 -A 'curl/8' "$u" 2>/dev/null || echo ERR)
  printf '    %-40s %s\n' "$u" "$c"
done
