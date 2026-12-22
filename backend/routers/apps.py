"""Apps catalog class-based router."""

from apps_catalog import APPS_BY_ID, APPS_REGISTRY
from core.exceptions import NotFoundError
from routers.base import BaseRouter
from schemas.apps import AppManifestSchema, AppsListResponse


class AppsRouter(BaseRouter):
    prefix = "/apps"
    tags = ["apps"]

    def _register_routes(self) -> None:
        self.router.add_api_route("", self.list_apps, methods=["GET"], response_model=AppsListResponse)
        self.router.add_api_route(
            "/{app_id}/manifest",
            self.get_app_manifest,
            methods=["GET"],
            response_model=AppManifestSchema,
        )

    def list_apps(self) -> AppsListResponse:
        return AppsListResponse(apps=[AppManifestSchema(**item) for item in APPS_REGISTRY])

    def get_app_manifest(self, app_id: str) -> AppManifestSchema:
        app_item = APPS_BY_ID.get(app_id)
        if not app_item:
            raise NotFoundError("App not found")
        return AppManifestSchema(**app_item)
