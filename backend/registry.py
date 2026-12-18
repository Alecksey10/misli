"""Module registry: keeps modules strictly isolated from each other."""

from __future__ import annotations

from backend.contracts import CollectorProtocol, ViewProtocol


class ModuleRegistry:
    """Stores isolated collectors and optional views keyed by module_id."""

    def __init__(self) -> None:
        self._collectors: dict[str, CollectorProtocol] = {}
        self._views: dict[str, ViewProtocol] = {}

    def register_collector(self, collector: CollectorProtocol) -> None:
        self._collectors[collector.module_id] = collector

    def register_view(self, view: ViewProtocol) -> None:
        self._views[view.module_id] = view

    def collector_ids(self) -> list[str]:
        return list(self._collectors.keys())

    def view_ids(self) -> list[str]:
        return list(self._views.keys())

    def get_collector(self, module_id: str) -> CollectorProtocol | None:
        return self._collectors.get(module_id)

    def get_view(self, module_id: str) -> ViewProtocol | None:
        return self._views.get(module_id)
