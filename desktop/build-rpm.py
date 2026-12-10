#!/usr/bin/env python3
"""把 Kagami Studio 打成 .rpm。

和 .deb 一样拆两个包（内容完全相同，只有外层清单不同）：

    kagami-studio          程序 + 自带 Python + 依赖
    kagami-studio-models   10 个 .onnx

**两个对 rpm 特别重要的设置：**

1. `AutoReqProv: no`
   rpmbuild 默认会扫所有 ELF 自动生成依赖和提供。我们自带了几十个 .so，
   它会生成一大堆垃圾（比如把随包的 `libscipy_openblas` 也写成 Requires），
   装的时候直接找不到包。所以关掉自动扫描，依赖手写。

2. `%global __os_install_post %{nil}`
   rpmbuild 默认在打包前跑 brp-strip 和 find-debuginfo，**会 strip 所有二进制**。
   在 .deb 那边实测过：strip 会让 OpenBLAS 报
   「ELF load command address/offset not page-aligned」，librosa 导入失败。
   所以必须整段禁掉 —— 连带也省掉了 debuginfo 子包和 man 压缩。

依赖名用 Fedora/RHEL 的叫法：glibc / libgcc / libstdc++ / zlib / libgomp。

用法：
    python3 desktop/build-rpm.py
    python3 desktop/build-rpm.py --skip-web --skip-deps
"""

from __future__ import annotations

import argparse
import shutil
import sys
import time
from pathlib import Path

import linux_common as lc

# rpm 的 Version 不能用连字符，用 ~ 也不合法（那是 Debian 的写法）。
# 这里直接把上游版本原样使用；如果以后版本号带连字符，换成 "_"。
RPM_VERSION = lc.UPSTREAM_VERSION.split("-")[0]
RPM_RELEASE = "1"

# 按 **soname** 声明依赖，不写具体包名。
# RPM 系的包名各发行版不一样：
#   libgcc / libgcc_s1、libstdc++ / libstdc++6、zlib / libz1、libgomp / libgomp1
# 而 soname 形式的 provide 是 rpm 自己从 ELF 生成的，Fedora / RHEL / openSUSE 一致。
# 实测：写 Requires: libgcc 时 openSUSE 直接报
#   nothing provides "libgcc" needed by kagami-studio
# 注意 glibc 这个包名三家都一样，可以直接用版本约束。
RPM_DEPENDS = [
    "glibc >= 2.28",                 # 实测最高需要 GLIBC_2.28（onnxruntime）
    "libgcc_s.so.1()(64bit)",
    "libstdc++.so.6()(64bit)",
    "libz.so.1()(64bit)",
    "libgomp.so.1()(64bit)",
]

# TBB 同样是 soname；它只被 numba 的可选 TBB 线程层需要，workqueue 可替代，
# 所以放 Recommends。缺了不影响核心功能。
RPM_RECOMMENDS = ["libtbb.so.12()(64bit)", "chromium"]


SPEC_HEADER = """# 由 desktop/build-rpm.py 生成，不要手改
%global __os_install_post %{{nil}}

Name:           {name}
Version:        {version}
Release:        {release}%{{?dist}}
Summary:        {summary}
License:        AGPL-3.0-or-later
URL:            {url}
BuildArch:      {arch}
# 关掉自动依赖扫描，见 build-rpm.py 顶部说明
AutoReqProv:    no
{requires}{recommends}
%description
{description}

%install
rm -rf %{{buildroot}}
mkdir -p %{{buildroot}}
cp -a %{{_staging}}/. %{{buildroot}}/

%files
{files}

%post
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database -q /usr/share/applications || :
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || :
fi

%postun
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database -q /usr/share/applications || :
fi
# 两个包共用 /usr/share/kagami-studio：先删主包时里面还有模型包的 models/，
# rpm 会保留父目录；等模型包也删掉后就没谁负责删这个空目录了。
# rmdir 只删空目录，所以这里是无害的兜底。
rmdir /usr/share/kagami-studio 2>/dev/null || :
rmdir /usr/lib/kagami-studio 2>/dev/null || :
"""


def make_spec(
    *,
    name: str,
    summary: str,
    description: str,
    files: list[str],
    requires: list[str],
    recommends: list[str],
    arch: str,
    staging: Path,
) -> str:
    req = "".join(f"Requires:       {r}\n" for r in requires)
    rec = "".join(f"Recommends:     {r}\n" for r in recommends)
    # %files 每行一个路径
    files_block = "\n".join(files)
    return SPEC_HEADER.format(
        name=name,
        version=RPM_VERSION,
        release=RPM_RELEASE,
        summary=summary,
        url=lc.HOMEPAGE,
        arch=arch,
        requires=req,
        recommends=rec,
        description=description,
        files=files_block,
    ) + f"\n# 安装来源：{staging}\n"


DESC_MAIN = """扒歌 / 练唱工作台：一键分轨（人声、鼓、贝斯、吉他、钢琴、其他）、
变速变调、和弦识别、人声音高线、歌词对齐、混音导出。
分轨、节拍、和弦、音高全部在本机完成，基于 ONNX Runtime。"""

