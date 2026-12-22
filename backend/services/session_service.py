"""Session lifecycle and telemetry ingestion service."""

import sqlite3
from typing import Any, Dict
import uuid

from apps_catalog import APPS_BY_ID
from contracts import validate_session_submission
from core.exceptions import BadRequestError, ConflictError, NotFoundError
from core.security import utc_now_iso
from repositories.session_repo import SessionRepository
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


class SessionService:
    def __init__(self, db: sqlite3.Connection) -> None:
        self._db = db
        self._sessions = SessionRepository(db)

    def submit(self, req: SessionSubmitRequest, auth_ctx: Dict[str, Any]) -> SessionSubmitResponse:
        payload = req.model_dump()
        errors = validate_session_submission(payload)
        if errors:
            raise BadRequestError("; ".join(errors))

        if req.app_id not in APPS_BY_ID:
            raise NotFoundError(f"App not found: {req.app_id}")

        session_id = req.client_session_id or str(uuid.uuid4())
        if req.client_session_id:
            existing_owner = self._sessions.get_owner(session_id)
            if existing_owner is not None:
                if existing_owner != auth_ctx["id"]:
                    raise ConflictError("Session ID belongs to another user")
                return SessionSubmitResponse(
                    status="completed",
                    session_id=session_id,
                    ingested_events=0,
                    deduplicated=True,
                )

        now = utc_now_iso()
        started_at = req.started_at or now
        finished_at = req.finished_at or now

        self._sessions.create_completed(
            session_id=session_id,
            user_id=auth_ctx["id"],
            app_id=req.app_id,
            mode_id=req.mode_id,
            config=req.config,
            summary=req.summary,
            started_at=started_at,
            finished_at=finished_at,
        )
        ingested = self._sessions.insert_events(session_id, req.events, now)
        self._db.commit()

        return SessionSubmitResponse(
            status="completed",
            session_id=session_id,
            ingested_events=ingested,
            deduplicated=False,
        )

    def start(self, req: SessionStartRequest, auth_ctx: Dict[str, Any]) -> SessionStartResponse:
        session_id = str(uuid.uuid4())
        now = utc_now_iso()
        self._sessions.create_active(
            session_id=session_id,
            user_id=auth_ctx["id"],
            app_id=req.app_id,
            mode_id=req.mode_id,
            config=req.config,
            started_at=now,
        )
        self._db.commit()
        return SessionStartResponse(session_id=session_id, seed="seed_12345")

    def append_events(
        self, session_id: str, req: EventBatchRequest, auth_ctx: Dict[str, Any]
    ) -> EventBatchResponse:
        if not self._sessions.exists_for_user(session_id, auth_ctx["id"]):
            raise NotFoundError("Session not found")

        ingested = self._sessions.insert_events(session_id, req.events, utc_now_iso())
        self._db.commit()
        return EventBatchResponse(status="ok", ingested=ingested)

    def complete(
        self, session_id: str, req: SessionCompleteRequest, auth_ctx: Dict[str, Any]
    ) -> SessionCompleteResponse:
        if not self._sessions.exists_for_user(session_id, auth_ctx["id"]):
            raise NotFoundError("Session not found")

        self._sessions.complete_session(session_id, req.summary, utc_now_iso())
        self._db.commit()
        return SessionCompleteResponse(status="completed", session_id=session_id)
