"""协同协议里的 REST 请求/响应模型。

实时消息走 WebSocket，用字典收发并在 runtime 里逐字段校验；这里只放按 HTTP 路由
解析的模型，避免把整张协议表绑死在 Pydantic 上。
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field

PROTOCOL_VERSION = 1
CHUNK_SIZE = 4 * 1024 * 1024
MAX_BLOB_SIZE = 2 * 1024 * 1024 * 1024

# view 永远隐含在已配对设备上；批准后的设备可以编辑跨设备模块，主机仍可随时撤销。
PERMISSIONS = ("view", "control", "upload", "edit", "compute")
DEFAULT_GUEST_PERMISSIONS = ("view", "control", "upload", "edit", "compute")


class DeviceInfo(BaseModel):
    id: str = Field(min_length=1, max_length=128)
    name: str = Field(min_length=1, max_length=128)
    platform: str = Field(default="unknown", max_length=32)
    appVersion: str = Field(default="", max_length=64)
    capabilities: dict[str, Any] = Field(default_factory=dict)


class PairRequest(BaseModel):
    code: str = Field(min_length=4, max_length=16)
    device: DeviceInfo


class PairApprove(BaseModel):
    permissions: list[str] | None = None


class DevicePermissionsUpdate(BaseModel):
    permissions: list[str] | None = None


class BlobComplete(BaseModel):
    size: int = Field(ge=0, le=MAX_BLOB_SIZE)


class JobCreate(BaseModel):
    task: str = Field(min_length=1, max_length=64)
    inputs: dict[str, str] = Field(default_factory=dict)
    params: dict[str, Any] = Field(default_factory=dict)
    target: str | None = Field(default=None, max_length=128)


class NodeCreate(BaseModel):
    name: str = Field(default="", max_length=128)
    url: str = Field(min_length=1, max_length=512)
