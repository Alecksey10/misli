"""Bootstrap class-based router."""

import sqlite3
from typing import Any, Dict, Optional

from fastapi import Depends

from core.dependencies import get_db, resolve_auth_optional
from routers.base import BaseRouter
from schemas.bootstrap import BootstrapResponse
from services.bootstrap_service import BootstrapService


class BootstrapRouter(BaseRouter):
    prefix = ""
    tags = ["bootstrap"]

    def _register_routes(self) -> None:
        self.router.add_api_route(
            "/bootstrap",
            self.bootstrap,
            methods=["GET"],
            response_model=BootstrapResponse,
        )

    def bootstrap(
        self,
        auth_ctx: Optional[Dict[str, Any]] = Depends(resolve_auth_optional),
        db: sqlite3.Connection = Depends(get_db),
    ) -> BootstrapResponse:
        return BootstrapService(db).bootstrap(auth_ctx)
