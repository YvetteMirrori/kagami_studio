#!/usr/bin/env bash
# 镜像网络下测代理。
set -uo pipefail
PORT="${1:-7897}"

echo "=== TCP $(127.0.0.1):$PORT ==="
if timeout 5 bash -c "cat < /dev/null > /dev/tcp/127.0.0.1/$PORT" 2>/dev/null; then
  echo "  可达"
else
  echo "  不通"
  exit 1
fi

echo
echo "=== 通过代理访问 ==="
for url in https://api.github.com https://github.com; do
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 25 -x "http://127.0.0.1:$PORT" "$url" 2>/dev/null || echo ERR)
  printf '  %-32s %s\n' "$url" "$code"
done

echo
echo "=== 不走代理对照 ==="
code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 --noproxy '*' https://api.github.com 2>/dev/null || echo ERR)
echo "  直连 api.github.com: $code"
