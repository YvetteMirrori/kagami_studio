#!/usr/bin/env bash
set -uo pipefail
echo "=== 数据目录 ==="
find /opt/kagami-test/data -type f 2>/dev/null | sed 's/^/  /'
echo
echo "=== server.log 前 30 行 ==="
head -30 /opt/kagami-test/data/logs/server.log 2>/dev/null | sed 's/^/  /'
echo
echo "=== server.log 行数 ==="
wc -l /opt/kagami-test/data/logs/server.log 2>/dev/null | sed 's/^/  /'
