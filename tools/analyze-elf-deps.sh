#!/usr/bin/env bash
# 分析打包产物对系统的真实依赖：最高 glibc 要求、缺哪些共享库。
# .deb 的 Depends 必须依据这个写，不能凭感觉。
set -uo pipefail

R=/opt/kagami-test-appimage/squashfs-root

echo "=== 所有 ELF 的最高 glibc 要求 ==="
max=""
while IFS= read -r f; do
  v=$(objdump -T "$f" 2>/dev/null | grep -oE 'GLIBC_[0-9]+\.[0-9]+(\.[0-9]+)?' | sort -uV | tail -1)
  if [ -n "$v" ]; then
    if [ -z "$max" ] || [ "$(printf '%s\n%s\n' "$max" "$v" | sort -uV | tail -1)" != "$max" ]; then
      max="$v"
    fi
  fi
done < <(find "$R" -type f \( -name '*.so' -o -name '*.so.*' -o -perm -u+x \) 2>/dev/null | head -400)
echo "  最高: ${max:-未测出}"

echo
echo "=== 按文件列出前 10 个要求最高的 ==="
find "$R" -type f \( -name '*.so*' -o -perm -u+x \) 2>/dev/null | while IFS= read -r f; do
  v=$(objdump -T "$f" 2>/dev/null | grep -oE 'GLIBC_[0-9]+\.[0-9]+(\.[0-9]+)?' | sort -uV | tail -1)
  [ -n "$v" ] && echo "$v $(basename "$f")"
done | sort -uV | tail -10 | sed 's/^/  /'

echo
echo "=== 关键二进制缺不缺库（ldd 里的 not found）==="
missing=0
for f in "$R/runtime/python/bin/python3" \
         "$R/runtime/site-packages/onnxruntime/capi/onnxruntime_pybind11_state.cpython-312-x86_64-linux-gnu.so" \
         "$R/runtime/site-packages/llvmlite/binding/libllvmlite.so" \
         "$R/runtime/site-packages/numpy.libs/libscipy_openblas64_-4b78795a.so"; do
  [ -f "$f" ] || continue
  out=$(ldd "$f" 2>/dev/null | grep 'not found')
  name=$(basename "$f")
  if [ -z "$out" ]; then
    echo "  ✓ $name"
  else
    echo "  ✗ $name"
    echo "$out" | sed 's/^/      /'
    missing=$((missing + 1))
  fi
done

echo
echo "=== 全部 not found 汇总 ==="
allmiss=$(find "$R" -name '*.so*' -type f -print0 2>/dev/null | \
  xargs -0 -r -n1 ldd 2>/dev/null | grep 'not found' | awk '{print $1}' | sort -u)
if [ -z "$allmiss" ]; then
  echo "  ✓ 没有缺失"
else
  echo "$allmiss" | sed 's/^/  ✗ /'
fi

echo
echo "=== python 自身依赖的系统库 ==="
ldd "$R/runtime/python/bin/python3" 2>/dev/null | awk '{print "  " $1}' | grep -v '^  $'
