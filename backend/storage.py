"""Hybrid data storage layer:
- Relational tables for organizational metadata (users, app_metadata) — PostgreSQL-ready.
- JSON document store for isolated module app data (NoSQL / JSONB-in-SQL pattern).
- Batched writes and single-query bundle reads to minimize round-trips.
"""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path

from backend.contracts import (
    AppMeta,
    BatchPayload,
    BundleRequest,
    BundleResponse,
    DataRecord,
    UserInfo,
)


POSTGRES_SCHEMA_DDL = """
-- Organizational / relational metadata (PostgreSQL)
CREATE TABLE IF NOT EXISTS users (
    user_id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at DOUBLE PRECISION NOT NULL
);

CREATE TABLE IF NOT EXISTS app_metadata (
    module_id TEXT PRIMARY KEY,
    version TEXT NOT NULL,
    schema_version TEXT NOT NULL DEFAULT '1.0',
    config JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at DOUBLE PRECISION NOT NULL
);

-- Module application data as NoSQL-style JSONB documents bound to user_id
CREATE TABLE IF NOT EXISTS app_documents (
    id BIGSERIAL PRIMARY KEY,
    module_id TEXT NOT NULL REFERENCES app_metadata(module_id),
    user_id TEXT NOT NULL REFERENCES users(user_id),
    record_key TEXT NOT NULL,
    payload JSONB NOT NULL,
    timestamp DOUBLE PRECISION NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_app_docs_module_user_ts
    ON app_documents (module_id, user_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_app_docs_payload_gin
    ON app_documents USING GIN (payload);
""".strip()


