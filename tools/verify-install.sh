#!/usr/bin/env bash
# Kagami Studio 安装后自检
#
# 用法：装完之后跑这个，它会无头启动后端、打一次真推理，然后收拾干净。
# 不弹浏览器窗口，所以在 SSH / 无图形环境里也能用。
#
#   bash verify-install.sh              # 用默认端口 19555
#   PORT=19999 bash verify-install.sh   # 换端口
#
# 退出码 0 = 全部通过。
set -uo pipefail

PORT="${PORT:-19555}"
TIMEOUT="${TIMEOUT:-120}"
WORK="${WORK:-/tmp/kagami-verify}"

PASS=0
FAIL=0
SKIP=0

ok()   { PASS=$((PASS+1)); printf '  \033[32m✓\033[0m %s\n' "$*"; }
bad()  { FAIL=$((FAIL+1)); printf '  \033[31m✗\033[0m %s\n' "$*"; }
skip() { SKIP=$((SKIP+1)); printf '  \033[33m·\033[0m %s\n' "$*"; }
head_() { printf '\n\033[1m%s\033[0m\n' "$*"; }

# ───────────────────────── 找安装位置 ─────────────────────────

head_ "1. 系统"

DISTRO=$(. /etc/os-release 2>/dev/null && echo "${PRETTY_NAME:-$ID}" || echo "未知")
GLIBC=$(ldd --version 2>/dev/null | head -1 | sed 's/.* //')
echo "  发行版 : $DISTRO"
echo "  glibc  : ${GLIBC:-未知}"
echo "  内核   : $(uname -r)"
echo "  架构   : $(uname -m)"

if [ "$(uname -m)" != "x86_64" ]; then
  bad "当前是 $(uname -m)，安装包只有 x86_64 版本"
fi

head_ "2. 安装形态"

# 三种可能：系统包（deb/rpm 装到 /usr/lib）、AppImage（当前目录或指定路径）
ROOT=""
APPIMAGE=""
if [ -x /usr/bin/kagami-studio ] && [ -d /usr/lib/kagami-studio ]; then
  MODE="package"
  ROOT=/usr/lib/kagami-studio
  MODELS_DIR=/usr/share/kagami-studio/models
  WRAPPER=/usr/bin/kagami-studio
  ok "系统包已安装（$ROOT）"
elif [ -n "${KAGAMI_APPIMAGE:-}" ] && [ -x "${KAGAMI_APPIMAGE}" ]; then
  MODE="appimage"
  APPIMAGE="$KAGAMI_APPIMAGE"
  ok "AppImage：$APPIMAGE"
