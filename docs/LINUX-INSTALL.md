# Kagami Studio — Linux 安装说明

版本 **0.2.3**（alpha 通道）· 仅 x86_64 · 需要 **glibc ≥ 2.28**

---

## 先看这一张表

| 你的系统 | 装哪个 | 命令 |
|---|---|---|
| **Ubuntu 22.04 / 24.04** | `.deb` 两个文件 | `sudo apt install ./xxx-models.deb ./xxx.deb` |
| Debian 11 / 12 / 13 | `.deb` 两个文件 | 同上 |
| **Fedora 44 / 45** | `.rpm` 两个文件 | `sudo dnf install ./xxx-models.rpm ./xxx.rpm` |
| AlmaLinux / Rocky / RHEL 8+ | `.rpm` 两个文件 | 同上 |
| **openSUSE** | `.rpm` 两个文件 | `sudo zypper install ./xxx-models.rpm ./xxx.rpm` |
| **Arch / 其它任何发行版** | **AppImage** 单文件 | `chmod +x xxx.AppImage && ./xxx.AppImage` |

> 不确定用哪个？**用 AppImage**。它不装进系统，任何发行版都能跑。

---

## 文件清单

```
kagami-studio_0.2.3-1_amd64.deb          126 MB   程序 + 自带 Python + 依赖
kagami-studio-models_0.2.3-1_amd64.deb   563 MB   10 个 ONNX 模型
kagami-studio-0.2.3-1.x86_64.rpm         142 MB   同上（RPM 系）
kagami-studio-models-0.2.3-1.x86_64.rpm  592 MB
KagamiStudio-0.2.3-x86_64.AppImage       874 MB   单文件，含模型
verify-install.sh                                 装完后跑它自检
SHA256SUMS                                        校验和
```

**必须先校验完整性**（下载断了会得到一个跑不起来的包）：

```bash
sha256sum -c SHA256SUMS
```

---

## Ubuntu 22.04 / 24.04 / Debian

```bash
# 1. 装（两个包一起给，apt 会把模型包作为依赖拉进来）
sudo apt install ./kagami-studio-models_0.2.3-1_amd64.deb \
                 ./kagami-studio_0.2.3-1_amd64.deb

# 2. 自检
bash verify-install.sh

# 3. 运行
kagami-studio
```

**apt 会自动补齐系统依赖**：`libgomp1`、`libstdc++6`、`libgcc-s1`、`zlib1g`。

### 如果报 `unmet dependencies` 或 `libgomp1 is not installed`

你的系统缺基础运行库。用 apt 装（**不要**用 `dpkg -i`，它不解依赖）：

```bash
sudo apt --fix-broken install
sudo apt install libgomp1 libstdc++6
```

### 如果报 `unknown compression ... control.tar.zst`

这是 **0.2.3 之前**的包在 Debian 11 / Ubuntu 20.04 上的已知问题，已经修了。请用当前版本。

---

## Fedora / AlmaLinux / Rocky / RHEL

```bash
# 1. 装
sudo dnf install ./kagami-studio-models-0.2.3-1.x86_64.rpm \
                 ./kagami-studio-0.2.3-1.x86_64.rpm

# 2. 自检
bash verify-install.sh

# 3. 运行
kagami-studio
```

依赖是按 **soname** 声明的（`libgcc_s.so.1()(64bit)` 这种），
所以 Fedora、RHEL、openSUSE 都能正确解析，不会因为包名不同（`libgcc` vs `libgcc_s1`）失败。

### 如果 dnf 报错说找不到 `libgomp.so.1()(64bit)`

```bash
sudo dnf install libgomp        # Fedora / RHEL
```

---

## openSUSE

```bash
# 1. 装（--no-recommends 可以避免顺带装一个完整的 Chromium）
sudo zypper install --allow-unsigned-rpm \
    ./kagami-studio-models-0.2.3-1.x86_64.rpm \
    ./kagami-studio-0.2.3-1.x86_64.rpm

# 2. 自检
bash verify-install.sh

# 3. 运行
kagami-studio
```

> **注意**：包里 `Recommends: chromium`。zypper 默认会真的去装
> 一个完整 Chromium（几百 MB、带 gtk/perl 依赖）。
> 想避免就加 `--no-recommends`，之后自己决定装不装浏览器。

---

## Arch Linux（以及其它任何发行版）

AppImage **不装进系统**，直接跑：

```bash
# 1. 给执行权限
chmod +x KagamiStudio-0.2.3-x86_64.AppImage

# 2. 跑
./KagamiStudio-0.2.3-x86_64.AppImage
```

**需要 fuse2**（AppImage 挂载用）：

