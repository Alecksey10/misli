"""Data storage layer: batched writes and single-query bundle reads."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path

from backend.contracts import BatchPayload, BundleRequest, BundleResponse, DataRecord


class Storage:
    """SQLite-backed storage designed for minimal DB round-trips."""

    def __init__(self, db_path: str | Path = ":memory:") -> None:
        self._conn = sqlite3.connect(str(db_path))
        self._conn.execute("PRAGMA journal_mode=WAL;")
        self._conn.execute(
            """
            CREATE TABLE IF NOT EXISTS records (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                module_id TEXT NOT NULL,
                record_key TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                timestamp REAL NOT NULL
            )
            """
        )
        self._conn.execute(
            """
            CREATE INDEX IF NOT EXISTS idx_records_module_ts
            ON records (module_id, timestamp DESC)
            """
        )
        self._conn.commit()

    def ingest_batch(self, batch: BatchPayload) -> int:
        """Store an entire batch in one transaction and one SQL statement."""
        if not batch.records:
            return 0

        rows = []
        for rec in batch.records:
            if rec.module_id != batch.module_id:
                raise ValueError(
                    f"Module isolation violation: record belongs to '{rec.module_id}', "
                    f"expected '{batch.module_id}'"
                )
            rows.append(
                (
                    rec.module_id,
                    rec.key,
                    json.dumps(rec.payload, ensure_ascii=False),
                    rec.timestamp,
                )
            )

        with self._conn:
            self._conn.executemany(
                """
                INSERT INTO records (module_id, record_key, payload_json, timestamp)
                VALUES (?, ?, ?, ?)
                """,
                rows,
            )
        return len(rows)

    def fetch_bundle(self, request: BundleRequest) -> BundleResponse:
        """Fetch records for all requested modules in a single SQL query (no N+1)."""
        module_ids = list(dict.fromkeys(request.module_ids))
        result: dict[str, list[DataRecord]] = {mid: [] for mid in module_ids}
        if not module_ids or request.limit_per_module <= 0:
            return BundleResponse(data=result)

        placeholders = ",".join("?" for _ in module_ids)
        params: list[object] = [*module_ids]
        since_clause = ""
        if request.since_timestamp is not None:
            since_clause = "AND timestamp >= ?"
            params.append(request.since_timestamp)
        params.append(request.limit_per_module)

        query = f"""
            SELECT module_id, record_key, payload_json, timestamp
            FROM (
                SELECT
                    module_id,
                    record_key,
                    payload_json,
                    timestamp,
                    ROW_NUMBER() OVER (
                        PARTITION BY module_id
                        ORDER BY timestamp DESC, id DESC
                    ) AS rn
                FROM records
                WHERE module_id IN ({placeholders}) {since_clause}
            )
            WHERE rn <= ?
            ORDER BY module_id, timestamp DESC
        """
        cursor = self._conn.execute(query, params)
        for module_id, key, payload_json, ts in cursor.fetchall():
            result[module_id].append(
                DataRecord(
                    module_id=module_id,
                    key=key,
                    payload=json.loads(payload_json),
                    timestamp=ts,
                )
            )
        return BundleResponse(data=result)

    def close(self) -> None:
        self._conn.close()
