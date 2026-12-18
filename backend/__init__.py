"""Backend package: data storage, module isolation, and batch data serving."""

from backend.api import BackendAPI
from backend.contracts import (
    AppMeta,
    BatchPayload,
    BundleRequest,
    BundleResponse,
    CollectorProtocol,
    DataRecord,
    StorageProtocol,
    UserInfo,
    ViewProtocol,
)

__all__ = [
    "AppMeta",
    "BackendAPI",
    "BatchPayload",
    "BundleRequest",
    "BundleResponse",
    "CollectorProtocol",
    "DataRecord",
    "StorageProtocol",
    "UserInfo",
    "ViewProtocol",
]
