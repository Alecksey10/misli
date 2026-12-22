"""Session submission and legacy lifecycle class-based router."""

import sqlite3
from typing import Any, Dict

from fastapi import Depends

from core.dependencies import get_db, require_scope
from routers.base import BaseRouter
from schemas.session import (
    EventBatchRequest,
    EventBatchResponse,
    SessionCompleteRequest,
    SessionCompleteResponse,
    SessionStartRequest,
    SessionStartResponse,
    SessionSubmitRequest,
    SessionSubmitResponse,
)
from services.session_service import SessionService


class SessionsRouter(BaseRouter):
    prefix = "/sessions"
    tags = ["sessions"]

    def _register_routes(self) -> None:
        self.router.add_api_route("/submit", self.submit_session, methods=["POST"], response_model=SessionSubmitResponse)
        self.router.add_api_route("", self.start_session, methods=["POST"], response_model=SessionStartResponse)
        self.router.add_api_route(
            "/{session_id}/events:batch",
            self.post_events,
            methods=["POST"],
            response_model=EventBatchResponse,
        )
        self.router.add_api_route(
            "/{session_id}/complete",
            self.complete_session,
            methods=["POST"],
            response_model=SessionCompleteResponse,
        )

    def submit_session(
        self,
        req: SessionSubmitRequest,
        auth_ctx: Dict[str, Any] = Depends(require_scope("sessions:submit")),
        db: sqlite3.Connection = Depends(get_db),
    ) -> SessionSubmitResponse:
        return SessionService(db).submit(req, auth_ctx)

    def start_session(
        self,
        req: SessionStartRequest,
        auth_ctx: Dict[str, Any] = Depends(require_scope("sessions:submit")),
        db: sqlite3.Connection = Depends(get_db),
    ) -> SessionStartResponse:
        return SessionService(db).start(req, auth_ctx)

    def post_events(
        self,
        session_id: str,
        req: EventBatchRequest,
        auth_ctx: Dict[str, Any] = Depends(require_scope("sessions:submit")),
        db: sqlite3.Connection = Depends(get_db),
    ) -> EventBatchResponse:
        return SessionService(db).append_events(session_id, req, auth_ctx)

    def complete_session(
        self,
        session_id: str,
        req: SessionCompleteRequest,
        auth_ctx: Dict[str, Any] = Depends(require_scope("sessions:submit")),
        db: sqlite3.Connection = Depends(get_db),
    ) -> SessionCompleteResponse:
        return SessionService(db).complete(session_id, req, auth_ctx)
