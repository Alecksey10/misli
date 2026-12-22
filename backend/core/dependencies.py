"""FastAPI dependencies for database connections and token-based authorization."""

import json
import sqlite3
from typing import Any, Callable, Dict, Generator, Optional

from fastapi import Depends, Header

from core.exceptions import ForbiddenError, UnauthorizedError
from core.security import hash_token, is_token_expired
from db.connection import create_connection
from repositories.token_repo import TokenRepository


def get_db() -> Generator[sqlite3.Connection, None, None]:
    conn = create_connection()
    try:
        yield conn
    finally:
        conn.close()


def extract_bearer_token(authorization: Optional[str]) -> Optional[str]:
    if not authorization:
        return None
    parts = authorization.split(" ")
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    return parts[1]


def resolve_auth_optional(
    authorization: Optional[str] = Header(None),
    db: sqlite3.Connection = Depends(get_db),
) -> Optional[Dict[str, Any]]:
    token = extract_bearer_token(authorization)
    if not token:
        return None
    row = TokenRepository(db).get_auth_row_by_hash(hash_token(token))
    if not row:
        return None
    if row["revoked_at"] is not None:
        return None
    if is_token_expired(row["expires_at"]):
        return None
    return row


def require_scope(required_scope: Optional[str] = None) -> Callable[..., Dict[str, Any]]:
    def dependency(
        authorization: Optional[str] = Header(None),
        db: sqlite3.Connection = Depends(get_db),
    ) -> Dict[str, Any]:
        token = extract_bearer_token(authorization)
        if not token:
            raise UnauthorizedError(code="token_invalid", message="Missing Authorization header")

        row = TokenRepository(db).get_auth_row_by_hash(hash_token(token))
        if not row:
            raise UnauthorizedError(code="token_invalid", message="Invalid or revoked token")
        if row["revoked_at"] is not None:
            raise UnauthorizedError(code="token_invalid", message="Token has been revoked")
        if is_token_expired(row["expires_at"]):
            raise UnauthorizedError(
                code="token_expired",
                message="Token expired",
                extra={"kind": row["kind"]},
            )

        scopes = json.loads(row["scopes_json"] or "[]")
        if required_scope and "*" not in scopes and required_scope not in scopes:
            raise ForbiddenError(
                code="insufficient_scope",
                message="Insufficient scope or full token required",
                extra={"required_scope": required_scope, "current_kind": row["kind"]},
            )

        return row

    return dependency


def get_current_user(
    auth_ctx: Dict[str, Any] = Depends(require_scope(None)),
) -> Dict[str, Any]:
    return auth_ctx
