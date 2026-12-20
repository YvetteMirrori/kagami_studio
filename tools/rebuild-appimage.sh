#!/usr/bin/env bash
# 重建 AppImage（带精简），只打印关键行。
set -uo pipefail
export http_proxy=http://127.0.0.1:7897
export https_proxy=http://127.0.0.1:7897

cd /mnt/d/Code/DSH/kagami_studio/kagami_studio
/opt/kagami-build/venv/bin/python3 desktop/build-linux.py --skip-web 2>&1 \
  | grep -vE '^Downloading|^Collecting|^  Downloading|^  Collecting|^\s*\|' \
  | tail -40
