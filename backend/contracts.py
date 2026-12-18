"""Shared data contracts between isolated modules and the backend.

Only this module may be imported by modules/*.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Protocol, Sequence, runtime_checkable


@dataclass(frozen=True, slots=True)
class DataRecord:
    """Single unit of collected data owned by a specific module."""

    module_id: str
    key: str
    payload: dict[str, Any]
    timestamp: float


@dataclass(frozen=True, slots=True)
class BatchPayload:
    """Batched write unit to avoid per-item requests."""

    module_id: str
    records: Sequence[DataRecord]


@dataclass(frozen=True, slots=True)
class BundleRequest:
    """Single request to fetch data for one or multiple isolated modules."""

    module_ids: Sequence[str]
    limit_per_module: int = 100
    since_timestamp: float | None = None


@dataclass(frozen=True, slots=True)
class BundleResponse:
    """Aggregated response grouped by module_id in a single round-trip."""

    data: dict[str, list[DataRecord]] = field(default_factory=dict)


@runtime_checkable
class CollectorProtocol(Protocol):
    """Contract for modules that collect data and emit it in batches."""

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
