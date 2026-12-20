#!/usr/bin/env bash
# 在 WSL 里通过 Windows 的 Clash 代理下载 python-build-standalone。
#
# 前提：Clash Verge 里打开了「允许局域网连接」（否则只监听 127.0.0.1，WSL 连不上）。
#
# 用法：
#   bash wsl-fetch-python.sh            # 自动探测宿主 IP
#   bash wsl-fetch-python.sh 172.19.192.1
#   PORT=7897 bash wsl-fetch-python.sh
set -uo pipefail

PORT="${PORT:-7897}"
HOSTIP="${1:-$(ip route show default | awk '{print $3}' | head -1)}"
DEST="${DEST:-/opt/python312}"
PROXY="http://${HOSTIP}:${PORT}"

echo "=== 1. 测代理 $PROXY ==="
if ! timeout 8 bash -c "cat < /dev/null > /dev/tcp/${HOSTIP}/${PORT}" 2>/dev/null; then
  echo "  ✗ 连不上。请在 Clash Verge 里打开「允许局域网连接」后重试。"
  echo "    当前宿主 IP: $HOSTIP"
  exit 1
fi
code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 -x "$PROXY" https://api.github.com 2>/dev/null || echo ERR)
echo "  代理可达，api.github.com -> $code"
[ "$code" = "200" ] || { echo "  ✗ 代理连不上 GitHub"; exit 1; }

export http_proxy="$PROXY" https_proxy="$PROXY"
export HTTP_PROXY="$PROXY" HTTPS_PROXY="$PROXY"

echo
echo "=== 2. 找 3.12 的 install_only 资产 ==="
json=$(curl -sL --max-time 60 https://api.github.com/repos/astral-sh/python-build-standalone/releases/latest)
tag=$(printf '%s' "$json" | jq -r '.tag_name // empty')
url=$(printf '%s' "$json" | jq -r '.assets[].browser_download_url' \
      | grep -E 'cpython-3\.12\.[0-9]+(%2B|\+)[0-9]+-x86_64-unknown-linux-gnu-install_only_stripped\.tar\.gz$' \
      | head -1)
if [ -z "$url" ]; then
  echo "  ✗ 没找到资产。tag=$tag"
  printf '%s' "$json" | jq -r '.assets[].browser_download_url' | grep install_only | head -10 | sed 's/^/    /'
  exit 1
fi
echo "  tag: $tag"
echo "  url: $url"
size=$(printf '%s' "$json" | jq -r --arg u "$url" '.assets[] | select(.browser_download_url==$u) | .size')
echo "  大小: $((size / 1024 / 1024)) MB"

echo
echo "=== 3. 下载 ==="
tmp=$(mktemp -d)
if ! curl -L --fail --progress-bar --max-time 900 -o "$tmp/python.tar.gz" "$url"; then
  echo "  ✗ 下载失败"
  rm -rf "$tmp"
  exit 1
fi

echo
echo "=== 4. 解压到 $DEST ==="
rm -rf "$DEST"
mkdir -p "$DEST"
tar -xzf "$tmp/python.tar.gz" -C "$DEST" --strip-components=1
rm -rf "$tmp"

echo
echo "=== 5. 验证 ==="
"$DEST/bin/python3" -V
"$DEST/bin/python3" -c "import ssl, sqlite3, zlib, lzma, ctypes; print('  标准库模块齐全')"
printf '  glibc 需求: '
objdump -T "$DEST/bin/python3" 2>/dev/null | grep -oE 'GLIBC_[0-9.]+' | sort -uV | tail -1 || echo "(读不到)"

echo
echo "完成。加进 PATH："
echo "  export PATH=\"$DEST/bin:\$PATH\""
