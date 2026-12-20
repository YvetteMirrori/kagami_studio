#!/usr/bin/env bash
# 检查 linux_common / build-*.py 能导入且常量正确
set -uo pipefail
cd /mnt/d/Code/DSH/kagami_studio/kagami_studio/desktop || exit 1

/opt/python312/bin/python3 -m py_compile linux_common.py build-rpm.py build-deb.py || exit 1
echo "  语法 OK"

/opt/python312/bin/python3 - <<'PY'
import linux_common as lc
print("  UPSTREAM_VERSION:", lc.UPSTREAM_VERSION)
print("  CHANNEL:", lc.CHANNEL)
print("  DEPENDS:", lc.DEPENDS)
print("  RECOMMENDS_ALT:", lc.RECOMMENDS_ALT)
print("  PREFIX:", lc.PREFIX)
print("  has strip_bytecode:", hasattr(lc, "strip_bytecode"))
PY

/opt/python312/bin/python3 - <<'PY'
import build_rpm as r
print("  RPM_VERSION:", r.RPM_VERSION)
print("  RPM_DEPENDS:", r.RPM_DEPENDS)
print("  RPM_RECOMMENDS:", r.RPM_RECOMMENDS)
PY
