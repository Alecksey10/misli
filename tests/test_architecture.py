"""Architecture, isolation, and minimal-request verification tests."""

from __future__ import annotations

import ast
import json
import unittest
from pathlib import Path

from backend.api import BackendAPI
from backend.contracts import BatchPayload, BundleRequest, DataRecord
from backend.registry import ModuleRegistry
from backend.storage import Storage
from modules._template.collector import TemplateCollector
from modules._template.view import TemplateView

REPO_ROOT = Path(__file__).resolve().parent.parent
MODULES_DIR = REPO_ROOT / "modules"


class ArchitectureTests(unittest.TestCase):
    def test_project_map_is_valid_json(self) -> None:
        project_map = json.loads((REPO_ROOT / "PROJECT_MAP.json").read_text(encoding="utf-8"))
        self.assertEqual(project_map["project"], "misli")
        self.assertIn("backend", project_map["layers"])
        self.assertIn("modules", project_map["layers"])

    def test_modules_have_strict_isolation_in_ast(self) -> None:
        """No module may import another module or backend internals."""
        forbidden_backend_prefixes = ("backend.storage", "backend.registry", "backend.api")

        for module_dir in MODULES_DIR.iterdir():
            if not module_dir.is_dir() or module_dir.name == "__pycache__":
                continue

            manifest_path = module_dir / "module.json"
            self.assertTrue(
                manifest_path.exists(),
                f"Module '{module_dir.name}' must contain module.json for zero-search AI navigation.",
            )

            for py_file in module_dir.rglob("*.py"):
                tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
                for node in ast.walk(tree):
                    imported_names: list[str] = []
                    if isinstance(node, ast.Import):
                        imported_names.extend(alias.name for alias in node.names)
                    elif isinstance(node, ast.ImportFrom) and node.module:
                        imported_names.append(node.module)

                    for name in imported_names:
                        if name.startswith("modules."):
                            target_module = name.split(".")[1]
                            self.assertEqual(
                                target_module,
                                module_dir.name,
                                f"Cross-module import forbidden in {py_file}: {name}",
                            )
                        for forbidden in forbidden_backend_prefixes:
                            self.assertFalse(
                                name == forbidden or name.startswith(forbidden + "."),
                                f"Direct backend internal import forbidden in {py_file}: {name}",
                            )

    def test_batch_ingest_and_single_bundle_render(self) -> None:
        """Backend ingests batches in 1 transaction and serves multiple modules in 1 bundle."""
        storage = Storage(":memory:")
        registry = ModuleRegistry()
        collector = TemplateCollector()
        view = TemplateView()
        registry.register_collector(collector)
        registry.register_view(view)
        api = BackendAPI(storage=storage, registry=registry)

        collector.record("cpu", {"value": 42}, timestamp=100.0)
        collector.record("mem", {"value": 70}, timestamp=101.0)

        stored_counts = api.collect_all()
        self.assertEqual(stored_counts, {"_template": 2})

        # Second isolated namespace stored in batch to test multi-module single-query fetch
        extra_stored = api.push(
            BatchPayload(
                module_id="other_isolated",
                records=[
                    DataRecord(
                        module_id="other_isolated",
                        key="ping",
                        payload={"ok": True},
                        timestamp=200.0,
                    )
                ],
            )
        )
        self.assertEqual(extra_stored, 1)

        bundle = api.pull_bundle(
            BundleRequest(module_ids=["_template", "other_isolated"], limit_per_module=10)
        )
        self.assertEqual(len(bundle.data["_template"]), 2)
        self.assertEqual(len(bundle.data["other_isolated"]), 1)

        rendered = api.render_bundle(BundleRequest(module_ids=["_template", "other_isolated"]))
        self.assertEqual(rendered["_template"]["count"], 2)
        self.assertEqual(rendered["_template"]["items"][0]["key"], "mem")
        self.assertNotIn("other_isolated", rendered)  # no view registered for other_isolated
        storage.close()

    def test_storage_rejects_cross_module_record_in_batch(self) -> None:
        storage = Storage(":memory:")
        bad_batch = BatchPayload(
            module_id="mod_a",
            records=[
                DataRecord(module_id="mod_b", key="k", payload={}, timestamp=1.0),
            ],
        )
        with self.assertRaises(ValueError):
            storage.ingest_batch(bad_batch)
        storage.close()


if __name__ == "__main__":
    unittest.main()
