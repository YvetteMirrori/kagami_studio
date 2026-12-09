#!/usr/bin/env bash
# WSL 环境自检：确认 Linux 打包所需的东西都在。
set -u

echo "=== 系统 ==="
. /etc/os-release
printf '  distro : %s\n' "$PRETTY_NAME"
printf '  kernel : %s\n' "$(uname -r)"
printf '  arch   : %s\n' "$(uname -m)"
printf '  glibc  : %s\n' "$(ldd --version | head -1 | awk '{print $NF}')"
printf '  cpu    : %s 核\n' "$(nproc)"
printf '  mem    : %s\n' "$(free -h | awk '/^Mem:/{print $2}')"
printf '  disk   : %s 可用\n' "$(df -h / | awk 'NR==2{print $4}')"

echo
echo "=== 工具链 ==="
for c in python3 pip3 gcc make git node npm javac java dpkg-deb rpmbuild appimagetool fusezip; do
  printf '  %-13s ' "$c"
  if command -v "$c" >/dev/null 2>&1; then
    "$c" --version 2>/dev/null | head -1 || echo "(有，无 --version)"
  else
    echo "(缺)"
  fi
done

echo
echo "=== Python 是否满足要求 ==="
python3 - <<'PY'
import sys
print(f"  python: {sys.version.split()[0]}")
if sys.version_info < (3, 12):
    print("  ⚠ 低于 3.12 —— 后端要求 >= 3.12")
else:
    print("  ✓ 满足 >= 3.12")
PY

echo
echo "=== 能访问 PyPI 吗（manylinux 轮子） ==="
if command -v curl >/dev/null 2>&1; then
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 https://pypi.org/simple/onnxruntime/ || echo "失败")
  echo "  pypi.org: HTTP $code"
else
  echo "  (没有 curl)"
fi
