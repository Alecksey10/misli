"""User profile and statistics service."""

import json
import sqlite3
from typing import Any, Dict

from core.exceptions import ForbiddenError, UnauthorizedError
from core.security import hash_password, utc_now_iso, validate_password, verify_password
from repositories.session_repo import SessionRepository
from repositories.token_repo import TokenRepository
from repositories.user_repo import UserRepository
from schemas.user import UserMeResponse, UserSessionItemSchema, UserStatsResponse, UserUpdateRequest
from services.mappers import to_public_user


class UserService:
    def __init__(self, db: sqlite3.Connection) -> None:
        self._db = db
        self._users = UserRepository(db)
        self._tokens = TokenRepository(db)
        self._sessions = SessionRepository(db)

    def update_me(self, req: UserUpdateRequest, auth_ctx: Dict[str, Any]) -> UserMeResponse:
        if auth_ctx["is_guest"] == 1:
            raise ForbiddenError(code="guest_account", message="Register an account to update profile")

        user_id = auth_ctx["id"]
        now = utc_now_iso()
        new_pwd_hash = None

        if req.new_password:
            if not req.current_password or not verify_password(req.current_password, auth_ctx["password_hash"]):
                raise UnauthorizedError(code="invalid_credentials", message="Current password is incorrect")
            new_pwd_hash = hash_password(validate_password(req.new_password))

        new_display = req.display_name.strip() if req.display_name is not None else auth_ctx["display_name"]
        self._users.update_profile(user_id, new_display, now, password_hash=new_pwd_hash)

        if new_pwd_hash:
            self._tokens.revoke_other_full_tokens(user_id, auth_ctx["token_hash"], now)
            if req.revoke_other_sessions:
                self._tokens.revoke_other_pairs(user_id, auth_ctx["pair_id"], now)

        self._db.commit()
        updated_user = self._users.get_by_id(user_id)
        assert updated_user is not None
        return UserMeResponse(user=to_public_user(updated_user))

    def get_stats(self, auth_ctx: Dict[str, Any]) -> UserStatsResponse:
        rows = self._sessions.list_completed_for_user(auth_ctx["id"])
        sessions = [
            UserSessionItemSchema(
                session_id=r["id"],
                app_id=r["app_id"],
                mode_id=r["mode_id"],
                config=json.loads(r["config_json"] or "{}"),
                summary=json.loads(r["summary_json"] or "{}"),
                started_at=r["started_at"],
                finished_at=r["finished_at"],
            )
            for r in rows
        ]
        return UserStatsResponse(
            user=to_public_user(auth_ctx),
            completed_sessions_count=len(sessions),
            sessions=sessions,
        )
