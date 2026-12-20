#!/usr/bin/env bash
# 在 Linux 上端到端测启动器。
#
# 拼一个和打包产物一样的目录结构：
#   <root>/app/{launcher.py,launch_io.py,updater.py,server/,web/}
#   <root>/runtime/models/  -> 符号链接到仓库里的 .onnx
#
# WSL 里没有浏览器，所以造一个假的 chromium：它只 sleep，用来模拟
# 「窗口开着」这段时间。这样能完整验证「开窗口 → 等窗口关 → 退后端」。
set -uo pipefail

REPO="${REPO:-/mnt/d/Code/DSH/kagami_studio/kagami_studio}"
ROOT=/opt/kagami-test
PY=/opt/kagami-build/venv/bin/python
PORT=${PORT:-18888}

echo "=== 1. 清空并搭布局 ==="
rm -rf "$ROOT"
mkdir -p "$ROOT/app" "$ROOT/runtime" "$ROOT/fakebin"

cp "$REPO/desktop/launcher.py" "$REPO/desktop/launch_io.py" "$REPO/desktop/updater.py" "$ROOT/app/"
mkdir -p "$ROOT/app/server"
cp -r "$REPO/server/app" "$ROOT/app/server/app"
find "$ROOT/app/server" -name __pycache__ -type d -prune -exec rm -rf {} + 2>/dev/null

mkdir -p "$ROOT/app/web"
cp -r "$REPO/web/dist/." "$ROOT/app/web/"

# 模型太大（1.1 GB），用符号链接指过去
ln -s "$REPO/server" "$ROOT/runtime/models"
echo "  app/ 内容: $(ls "$ROOT/app" | tr '\n' ' ')"
echo "  models -> $(readlink "$ROOT/runtime/models")"
echo "  web 文件数: $(find "$ROOT/app/web" -type f | wc -l)"

echo
echo "=== 2. 造一个假 chromium ==="
# 只 sleep，用来模拟「浏览器窗口开着」。真浏览器在 WSL 里跑不起来
# （没有 X），这里验的是启动器的编排逻辑，不是浏览器本身。
cat > "$ROOT/fakebin/chromium" <<'FAKE'
#!/bin/sh
echo "fake-chromium started: $*" >> /tmp/fake-chromium.log
sleep 12
echo "fake-chromium exiting" >> /tmp/fake-chromium.log
FAKE
chmod +x "$ROOT/fakebin/chromium"
: > /tmp/fake-chromium.log
echo "  ok"

echo
echo "=== 3. 启动 launcher（后台）==="
export PATH="$ROOT/fakebin:$PATH"
export KAGAMI_PORT="$PORT"
export KAGAMI_DATA_DIR="$ROOT/data"
export PYTHONUNBUFFERED=1

cd "$ROOT"
"$PY" app/launcher.py > /tmp/launcher.out 2>&1 &
LAUNCHER_PID=$!
echo "  进程 $LAUNCHER_PID"

echo
echo "=== 4. 等后端起来 ==="
ok=0
for i in $(seq 1 60); do
  if curl -s --max-time 2 "http://127.0.0.1:$PORT/api/ping" >/dev/null 2>&1; then ok=1; break; fi
  if ! kill -0 "$LAUNCHER_PID" 2>/dev/null; then echo "  launcher 提前退出"; break; fi
  sleep 1
done

if [ "$ok" != "1" ]; then
  echo "  ✗ 后端没起来。输出："
  tail -30 /tmp/launcher.out | sed 's/^/    /'
  kill "$LAUNCHER_PID" 2>/dev/null
  exit 1
fi
echo "  ✓ 后端起来了（${i}s）"

echo
echo "=== 5. 各端点 ==="
printf '  /api/ping   '; curl -s --max-time 5 "http://127.0.0.1:$PORT/api/ping"; echo
printf '  /api/health '; curl -s --max-time 10 "http://127.0.0.1:$PORT/api/health"; echo
printf '  首页        '; curl -s -o /dev/null -w 'HTTP %{http_code}  %{size_download} 字节\n' --max-time 5 "http://127.0.0.1:$PORT/"

echo
echo "=== 6. 假浏览器有没有被拉起来 ==="
sleep 1
sed 's/^/    /' /tmp/fake-chromium.log 2>/dev/null || echo "    (空)"

echo
echo "=== 7. 等假浏览器退出，看后端是否跟着退 ==="
for i in $(seq 1 30); do
  if ! kill -0 "$LAUNCHER_PID" 2>/dev/null; then break; fi
  sleep 1
done
if kill -0 "$LAUNCHER_PID" 2>/dev/null; then
  echo "  ⚠ 窗口关了但 launcher 还活着，手动结束"
  kill "$LAUNCHER_PID" 2>/dev/null
  RESULT=fail
else
  echo "  ✓ 窗口关闭后 launcher 自己退出了（等了 ${i}s）"
  RESULT=ok
fi

echo
echo "=== 8. 端口是否释放 ==="
if curl -s --max-time 2 "http://127.0.0.1:$PORT/api/ping" >/dev/null 2>&1; then
  echo "  ✗ 端口还在响应"
else
  echo "  ✓ 端口已释放"
fi

echo
echo "=== 9. 数据目录 ==="
find "$ROOT/data" -type f 2>/dev/null | sed 's/^/    /' | head -10

echo
echo "=== 10. 启动器日志尾部 ==="
tail -20 /tmp/launcher.out | sed 's/^/    /'

[ "$RESULT" = "ok" ] && exit 0 || exit 1
