#!/usr/bin/env bash
set -uo pipefail
export http_proxy=http://127.0.0.1:7897
export https_proxy=http://127.0.0.1:7897
cd /mnt/d/Code/DSH/kagami_studio/kagami_studio
/opt/python312/bin/python3 -m py_compile desktop/linux_common.py desktop/build-rpm.py || exit 1
echo "  语法 OK"
/opt/kagami-build/venv/bin/python3 desktop/build-rpm.py --skip-web "$@" 2>&1 | tail -40