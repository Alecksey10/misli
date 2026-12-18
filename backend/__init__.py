"""Backend package: data storage, module isolation, and batch data serving."""

from backend.api import BackendAPI
from backend.contracts import (
    BatchPayload,
    BundleRequest,
    BundleResponse,
    CollectorProtocol,
    DataRecord,
    ViewProtocol,
)

__all__ = [
    "BackendAPI",
    "BatchPayload",
    "BundleRequest",
    "BundleResponse",
    "CollectorProtocol",
    "DataRecord",
    "ViewProtocol",
]
