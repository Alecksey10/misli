"""Router registry for mounting all domain routers on the FastAPI app."""

from fastapi import FastAPI

from contracts import API_PREFIX
from routers.apps import AppsRouter
from routers.auth import AuthRouter
from routers.bootstrap import BootstrapRouter
from routers.sessions import SessionsRouter
from routers.user import UserRouter


def register_routers(app: FastAPI) -> None:
    routers = (
        BootstrapRouter(),
        AuthRouter(),
        UserRouter(),
        AppsRouter(),
        SessionsRouter(),
    )
    for router_obj in routers:
        app.include_router(router_obj.router, prefix=API_PREFIX)
