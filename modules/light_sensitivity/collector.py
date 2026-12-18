"""User-bound batch collector for the light_sensitivity module.

Accumulates trial/session data locally and flushes in 1 BatchPayload.
"""

from __future__ import annotations

import time
import uuid
from typing import Any

from backend.contracts import BatchPayload, DataRecord
from modules.light_sensitivity.engine import LightSensitivityEngine, TrialResult


class LightSensitivityCollector:
    """Buffers user-bound light sensitivity sessions and emits 1 batch."""

    module_id = "light_sensitivity"

    def __init__(self, user_id: str) -> None:
        if not user_id:
            raise ValueError("user_id must be non-empty")
        self._user_id = user_id
        self._buffer: list[DataRecord] = []

    @property
    def user_id(self) -> str:
        return self._user_id

    def record_session_from_engine(
        self,
        engine: LightSensitivityEngine,
        session_id: str | None = None,
        client_meta: dict[str, Any] | None = None,
        timestamp: float | None = None,
    ) -> str:
        """Buffer an entire completed session as 1 compact JSON document."""
        sid = session_id or uuid.uuid4().hex
        ts = time.time() if timestamp is None else timestamp
        payload = {
            "session_id": sid,
            "summary": engine.summarize_session(),
            "trials": [r.to_dict() for r in engine.results],
            "client_meta": client_meta or {},
        }
        self._buffer.append(
            DataRecord(
                module_id=self.module_id,
                user_id=self._user_id,
                key=f"session:{sid}",
                payload=payload,
                timestamp=ts,
            )
        )
        return sid

    def record_trial(
        self,
        result: TrialResult,
        session_id: str = "manual",
        timestamp: float | None = None,
    ) -> None:
        """Buffer an individual trial locally (still flushed together in 1 batch)."""
        ts = time.time() if timestamp is None else timestamp
        self._buffer.append(
            DataRecord(
                module_id=self.module_id,
                user_id=self._user_id,
                key=f"trial:{session_id}:{result.trial_index}",
                payload=result.to_dict(),
                timestamp=ts,
            )
        )

    def ingest_client_session(
        self,
        session_payload: dict[str, Any],
        user_id: str | None = None,
        timestamp: float | None = None,
    ) -> str:
        """Accept a single client-submitted session JSON without per-round requests."""
        uid = user_id or self._user_id
        sid = str(session_payload.get("session_id") or uuid.uuid4().hex)
        ts = time.time() if timestamp is None else timestamp
        self._buffer.append(
            DataRecord(
                module_id=self.module_id,
                user_id=uid,
                key=f"session:{sid}",
                payload=session_payload,
                timestamp=ts,
            )
        )
        return sid

    def collect_batch(self) -> BatchPayload:
        """Flush all buffered user-bound records in a single BatchPayload."""
        records = tuple(self._buffer)
        self._buffer.clear()
        return BatchPayload(
            module_id=self.module_id,
            user_id=self._user_id,
            records=records,
        )
