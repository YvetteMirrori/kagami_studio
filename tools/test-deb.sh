#!/usr/bin/env bash
# 实测 .deb：安装 -> 校验文件 -> 运行 -> 卸载
#
# 走真实用户流程：
#   · 先确认 dpkg -i 会因为缺模型包报错（dpkg 不解依赖，这是正常的）
#   · 再用 apt install ./xxx.deb（会去仓库补齐 libgomp1 之类的系统依赖）
set -uo pipefail

REPO="${REPO:-/mnt/d/Code/DSH/kagami_studio/kagami_studio}"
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
apt-get remove -y kagami-studio kagami-studio-models >/dev/null 2>&1 || true
apt-get purge -y kagami-studio kagami-studio-models >/dev/null 2>&1 || true
rm -rf /usr/lib/kagami-studio /usr/share/kagami-studio
echo "  ok"

echo
echo "=== 3. 先装主包：dpkg 不解依赖，应该报缺模型包 ==="
if dpkg -i "$MAIN" >/tmp/deb-main.log 2>&1; then
  echo "  ⚠ 主包单独装成功了（Depends 没拦住？）"
else
  echo "  ✓ 正确报依赖缺失："
  grep -E 'depends on|not installed' /tmp/deb-main.log | head -3 | sed 's/^/      /'
fi
# dpkg -i 失败会留下「已解包未配置」的状态，不清掉会阻塞后面的 apt
dpkg --purge kagami-studio >/dev/null 2>&1 || true
rm -rf /usr/lib/kagami-studio /usr/share/kagami-studio
echo "  已清掉半配置状态"

echo
echo "=== 4. 用 apt 装（真实用户流程，自动补齐系统依赖）==="
if command -v apt-get >/dev/null 2>&1; then
  if ! apt-get install -y "$MODELS" "$MAIN" >/tmp/deb-install.log 2>&1; then
    echo "  ✗ apt 安装失败："
    tail -20 /tmp/deb-install.log | sed 's/^/      /'
    exit 1
  fi
  echo "  ✓ apt install 成功"
else
  if ! dpkg -i "$MODELS" "$MAIN" >/tmp/deb-install.log 2>&1; then
    echo "  ✗ dpkg 安装失败："
    tail -15 /tmp/deb-install.log | sed 's/^/      /'
    exit 1
  fi
  echo "  ✓ dpkg 安装成功"
fi

echo
echo "=== 5. 装完之后的状态 ==="
dpkg -l 2>/dev/null | grep -E 'kagami' | awk '{printf "  %-28s %s  %s\n", $2, $3, $4}'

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
echo "  主包文件数: $(dpkg -L kagami-studio 2>/dev/null | wc -l)"
echo "  模型包文件数: $(dpkg -L kagami-studio-models 2>/dev/null | wc -l)"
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
printf '#!/bin/sh\necho started > /tmp/deb-chromium.log\nsleep 9\n' > "$WORK/fakebin/chromium"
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
  echo "  ✗ 启动失败"
  tail -30 /tmp/deb-run.log | sed 's/^/      /'
  kill "$PID" 2>/dev/null
  exit 1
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
if command -v apt-get >/dev/null 2>&1; then
  apt-get remove -y kagami-studio kagami-studio-models >/tmp/deb-rm.log 2>&1 && echo "  ✓ 卸载成功" \
    || { echo "  ✗ 卸载失败"; tail -5 /tmp/deb-rm.log | sed 's/^/      /'; }
else
  dpkg -r kagami-studio kagami-studio-models >/tmp/deb-rm.log 2>&1 && echo "  ✓ 卸载成功" \
    || { echo "  ✗ 卸载失败"; tail -5 /tmp/deb-rm.log | sed 's/^/      /'; }
fi
echo "  残留检查:"
for p in /usr/bin/kagami-studio /usr/lib/kagami-studio /usr/share/kagami-studio; do
  [ -e "$p" ] && echo "    ✗ 还在: $p" || echo "    ✓ 已清除: $p"
done
dpkg -l 2>/dev/null | grep -q '^ii.*kagami' && echo "  ✗ dpkg 里还有" || echo "  ✓ dpkg 记录已清除"

[ "$RESULT" = "ok" ] && exit 0 || exit 1
