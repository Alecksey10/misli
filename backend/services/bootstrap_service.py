"""Bootstrap service: resolves/creates user and returns app catalog."""

import sqlite3
from typing import Any, Dict, Optional

from apps_catalog import APPS_REGISTRY
from repositories.session_repo import SessionRepository
from schemas.apps import AppManifestSchema
from schemas.bootstrap import BootstrapCreatedResponse, BootstrapExistingResponse, BootstrapResponse
from services.auth_service import AuthService
from services.mappers import to_auth_meta, to_public_user


class BootstrapService:
    def __init__(self, db: sqlite3.Connection) -> None:
        self._db = db
        self._auth = AuthService(db)
        self._sessions = SessionRepository(db)

    def bootstrap(self, auth_ctx: Optional[Dict[str, Any]]) -> BootstrapResponse:
        apps = [AppManifestSchema(**item) for item in APPS_REGISTRY]

        if auth_ctx is None:
            user_row, raw_token, auth_row = self._auth.create_guest_user_with_token()
            return BootstrapCreatedResponse(
                user=to_public_user(user_row),
                apps=apps,
                completed_sessions_count=0,
                auth=to_auth_meta(auth_row),
                token_created=True,
                token=raw_token,
            )

        completed_count = self._sessions.count_completed_for_user(auth_ctx["id"])
        return BootstrapExistingResponse(
            user=to_public_user(auth_ctx),
            apps=apps,
            completed_sessions_count=completed_count,
            auth=to_auth_meta(auth_ctx),
            token_created=False,
        )
