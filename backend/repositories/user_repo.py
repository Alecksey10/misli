"""User persistence repository."""

import sqlite3
from typing import Any, Dict, Optional


class UserRepository:
    def __init__(self, db: sqlite3.Connection) -> None:
        self._db = db

    def get_by_id(self, user_id: str) -> Optional[Dict[str, Any]]:
        cur = self._db.cursor()
        cur.execute("SELECT * FROM users WHERE id = ?", (user_id,))
        row = cur.fetchone()
        return dict(row) if row else None

    def get_by_username(self, username: str, non_guest_only: bool = False) -> Optional[Dict[str, Any]]:
        cur = self._db.cursor()
        if non_guest_only:
            cur.execute("SELECT * FROM users WHERE username = ? AND is_guest = 0", (username,))
        else:
            cur.execute("SELECT * FROM users WHERE username = ?", (username,))
        row = cur.fetchone()
        return dict(row) if row else None

    def create_guest(self, user_id: str, username: str, display_name: str, created_at: str) -> None:
        cur = self._db.cursor()
        cur.execute(
            "INSERT INTO users (id, username, display_name, is_guest, created_at) "
            "VALUES (?, ?, ?, 1, ?)",
            (user_id, username, display_name, created_at),
        )

    def create_registered(
        self,
        user_id: str,
        username: str,
        display_name: str,
        password_hash: str,
        created_at: str,
    ) -> None:
        cur = self._db.cursor()
        cur.execute(
            "INSERT INTO users (id, username, display_name, password_hash, is_guest, created_at) "
            "VALUES (?, ?, ?, ?, 0, ?)",
            (user_id, username, display_name, password_hash, created_at),
        )

    def upgrade_guest(
        self,
        user_id: str,
        username: str,
        display_name: str,
        password_hash: str,
        updated_at: str,
    ) -> None:
        cur = self._db.cursor()
        cur.execute(
            "UPDATE users SET username = ?, display_name = ?, password_hash = ?, is_guest = 0, updated_at = ? "
            "WHERE id = ?",
            (username, display_name, password_hash, updated_at, user_id),
        )

    def update_profile(
        self,
        user_id: str,
        display_name: str,
        updated_at: str,
        password_hash: Optional[str] = None,
    ) -> None:
        cur = self._db.cursor()
        if password_hash is not None:
            cur.execute(
                "UPDATE users SET display_name = ?, password_hash = ?, updated_at = ? WHERE id = ?",
                (display_name, password_hash, updated_at, user_id),
            )
        else:
            cur.execute(
                "UPDATE users SET display_name = ?, updated_at = ? WHERE id = ?",
                (display_name, updated_at, user_id),
            )
