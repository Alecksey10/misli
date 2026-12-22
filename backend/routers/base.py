"""Base class for isolated class-based FastAPI routers."""

from typing import List

from fastapi import APIRouter


class BaseRouter:
    prefix: str = ""
    tags: List[str] = []

    def __init__(self) -> None:
        self.router = APIRouter(prefix=self.prefix, tags=list(self.tags))
        self._register_routes()

    def _register_routes(self) -> None:
        raise NotImplementedError
