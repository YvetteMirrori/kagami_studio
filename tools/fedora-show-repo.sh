#!/usr/bin/env bash
# 看 Fedora 的 repo 定义长什么样，然后换成国内镜像。
set -uo pipefail

echo "=== 原始 fedora.repo ==="
grep -vE '^\s*#|^\s*$' /usr/share/dnf5/repos.d/fedora.repo | head -20 | sed 's/^/  /'

echo
echo "=== 原始 fedora-updates.repo ==="
grep -vE '^\s*#|^\s*$' /usr/share/dnf5/repos.d/fedora-updates.repo | head -14 | sed 's/^/  /'