DESC_MODELS = """分轨、节拍、人声高音线、和弦识别用到的 10 个 ONNX 模型，约 1.1 GB。
这是纯数据包，单独装没有意义；它由 kagami-studio 通过 Requires 拉进来。"""


def build_one(
    *,
    name: str,
    summary: str,
    description: str,
    files: list[str],
    requires: list[str],
    recommends: list[str],
    staging: Path,
    topdir: Path,
    arch: str,
) -> Path:
    spec_dir = topdir / "SPECS"
    spec_dir.mkdir(parents=True, exist_ok=True)
    spec = spec_dir / f"{name}.spec"
    spec.write_text(
        make_spec(
            name=name,
            summary=summary,
            description=description,
            files=files,
            requires=requires,
            recommends=recommends,
            arch=arch,
            staging=staging,
        ),
        encoding="utf-8",
    )

    lc.run([
        "rpmbuild",
        "-bb",
        "--define", f"_topdir {topdir}",
        "--define", "_staging %s" % staging,
        "--define", "_binary_payload w2.xzdio",
        "--define", "_build_id_links none",
        "--define", "debug_package %{nil}",
        str(spec),
    ])

    rpms = sorted((topdir / "RPMS" / arch).glob(f"{name}-{RPM_VERSION}-*.rpm"))
    if not rpms:
        sys.exit(f"rpmbuild 没产出 {name} 的包，看看上面日志")
    return rpms[-1]


def main() -> None:
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("--skip-web", action="store_true")
    ap.add_argument("--skip-deps", action="store_true")
    ap.add_argument("--arch", default="x86_64")
    ap.add_argument("--keep", action="store_true")
    args = ap.parse_args()

    lc.check_platform()
    if not shutil.which("rpmbuild"):
        sys.exit("找不到 rpmbuild（apt install rpm）")

    work = lc.WORK_BASE / "rpm"
    if work.exists():
        shutil.rmtree(work)
    topdir = work / "rpmbuild"
    for sub in ("BUILD", "BUILDROOT", "RPMS", "SOURCES", "SPECS", "SRPMS"):
        (topdir / sub).mkdir(parents=True)

    print(f"Kagami Studio {lc.UPSTREAM_VERSION}（{lc.CHANNEL}）")
    print(f"rpm 版本号：{RPM_VERSION}-{RPM_RELEASE}")

    if not args.skip_web:
        lc.build_web()
    else:
        lc.step(1, "打包网页（跳过）")

    # ── 主包 ──
    main_stage = work / "stage-main"
    main_stage.mkdir()
    lc.prepare_payload(main_stage, skip_deps=args.skip_deps, deps_tag="linux-rpm")

    lc.step(6, "启动脚本 / 桌面项 / 文档")
    lc.write_wrapper(main_stage)
    lc.write_desktop(main_stage)
    lc.write_docs(main_stage)
    (main_stage / lc.DOC.lstrip("/") / "copyright").write_text(
        lc.copyright_text(), encoding="utf-8"
    )
    lc.fix_perms(main_stage)

    lc.step(7, "构建主包")
    main_rpm = build_one(
        name=lc.APP_ID,
        summary="Vocal practice and song analysis workbench",
        description=DESC_MAIN,
        files=[
            "/usr/lib/kagami-studio",
            "/usr/share/kagami-studio",
            "/usr/bin/kagami-studio",
            "/usr/share/applications/kagami-studio.desktop",
            "/usr/share/icons/hicolor/512x512/apps/kagami-studio.png",
            "/usr/share/doc/kagami-studio",
        ],
        # 模型是程序正常工作的前提
        requires=[f"kagami-studio-models = {RPM_VERSION}-{RPM_RELEASE}"] + RPM_DEPENDS,
        recommends=RPM_RECOMMENDS,
        staging=main_stage,
        topdir=topdir,
        arch=args.arch,
    )
    print(f"  {main_rpm.name}  {main_rpm.stat().st_size / 1048576:.0f} MB")

    # ── 模型包 ──
    lc.step(8, "模型包")
    models_stage = work / "stage-models"
    models_stage.mkdir()
    lc.copy_models(models_stage)
    lc.fix_perms(models_stage)

    lc.step(9, "构建模型包")
    models_rpm = build_one(
        name=f"{lc.APP_ID}-models",
        summary="Kagami Studio - AI models (ONNX)",
        description=DESC_MODELS,
        files=["/usr/share/kagami-studio/models"],
        requires=[],
        recommends=[],
        staging=models_stage,
        topdir=topdir,
        arch=args.arch,
    )
    print(f"  {models_rpm.name}  {models_rpm.stat().st_size / 1048576:.0f} MB")

    lc.DIST.mkdir(parents=True, exist_ok=True)
    print("\n完成：")
    for r in (main_rpm, models_rpm):
        dst = lc.DIST / r.name
        shutil.copy2(r, dst)
        print(f"  {dst}  {dst.stat().st_size / 1048576:.0f} MB")

    if not args.keep:
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    main()

