#!/usr/bin/env bash
set -uo pipefail
S=/opt/kagami-test-appimage/squashfs-root/runtime/site-packages

echo "=== llvmlite 里最大的文件 ==="
find "$S/llvmlite" -type f -printf '%s %p\n' 2>/dev/null | sort -rn | head -8 | \
  awk '{printf "  %7.1f MB  %s\n", $1/1048576, $2}' | sed "s|$S/||"

echo
echo "=== onnxruntime 里最大的文件 ==="
find "$S/onnxruntime" -type f -printf '%s %p\n' 2>/dev/null | sort -rn | head -8 | \
  awk '{printf "  %7.1f MB  %s\n", $1/1048576, $2}' | sed "s|$S/||"

echo
echo "=== 测试目录占多少 ==="
tot=0
while IFS= read -r d; do
  s=$(du -sk "$d" 2>/dev/null | cut -f1)
  tot=$((tot + s))
done < <(find "$S" -type d \( -name test -o -name tests \) 2>/dev/null)
echo "  $((tot / 1024)) MB"

echo
echo "=== .pyi 类型桩占多少 ==="
find "$S" -name '*.pyi' -printf '%s\n' 2>/dev/null | awk '{s+=$1} END {printf "  %.1f MB\n", s/1048576}'

echo
echo "=== __pycache__ 占多少 ==="
tot=0
while IFS= read -r d; do
  s=$(du -sk "$d" 2>/dev/null | cut -f1)
  tot=$((tot + s))
done < <(find "$S" -type d -name __pycache__ 2>/dev/null)
echo "  $((tot / 1024)) MB"

echo
echo "=== onnxruntime 的 provider 库（CPU 之外都可以删）==="
ls -1 "$S/onnxruntime/capi/" 2>/dev/null | grep -E '\.so' | sed 's/^/  /'
