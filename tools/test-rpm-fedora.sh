#!/usr/bin/env bash
# 在真 Fedora 上用 dnf 装我们的 rpm。
#
# 这是 Ubuntu 上验不了的一步：dnf 会拿我们写的 Requires
# （glibc >= 2.28 / libgcc / libstdc++ / zlib / libgomp）去 Fedora 仓库解析。
# 包名写错、版本要求不可能满足，都会在这里暴露。
set -uo pipefail

REPO="${REPO:-/mnt/d/Code/DSH/kagami_studio/kagami_studio}"
D="$REPO/desktop/dist-linux"
MAIN="$D/kagami-studio-0.2.3-1.x86_64.rpm"
MODELS="$D/kagami-studio-models-0.2.3-1.x86_64.rpm"
PORT=${PORT:-18933}
WORK=/opt/rpm-fedora-test

echo "=== 1. 系统 ==="
printf '  %s\n' "$(. /etc/os-release; echo "$PRETTY_NAME")"
printf '  glibc %s\n' "$(ldd --version | head -1 | awk '{print $NF}')"

echo
echo "=== 2. 我们的包声明的 Requires ==="
rpm -qp --requires "$MAIN" 2>/dev/null | grep -vE '^rpmlib|^/bin/sh' | sed 's/^/  /'

echo
echo "=== 3. 这些包在 Fedora 里存在吗 ==="
for p in glibc libgcc libstdc++ zlib libgomp libtbb; do
  # dnf5 用 repoquery
  out=$(dnf repoquery --quiet --latest-limit 1 --queryformat '%{name}-%{version}' "$p" 2>/dev/null | head -1)
  if [ -n "$out" ]; then printf '  ✓ %-12s %s\n' "$p" "$out"
  else
    # 可能被 provides 满足
    out2=$(dnf repoquery --quiet --whatprovides "$p" --queryformat '%{name}' 2>/dev/null | head -1)
    if [ -n "$out2" ]; then printf '  ✓ %-12s 由 %s 提供\n' "$p" "$out2"
    else printf '  ✗ %-12s 找不到\n' "$p"; fi
  fi
done

echo
echo "=== 4. dnf install（真正会解析依赖的一步）==="
if dnf install -y "$MODELS" "$MAIN" > /tmp/dnf-install.log 2>&1; then
  echo "  ✓ 安装成功"
else
  echo "  ✗ 安装失败："
  grep -iE 'error|problem|nothing provides|cannot|conflict' /tmp/dnf-install.log | head -15 | sed 's/^/      /'
  tail -20 /tmp/dnf-install.log | sed 's/^/      /'
  exit 1
fi

echo
echo "=== 5. 装上了什么 ==="
rpm -qa | grep kagami | sed 's/^/  /'
echo "  总代价:"
rpm -qa --queryformat '%{NAME} %{SIZE}\n' 2>/dev/null | grep kagami | \
  awk '{printf "    %-28s %.0f MB\n", $1, $2/1048576}'

echo
echo "=== 6. 关键路径 ==="
for p in /usr/bin/kagami-studio \
         /usr/lib/kagami-studio/runtime/python/bin/python3 \
         /usr/share/kagami-studio/models/beat_final0.onnx \
         /usr/share/applications/kagami-studio.desktop; do
  [ -e "$p" ] && printf '  ✓ %s\n' "$p" || printf '  ✗ %s\n' "$p"
done

echo
echo "=== 7. 自带 Python 在 Fedora 上能跑吗 ==="
env -u PYTHONHOME -u PYTHONPATH PYTHONDONTWRITEBYTECODE=1 \
  PYTHONPATH=/usr/lib/kagami-studio/runtime/site-packages \
  /usr/lib/kagami-studio/runtime/python/bin/python3 -c \
  "import sys, numpy, onnxruntime, librosa, numba; print('  ✓ 依赖导入 OK'); print('  numpy', numpy.__version__, '| ort', onnxruntime.__version__)" 2>&1 | sed 's/^/  /'

echo
echo "=== 8. 实际运行 ==="
mkdir -p "$WORK/fakebin"
printf '#!/bin/sh\necho started > /tmp/fedora-chromium.log\nsleep 9\n' > "$WORK/fakebin/chromium"
chmod +x "$WORK/fakebin/chromium"

export PATH="$WORK/fakebin:$PATH"
export KAGAMI_PORT="$PORT"
export KAGAMI_DATA_DIR="$WORK/data"

/usr/bin/kagami-studio > /tmp/fedora-run.log 2>&1 &
PID=$!
ok=0
for i in $(seq 1 90); do
  curl -s --max-time 2 "http://127.0.0.1:$PORT/api/ping" >/dev/null 2>&1 && { ok=1; break; }
  kill -0 "$PID" 2>/dev/null || break
  sleep 1
done
if [ "$ok" != "1" ]; then
  echo "  ✗ 启动失败"; tail -30 /tmp/fedora-run.log | sed 's/^/      /'; kill "$PID" 2>/dev/null; exit 1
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
echo "=== 10. dnf remove ==="
if dnf remove -y kagami-studio kagami-studio-models > /tmp/dnf-remove.log 2>&1; then
  echo "  ✓ 卸载成功"
else
  echo "  ✗ 卸载失败"; tail -10 /tmp/dnf-remove.log | sed 's/^/      /'
fi
for p in /usr/bin/kagami-studio /usr/lib/kagami-studio /usr/share/kagami-studio; do
  [ -e "$p" ] && echo "    ✗ 残留: $p" || echo "    ✓ 已清除: $p"
done
rpm -qa | grep -q kagami && echo "  ✗ rpm 记录还在" || echo "  ✓ rpm 记录已清除"

[ "$RESULT" = "ok" ] && exit 0 || exit 1
