#!/usr/bin/env bash
# 探测 pip 可用的源：直连 vs 走代理。
set -uo pipefail
P=http://127.0.0.1:7897

probe() {
  local label="$1" url="$2" use_proxy="$3"
  local extra=()
  [ "$use_proxy" = "proxy" ] && extra=(-x "$P")
  [ "$use_proxy" = "noproxy" ] && extra=(--noproxy '*')
  local code
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "${extra[@]}" "$url" 2>/dev/null || echo ERR)
  printf '  %-38s %-8s %s\n' "$label" "$use_proxy" "$code"
}

echo "=== 各源可达性 ==="
for m in \
  "https://pypi.mirrors.ustc.edu.cn/simple/fastapi/" \
  "https://pypi.tuna.tsinghua.edu.cn/simple/fastapi/" \
  "https://mirrors.aliyun.com/pypi/simple/fastapi/" \
  "https://pypi.org/simple/fastapi/" \
  ; do
  probe "$m" "$m" noproxy
  probe "$m" "$m" proxy
done
