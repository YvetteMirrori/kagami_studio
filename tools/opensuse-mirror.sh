#!/usr/bin/env bash
# 给 openSUSE 换国内镜像（USTC）
#
# 坑：
#  1. Tumbleweed 的仓库用的是 **cdn.opensuse.org**（不是 download.opensuse.org）
#  2. zypper 读 /etc/sysconfig/proxy 里的 HTTP_PROXY，但 curl 只认环境变量，
#     所以脚本里两个都要设，否则诊断用的 curl 会假报 ERR
#  3. 换完要 --force refresh，否则 zypper 认为「up to date」直接用旧缓存
set -uo pipefail

MIRROR="${MIRROR:-https://mirrors.ustc.edu.cn/opensuse}"
PROXY="${PROXY:-http://127.0.0.1:7897}"
RD=/etc/zypp/repos.d

export http_proxy="$PROXY" https_proxy="$PROXY"
export HTTP_PROXY="$PROXY" HTTPS_PROXY="$PROXY"

echo "=== 0. 网络 ==="
printf '  USTC          : %s\n' "$(curl -s -o /dev/null -w '%{http_code}' --max-time 25 "$MIRROR/tumbleweed/repo/oss/repodata/repomd.xml" 2>/dev/null || echo ERR)"
printf '  cdn.opensuse  : %s\n' "$(curl -s -o /dev/null -w '%{http_code}' --max-time 25 https://cdn.opensuse.org/tumbleweed/repo/oss/repodata/repomd.xml 2>/dev/null || echo ERR)"

echo
echo "=== 1. 换镜像 ==="
[ -d "$RD.orig" ] || cp -a "$RD" "$RD.orig"

# CDN 以外的域名也一并处理
for f in "$RD"/*.repo; do
  [ -f "$f" ] || continue
  sed -i \
    -e "s|https\?://cdn\.opensuse\.org/|${MIRROR}/|g" \
    -e "s|https\?://download\.opensuse\.org/|${MIRROR}/|g" \
    "$f"
  case "$f" in
    *debug*|*source*) sed -i 's/^enabled=.*/enabled=0/' "$f" ;;
  esac
done

grep -hE '^baseurl=' "$RD"/*.repo 2>/dev/null | sed 's/^/  /'
if grep -qh 'cdn\.opensuse\.org\|download\.opensuse\.org' "$RD"/*.repo 2>/dev/null; then
  echo "  ⚠ 还有没换掉的:"
  grep -h 'opensuse\.org' "$RD"/*.repo 2>/dev/null | sed 's/^/    /'
fi

echo
echo "=== 2. 强制刷新 ==="
zypper --non-interactive --gpg-auto-import-keys refresh --force 2>&1 | tail -10 | sed 's/^/  /'

echo
echo "=== 3. 验证能拉到包列表 ==="
echo "  repo-oss 里的包数: $(zypper --non-interactive search --repo repo-oss 2>/dev/null | grep -cE '^\s*[a-zA-Z]')"
