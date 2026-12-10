#!/usr/bin/env bash
# 验证 verify-install.sh 本身：装 -> 自检 -> 卸载
set -uo pipefail
R=/mnt/d/Code/DSH/kagami_studio/kagami_studio/desktop/dist-linux/release-0.2.3

echo "=== 0. 清理 ==="
apt-get remove -y kagami-studio kagami-studio-models >/dev/null 2>&1 || true
rm -rf /usr/lib/kagami-studio /usr/share/kagami-studio
echo "  ok"

echo
echo "=== 1. 校验和 ==="
cd "$R" && sha256sum -c SHA256SUMS 2>&1 | tail -8 | sed 's/^/  /'

echo
echo "=== 2. 安装（用文档里写的命令）==="
if apt-get install -y ./kagami-studio-models_0.2.3-1_amd64.deb ./kagami-studio_0.2.3-1_amd64.deb >/tmp/rel-install.log 2>&1; then
  echo "  ✓ 安装成功"
else
  echo "  ✗ 安装失败"; tail -15 /tmp/rel-install.log | sed 's/^/      /'; exit 1
fi

echo
echo "=== 3. 跑 verify-install.sh ==="
cd "$R"
bash ./verify-install.sh
RC=$?
echo
echo "  verify-install.sh 退出码: $RC"

echo
echo "=== 4. 卸载 ==="
apt-get remove -y kagami-studio kagami-studio-models >/dev/null 2>&1
for p in /usr/bin/kagami-studio /usr/lib/kagami-studio /usr/share/kagami-studio; do
  [ -e "$p" ] && echo "    ✗ 残留: $p" || echo "    ✓ 已清除: $p"
done

exit $RC
