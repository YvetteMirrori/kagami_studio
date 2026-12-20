#!/usr/bin/env bash
# 确认 USTC 上 Fedora 45 的正确路径
set -uo pipefail
B=https://mirrors.ustc.edu.cn/fedora

for p in \
  "/releases/45/Everything/x86_64/os/repodata/repomd.xml" \
  "/releases/45/Everything/x86_64/repodata/repomd.xml" \
  "/updates/45/Everything/x86_64/repodata/repomd.xml" \
  "/releases/44/Everything/x86_64/os/repodata/repomd.xml" \
  ; do
  c=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$B$p" 2>/dev/null || echo ERR)
  printf '  %-4s %s\n' "$c" "$p"
done

echo
echo "=== releases 目录下有什么版本 ==="
curl -s --max-time 20 "$B/releases/" 2>/dev/null | grep -oE '>[0-9]+/<' | tr -d '></' | sort -n | tail -8 | sed 's/^/  /'
