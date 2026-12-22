"""SQLite schema creation and legacy token migration."""

import json
import sqlite3
from typing import Optional
import uuid

from core.config import get_settings
from core.security import hash_token, utc_now_iso


def init_db(db_path: Optional[str] = None) -> None:
    target = db_path or get_settings().db_path
    conn = sqlite3.connect(target)
    try:
        c = conn.cursor()
        c.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                username TEXT UNIQUE,
                display_name TEXT,
                password_hash TEXT,
                api_token TEXT,
                is_guest INTEGER,
                created_at TEXT,
                updated_at TEXT
            )
            """
        )
        c.execute("PRAGMA table_info(users)")
        user_cols = {row[1] for row in c.fetchall()}
        if "password_hash" not in user_cols:
            c.execute("ALTER TABLE users ADD COLUMN password_hash TEXT")
        if "updated_at" not in user_cols:
            c.execute("ALTER TABLE users ADD COLUMN updated_at TEXT")

        c.execute(
            """
            CREATE TABLE IF NOT EXISTS auth_tokens (
                token_hash TEXT PRIMARY KEY,
                id TEXT NOT NULL UNIQUE,
                pair_id TEXT,
                user_id TEXT NOT NULL,
                kind TEXT NOT NULL,
                scopes_json TEXT NOT NULL,
                label TEXT,
                expires_at TEXT,
                revoked_at TEXT,
                created_at TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
            """
        )
        c.execute(
            """
            CREATE TABLE IF NOT EXISTS sessions (
                id TEXT PRIMARY KEY,
                user_id TEXT,
                app_id TEXT,
                mode_id TEXT,
                config_json TEXT,
                status TEXT,
                summary_json TEXT,
                started_at TEXT,
                finished_at TEXT
            )
            """
        )
        c.execute(
            """
            CREATE TABLE IF NOT EXISTS session_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id TEXT,
                event_type TEXT,
                payload_json TEXT,
                t_ms INTEGER,
                created_at TEXT
            )
            """
        )
        c.execute("CREATE INDEX IF NOT EXISTS idx_auth_tokens_user_kind ON auth_tokens(user_id, kind)")
        c.execute("CREATE INDEX IF NOT EXISTS idx_auth_tokens_pair ON auth_tokens(pair_id)")
        c.execute("CREATE INDEX IF NOT EXISTS idx_auth_tokens_expires ON auth_tokens(expires_at)")
        c.execute(
            "CREATE INDEX IF NOT EXISTS idx_sessions_user_status_finished "
            "ON sessions(user_id, status, finished_at DESC)"
        )
        c.execute("CREATE INDEX IF NOT EXISTS idx_session_events_session ON session_events(session_id)")

        # Migrate legacy users.api_token to auth_tokens
        c.execute("SELECT id, api_token, created_at FROM users WHERE api_token IS NOT NULL AND api_token != ''")
        legacy_users = c.fetchall()
        for row in legacy_users:
            u_id, old_token, u_created = row[0], row[1], row[2] or utc_now_iso()
            t_hash = hash_token(old_token)
            t_id = str(uuid.uuid4())
            scopes = json.dumps(["bootstrap:read", "sessions:submit", "stats:read"])
            c.execute(
                "INSERT OR IGNORE INTO auth_tokens "
                "(token_hash, id, pair_id, user_id, kind, scopes_json, expires_at, revoked_at, created_at) "
                "VALUES (?, ?, NULL, ?, 'guest', ?, NULL, NULL, ?)",
                (t_hash, t_id, u_id, scopes, u_created),
            )
        c.execute("UPDATE users SET api_token = NULL WHERE api_token IS NOT NULL")

        conn.commit()
    finally:
        conn.close()
