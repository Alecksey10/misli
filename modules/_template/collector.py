"""Template data collector: buffers user-bound items and emits a single BatchPayload."""

from __future__ import annotations

import time
from typing import Any

from backend.contracts import BatchPayload, DataRecord


class TemplateCollector:
    """Collects user-bound records into an internal buffer to flush in 1 batch."""

    module_id = "_template"

    def __init__(self, default_user_id: str = "anonymous") -> None:
        self._default_user_id = default_user_id
        self._buffer: list[DataRecord] = []

    def record(
        self,
        key: str,
        payload: dict[str, Any],
        user_id: str | None = None,
        timestamp: float | None = None,
    ) -> None:
        """Queue a data point locally without touching storage or network."""
        self._buffer.append(
            DataRecord(
                module_id=self.module_id,
                user_id=user_id or self._default_user_id,
                key=key,
                payload=payload,
                timestamp=time.time() if timestamp is None else timestamp,
            )
        )

    def collect_batch(self) -> BatchPayload:
        """Flush buffered records in one batch and clear local buffer."""
        records = tuple(self._buffer)
        self._buffer.clear()
        return BatchPayload(module_id=self.module_id, records=records)
