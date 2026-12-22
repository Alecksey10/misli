"""Domain exceptions and FastAPI exception handler registration."""

from typing import Any, Dict, Optional

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse


class AppError(Exception):
    status_code: int = 400
    detail: Any = "Application error"

    def __init__(self, detail: Any = None, status_code: Optional[int] = None) -> None:
        if status_code is not None:
            self.status_code = status_code
        if detail is not None:
            self.detail = detail
        super().__init__(str(self.detail))


class ValidationError(AppError):
    status_code = 400

    def __init__(self, message: str, code: str = "validation_error") -> None:
        super().__init__(detail={"code": code, "message": message})


class BadRequestError(AppError):
    status_code = 400

    def __init__(self, message: str) -> None:
        super().__init__(detail=message)


class UnauthorizedError(AppError):
    status_code = 401

    def __init__(self, code: str, message: str, extra: Optional[Dict[str, Any]] = None) -> None:
        payload: Dict[str, Any] = {"code": code, "message": message}
        if extra:
            payload.update(extra)
        super().__init__(detail=payload)


class ForbiddenError(AppError):
    status_code = 403

    def __init__(self, code: str, message: str, extra: Optional[Dict[str, Any]] = None) -> None:
        payload: Dict[str, Any] = {"code": code, "message": message}
        if extra:
            payload.update(extra)
        super().__init__(detail=payload)


class NotFoundError(AppError):
    status_code = 404

    def __init__(self, message: str) -> None:
        super().__init__(detail=message)


class ConflictError(AppError):
    status_code = 409

    def __init__(self, detail: Any) -> None:
        super().__init__(detail=detail)


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def handle_app_error(_request: Request, exc: AppError) -> JSONResponse:
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})
