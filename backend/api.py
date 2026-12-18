"""Backend API facade: minimal-request ingestion and user-bound bundle delivery."""

from __future__ import annotations

from typing import Any

from backend.contracts import (
    AppMeta,
    BatchPayload,
    BundleRequest,
    BundleResponse,
    StorageProtocol,
    UserInfo,
)
from backend.registry import ModuleRegistry


class BackendAPI:
    """Mediates between isolated modules and hybrid storage with minimal requests."""

    def __init__(self, storage: StorageProtocol, registry: ModuleRegistry | None = None) -> None:
        self._storage = storage
        self._registry = registry or ModuleRegistry()

    @property
    def registry(self) -> ModuleRegistry:
        return self._registry

    def register_user(self, user: UserInfo) -> None:
        """Store or update organizational user metadata."""
        self._storage.upsert_user(user)

    def register_app_metadata(self, meta: AppMeta) -> None:
        """Store or update organizational module metadata."""
        self._storage.upsert_app_metadata(meta)

    def push(self, batch: BatchPayload) -> int:
        """Accept a user-bound batch from one isolated module and store it in 1 transaction."""
        return self._storage.ingest_batch(batch)

    def pull_bundle(self, request: BundleRequest) -> BundleResponse:
        """Serve data (and optional metadata) for multiple modules in 1 request."""
        return self._storage.fetch_bundle(request)

    def collect_all(self) -> dict[str, int]:
        """Run all registered collectors and store each module's batch once."""
        counts: dict[str, int] = {}
        for module_id in self._registry.collector_ids():
            collector = self._registry.get_collector(module_id)
            if collector is not None:
                batch = collector.collect_batch()
                counts[module_id] = self.push(batch)
        return counts

    def render_bundle(self, request: BundleRequest) -> dict[str, Any]:
        """Fetch user-bound data once, then render each view with its isolated slice."""
        bundle = self.pull_bundle(request)
        rendered: dict[str, Any] = {}
        for module_id in request.module_ids:
            view = self._registry.get_view(module_id)
            if view is not None:
                isolated_meta = (
                    {module_id: bundle.app_metadata[module_id]}
                    if module_id in bundle.app_metadata
                    else {}
                )
                isolated_slice = BundleResponse(
                    data={module_id: bundle.data.get(module_id, [])},
                    user=bundle.user,
                    app_metadata=isolated_meta,
                )
                rendered[module_id] = view.render(isolated_slice)
        return rendered