```bash
sudo pacman -S fuse2              # Arch
sudo apt install libfuse2         # Ubuntu 22.04+
sudo dnf install fuse-libs        # Fedora/RHEL
sudo zypper install libfuse2      # openSUSE
```

没装 fuse 也能跑，会自动退化成解压运行（启动慢 2-3 秒）：

```bash
./KagamiStudio-0.2.3-x86_64.AppImage --appimage-extract-and-run
```

---

## ⚠️ 一定要装一个 Chromium 系浏览器

程序用一个**独立的浏览器窗口**当界面。以下都行：

```bash
sudo apt install chromium                              # Ubuntu / Debian
sudo dnf install chromium                              # Fedora / RHEL
sudo zypper install chromium                           # openSUSE
sudo pacman -S chromium                                # Arch
```

也支持 Chrome / Edge / Brave / Vivaldi。

**没有的话**：程序会退化成用系统默认浏览器打开一个普通标签页 ——
能用，但不是一个独立窗口，体验差很多。

> Firefox 不行：它不支持 `--app=` 独立窗口模式。

---

## 自检脚本做什么

`verify-install.sh` **不弹窗口**，在 SSH / 无图形环境里也能跑：

1. 打印系统信息（发行版、glibc、架构）
2. 自动识别你是系统包还是 AppImage
3. 检查所有关键文件在不在、模型齐不齐（10 个）
4. 检查自带 Python 能不能导入 numpy / onnxruntime / librosa / fastapi
5. 找浏览器
6. **无头启动后端**，检查 `/api/ping`、`/api/health`、首页
7. **真的跑一次推理**（生成 3 秒脉冲音频，让它检测节拍）
8. 停止进程、确认端口释放

```bash
bash verify-install.sh
# 或者指定端口 / AppImage 路径
PORT=19999 bash verify-install.sh
KAGAMI_APPIMAGE=/path/to/xxx.AppImage bash verify-install.sh
```

输出示例：

```
1. 系统
  发行版 : Ubuntu 22.04.5 LTS
  glibc  : 2.35
  架构   : x86_64
...
结果
  通过 18   失败 0   跳过 0

自检通过 —— 装好了。
```

---

## 卸载

```bash
# Ubuntu / Debian
sudo apt remove kagami-studio kagami-studio-models

# Fedora / RHEL
sudo dnf remove kagami-studio kagami-studio-models

# openSUSE
sudo zypper remove kagami-studio kagami-studio-models

# AppImage：直接删文件
rm KagamiStudio-0.2.3-x86_64.AppImage
```

**用户数据不会被删**，在：

```
~/.local/share/KagamiStudio/       工程、日志
~/.cache/kagami-studio/            numba JIT 缓存（可以随便删）
```

想彻底清干净：`rm -rf ~/.local/share/KagamiStudio ~/.cache/kagami-studio`

---

## 已实测通过的发行版

| 发行版 | glibc | 格式 | 结果 |
|---|---|---|---|
| AlmaLinux 8.10 | **2.28** | .rpm | ✅ |
| Debian 11 | 2.31 | .deb | ✅ |
| AlmaLinux 9.9 | 2.34 | .rpm | ✅ |
| Ubuntu 22.04.5 | 2.35 | .deb | ✅ |
| AlmaLinux 10.3 | 2.39 | .rpm | ✅ |
| Fedora 44 | 2.43 | .rpm | ✅ |
| Fedora 45 | 2.44 | .rpm | ✅ |
| openSUSE Tumbleweed | 2.44 | .rpm (zypper) | ✅ |
| Arch Linux | 2.44 | AppImage | ✅ |

**glibc 2.28 是硬下限**（onnxruntime 需要 `GLIBC_2.28` 符号）。
AlmaLinux 8 正好是 2.28，实测能装能跑；再老就是 CentOS 7 那种 2.17 了，装不上。

---

## 排查

### 程序不起来

```bash
# 看日志
cat ~/.local/share/KagamiStudio/logs/server.log

# 手动起，直接看输出
kagami-studio
```

### 端口被占用

程序固定用 127.0.0.1:18765（网页地址不能变，否则浏览器里存的工程找不到）。

```bash
ss -tlnp | grep 18765
```

### 没有窗口弹出来

1. 确认装了浏览器：`bash verify-install.sh` 会告诉你
2. 检查是不是在 Wayland 会话里：`echo $XDG_SESSION_TYPE`
3. 看日志里 `find_browser` 找没找到

### 中文界面乱码

程序设了 `PYTHONUTF8=1`，一般不会。如果自己改过环境：
`export PYTHONUTF8=1 LANG=zh_CN.UTF-8`

---

## 报告问题

跑一次自检，把输出贴出来：

```bash
bash verify-install.sh 2>&1 | tee kagami-verify.log
```

再附上：

```bash
cat /etc/os-release
uname -a
ldd --version | head -1
```
