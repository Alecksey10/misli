"""Shared Pydantic schemas used across multiple domains."""

from typing import List, Optional

from pydantic import BaseModel


class UserPublicSchema(BaseModel):
    user_id: str
    username: str
    display_name: str
    is_guest: bool
    created_at: Optional[str] = None


class AuthMetaSchema(BaseModel):
    token_id: str
    kind: str
    scopes: List[str]
    expires_at: Optional[str] = None


class StatusResponse(BaseModel):
    status: str = "ok"