class SQLiteHybridStorage:
    """Zero-dependency local hybrid storage (SQL meta + JSON app documents)."""

    def __init__(self, db_path: str | Path = ":memory:") -> None:
        self._conn = sqlite3.connect(str(db_path))
        self._conn.execute("PRAGMA journal_mode=WAL;")
        self._conn.execute("PRAGMA foreign_keys=ON;")
        self._conn.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                user_id TEXT PRIMARY KEY,
                display_name TEXT NOT NULL,
                metadata_json TEXT NOT NULL DEFAULT '{}',
                created_at REAL NOT NULL DEFAULT 0.0
            )
            """
        )
        self._conn.execute(
            """
            CREATE TABLE IF NOT EXISTS app_metadata (
                module_id TEXT PRIMARY KEY,
                version TEXT NOT NULL,
                schema_version TEXT NOT NULL DEFAULT '1.0',
                config_json TEXT NOT NULL DEFAULT '{}',
                updated_at REAL NOT NULL DEFAULT 0.0
            )
            """
        )
        self._conn.execute(
            """
            CREATE TABLE IF NOT EXISTS app_documents (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                module_id TEXT NOT NULL,
                user_id TEXT NOT NULL,
                record_key TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                timestamp REAL NOT NULL
            )
            """
        )
        self._conn.execute(
            """
            CREATE INDEX IF NOT EXISTS idx_app_docs_module_user_ts
            ON app_documents (module_id, user_id, timestamp DESC)
            """
        )
        self._conn.commit()

    def upsert_user(self, user: UserInfo) -> None:
        with self._conn:
            self._conn.execute(
                """
                INSERT INTO users (user_id, display_name, metadata_json, created_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(user_id) DO UPDATE SET
                    display_name = excluded.display_name,
                    metadata_json = excluded.metadata_json
                """,
                (
                    user.user_id,
                    user.display_name,
                    json.dumps(user.metadata, ensure_ascii=False),
                    user.created_at,
                ),
            )

    def upsert_app_metadata(self, meta: AppMeta) -> None:
        with self._conn:
            self._conn.execute(
                """
                INSERT INTO app_metadata (module_id, version, schema_version, config_json, updated_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(module_id) DO UPDATE SET
                    version = excluded.version,
                    schema_version = excluded.schema_version,
                    config_json = excluded.config_json,
                    updated_at = excluded.updated_at
                """,
                (
                    meta.module_id,
                    meta.version,
                    meta.schema_version,
                    json.dumps(meta.config, ensure_ascii=False),
                    meta.updated_at,
                ),
            )

    def ingest_batch(self, batch: BatchPayload) -> int:
        """Store an entire user-bound batch in 1 transaction and 1 SQL statement."""
        if not batch.records:
            return 0

        rows = []
        for rec in batch.records:
            if rec.module_id != batch.module_id:
                raise ValueError(
                    f"Module isolation violation: record belongs to '{rec.module_id}', "
                    f"expected '{batch.module_id}'"
                )
            if batch.user_id is not None and rec.user_id != batch.user_id:
                raise ValueError(
                    f"User isolation violation: record belongs to '{rec.user_id}', "
                    f"expected '{batch.user_id}'"
                )
            if not rec.user_id:
                raise ValueError("Every DataRecord must be bound to a non-empty user_id.")
            rows.append(
                (
                    rec.module_id,
                    rec.user_id,
                    rec.key,
                    json.dumps(rec.payload, ensure_ascii=False),
                    rec.timestamp,
                )
            )

        with self._conn:
            self._conn.executemany(
                """
                INSERT INTO app_documents (module_id, user_id, record_key, payload_json, timestamp)
                VALUES (?, ?, ?, ?, ?)
                """,
                rows,
            )
        return len(rows)

    def fetch_bundle(self, request: BundleRequest) -> BundleResponse:
        """Fetch user-bound records (and optional meta) with minimal SQL queries (no N+1)."""
        module_ids = list(dict.fromkeys(request.module_ids))
        result: dict[str, list[DataRecord]] = {mid: [] for mid in module_ids}

        user_info: UserInfo | None = None
        app_meta: dict[str, AppMeta] = {}

        if request.include_metadata and request.user_id is not None:
            row = self._conn.execute(
                "SELECT user_id, display_name, metadata_json, created_at FROM users WHERE user_id = ?",
                (request.user_id,),
            ).fetchone()
            if row is not None:
                user_info = UserInfo(
                    user_id=row[0],
                    display_name=row[1],
                    metadata=json.loads(row[2]),
                    created_at=row[3],
                )

        if request.include_metadata and module_ids:
            placeholders = ",".join("?" for _ in module_ids)
            meta_rows = self._conn.execute(
                f"SELECT module_id, version, schema_version, config_json, updated_at "
                f"FROM app_metadata WHERE module_id IN ({placeholders})",
                module_ids,
            ).fetchall()
            for mid, ver, sver, cfg_json, upd in meta_rows:
                app_meta[mid] = AppMeta(
                    module_id=mid,
                    version=ver,
                    schema_version=sver,
                    config=json.loads(cfg_json),
                    updated_at=upd,
                )

        if not module_ids or request.limit_per_module <= 0:
            return BundleResponse(data=result, user=user_info, app_metadata=app_meta)

        placeholders = ",".join("?" for _ in module_ids)
        params: list[object] = [*module_ids]
        filters = [f"module_id IN ({placeholders})"]
        if request.user_id is not None:
            filters.append("user_id = ?")
            params.append(request.user_id)
        if request.since_timestamp is not None:
            filters.append("timestamp >= ?")
            params.append(request.since_timestamp)
        params.append(request.limit_per_module)

        where_sql = " AND ".join(filters)
        query = f"""
            SELECT module_id, user_id, record_key, payload_json, timestamp
            FROM (
                SELECT
                    module_id,
                    user_id,
                    record_key,
                    payload_json,
                    timestamp,
                    ROW_NUMBER() OVER (
                        PARTITION BY module_id
                        ORDER BY timestamp DESC, id DESC
                    ) AS rn
                FROM app_documents
                WHERE {where_sql}
            )
            WHERE rn <= ?
            ORDER BY module_id, timestamp DESC
        """
        cursor = self._conn.execute(query, params)
        for module_id, user_id, key, payload_json, ts in cursor.fetchall():
            result[module_id].append(
                DataRecord(
                    module_id=module_id,
                    user_id=user_id,
                    key=key,
                    payload=json.loads(payload_json),
                    timestamp=ts,
                )
            )
        return BundleResponse(data=result, user=user_info, app_metadata=app_meta)

    def close(self) -> None:
        self._conn.close()


# Backwards-compatible alias
Storage = SQLiteHybridStorage
