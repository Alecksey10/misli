"""User profile and statistics class-based router."""

import sqlite3
from typing import Any, Dict

from fastapi import Depends

from core.dependencies import get_db, require_scope
from routers.base import BaseRouter
from schemas.user import UserMeResponse, UserStatsResponse, UserUpdateRequest
from services.user_service import UserService


class UserRouter(BaseRouter):
    prefix = "/user"
    tags = ["user"]

    def _register_routes(self) -> None:
        self.router.add_api_route("/me", self.update_user_me, methods=["PATCH"], response_model=UserMeResponse)
        self.router.add_api_route("/stats", self.user_stats, methods=["GET"], response_model=UserStatsResponse)

    def update_user_me(
        self,
        req: UserUpdateRequest,
        auth_ctx: Dict[str, Any] = Depends(require_scope("*")),
        db: sqlite3.Connection = Depends(get_db),
    ) -> UserMeResponse:
        return UserService(db).update_me(req, auth_ctx)

    def user_stats(
        self,
        auth_ctx: Dict[str, Any] = Depends(require_scope("stats:read")),
        db: sqlite3.Connection = Depends(get_db),
    ) -> UserStatsResponse:
        return UserService(db).get_stats(auth_ctx)
