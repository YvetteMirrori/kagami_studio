#!/usr/bin/env bash
# 探测 GitHub 连通性，并找出 python-build-standalone 的 3.12 资产。
set -uo pipefail

echo "=== 连通性 ==="
for url in https://github.com https://api.github.com https://objects.githubusercontent.com; do
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$url" 2>/dev/null || echo "ERR")
  printf '  %-45s %s\n' "$url" "$code"
done

echo
echo "=== 最新 release 里的 3.12 install_only 资产 ==="
API=https://api.github.com/repos/astral-sh/python-build-standalone/releases/latest
json=$(curl -sL --max-time 30 "$API" 2>/dev/null)
if [ -z "$json" ]; then
  echo "  ✗ 拿不到 API 响应"
  exit 1
fi

tag=$(printf '%s' "$json" | jq -r '.tag_name // empty' 2>/dev/null)
echo "  tag: ${tag:-（解析失败）}"

printf '%s' "$json" \
  | jq -r '.assets[].browser_download_url' 2>/dev/null \
  | grep -E 'cpython-3\.1[2-4]\.[0-9]+\+[0-9]+-x86_64-unknown-linux-gnu-install_only' \
  | grep -v debug \
  | head -6 \
  | sed 's/^/    /'

n=$(printf '%s' "$json" | jq -r '.assets | length' 2>/dev/null)
echo "  （这个 tag 一共 $n 个资产）"
