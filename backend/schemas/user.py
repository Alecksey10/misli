"""User profile and statistics schemas."""

from typing import Any, Dict, List, Optional

from pydantic import BaseModel

from schemas.common import UserPublicSchema


class UserUpdateRequest(BaseModel):
    display_name: Optional[str] = None
    current_password: Optional[str] = None
    new_password: Optional[str] = None
    revoke_other_sessions: bool = False


class UserMeResponse(BaseModel):
    user: UserPublicSchema


class UserSessionItemSchema(BaseModel):
    session_id: str
    app_id: str
    mode_id: str
    config: Dict[str, Any]
    summary: Dict[str, Any]
    started_at: Optional[str] = None
    finished_at: Optional[str] = None


class UserStatsResponse(BaseModel):
    user: UserPublicSchema
    completed_sessions_count: int
    sessions: List[UserSessionItemSchema]
