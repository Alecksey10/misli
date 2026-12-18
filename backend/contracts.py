"""Shared data contracts between isolated modules and the backend.

Only this module may be imported by modules/*.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Protocol, Sequence, runtime_checkable


@dataclass(frozen=True, slots=True)
class UserInfo:
    """Relational/organizational entity representing a user."""

    user_id: str
    display_name: str
    metadata: dict[str, Any] = field(default_factory=dict)
    created_at: float = 0.0


@dataclass(frozen=True, slots=True)
class AppMeta:
    """Relational/organizational metadata describing an isolated app module."""

    module_id: str
    version: str
    schema_version: str = "1.0"
    config: dict[str, Any] = field(default_factory=dict)
    updated_at: float = 0.0


@dataclass(frozen=True, slots=True)
class DataRecord:
    """Single NoSQL/JSON-like document owned by a module and bound to a user."""

    module_id: str
    user_id: str
    key: str
    payload: dict[str, Any]
    timestamp: float


@dataclass(frozen=True, slots=True)
class BatchPayload:
    """Batched write unit to minimize network and DB requests."""

    module_id: str
    records: Sequence[DataRecord]
    user_id: str | None = None


@dataclass(frozen=True, slots=True)
class BundleRequest:
    """Single request to fetch user-bound data (and optional metadata) for modules."""

    module_ids: Sequence[str]
    user_id: str | None = None
    limit_per_module: int = 100
    since_timestamp: float | None = None
    include_metadata: bool = False


@dataclass(frozen=True, slots=True)
class BundleResponse:
    """Aggregated response grouped by module_id in a single round-trip."""

    data: dict[str, list[DataRecord]] = field(default_factory=dict)
    user: UserInfo | None = None
    app_metadata: dict[str, AppMeta] = field(default_factory=dict)


@runtime_checkable
class StorageProtocol(Protocol):
    """Abstraction over hybrid storage (relational meta + JSON/NoSQL app records)."""

    def upsert_user(self, user: UserInfo) -> None:
        ...

    def upsert_app_metadata(self, meta: AppMeta) -> None:
        ...

    def ingest_batch(self, batch: BatchPayload) -> int:
        ...

    def fetch_bundle(self, request: BundleRequest) -> BundleResponse:
        ...

    def close(self) -> None:
        ...


@runtime_checkable
class CollectorProtocol(Protocol):
    """Contract for modules that collect user-bound data and emit it in batches."""

    module_id: str

    def collect_batch(self) -> BatchPayload:
        """Collect buffered/new records and return them as a single batch."""
        ...


@runtime_checkable
class ViewProtocol(Protocol):
    """Optional contract for modules that render data from a backend bundle."""

    module_id: str

    def render(self, bundle: BundleResponse) -> Any:
        """Render module output strictly from the provided BundleResponse."""
        ...
