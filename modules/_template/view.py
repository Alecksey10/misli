"""Template optional view: renders strictly from the backend's BundleResponse."""

from __future__ import annotations

from typing import Any

from backend.contracts import BundleResponse


class TemplateView:
    """Displays data provided in one pre-fetched BundleResponse."""

    module_id = "_template"

    def render(self, bundle: BundleResponse) -> dict[str, Any]:
        records = bundle.data.get(self.module_id, [])
        return {
            "module_id": self.module_id,
            "count": len(records),
            "items": [
                {"key": r.key, "payload": r.payload, "timestamp": r.timestamp}
                for r in records
            ],
        }
