"""Shared row-to-schema mappers for services."""

import json
from typing import Any, Dict

from schemas.common import AuthMetaSchema, UserPublicSchema


def to_public_user(user_row: Dict[str, Any]) -> UserPublicSchema:
    return UserPublicSchema(
        user_id=user_row["id"],
        username=user_row["username"],
        display_name=user_row["display_name"],
        is_guest=bool(user_row["is_guest"]),
        created_at=user_row.get("created_at"),
    )


def to_auth_meta(auth_row: Dict[str, Any]) -> AuthMetaSchema:
    return AuthMetaSchema(
        token_id=auth_row.get("token_id") or auth_row.get("token_id_val") or auth_row["id"],
        kind=auth_row["kind"],
        scopes=json.loads(auth_row["scopes_json"] or "[]"),
        expires_at=auth_row.get("expires_at"),
    )
