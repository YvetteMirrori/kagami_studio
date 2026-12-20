"""Kagami Studio 多机协同网关。

独立于主分析后端运行（默认只在本机 18766 端口启动，用户主动开启时才监听局域网），
负责设备配对、会话/走带同步、内容寻址媒体分块和主机计算任务队列。
"""

from .app import create_collab_app
from .runtime import CollabRuntime

__all__ = ["CollabRuntime", "create_collab_app"]
