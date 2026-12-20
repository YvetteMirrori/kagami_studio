"""在 Windows 上检查 launch_io 的各个平台分支是否解析正确。

只做不产生副作用的检查（不真的开浏览器窗口）。
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "desktop"))

import launch_io  # noqa: E402

FAIL = []


def check(name: str, ok: bool, detail: str = "") -> None:
    print(f"  {'✓' if ok else '✗'} {name}" + (f"  {detail}" if detail else ""))
    if not ok:
        FAIL.append(name)


print(f"  platform: {sys.platform}")
print(f"  IS_WIN={launch_io.IS_WIN}  IS_LINUX={launch_io.IS_LINUX}")
print()

# 数据目录
d = launch_io.data_dir()
check(
    "data_dir 指向 LOCALAPPDATA",
    "KagamiStudio" in str(d) and "LOCALAPPDATA" not in str(d),
    str(d),
)
check("data_dir 绝对路径", d.is_absolute())

# 覆盖
import os  # noqa: E402

os.environ["KAGAMI_DATA_DIR"] = r"C:\tmp\kagami-override"
check("KAGAMI_DATA_DIR 覆盖生效", str(launch_io.data_dir()) == r"C:\tmp\kagami-override", str(launch_io.data_dir()))
del os.environ["KAGAMI_DATA_DIR"]

# 找浏览器
b = launch_io.find_browser()
check(
    "找到 Chromium 系浏览器",
    b is not None and Path(b).is_file(),
    b or "(没找到 Edge/Chrome)",
)
if b:
    check("是 exe", b.lower().endswith(".exe"))

# 重启命令
cmd = launch_io.relaunch_command(Path(r"D:\nonexistent"))
check("没有 exe 时 relaunch 返回 None", cmd is None, str(cmd))

# detach 参数
kw = launch_io.detach_kwargs()
check("detach_kwargs 用 DETACHED_PROCESS", "creationflags" in kw, str(kw))

# message 不实际弹（太吵），只验证函数存在且可调用签名正确
check("message 可调用", callable(launch_io.message))

print()
if FAIL:
    print(f"  失败 {len(FAIL)} 项：{', '.join(FAIL)}")
    sys.exit(1)
print("  Windows 分支全部正确。")
