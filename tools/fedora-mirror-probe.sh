#!/usr/bin/env bash
# 查 Fedora 仓库文件在哪、镜像站是否可达
set -uo pipefail

echo "=== 找 .repo 文件 ==="
find /etc /usr/share -name '*.repo' 2>/dev/null | head -20 | sed 's/^/  /'

echo
echo "=== dnf5 的 repo 定义位置 ==="
dnf5 repo info 2>/dev/null | grep -iE 'id|file' | head -12 | sed 's/^/  /' || echo "  (dnf5 repo info 不可用)"

echo
echo "=== 镜像站连通性（直连 / 走代理）==="
P=http://127.0.0.1:7897
for u in \
  https://dl.fedoraproject.org/pub/fedora/linux/releases/ \
  https://mirrors.ustc.edu.cn/fedora/ \
  https://mirrors.tuna.tsinghua.edu.cn/fedora/ \
  https://mirrors.aliyun.com/fedora/ \
  ; do
  c1=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 --noproxy '*' "$u" 2>/dev/null || echo ERR)
  c2=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 -x "$P" "$u" 2>/dev/null || echo ERR)
  printf '  %-52s 直连 %-4s 代理 %s\n' "$u" "$c1" "$c2"
done

echo
echo "=== dnf 实际用的 baseurl ==="
dnf repolist -v 2>/dev/null | grep -iE 'Repo-baseurl|Repo-id' | head -8 | sed 's/^/  /' || echo "  (取不到)"
