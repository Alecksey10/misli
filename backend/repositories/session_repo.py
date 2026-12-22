"""Session and session event persistence repository."""

import json
import sqlite3
from typing import Any, Dict, List, Optional


class SessionRepository:
    def __init__(self, db: sqlite3.Connection) -> None:
        self._db = db

    def count_completed_for_user(self, user_id: str) -> int:
        cur = self._db.cursor()
        cur.execute(
            "SELECT COUNT(*) FROM sessions WHERE user_id = ? AND status = 'completed'",
            (user_id,),
        )
        return int(cur.fetchone()[0])

    def get_owner(self, session_id: str) -> Optional[str]:
        cur = self._db.cursor()
        cur.execute("SELECT user_id FROM sessions WHERE id = ?", (session_id,))
        row = cur.fetchone()
        return row["user_id"] if row else None

    def exists_for_user(self, session_id: str, user_id: str) -> bool:
        cur = self._db.cursor()
        cur.execute("SELECT id FROM sessions WHERE id = ? AND user_id = ?", (session_id, user_id))
        return cur.fetchone() is not None

    def create_completed(
        self,
        *,
        session_id: str,
        user_id: str,
        app_id: str,
        mode_id: str,
        config: Dict[str, Any],
        summary: Dict[str, Any],
        started_at: str,
        finished_at: str,
    ) -> None:
        cur = self._db.cursor()
        cur.execute(
            "INSERT INTO sessions "
            "(id, user_id, app_id, mode_id, config_json, status, summary_json, started_at, finished_at) "
            "VALUES (?, ?, ?, ?, ?, 'completed', ?, ?, ?)",
            (
                session_id,
                user_id,
                app_id,
                mode_id,
                json.dumps(config, ensure_ascii=False),
                json.dumps(summary, ensure_ascii=False),
                started_at,
                finished_at,
            ),
        )

    def create_active(
        self,
        *,
        session_id: str,
        user_id: str,
        app_id: str,
        mode_id: str,
        config: Dict[str, Any],
        started_at: str,
    ) -> None:
        cur = self._db.cursor()
        cur.execute(
            "INSERT INTO sessions (id, user_id, app_id, mode_id, config_json, status, started_at) "
            "VALUES (?, ?, ?, ?, ?, 'active', ?)",
            (
                session_id,
                user_id,
                app_id,
                mode_id,
                json.dumps(config, ensure_ascii=False),
                started_at,
            ),
        )

    def insert_events(self, session_id: str, events: List[Dict[str, Any]], created_at: str) -> int:
        event_rows = [
            (
                session_id,
                ev.get("event_type", "unknown"),
                json.dumps(ev.get("payload", {}), ensure_ascii=False),
                int(ev.get("t_ms", 0)),
                created_at,
            )
            for ev in events
        ]
        if event_rows:
            cur = self._db.cursor()
            cur.executemany(
                "INSERT INTO session_events (session_id, event_type, payload_json, t_ms, created_at) "
                "VALUES (?, ?, ?, ?, ?)",
                event_rows,
            )
        return len(event_rows)

    def complete_session(self, session_id: str, summary: Dict[str, Any], finished_at: str) -> None:
        cur = self._db.cursor()
        cur.execute(
            "UPDATE sessions SET status = 'completed', summary_json = ?, finished_at = ? WHERE id = ?",
            (json.dumps(summary, ensure_ascii=False), finished_at, session_id),
        )

    def list_completed_for_user(self, user_id: str) -> List[Dict[str, Any]]:
        cur = self._db.cursor()
        cur.execute(
            "SELECT * FROM sessions WHERE user_id = ? AND status = 'completed' ORDER BY finished_at DESC",
            (user_id,),
        )
        return [dict(r) for r in cur.fetchall()]
