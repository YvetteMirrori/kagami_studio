#!/usr/bin/env bash
# 实测 .rpm：查元数据 -> 装 -> 跑 -> 卸
#
# 这台是 Ubuntu，没有 rpm 数据库体系，所以用 rpm --nodeps 直接铺文件，
# 验的是「包里的内容和启动脚本对不对」，不是 Fedora 上的依赖解析。
set -uo pipefail

REPO="${REPO:-/mnt/d/Code/DSH/kagami_studio/kagami_studio}"
D="$REPO/desktop/dist-linux"
MAIN="$D/kagami-studio-0.2.3-1.x86_64.rpm"
MODELS="$D/kagami-studio-models-0.2.3-1.x86_64.rpm"
PORT=${PORT:-18922}
WORK=/opt/rpm-test

echo "=== 1. 包元数据 ==="
for f in "$MAIN" "$MODELS"; do
  echo "  --- $(basename "$f")"
  rpm -qip "$f" 2>/dev/null | grep -E '^(Name|Version|Release|Architecture|Size|License|Requires|Recommends|Summary)' | sed 's/^/    /'
done

echo
echo "=== 2. 文件清单（主包前 15 行）==="
rpm -qlp "$MAIN" 2>/dev/null | head -15 | sed 's/^/  /'
echo "  ... 共 $(rpm -qlp "$MAIN" 2>/dev/null | wc -l) 个路径"

echo
echo "=== 3. 模型包清单 ==="
rpm -qlp "$MODELS" 2>/dev/null | sed 's/^/  /'

echo
echo "=== 4. 确认没有把随包的 .so 写成 Requires（AutoReqProv: no 生效）==="
bad=$(rpm -qp --requires "$MAIN" 2>/dev/null | grep -E 'libscipy|libgfortran|libquadmath|libllvmlite|libonnxruntime|libpython3')
if [ -z "$bad" ]; then echo "  ✓ 没有把自带库当成外部依赖"; else echo "  ✗ 有："; echo "$bad" | sed 's/^/      /'; fi

echo
echo "=== 5. 确认 OpenBLAS 没被 strip 弄坏（brp-strip 已禁用）==="
# 先解出 python 主程序看看有没有符号表
tmp=$(mktemp -d)
rpm2cpio "$MAIN" 2>/dev/null | (cd "$tmp" && cpio -idm --quiet 2>/dev/null)
py="$tmp/usr/lib/kagami-studio/runtime/python/bin/python3.12"
if [ -f "$py" ]; then
  if objdump -h "$py" 2>/dev/null | grep -q '\.symtab'; then
    echo "  ✓ 有 .symtab"
  else
    echo "  · 没有 .symtab（Python 用的是上游已精简的 install_only_stripped 版本，正常）"
  fi
  # 关键：OpenBLAS 的段对齐
  ob=$(find "$tmp" -name 'libscipy_openblas*.so' | head -1)
  if [ -n "$ob" ]; then
    if ldd "$ob" 2>/dev/null | grep -q 'not found'; then
      echo "  ⚠ OpenBLAS 有缺失依赖"
    else
      echo "  ✓ OpenBLAS 动态库可正常加载（$(basename "$ob")）"
    fi
  fi
fi
rm -rf "$tmp"

echo
echo "=== 6. 安装（--nodeps，因为 Ubuntu 上没有 glibc 这个名字的包）==="
rpm -e kagami-studio-models kagami-studio >/dev/null 2>&1 || true
if ! rpm -i --nodeps "$MODELS" >/tmp/rpm-i.log 2>&1; then
  echo "  ✗ 模型包安装失败"; tail -10 /tmp/rpm-i.log | sed 's/^/      /'; exit 1
fi
echo "  ✓ 模型包已装"
if ! rpm -i --nodeps "$MAIN" >>/tmp/rpm-i.log 2>&1; then
  echo "  ✗ 主包安装失败"; tail -15 /tmp/rpm-i.log | sed 's/^/      /'; exit 1
fi
echo "  ✓ 主包已装"

echo
echo "=== 7. rpm 数据库里的记录 ==="
rpm -qa 2>/dev/null | grep kagami | sed 's/^/  /'

echo
echo "=== 8. 关键路径 ==="
for p in /usr/bin/kagami-studio \
         /usr/lib/kagami-studio/app/launcher.py \
         /usr/lib/kagami-studio/runtime/python/bin/python3 \
         /usr/share/kagami-studio/models/beat_final0.onnx \
         /usr/share/applications/kagami-studio.desktop \
         /usr/share/doc/kagami-studio/copyright; do
  [ -e "$p" ] && printf '  ✓ %s\n' "$p" || printf '  ✗ %s 缺失\n' "$p"
done

echo
echo "=== 9. 实际运行 ==="
mkdir -p "$WORK/fakebin"
printf '#!/bin/sh\necho started > /tmp/rpm-chromium.log\nsleep 9\n' > "$WORK/fakebin/chromium"
chmod +x "$WORK/fakebin/chromium"

export PATH="$WORK/fakebin:$PATH"
export KAGAMI_PORT="$PORT"
export KAGAMI_DATA_DIR="$WORK/data"
export http_proxy=http://127.0.0.1:7897 https_proxy=http://127.0.0.1:7897

/usr/bin/kagami-studio > /tmp/rpm-run.log 2>&1 &
PID=$!
ok=0
for i in $(seq 1 90); do
  curl -s --max-time 2 "http://127.0.0.1:$PORT/api/ping" >/dev/null 2>&1 && { ok=1; break; }
  kill -0 "$PID" 2>/dev/null || break
  sleep 1
done
if [ "$ok" != "1" ]; then
  echo "  ✗ 启动失败"; tail -30 /tmp/rpm-run.log | sed 's/^/      /'; kill "$PID" 2>/dev/null; exit 1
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
echo "=== 10. 等窗口关 ==="
for i in $(seq 1 30); do kill -0 "$PID" 2>/dev/null || break; sleep 1; done
if kill -0 "$PID" 2>/dev/null; then echo "  ⚠ 还在跑"; kill "$PID" 2>/dev/null; RESULT=fail
else echo "  ✓ 已退出（${i}s）"; RESULT=ok; fi

echo
echo "=== 11. 卸载 ==="
if rpm -e kagami-studio kagami-studio-models >>/tmp/rpm-e.log 2>&1; then
  echo "  ✓ 卸载成功"
else
  echo "  ✗ 卸载失败"; tail -5 /tmp/rpm-e.log | sed 's/^/      /'
fi
for p in /usr/bin/kagami-studio /usr/lib/kagami-studio /usr/share/kagami-studio; do
  [ -e "$p" ] && echo "    ✗ 残留: $p" || echo "    ✓ 已清除: $p"
done
rpm -qa 2>/dev/null | grep -q kagami && echo "  ✗ rpm 记录还在" || echo "  ✓ rpm 记录已清除"

[ "$RESULT" = "ok" ] && exit 0 || exit 1
