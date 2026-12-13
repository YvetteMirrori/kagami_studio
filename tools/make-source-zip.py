#!/usr/bin/env python3
"""把整个项目打成 zip，用来复制到别的机器。

**以 git 为准**，不用遍历目录 —— 这个仓库里躺着一堆未跟踪的临时数据
（server/_ref 620 MB 的 ONNX 参考输出、_probe 146 MB、tablet/ort-test 302 MB…），
遍历目录会把它们一起卷进去。`git ls-files` 正好就是「项目本身」。

在 git 的基础上按需加三样：
  · .git/            版本历史（默认带，8 MB）
  · server/*.onnx    模型 1.1 GB —— 被 .gitignore 排除，但没有它跑不起来（默认带）
  · web/dist/        已构建的网页 —— 不带也能 `npm run build` 重建

用法：
    python tools/make-source-zip.py                 # 默认：项目 + .git + 模型
    python tools/make-source-zip.py --no-models     # 不带模型（小得多，需要时自己 export）
    python tools/make-source-zip.py --no-git
    python tools/make-source-zip.py --out D:\\x.zip
"""

from __future__ import annotations

import argparse
import subprocess
import time
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

#: 压不动的大文件直接存（省时间）
STORE_SUFFIXES = (".onnx", ".npy", ".f32", ".png", ".jpg", ".jpeg", ".mp3", ".flac", ".wav", ".zip", ".apk", ".ico")


def human(n: float) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024:
            return f"{n:.1f} {unit}"
        n /= 1024
    return f"{n:.1f} TB"


def git_files() -> list[Path]:
    out = subprocess.run(
        ["git", "ls-files", "-z"], cwd=ROOT, capture_output=True, check=True
    ).stdout.decode("utf-8")
    return [ROOT / rel for rel in out.split("\0") if rel]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT.parent / f"kagami_studio-src-{time.strftime('%Y%m%d')}.zip"))
    ap.add_argument("--no-models", action="store_true", help="不包含 server/*.onnx（约 1.1 GB）")
    ap.add_argument("--no-git", action="store_true", help="不包含 .git")
    ap.add_argument("--with-web-dist", action="store_true", help="连已构建的 web/dist 一起带")
    args = ap.parse_args()

    out = Path(args.out).resolve()
    if ROOT in out.parents:
        raise SystemExit("输出不能放在仓库里面（会把自己卷进去）")
    if out.exists():
        out.unlink()

    # 1. git 跟踪的文件
    files = [f for f in git_files() if f.is_file()]

    # 2. 模型（.gitignore 排除，但运行需要）
    models: list[Path] = []
    if not args.no_models:
        models = sorted((ROOT / "server").glob("*.onnx"))

    # 3. 已构建的网页（可选）
    web_dist: list[Path] = []
    if args.with_web_dist:
        wd = ROOT / "web" / "dist"
        if wd.is_dir():
            web_dist = [p for p in wd.rglob("*") if p.is_file()]

    # 4. .git（可选）
    git_dir: list[Path] = []
    if not args.no_git:
        gd = ROOT / ".git"
        if gd.is_dir():
            git_dir = [p for p in gd.rglob("*") if p.is_file()]

    all_files = files + models + web_dist + git_dir
    total_raw = sum(f.stat().st_size for f in all_files)

    print(f"  仓库        : {ROOT}")
    print(f"  输出        : {out}")
    print(f"  项目文件    : {len(files)} 个  {human(sum(f.stat().st_size for f in files))}   (git ls-files)")
    print(f"  + 模型      : {len(models)} 个  {human(sum(f.stat().st_size for f in models))}" if models else "  + 模型      : 不含")
    print(f"  + .git      : {len(git_dir)} 个  {human(sum(f.stat().st_size for f in git_dir))}" if git_dir else "  + .git      : 不含")
    if web_dist:
        print(f"  + web/dist  : {len(web_dist)} 个  {human(sum(f.stat().st_size for f in web_dist))}")
    print(f"  合计        : {len(all_files)} 个  {human(total_raw)}")
    print()

    t0 = time.time()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for i, f in enumerate(all_files, 1):
            rel = f.relative_to(ROOT).as_posix()
            method = zipfile.ZIP_STORED if f.suffix.lower() in STORE_SUFFIXES else zipfile.ZIP_DEFLATED
            try:
                zf.write(f, arcname=rel, compress_type=method)
            except OSError as e:
                print(f"    ! 跳过 {rel}: {e}")
                continue
            if i % 500 == 0 or i == len(all_files):
                print(f"    {i}/{len(all_files)}  已写 {human(out.stat().st_size)}  {time.time() - t0:.0f}s")

    final = out.stat().st_size
    print()
    print(f"  完成: {out}")
    print(f"  体积: {human(final)}")
    print(f"  用时: {time.time() - t0:.0f}s")
    print()
    print("  解压后：")
    print("    cd kagami_studio")
    print("    web:    npm install && npm run build")
    print("    server: python -m venv .venv && .venv\\Scripts\\pip install -r requirements.txt")
    if args.no_models:
        print("    模型没带：python server\\export_onnx*.py 自己生成")
    print("    本机跑：python tools\\run-app-local.py --gpu")


if __name__ == "__main__":
    main()
