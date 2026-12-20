"""ONNX 模型文件的统一查找。

四个模型（分轨 / 节拍 / 音高 / 和弦）都要找自己的 .onnx，位置有两种：

  · 从源码跑：`server/*.onnx`（`app/` 的上一级）
  · 打包后跑：`<安装根>/runtime/models/*.onnx`，由启动器用 `KAGAMI_MODELS` 指过去

**打包时模型特意放在 `runtime/` 而不是 `app/`**：更新器的小包只含 `app/`，
`runtime/` 由依赖指纹控制（装了依赖就不再动）。模型放进 `app/` 的话，
每次代码改动都会让老用户重下 1.1 GB。

一开始只有 `separate.py` 认这个环境变量，另外三个是硬编码的 —— 打包之后
`chords.py` 找不到模型，退回了 torch 分支，报 `No module named 'torch'`。
所以收成一个模块，四个都走这里。
"""

from __future__ import annotations

import os
from pathlib import Path


def model_dir() -> Path:
    """模型目录。优先 KAGAMI_MODELS，否则用 server/（从源码跑时）。"""
    env = os.environ.get("KAGAMI_MODELS")
    if env:
        p = Path(env)
        if p.is_dir():
            return p
    return Path(__file__).resolve().parent.parent


def model_path(name: str) -> Path:
    return model_dir() / name


def has_model(name: str) -> bool:
    return model_path(name).is_file()
