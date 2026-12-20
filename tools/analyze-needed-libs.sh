#!/usr/bin/env bash
# 列出所有 ELF 的 NEEDED，区分：
#   · 基础系统库（libc/libm/... 一定有）
#   · 随包自带的（在 site-packages 或 python 目录下能找到）
#   · **外部依赖**（必须写进 .deb 的 Depends）
set -uo pipefail
R=/opt/kagami-test-appimage/squashfs-root

TMP=$(mktemp)
find "$R" -type f \( -name '*.so' -o -name '*.so.*' -o -perm -u+x \) -print0 2>/dev/null |
while IFS= read -r -d '' f; do
  objdump -p "$f" 2>/dev/null | sed -n 's/^ *NEEDED *//p'
done | sort | uniq -c | sort -rn > "$TMP"

echo "=== 全部 NEEDED（按引用次数）==="
cat "$TMP" | head -40 | sed 's/^/  /'

# 包内自带：这些 .so 在 AppDir 里能找到
echo
echo "=== 随包自带的（在包内能找到同名文件）==="
bundled=()
while read -r _ name; do
  if find "$R" -name "$name" -type f 2>/dev/null | head -1 | grep -q .; then
    bundled+=("$name")
    echo "  自带  $name"
  fi
done < "$TMP"

echo
echo "=== 需要系统提供的外部库 ==="
BASE='^(libc|libm|libdl|libpthread|librt|libutil|libresolv|libnsl|libcrypt|ld-linux.*|linux-vdso)\.so'
while read -r _ name; do
  case " ${bundled[*]:-} " in *" $name "*) continue ;; esac
  if echo "$name" | grep -qE "$BASE"; then
    echo "  基础  $name"
  else
    echo "  ★ 外部 $name"
  fi
done < "$TMP"

echo
echo "=== 这些外部库在 Ubuntu 22.04 上属于哪个包 ==="
while read -r _ name; do
  case " ${bundled[*]:-} " in *" $name "*) continue ;; esac
  echo "$name" | grep -qE "$BASE" && continue
  pkg=$(dpkg -S "$(find /usr/lib /lib -name "$name" 2>/dev/null | head -1)" 2>/dev/null | cut -d: -f1)
  printf '  %-28s -> %s\n' "$name" "${pkg:-未知}"
done < "$TMP"

rm -f "$TMP"
