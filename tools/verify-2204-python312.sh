#!/usr/bin/env bash
# 用 /opt/python312 建 venv、装依赖、跑测试。
# 这是验证「Ubuntu 22.04 + 自带 Python 3.12」这条构建链是否成立的完整检查。
set -uo pipefail

PY=/opt/python312/bin/python3
WORK=${WORK:-/opt/kagami-build}
REPO="${REPO:-/mnt/d/Code/DSH/kagami_studio/kagami_studio}"

echo "=== 1. pip 换源 ==="
mkdir -p /root/.config/pip
# 镜像网络下直连是不通的（实测 pypi / 各家镜像都得绕代理），
# 所以这里 index-url 走清华源、并且显式指定 proxy。
cat > /root/.config/pip/pip.conf <<'EOF'
[global]
index-url = https://pypi.tuna.tsinghua.edu.cn/simple
proxy = http://127.0.0.1:7897
timeout = 60
EOF
echo "  ok（清华源 + 代理）"

echo
echo "=== 2. 建 venv ==="
rm -rf "$WORK"
mkdir -p "$WORK"
"$PY" -m venv "$WORK/venv"
VPY="$WORK/venv/bin/python"
$VPY -V
"$WORK/venv/bin/pip" install -q -U pip 2>&1 | tail -2

echo
echo "=== 3. 装 requirements.txt ==="
START=$(date +%s)
if "$WORK/venv/bin/pip" install -q -r "$REPO/server/requirements.txt" 2>&1 | tail -15; then
  echo "  ✓ 装完，用时 $(( $(date +%s) - START )) 秒"
else
  echo "  ✗ 失败"
  exit 1
fi

echo
echo "=== 4. 关键包版本 ==="
"$WORK/venv/bin/pip" list 2>/dev/null | grep -iE 'onnxruntime|numpy|scipy|numba|llvmlite|librosa|scikit|soundfile|fastapi' | sed 's/^/  /'

echo
echo "=== 5. import 全过吗 ==="
$VPY -c "import numpy,scipy,onnxruntime,numba,llvmlite,librosa,soundfile,sklearn,fastapi,uvicorn; print('  import OK')" || exit 1

echo
echo "=== 6. 跑我们的测试 ==="
"$WORK/venv/bin/pip" install -q pytest ruff 2>&1 | tail -2
cd "$REPO/server"
$VPY -m pytest tests -q -m 'not slow' 2>&1 | tail -6

echo
echo "=== 7. ruff ==="
"$WORK/venv/bin/ruff" check . --output-format=concise 2>&1 | tail -3

echo
echo "=== 8. 冒烟测试（真算一遍）==="
cd "$REPO"
$VPY tools/linux_smoke.py 2>&1 | tail -18
