#!/usr/bin/env bash
# openSUSE 准备 + 用 zypper 装我们的 rpm
set -uo pipefail

REPO="${REPO:-/mnt/d/Code/DSH/kagami_studio/kagami_studio}"
D="$REPO/desktop/dist-linux"
PROXY="${PROXY:-http://127.0.0.1:7897}"
PORT=18977
WORK=/opt/opensuse-test

echo "=== 1. 系统 ==="
. /etc/os-release 2>/dev/null || true
echo "  ${PRETTY_NAME:-?}"
echo "  glibc: $(ldd --version 2>/dev/null | head -1 | sed 's/.* //')"
echo "  zypper: $(zypper --version 2>/dev/null | head -1)"

echo
echo "=== 2. 网络：自动判断走代理还是直连 ==="
# 这台机器有两种情况：
#   · Clash 开着（TUN 镜像网络）→ 直连不通，必须走 127.0.0.1:7897
#   · Clash 关着 → 直连通，代理不在
# 所以先探端口，再决定怎么配，不要硬写代理。
mkdir -p /etc/sysconfig
if timeout 3 bash -c "cat < /dev/null > /dev/tcp/127.0.0.1/7897" 2>/dev/null; then
  echo "  代理在，走 $PROXY"
  sed -i 's/^PROXY_ENABLED=.*/PROXY_ENABLED="yes"/' /etc/sysconfig/proxy 2>/dev/null || true
  grep -q '^PROXY_ENABLED=' /etc/sysconfig/proxy 2>/dev/null || echo 'PROXY_ENABLED="yes"' >> /etc/sysconfig/proxy
  sed -i '/^HTTP_PROXY=/d; /^HTTPS_PROXY=/d' /etc/sysconfig/proxy
  printf 'HTTP_PROXY="%s"\nHTTPS_PROXY="%s"\n' "$PROXY" "$PROXY" >> /etc/sysconfig/proxy
else
  echo "  代理不在，用直连"
  sed -i 's/^PROXY_ENABLED=.*/PROXY_ENABLED="no"/' /etc/sysconfig/proxy 2>/dev/null || true
  sed -i '/^HTTP_PROXY=/d; /^HTTPS_PROXY=/d' /etc/sysconfig/proxy 2>/dev/null || true
fi
grep -E 'PROXY_ENABLED|HTTP_PROXY' /etc/sysconfig/proxy 2>/dev/null | sed 's/^/  /'

echo
echo "=== 3. zypper refresh ==="
zypper --non-interactive --gpg-auto-import-keys refresh 2>&1 | tail -6 | sed 's/^/  /'

echo
echo "=== 4. 装测试工具（openSUSE 精简镜像连 curl 都没有）==="
zypper --non-interactive install --no-recommends python3 curl 2>&1 | tail -5 | sed 's/^/  /'

echo
echo "=== 5. 用 zypper 装我们的 rpm ==="
MAIN="$D/kagami-studio-0.2.3-1.x86_64.rpm"
MODELS="$D/kagami-studio-models-0.2.3-1.x86_64.rpm"
# --no-recommends：我们的 Recommends 里写了 chromium（soname 形式没有），
# zypper 默认会真的去装它，连带拉一大堆 gtk/perl 依赖。测试只关心
# 我们自己的包能不能装、能不能跑，所以跳过推荐包。
# 顺带说明：浏览器不该进 Depends —— 它会把一个完整 Chromium 拖进来。
if zypper --non-interactive install --no-recommends --allow-unsigned-rpm "$MODELS" "$MAIN" > /tmp/zypp-install.log 2>&1; then
  echo "  ✓ 安装成功"
else
  echo "  ✗ 安装失败："
  grep -iE 'error|problem|nothing provides|conflict' /tmp/zypp-install.log | head -10 | sed 's/^/      /'
  tail -15 /tmp/zypp-install.log | sed 's/^/      /'
  exit 1
fi

echo
echo "=== 6. 装上了什么 ==="
rpm -qa | grep kagami | sed 's/^/  /'

echo
echo "=== 7. 关键路径 ==="
for p in /usr/bin/kagami-studio \
         /usr/lib/kagami-studio/runtime/python/bin/python3 \
         /usr/share/kagami-studio/models/beat_final0.onnx; do
  [ -e "$p" ] && printf '  ✓ %s\n' "$p" || printf '  ✗ %s\n' "$p"
done

echo
echo "=== 8. 运行 ==="
mkdir -p "$WORK/fakebin"
printf '#!/bin/sh\nsleep 9\n' > "$WORK/fakebin/chromium"
chmod +x "$WORK/fakebin/chromium"
export PATH="$WORK/fakebin:$PATH" KAGAMI_PORT="$PORT" KAGAMI_DATA_DIR="$WORK/data"

/usr/bin/kagami-studio > /tmp/os-run.log 2>&1 &
PID=$!
ok=0
for i in $(seq 1 90); do
  curl -s --max-time 2 "http://127.0.0.1:$PORT/api/ping" >/dev/null 2>&1 && { ok=1; break; }
  kill -0 "$PID" 2>/dev/null || break
  sleep 1
done
if [ "$ok" != "1" ]; then
  echo "  ✗ 启动失败"; tail -25 /tmp/os-run.log | sed 's/^/      /'; kill "$PID" 2>/dev/null; exit 1
fi
echo "  ✓ 后端起来了（${i}s）"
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
echo "=== 9. 等窗口关 ==="
for i in $(seq 1 30); do kill -0 "$PID" 2>/dev/null || break; sleep 1; done
if kill -0 "$PID" 2>/dev/null; then echo "  ⚠ 还在跑"; kill "$PID" 2>/dev/null; RESULT=fail
else echo "  ✓ 已退出（${i}s）"; RESULT=ok; fi

echo
echo "=== 10. zypper remove ==="
zypper --non-interactive remove kagami-studio kagami-studio-models > /tmp/zypp-remove.log 2>&1 \
  && echo "  ✓ 卸载成功" || { echo "  ✗ 卸载失败"; tail -8 /tmp/zypp-remove.log | sed 's/^/      /'; }
for p in /usr/bin/kagami-studio /usr/lib/kagami-studio /usr/share/kagami-studio; do
  [ -e "$p" ] && echo "    ✗ 残留: $p" || echo "    ✓ 已清除: $p"
done

[ "$RESULT" = "ok" ] && exit 0 || exit 1
