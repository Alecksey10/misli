"""FastAPI application entrypoint and assembly."""

from contextlib import asynccontextmanager
from pathlib import Path
import sys
from typing import AsyncIterator

BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from fastapi import FastAPI  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402

from core.config import get_settings  # noqa: E402
from core.exceptions import register_exception_handlers  # noqa: E402
from db.migrations import init_db  # noqa: E402
from routers import register_routers  # noqa: E402


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    init_db()
    yield


def create_app() -> FastAPI:
    settings = get_settings()
    application = FastAPI(
        title=settings.app_title,
        version=settings.app_version,
        lifespan=lifespan,
    )
    application.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    register_exception_handlers(application)
    register_routers(application)
    return application


app = create_app()

