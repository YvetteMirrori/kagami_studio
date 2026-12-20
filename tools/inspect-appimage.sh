#!/usr/bin/env bash
set -uo pipefail
R=/opt/kagami-test-appimage/squashfs-root

echo "=== AppRun 的服务端日志 ==="
head -22 /opt/kagami-test-appimage/data/logs/server.log 2>/dev/null | sed 's/^/  /'

echo
echo "=== AppImage 里的模型 ==="
ls -1 "$R/runtime/models/" 2>/dev/null | sed 's/^/  /'
echo "  合计: $(du -sh "$R/runtime/models" 2>/dev/null | cut -f1)"

echo
echo "=== 各部分体积 ==="
for d in runtime/python runtime/site-packages runtime/models app usr; do
  printf '  %-24s %s\n' "$d" "$(du -sh "$R/$d" 2>/dev/null | cut -f1)"
done
printf '  %-24s %s\n' "合计" "$(du -sh "$R" | cut -f1)"

echo
echo "=== .desktop 内容 ==="
cat "$R/kagami-studio.desktop" | sed 's/^/  /'
