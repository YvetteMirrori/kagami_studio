#!/usr/bin/env bash
# 实测 .deb：安装 -> 校验文件 -> 运行 -> 卸载
set -uo pipefail

REPO=/mnt/d/Code/DSH/kagami_studio/kagami_studio
D="$REPO/desktop/dist-linux"
MAIN="$D/kagami-studio_0.2.3-1_amd64.deb"
MODELS="$D/kagami-studio-models_0.2.3-1_amd64.deb"
PORT=${PORT:-18911}
WORK=/opt/deb-test

echo "=== 1. 包信息 ==="
for f in "$MAIN" "$MODELS"; do
  echo "  --- $(basename "$f")"
  dpkg-deb -f "$f" Package Version Architecture Depends Recommends Installed-Size 2>/dev/null | sed 's/^/    /'
done

echo
echo "=== 2. 先清掉可能装过的 ==="
dpkg -r kagami-studio-models kagami-studio >/dev/null 2>&1 || true
echo "  ok"

echo
echo "=== 3. 安装主包（先装主包会因 Depends 报缺模型包，这是预期的）==="
if dpkg -i "$MAIN" >/tmp/deb-main.log 2>&1; then
  echo "  ⚠ 主包单独装成功了（Depends 没拦住？）"
else
  echo "  ✓ 主包报依赖缺失（符合预期）："
  grep -E 'depends on|not installed' /tmp/deb-main.log | head -3 | sed 's/^/      /'
fi

echo
echo "=== 4. 装模型包，再装主包 ==="
if ! dpkg -i "$MODELS" >/tmp/deb-models.log 2>&1; then
  echo "  ✗ 模型包安装失败"; tail -10 /tmp/deb-models.log | sed 's/^/      /'; exit 1
fi
echo "  ✓ 模型包已装"
if ! dpkg -i "$MAIN" >>/tmp/deb-models.log 2>&1; then
  echo "  ✗ 主包安装失败"; tail -15 /tmp/deb-models.log | sed 's/^/      /'; exit 1
fi
echo "  ✓ 主包已装"

echo
echo "=== 5. 装完之后的状态 ==="
dpkg -l | grep -E 'kagami' | awk '{printf "  %-28s %s  %s\n", $2, $3, $4}'

echo
echo "=== 6. 关键路径 ==="
for p in /usr/bin/kagami-studio \
         /usr/lib/kagami-studio/app/launcher.py \
         /usr/lib/kagami-studio/runtime/python/bin/python3 \
         /usr/lib/kagami-studio/runtime/site-packages/onnxruntime \
         /usr/share/kagami-studio/models/beat_final0.onnx \
         /usr/share/applications/kagami-studio.desktop \
         /usr/share/icons/hicolor/512x512/apps/kagami-studio.png \
         /usr/share/doc/kagami-studio/copyright \
         /usr/share/doc/kagami-studio/changelog.Debian.gz; do
  if [ -e "$p" ]; then printf '  ✓ %s\n' "$p"; else printf '  ✗ %s 缺失\n' "$p"; fi
done

echo
echo "=== 7. 文件总数和体积 ==="
echo "  主包文件数: $(dpkg -L kagami-studio | wc -l)"
echo "  模型包文件数: $(dpkg -L kagami-studio-models | wc -l)"
echo "  已占磁盘: $(du -sh /usr/lib/kagami-studio /usr/share/kagami-studio 2>/dev/null | awk '{printf "%s ", $1}')"

echo
echo "=== 8. 桌面项校验 ==="
if command -v desktop-file-validate >/dev/null 2>&1; then
  desktop-file-validate /usr/share/applications/kagami-studio.desktop && echo "  ✓ 校验通过"
else
  echo "  (没有 desktop-file-validate，跳过)"
fi

echo
echo "=== 9. 实际运行 ==="
mkdir -p "$WORK/fakebin"
cat > "$WORK/fakebin/chromium" <<'FAKE'
#!/bin/sh
echo "fake-chromium started" > /tmp/deb-chromium.log
sleep 9
FAKE
chmod +x "$WORK/fakebin/chromium"

export PATH="$WORK/fakebin:$PATH"
export KAGAMI_PORT="$PORT"
export KAGAMI_DATA_DIR="$WORK/data"
export http_proxy=http://127.0.0.1:7897 https_proxy=http://127.0.0.1:7897

/usr/bin/kagami-studio > /tmp/deb-run.log 2>&1 &
PID=$!
echo "  /usr/bin/kagami-studio pid=$PID"

ok=0
for i in $(seq 1 90); do
  curl -s --max-time 2 "http://127.0.0.1:$PORT/api/ping" >/dev/null 2>&1 && { ok=1; break; }
  kill -0 "$PID" 2>/dev/null || break
  sleep 1
done
if [ "$ok" != "1" ]; then
  echo "  ✗ 启动失败"; tail -30 /tmp/deb-run.log | sed 's/^/      /'; kill "$PID" 2>/dev/null; exit 1
fi
echo "  ✓ 后端起来了（${i}s）"

printf '  /api/ping   '; curl -s --max-time 5 "http://127.0.0.1:$PORT/api/ping"; echo
printf '  /api/health '; curl -s --max-time 20 "http://127.0.0.1:$PORT/api/health"; echo
printf '  首页        '; curl -s -o /dev/null -w 'HTTP %{http_code}  %{size_download} 字节\n' --max-time 5 "http://127.0.0.1:$PORT/"

echo
echo "  --- 真推理（模型包能被找到吗）---"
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
echo "=== 10. 等窗口关 ==="
for i in $(seq 1 30); do kill -0 "$PID" 2>/dev/null || break; sleep 1; done
if kill -0 "$PID" 2>/dev/null; then echo "  ⚠ 还在跑，手动结束"; kill "$PID" 2>/dev/null; RESULT=fail
else echo "  ✓ 已退出（${i}s）"; RESULT=ok; fi

echo
echo "=== 11. 卸载 ==="
dpkg -r kagami-studio kagami-studio-models >/tmp/deb-rm.log 2>&1 && echo "  ✓ 卸载成功" || { echo "  ✗ 卸载失败"; tail -5 /tmp/deb-rm.log | sed 's/^/      /'; }
echo "  残留检查:"
for p in /usr/bin/kagami-studio /usr/lib/kagami-studio /usr/share/kagami-studio; do
  [ -e "$p" ] && echo "    ✗ 还在: $p" || echo "    ✓ 已清除: $p"
done
dpkg -l | grep -q kagami && echo "  ✗ dpkg 里还有" || echo "  ✓ dpkg 记录已清除"

[ "$RESULT" = "ok" ] && exit 0 || exit 1
