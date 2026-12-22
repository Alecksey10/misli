"""Auth and token management class-based router."""

import sqlite3
from typing import Any, Dict, Optional

from fastapi import Body, Depends

from core.dependencies import get_db, require_scope, resolve_auth_optional
from routers.base import BaseRouter
from schemas.auth import (
    AuthMeResponse,
    AuthTokensListResponse,
    ElevateRequest,
    ElevateResponse,
    GuestAuthResponse,
    LoginRequest,
    LoginResponse,
    LogoutRequest,
    LogoutResponse,
    RegisterRequest,
    RegisterResponse,
    RevokeTokenResponse,
)
from services.auth_service import AuthService


class AuthRouter(BaseRouter):
    prefix = "/auth"
    tags = ["auth"]

    def _register_routes(self) -> None:
        self.router.add_api_route("/register", self.register_account, methods=["POST"], response_model=RegisterResponse)
        self.router.add_api_route("/login", self.login_account, methods=["POST"], response_model=LoginResponse)
        self.router.add_api_route(
            "/elevate",
            self.elevate_session,
            methods=["POST"],
            response_model=ElevateResponse,
            response_model_exclude_none=True,
        )
        self.router.add_api_route("/logout", self.logout_account, methods=["POST"], response_model=LogoutResponse)
        self.router.add_api_route("/tokens", self.list_tokens, methods=["GET"], response_model=AuthTokensListResponse)
        self.router.add_api_route(
            "/tokens/{token_id}", self.revoke_token, methods=["DELETE"], response_model=RevokeTokenResponse
        )
        self.router.add_api_route("/guest", self.auth_guest, methods=["POST"], response_model=GuestAuthResponse)
        self.router.add_api_route("/me", self.auth_me, methods=["GET"], response_model=AuthMeResponse)

    def register_account(
        self,
        req: RegisterRequest,
        auth_ctx: Optional[Dict[str, Any]] = Depends(resolve_auth_optional),
        db: sqlite3.Connection = Depends(get_db),
    ) -> RegisterResponse:
        return AuthService(db).register(req, auth_ctx)

    def login_account(
        self,
        req: LoginRequest,
        db: sqlite3.Connection = Depends(get_db),
    ) -> LoginResponse:
        return AuthService(db).login(req)

    def elevate_session(
        self,
        req: ElevateRequest,
        auth_ctx: Dict[str, Any] = Depends(require_scope(None)),
        db: sqlite3.Connection = Depends(get_db),
    ) -> ElevateResponse:
        return AuthService(db).elevate(req, auth_ctx)

    def logout_account(
        self,
        req: LogoutRequest = Body(default_factory=LogoutRequest),
        auth_ctx: Dict[str, Any] = Depends(require_scope(None)),
        db: sqlite3.Connection = Depends(get_db),
    ) -> LogoutResponse:
        return AuthService(db).logout(req, auth_ctx)

    def list_tokens(
        self,
        auth_ctx: Dict[str, Any] = Depends(require_scope("*")),
        db: sqlite3.Connection = Depends(get_db),
    ) -> AuthTokensListResponse:
        return AuthService(db).list_tokens(auth_ctx)

    def revoke_token(
        self,
        token_id: str,
        auth_ctx: Dict[str, Any] = Depends(require_scope("*")),
        db: sqlite3.Connection = Depends(get_db),
    ) -> RevokeTokenResponse:
        return AuthService(db).revoke_token(token_id, auth_ctx)

    def auth_guest(
        self,
        db: sqlite3.Connection = Depends(get_db),
    ) -> GuestAuthResponse:
        return AuthService(db).create_guest()

    def auth_me(
        self,
        auth_ctx: Dict[str, Any] = Depends(require_scope(None)),
    ) -> AuthMeResponse:
        return AuthService(db=None).me(auth_ctx)  # type: ignore[arg-type]
