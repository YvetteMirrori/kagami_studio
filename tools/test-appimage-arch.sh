#!/usr/bin/env bash
# Arch Linux 测试：Arch 没有 deb/rpm 体系，用 AppImage
set -uo pipefail

REPO="${REPO:-/mnt/d/Code/DSH/kagami_studio/kagami_studio}"
IMG="$REPO/desktop/dist-linux/KagamiStudio-0.2.3-x86_64.AppImage"
PORT=18988
WORK=/opt/arch-test

echo "=== 1. 系统 ==="
. /etc/os-release 2>/dev/null || true
echo "  ${PRETTY_NAME:-?}"
echo "  glibc: $(ldd --version 2>/dev/null | head -1 | sed 's/.* //')"

echo
echo "=== 2. 换 pacman 镜像（USTC）==="
ML=/etc/pacman.d/mirrorlist
[ -f "$ML.orig" ] || cp "$ML" "$ML.orig"
cat > "$ML" <<'EOF'
Server = https://mirrors.ustc.edu.cn/archlinux/$repo/os/$arch
Server = https://mirrors.tuna.tsinghua.edu.cn/archlinux/$repo/os/$arch
EOF
sed 's/^/  /' "$ML"

echo
echo "=== 3. pacman -Sy ==="
pacman -Sy --noconfirm 2>&1 | tail -6 | sed 's/^/  /'

echo
echo "=== 4. 装 AppImage 运行所需 ==="
# fuse2：AppImage 的挂载依赖（Arch 上包名是 fuse2）
# python：推理测试要用
pacman -S --noconfirm --needed fuse2 python 2>&1 | tail -8 | sed 's/^/  /'
printf '  fuse2: %s\n' "$(pacman -Q fuse2 2>/dev/null || echo 缺)"
printf '  python: %s\n' "$(python3 -V 2>&1 || echo 缺)"

echo
echo "=== 5. AppImage 基本信息 ==="
ls -lh "$IMG" | sed 's/^/  /'
"$IMG" --appimage-version 2>/dev/null | head -3 | sed 's/^/  /' || echo "  (取不到版本)"

echo
echo "=== 6. 直接运行 AppImage（用 fuse 挂载）==="
mkdir -p "$WORK/fakebin"
printf '#!/bin/sh\nsleep 9\n' > "$WORK/fakebin/chromium"
chmod +x "$WORK/fakebin/chromium"
export PATH="$WORK/fakebin:$PATH" KAGAMI_PORT="$PORT" KAGAMI_DATA_DIR="$WORK/data"

"$IMG" > /tmp/arch-appimage.log 2>&1 &
PID=$!
ok=0
for i in $(seq 1 90); do
  curl -s --max-time 2 "http://127.0.0.1:$PORT/api/ping" >/dev/null 2>&1 && { ok=1; break; }
  kill -0 "$PID" 2>/dev/null || break
  sleep 1
done
if [ "$ok" != "1" ]; then
  echo "  ✗ fuse 挂载方式失败，看日志："
  tail -20 /tmp/arch-appimage.log | sed 's/^/      /'
  kill "$PID" 2>/dev/null
  echo
  echo "  改用 --appimage-extract-and-run 再试"
  "$IMG" --appimage-extract-and-run > /tmp/arch-appimage2.log 2>&1 &
  PID=$!
  for i in $(seq 1 90); do
    curl -s --max-time 2 "http://127.0.0.1:$PORT/api/ping" >/dev/null 2>&1 && { ok=1; break; }
    kill -0 "$PID" 2>/dev/null || break
    sleep 1
  done
  if [ "$ok" != "1" ]; then
    echo "  ✗ 仍然失败"; tail -20 /tmp/arch-appimage2.log | sed 's/^/      /'; kill "$PID" 2>/dev/null; exit 1
  fi
  echo "  ✓ extract-and-run 方式起来了"
else
  echo "  ✓ fuse 挂载方式起来了（${i}s）"
fi

printf '  /api/ping   '; curl -s --max-time 5 "http://127.0.0.1:$PORT/api/ping"; echo
printf '  /api/health '; curl -s --max-time 20 "http://127.0.0.1:$PORT/api/health"; echo
printf '  首页        '; curl -s -o /dev/null -w 'HTTP %{http_code}  %{size_download} 字节\n' --max-time 5 "http://127.0.0.1:$PORT/"

echo
echo "  --- 真推理 ---"
python3 - <<PY 2>&1 | sed 's/^/  /'
import json, struct, urllib.request
sr = 44100
data = bytearray()
for i in range(sr * 3):
    t = i / sr
    data += struct.pack('<f', 0.3 if (t % 0.5) < 0.02 else 0.0)
req = urllib.request.Request(f"http://127.0.0.1:$PORT/api/analyze/beats?sr={sr}", data=bytes(data), method='POST')
try:
    with urllib.request.urlopen(req, timeout=180) as r:
        j = json.load(r)
    print(f"HTTP {r.status}  节拍 {len(j.get('beats') or [])} 个  设备 {j.get('device')}")
except Exception as e:
    print(f"失败: {type(e).__name__}: {e}")
PY

echo
echo "=== 7. 等窗口关 ==="
for i in $(seq 1 30); do kill -0 "$PID" 2>/dev/null || break; sleep 1; done
if kill -0 "$PID" 2>/dev/null; then echo "  ⚠ 还在跑"; kill "$PID" 2>/dev/null; RESULT=fail
else echo "  ✓ 已退出（${i}s）"; RESULT=ok; fi

echo
echo "=== 8. 用户缓存（numba）==="
find "${XDG_CACHE_HOME:-$HOME/.cache}/kagami-studio" -type f 2>/dev/null | wc -l | sed 's/^/  文件数: /'

[ "$RESULT" = "ok" ] && exit 0 || exit 1
