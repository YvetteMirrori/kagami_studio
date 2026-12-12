# tools/ 里的脚本

一共 70 多个，但真正"拿到就能用"的只有下面第一、二类。
后面几类是排查问题时写的一次性探针，留着是为了下次遇到同样的坑能对照。

---

## 一、Linux 安装包测试（最常用）

| 脚本 | 做什么 |
|---|---|
| **`linux-test.sh`** | **一键入口**。自动判断发行版 → 跑对应的包测试 |
| `verify-install.sh` | **用户装完自己跑的自检**。无头启动后端、打一次真推理，20 项检查。不需要 root |
| `test-deb.sh` | `.deb` 全流程：查元数据 → dpkg 装（验依赖检查）→ apt 装 → 运行 → 卸载 |
| `test-rpm-fedora.sh` | `.rpm` 在 Fedora / RHEL 系上用 `dnf` 装（验 soname 依赖能解析） |
| `test-rpm-opensuse.sh` | `.rpm` 在 openSUSE 上用 `zypper` 装 |
| `test-appimage.sh` | AppImage 解压后能不能跑（不依赖 FUSE） |
| `test-appimage-arch.sh` | Arch 上真用 FUSE 挂载跑 AppImage |
| `test-launcher-linux.sh` | 启动器端到端：拼出打包布局 + 假浏览器模拟窗口生命周期 |
| `test-release-bundle.sh` | 发布目录 + `verify-install.sh` 本身的回归测试 |

```bash
# 在任意 Linux 上，root 身份
sudo bash tools/linux-test.sh

# 换一台机器（路径不同）
sudo REPO=/path/to/kagami_studio bash tools/linux-test.sh
```

---

## 二、构建

| 脚本 | 做什么 |
|---|---|
| `build-deb.sh` | 在 WSL 里调 `desktop/build-deb.py` |
| `build-rpm.sh` | 同上，`desktop/build-rpm.py` |
| `rebuild-appimage.sh` | 同上，`desktop/build-linux.py` |
| `check-packaging-modules.sh` | 检查三个打包模块能导入、常量正确 |

真正的构建逻辑在 `desktop/` 下（`build-deb.py` / `build-rpm.py` / `build-linux.py` / `linux_common.py` / `make-release.py`）。

---

## 三、环境准备（每个发行版一份）

| 脚本 | 适用 |
|---|---|
| `linux-build-env.sh` | Ubuntu 22.04：换 apt 源 + 装构建工具 |
| `debian-setup.sh` / `debian-fix-apt.sh` | Debian（含 bullseye 已 EOL 的处理） |
| `fedora-setup.sh` / `fedora-setup2.sh` | Fedora 45 / 44（repo 位置不同） |
| `rhel-setup.sh` | AlmaLinux / Rocky / Oracle / RHEL |
| `opensuse-mirror.sh` | openSUSE 换 USTC 源 |
| `wsl-fetch-python.sh` | 在 WSL 里下载 python-build-standalone |
| `remove-proxy.sh` | 去掉各包管理器的代理配置（Clash 开关切换时用） |
| `net-check.sh` | 当前是直连还是走代理 |

---

## 四、Linux 后端验证

| 脚本 | 做什么 |
|---|---|
| `linux_smoke.py` | **冒烟测试**：不只是 import，真的算一遍（log-mel / STFT / CREPE / CQT / 真模型推理） |
| `linux-deps-check.sh` | 装一遍 `requirements.txt`，验证有没有 cp3xx 轮子 |
| `verify-2204-python312.sh` | 在 Ubuntu 22.04 + 自带 Python 3.12 上跑完整链路 |
| `test-python-relocatable.sh` | 验证 python-build-standalone 换路径后还能用 |

后端单元测试在 `server/tests/`（pytest，67 个）。

---

## 五、ELF / 依赖分析

| 脚本 | 做什么 |
|---|---|
| `analyze-elf-deps.sh` | 打包产物的最高 glibc 要求、缺哪些 .so |
| `analyze-needed-libs.sh` | 所有 ELF 的 NEEDED，分成「基础库 / 包内自带 / 外部依赖」 |
| `probe-soname-provides.sh` | 对比各发行版 glibc 等包的 soname provide 是否一致 |
| `analyze-big-deps.sh` / `analyze-sitepackages.sh` | 体积排查：谁最占地方 |
| `test-strip-deps.sh` | 试验 strip 能不能省体积（结论：会把 OpenBLAS 弄坏，别 strip） |
| `check-tbb.sh` | 谁需要 libtbb，是不是必需（结论：numba 可选线程层） |

---

## 六、包内容检查

| 脚本 | 做什么 |
|---|---|
| `inspect-appimage.sh` | AppImage 解压后的结构和体积构成 |
| `inspect-deb-leftover.sh` / `inspect-rpm-leftover.sh` | 卸载后还剩下什么 |
| `check-pyc-origin.sh` / `probe-appimage-pyc.sh` / `fedora-pyc-probe.sh` | 残留的 `.pyc` 是打包带的还是运行时生成的 |
| `distro-check.sh` | 通用发行版自检（极简镜像也能跑，不依赖 awk） |

---

## 七、文本渲染排查（歌词 / 字形）

这些配截图用，输入是平板截图，输出是对比图。

| 脚本 | 做什么 |
|---|---|
| `gen-lyrics-lang-tests.py` | 生成 14 语言 × 14 编码的歌词测试文件 |
| `gen-encoding-tests.py` | 生成同内容不同编码的对照文件 |
| `test-lyrics-lang.mjs` | 抽 `lyrics.ts` 的真实 `parseLyrics` 跑语言/编码矩阵 |
| `test-ruby-parse.mjs` | 抽真实 `parseRuby` / `hasRuby` / `langOf` 跑 11 个用例 |
| `crop-bidi.py` / `crop-rtl-fixed.py` | 按像素定位歌词行并裁图 |
| `bidi-profile.py` / `bidi-match.py` / `bidi-stack.py` / `bidi-compare.py` | 判断 RTL 有没有被镜像（墨迹分析 / 模板匹配 / 叠图） |
| `crop-kana.py` / `measure-kana-width.py` | 假名渲染检查、半角宽度量化 |
| `kanji-compare.py` / `crop-lang-ja.py` / `crop-glyph.py` | 中日汉字字形对比（`lang="ja"` 效果验证） |
| `crop-ruby.py` | 注音对位检查 |

---

## 八、一次性探针（历史遗留）

下面这些是特定时间点为了定位某个问题写的，**不保证现在还能跑**，
留着是当"当时怎么查的"的记录：

```
probe-proxy.sh  probe-proxy2.sh  probe-pypi.sh      # 代理/源连通性
fedora-check.sh fedora-diagnose.sh fedora-mirror-probe.sh
fedora-path-probe.sh fedora-show-repo.sh fedora-leftover*.sh
debian-net-probe.sh opensuse-probe-libs.sh
find-python-standalone.sh wsl-check.sh
show-launcher-log.sh check-launch-io-win.py
```

清理它们之前先看一眼：有些坑（比如 openSUSE 的包名差异、Debian 的 zstd）
已经写进对应的正式脚本和提交说明了，这些探针可以删。
