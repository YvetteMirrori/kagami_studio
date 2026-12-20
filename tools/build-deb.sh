#!/usr/bin/env bash
# 在 WSL 里构建 .deb
set -uo pipefail
export http_proxy=http://127.0.0.1:7897
export https_proxy=http://127.0.0.1:7897
cd /mnt/d/Code/DSH/kagami_studio/kagami_studio
/opt/python312/bin/python3 -m py_compile desktop/build-deb.py || exit 1
echo "  语法 OK"
/opt/kagami-build/venv/bin/python3 desktop/build-deb.py --skip-web "$@" 2>&1 \
  | grep -vE '^(Downloading|Collecting|  Downloading|  Collecting| +\|)' \
  | tail -45