else
  # 在脚本所在目录和当前目录找 AppImage
  for cand in "$(dirname "$0")"/*.AppImage ./KagamiStudio*.AppImage "$HOME"/KagamiStudio*.AppImage; do
    [ -x "$cand" ] && { APPIMAGE="$cand"; break; }
  done
  if [ -n "$APPIMAGE" ]; then
    MODE="appimage"
    ok "AppImage：$APPIMAGE"
  else
    bad "没找到安装。系统包里应该存在 /usr/bin/kagami-studio，"
    echo "     或者用 KAGAMI_APPIMAGE=/path/to/xxx.AppImage 指定 AppImage"
  fi
fi

if [ "$FAIL" -gt 0 ]; then
  printf '\n\033[31m找不到安装，后面的检查跳过。\033[0m\n'
  exit 1
fi

head_ "3. 文件完整性"

if [ "$MODE" = "package" ]; then
  for f in \
    "$ROOT/app/launcher.py" \
    "$ROOT/app/launch_io.py" \
    "$ROOT/app/server/app/main.py" \
    "$ROOT/app/web/index.html" \
    "$ROOT/runtime/python/bin/python3" \
    "$ROOT/runtime/site-packages/onnxruntime" \
    "$WRAPPER" \
    /usr/share/applications/kagami-studio.desktop \
    /usr/share/doc/kagami-studio/copyright ; do
    [ -e "$f" ] && ok "$f" || bad "缺 $f"
  done
  N_MODELS=$(ls "$MODELS_DIR"/*.onnx 2>/dev/null | wc -l)
  echo "  模型文件: $N_MODELS 个（$(du -sh "$MODELS_DIR" 2>/dev/null | cut -f1)）"
  [ "$N_MODELS" -ge 10 ] && ok "10 个 ONNX 模型都在" || bad "模型只有 $N_MODELS 个，应该是 10 个"
else
  SZ=$(stat -c %s "$APPIMAGE" 2>/dev/null || echo 0)
  [ "$SZ" -gt 500000000 ] && ok "AppImage 大小正常（$((SZ/1048576)) MB）" || bad "AppImage 只有 $((SZ/1048576)) MB，可能没下载完整"
fi

head_ "4. 依赖和浏览器"

[ "$MODE" = "package" ] && PYLIB="$ROOT/runtime/site-packages" || PYLIB=""
if [ "$MODE" = "package" ]; then
  if env -u PYTHONHOME -u PYTHONPATH PYTHONDONTWRITEBYTECODE=1 \
       PYTHONPATH="$PYLIB" "$ROOT/runtime/python/bin/python3" \
       -c "import numpy, onnxruntime, librosa, fastapi, uvicorn" 2>/dev/null; then
    ok "自带 Python 能导入全部依赖"
  else
    bad "自带 Python 导入依赖失败"
  fi
fi

BROWSER=""
for b in chromium chromium-browser google-chrome google-chrome-stable microsoft-edge brave-browser vivaldi-stable; do
  command -v "$b" >/dev/null 2>&1 && { BROWSER="$b"; break; }
done
if [ -n "$BROWSER" ]; then
  ok "找到浏览器：$BROWSER（会以独立应用窗口打开）"
else
  skip "没找到 Chromium 系浏览器。程序会退化成默认浏览器打开（没有独立窗口）。"
  echo "     Ubuntu/Debian: sudo apt install chromium"
  echo "     Fedora/RHEL  : sudo dnf install chromium"
  echo "     openSUSE     : sudo zypper install chromium"
  echo "     Arch         : sudo pacman -S chromium"
fi

[ "$MODE" = "appimage" ] && { command -v fusermount >/dev/null 2>&1 && ok "fuse 可用" || skip "没装 fuse，AppImage 会自动退化为解压运行（慢一点但能跑）"; }

head_ "5. 启动后端（无头）"

mkdir -p "$WORK"
export KAGAMI_PORT="$PORT"
export KAGAMI_DATA_DIR="$WORK/data"

# 假浏览器：占住「窗口开着」这段时间，避免真弹窗
mkdir -p "$WORK/fakebin"
cat > "$WORK/fakebin/kagami-fake-browser" <<'FAKE'
#!/bin/sh
sleep 8
FAKE
chmod +x "$WORK/fakebin/kagami-fake-browser"
# 把它伪装成 chromium，骗过 find_browser
mkdir -p "$WORK/fakebin-shadow"
cp "$WORK/fakebin/kagami-fake-browser" "$WORK/fakebin-shadow/chromium"
chmod +x "$WORK/fakebin-shadow/chromium"
export PATH="$WORK/fakebin-shadow:$PATH"

if [ "$MODE" = "package" ]; then
  RUN=(/usr/bin/kagami-studio)
else
  RUN=("$APPIMAGE")
fi

"${RUN[@]}" > "$WORK/run.log" 2>&1 &
PID=$!

UP=""
for _ in $(seq 1 "$TIMEOUT"); do
  if curl -sf --max-time 2 "http://127.0.0.1:$PORT/api/ping" >/dev/null 2>&1; then UP=1; break; fi
  kill -0 "$PID" 2>/dev/null || break
  sleep 1
done

if [ -z "$UP" ]; then
  bad "后端没能起来（等了 ${TIMEOUT}s）"
  echo "  日志尾部："
  tail -25 "$WORK/run.log" 2>/dev/null | sed 's/^/    /'
  kill "$PID" 2>/dev/null
  printf '\n\033[31m自检失败\033[0m\n'
  exit 1
fi
ok "后端已启动"

PING=$(curl -s --max-time 5 "http://127.0.0.1:$PORT/api/ping")
echo "     $PING"
case "$PING" in *kagami_studio*) ok "/api/ping 返回正确" ;; *) bad "/api/ping 返回异常：$PING" ;; esac

HEALTH=$(curl -s --max-time 30 "http://127.0.0.1:$PORT/api/health")
echo "     $HEALTH"
case "$HEALTH" in *'"ok":true'*) ok "/api/health 正常" ;; *) bad "/api/health 异常" ;; esac

CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "http://127.0.0.1:$PORT/")
[ "$CODE" = "200" ] && ok "首页 HTTP 200" || bad "首页 HTTP $CODE"

head_ "6. 真推理（节拍检测）"

RESULT=$(python3 - "$PORT" <<'PY' 2>&1
import json, struct, sys, urllib.request
port = sys.argv[1]
sr = 44100
data = bytearray()
for i in range(sr * 3):
    t = i / sr
    data += struct.pack('<f', 0.3 if (t % 0.5) < 0.02 else 0.0)
req = urllib.request.Request(
    f"http://127.0.0.1:{port}/api/analyze/beats?sr={sr}",
    data=bytes(data), method='POST')
try:
    with urllib.request.urlopen(req, timeout=300) as r:
        j = json.load(r)
    n = len(j.get('beats') or [])
    print(f"OK {n} {j.get('device')}")
except Exception as e:
    print(f"FAIL {type(e).__name__}: {e}")
PY
)
echo "     $RESULT"
case "$RESULT" in
  OK*) set -- $RESULT; [ "$2" -ge 1 ] && ok "推理返回 $2 个节拍（$3）" || bad "推理返回 0 个节拍" ;;
  *)   bad "推理失败" ;;
esac

head_ "7. 收尾"

kill "$PID" 2>/dev/null
for _ in $(seq 1 15); do kill -0 "$PID" 2>/dev/null || break; sleep 1; done
kill -9 "$PID" 2>/dev/null
ok "已停止测试进程"

if curl -sf --max-time 2 "http://127.0.0.1:$PORT/api/ping" >/dev/null 2>&1; then
  bad "端口 $PORT 还在响应"
else
  ok "端口已释放"
fi

rm -rf "$WORK"

printf '\n\033[1m结果\033[0m\n'
printf '  通过 %d   失败 %d   跳过 %d\n' "$PASS" "$FAIL" "$SKIP"

if [ "$FAIL" -gt 0 ]; then
  printf '\n\033[31m自检失败。\033[0m 把上面的输出发给我。\n'
  exit 1
fi

printf '\n\033[32m自检通过 —— 装好了。\033[0m\n'
printf '直接运行 `kagami-studio`（或双击菜单里的 Kagami Studio）即可。\n'
if [ -z "$BROWSER" ]; then
  printf '\033[33m提示：装个 Chromium 系浏览器才会有独立应用窗口。\033[0m\n'
fi
exit 0
