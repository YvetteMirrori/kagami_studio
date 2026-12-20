#!/usr/bin/env bash
# 测试打出来的 AppImage 能不能真的跑。
#
# WSL 里没有 FUSE，也没有图形界面，所以：
#   - 用 --appimage-extract 解出 AppDir（不依赖 FUSE）
#   - 造一个假 chromium 模拟「窗口开着」
# 验的是：解压后的 AppDir 结构对不对、自带 Python 能不能起、后端能不能服务。
set -uo pipefail

REPO="${REPO:-/mnt/d/Code/DSH/kagami_studio/kagami_studio}"
IMG="$REPO/desktop/dist-linux/KagamiStudio-0.2.3-x86_64.AppImage"
WORK=/opt/kagami-test-appimage
PORT=${PORT:-18899}

echo "=== 1. AppImage 文件 ==="
ls -lh "$IMG" | sed 's/^/  /'
head -c 4 "$IMG" | xxd | head -1 | sed 's/^/  魔数: /'

echo
echo "=== 2. 解压（--appimage-extract，不需要 FUSE）==="
rm -rf "$WORK"
mkdir -p "$WORK"
cd "$WORK"
if ! "$IMG" --appimage-extract > /tmp/extract.log 2>&1; then
  echo "  ✗ 解压失败"; tail -5 /tmp/extract.log | sed 's/^/    /'; exit 1
fi
APPDIR="$WORK/squashfs-root"
echo "  ok -> $APPDIR"

echo
echo "=== 3. 目录结构 ==="
find "$APPDIR" -maxdepth 2 -type d | sed "s|$APPDIR|<AppDir>|" | sort | head -20 | sed 's/^/  /'

echo
echo "=== 4. 关键文件 ==="
for f in AppRun kagami-studio.desktop kagami-studio.png app/launcher.py app/launch_io.py \
         app/server/app/main.py app/web/index.html runtime/python/bin/python3 \
         runtime/models/beat_final0.onnx LICENSE THIRD-PARTY-NOTICES.md; do
  if [ -e "$APPDIR/$f" ]; then
    printf '  ✓ %-40s %s\n' "$f" "$(du -h "$APPDIR/$f" 2>/dev/null | cut -f1)"
  else
    printf '  ✗ %-40s 缺失\n' "$f"
  fi
done

echo
echo "=== 5. 自带 Python 能不能独立跑（不进 AppRun）==="
env -u PYTHONHOME -u PYTHONPATH "$APPDIR/runtime/python/bin/python3" -c "import sys; print('  prefix:', sys.prefix)" 2>&1 | sed 's/^/  /'

echo
echo "=== 6. AppRun 里的 PYTHONPATH 能否导入依赖 ==="
env -u PYTHONHOME -u PYTHONPATH PYTHONDONTWRITEBYTECODE=1 \
  PYTHONPATH="$APPDIR/runtime/site-packages" \
  "$APPDIR/runtime/python/bin/python3" -c \
  "import numpy, onnxruntime, librosa, fastapi, uvicorn, numba; print('  依赖导入 OK')" 2>&1 | sed 's/^/  /'

echo
echo "=== 7. 装一个假 chromium，然后跑 AppRun ==="
mkdir -p "$WORK/fakebin"
cat > "$WORK/fakebin/chromium" <<'FAKE'
#!/bin/sh
echo "fake-chromium started" > /tmp/ai-chromium.log
sleep 10
echo "fake-chromium done" >> /tmp/ai-chromium.log
FAKE
chmod +x "$WORK/fakebin/chromium"

export PATH="$WORK/fakebin:$PATH"
export KAGAMI_PORT="$PORT"
export KAGAMI_DATA_DIR="$WORK/data"
export http_proxy=http://127.0.0.1:7897 https_proxy=http://127.0.0.1:7897

"$APPDIR/AppRun" > /tmp/apprun.log 2>&1 &
APP_PID=$!
echo "  AppRun pid=$APP_PID"

ok=0
for i in $(seq 1 90); do
  if curl -s --max-time 2 "http://127.0.0.1:$PORT/api/ping" >/dev/null 2>&1; then ok=1; break; fi
  if ! kill -0 "$APP_PID" 2>/dev/null; then break; fi
  sleep 1
done
if [ "$ok" != "1" ]; then
  echo "  ✗ 后端没起来"; tail -40 /tmp/apprun.log | sed 's/^/    /'
  kill "$APP_PID" 2>/dev/null; exit 1
fi
echo "  ✓ 后端起来了（${i}s）"

echo
echo "=== 8. 端点 ==="
printf '  /api/ping   '; curl -s --max-time 5 "http://127.0.0.1:$PORT/api/ping"; echo
printf '  /api/health '; curl -s --max-time 20 "http://127.0.0.1:$PORT/api/health"; echo
printf '  首页        '; curl -s -o /dev/null -w 'HTTP %{http_code}  %{size_download} 字节\n' --max-time 5 "http://127.0.0.1:$PORT/"

echo
echo "=== 9. 模型能被找到吗（打一次真推理）==="
printf '  /api/analyze/beats  '
python3 - <<PY 2>&1 | sed 's/^/  /'
import json, struct, urllib.request
sr = 44100
n = sr * 3
# 生成一段有节拍的方波脉冲序列，避免纯正弦被识别成 0 拍
data = bytearray()
for i in range(n):
    t = i / sr
    v = 0.3 if (t % 0.5) < 0.02 else 0.0
    data += struct.pack('<f', v)
req = urllib.request.Request(f"http://127.0.0.1:$PORT/api/analyze/beats?sr={sr}", data=bytes(data), method='POST')
try:
    with urllib.request.urlopen(req, timeout=180) as r:
        j = json.load(r)
    print(f"HTTP {r.status}  节拍 {len(j.get('beats') or [])} 个  设备 {j.get('device')}")
except Exception as e:
    print(f"失败: {type(e).__name__}: {e}")
PY

echo
echo "=== 10. 等窗口关，看是否自己退出 ==="
for i in $(seq 1 40); do
  kill -0 "$APP_PID" 2>/dev/null || break
  sleep 1
done
if kill -0 "$APP_PID" 2>/dev/null; then
  echo "  ⚠ 还活着，手动结束"; kill "$APP_PID" 2>/dev/null; RESULT=fail
else
  echo "  ✓ 已退出（${i}s）"; RESULT=ok
fi

echo
echo "=== 11. AppRun 日志 ==="
tail -25 /tmp/apprun.log | sed 's/^/  /'

[ "$RESULT" = "ok" ] && exit 0 || exit 1
