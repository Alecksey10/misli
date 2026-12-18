"""Backend API facade: minimal-request ingestion and bundle delivery."""

from __future__ import annotations

from typing import Any

from backend.contracts import BatchPayload, BundleRequest, BundleResponse
from backend.registry import ModuleRegistry
from backend.storage import Storage


class BackendAPI:
    """Mediates between isolated modules and storage with minimal requests."""

    def __init__(self, storage: Storage, registry: ModuleRegistry | None = None) -> None:
        self._storage = storage
        self._registry = registry or ModuleRegistry()

    @property
    def registry(self) -> ModuleRegistry:
        return self._registry

    def push(self, batch: BatchPayload) -> int:
        """Accept a batch from a single isolated module and store it in 1 transaction."""
        return self._storage.ingest_batch(batch)

    def pull_bundle(self, request: BundleRequest) -> BundleResponse:
        """Serve data for multiple modules in 1 request."""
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
        """Fetch data once in a single query, then render all requested views."""
        bundle = self.pull_bundle(request)
        rendered: dict[str, Any] = {}
        for module_id in request.module_ids:
            view = self._registry.get_view(module_id)
            if view is not None:
                isolated_slice = BundleResponse(
                    data={module_id: bundle.data.get(module_id, [])}
                )
                rendered[module_id] = view.render(isolated_slice)
        return rendered
