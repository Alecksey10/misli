"""Auth token persistence repository."""

import json
import sqlite3
from typing import Any, Dict, List, Optional


class TokenRepository:
    def __init__(self, db: sqlite3.Connection) -> None:
        self._db = db

    def get_auth_row_by_hash(self, token_hash: str) -> Optional[Dict[str, Any]]:
        cur = self._db.cursor()
        cur.execute(
            """
            SELECT
                t.id as token_id_val,
                t.pair_id,
                t.user_id,
                t.kind,
                t.scopes_json,
                t.label,
                t.expires_at,
                t.revoked_at,
                t.token_hash,
                u.id as id,
                u.username,
                u.display_name,
                u.password_hash,
                u.is_guest,
                u.created_at
            FROM auth_tokens t
            JOIN users u ON t.user_id = u.id
            WHERE t.token_hash = ?
            """,
            (token_hash,),
        )
        row = cur.fetchone()
        if not row:
            return None
        res = dict(row)
        res["token_id"] = row["token_id_val"]
        return res

    def get_by_hash(self, token_hash: str) -> Optional[Dict[str, Any]]:
        cur = self._db.cursor()
        cur.execute("SELECT * FROM auth_tokens WHERE token_hash = ?", (token_hash,))
        row = cur.fetchone()
        return dict(row) if row else None

    def insert_token(
        self,
        *,
        token_hash: str,
        token_id: str,
        pair_id: Optional[str],
        user_id: str,
        kind: str,
        scopes: List[str],
        label: Optional[str],
        expires_at: Optional[str],
        created_at: str,
    ) -> None:
        cur = self._db.cursor()
        cur.execute(
            "INSERT INTO auth_tokens "
            "(token_hash, id, pair_id, user_id, kind, scopes_json, label, expires_at, revoked_at, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)",
            (token_hash, token_id, pair_id, user_id, kind, json.dumps(scopes), label, expires_at, created_at),
        )

    def revoke_by_hash(self, token_hash: str, revoked_at: str) -> int:
        cur = self._db.cursor()
        cur.execute(
            "UPDATE auth_tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL",
            (revoked_at, token_hash),
        )
        return cur.rowcount

    def revoke_by_pair(self, pair_id: str, revoked_at: str, kind: Optional[str] = None) -> int:
        cur = self._db.cursor()
        if kind:
            cur.execute(
                "UPDATE auth_tokens SET revoked_at = ? WHERE pair_id = ? AND kind = ? AND revoked_at IS NULL",
                (revoked_at, pair_id, kind),
            )
        else:
            cur.execute(
                "UPDATE auth_tokens SET revoked_at = ? WHERE pair_id = ? AND revoked_at IS NULL",
                (revoked_at, pair_id),
            )
        return cur.rowcount

    def revoke_all_for_user(self, user_id: str, revoked_at: str) -> int:
        cur = self._db.cursor()
        cur.execute(
            "UPDATE auth_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
            (revoked_at, user_id),
        )
        return cur.rowcount

    def revoke_other_full_tokens(self, user_id: str, keep_token_hash: str, revoked_at: str) -> int:
        cur = self._db.cursor()
        cur.execute(
            "UPDATE auth_tokens SET revoked_at = ? "
            "WHERE user_id = ? AND token_hash != ? AND kind = 'full' AND revoked_at IS NULL",
            (revoked_at, user_id, keep_token_hash),
        )
        return cur.rowcount

    def revoke_other_pairs(self, user_id: str, keep_pair_id: Optional[str], revoked_at: str) -> int:
        cur = self._db.cursor()
        cur.execute(
            "UPDATE auth_tokens SET revoked_at = ? WHERE user_id = ? AND pair_id != ? AND revoked_at IS NULL",
            (revoked_at, user_id, keep_pair_id),
        )
        return cur.rowcount

    def list_active_for_user(self, user_id: str, now_iso: str) -> List[Dict[str, Any]]:
        cur = self._db.cursor()
        cur.execute(
            "SELECT id, pair_id, kind, scopes_json, label, expires_at, created_at, token_hash "
            "FROM auth_tokens "
            "WHERE user_id = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)",
            (user_id, now_iso),
        )
        return [dict(r) for r in cur.fetchall()]

    def revoke_by_id_for_user(self, token_id: str, user_id: str, revoked_at: str) -> int:
        cur = self._db.cursor()
        cur.execute(
            "UPDATE auth_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL",
            (revoked_at, token_id, user_id),
        )
        return cur.rowcount
