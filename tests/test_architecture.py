"""Architecture, isolation, hybrid storage, and light_sensitivity tests."""

from __future__ import annotations

import ast
import json
import unittest
from pathlib import Path

from backend.api import BackendAPI
from backend.contracts import AppMeta, BatchPayload, BundleRequest, DataRecord, UserInfo
from backend.registry import ModuleRegistry
from backend.storage import POSTGRES_SCHEMA_DDL, SQLiteHybridStorage
from modules._template.collector import TemplateCollector
from modules._template.view import TemplateView
from modules.light_sensitivity.collector import LightSensitivityCollector
from modules.light_sensitivity.engine import (
    LightSensitivityEngine,
    RGBColor,
    TrialConfig,
)
from modules.light_sensitivity.view import LightSensitivityView

REPO_ROOT = Path(__file__).resolve().parent.parent
MODULES_DIR = REPO_ROOT / "modules"


class ArchitectureTests(unittest.TestCase):
    def test_project_map_and_postgres_ddl(self) -> None:
        project_map = json.loads((REPO_ROOT / "PROJECT_MAP.json").read_text(encoding="utf-8"))
        self.assertEqual(project_map["project"], "misli")
        self.assertIn("light_sensitivity", project_map["layers"]["modules"]["registered"])
        self.assertIn("CREATE TABLE IF NOT EXISTS users", POSTGRES_SCHEMA_DDL)
        self.assertIn("JSONB", POSTGRES_SCHEMA_DDL)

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

    def test_user_bound_hybrid_storage_and_isolation(self) -> None:
        """Backend separates relational meta + JSON app records bound to user_id."""
        storage = SQLiteHybridStorage(":memory:")
        registry = ModuleRegistry()
        collector_u1 = TemplateCollector(default_user_id="user_1")
        view = TemplateView()
        registry.register_collector(collector_u1)
        registry.register_view(view)
        api = BackendAPI(storage=storage, registry=registry)

        api.register_user(UserInfo(user_id="user_1", display_name="Alice", created_at=10.0))
        api.register_user(UserInfo(user_id="user_2", display_name="Bob", created_at=11.0))
        api.register_app_metadata(
            AppMeta(module_id="_template", version="1.0.0", config={"max_items": 50}, updated_at=12.0)
        )

        collector_u1.record("cpu", {"value": 42}, user_id="user_1", timestamp=100.0)
        collector_u1.record("mem", {"value": 70}, user_id="user_1", timestamp=101.0)
        self.assertEqual(api.collect_all(), {"_template": 2})

        api.push(
            BatchPayload(
                module_id="_template",
                user_id="user_2",
                records=[
                    DataRecord(
                        module_id="_template",
                        user_id="user_2",
                        key="cpu",
                        payload={"value": 99},
                        timestamp=105.0,
                    )
                ],
            )
        )

        bundle_u1 = api.pull_bundle(
            BundleRequest(module_ids=["_template"], user_id="user_1", include_metadata=True)
        )
        self.assertIsNotNone(bundle_u1.user)
        assert bundle_u1.user is not None
        self.assertEqual(bundle_u1.user.display_name, "Alice")
        self.assertEqual(bundle_u1.app_metadata["_template"].version, "1.0.0")
        self.assertEqual(len(bundle_u1.data["_template"]), 2)
        self.assertTrue(all(r.user_id == "user_1" for r in bundle_u1.data["_template"]))

        rendered = api.render_bundle(
            BundleRequest(module_ids=["_template"], user_id="user_2", include_metadata=True)
        )
        self.assertEqual(rendered["_template"]["count"], 1)
        self.assertEqual(rendered["_template"]["items"][0]["payload"]["value"], 99)
        storage.close()

    def test_storage_rejects_cross_module_and_cross_user_violations(self) -> None:
        storage = SQLiteHybridStorage(":memory:")
        with self.assertRaises(ValueError):
            storage.ingest_batch(
                BatchPayload(
                    module_id="mod_a",
                    records=[DataRecord(module_id="mod_b", user_id="u1", key="k", payload={}, timestamp=1.0)],
                )
            )
        with self.assertRaises(ValueError):
            storage.ingest_batch(
                BatchPayload(
                    module_id="mod_a",
                    user_id="u1",
                    records=[DataRecord(module_id="mod_a", user_id="u2", key="k", payload={}, timestamp=1.0)],
                )
            )
        storage.close()


class LightSensitivityModuleTests(unittest.TestCase):
    def test_false_start_and_reaction_and_threshold_modes(self) -> None:
        engine = LightSensitivityEngine()
        start_rgb = RGBColor(100, 120, 140)
        target_rgb = RGBColor(160, 120, 140)

        # 1. Premature keypress -> false start (fail_round policy)
        engine.start_trial(
            TrialConfig(
                mode="reaction",
                start_color=start_rgb,
                target_color=target_rgb,
                wait_ms=3000.0,
                shift_duration_ms=1500.0,
                false_start_policy="fail_round",
            ),
            now_ms=0.0,
        )
        self.assertEqual(engine.sample_color(1500.0), start_rgb)
        outcome_fs = engine.handle_keypress(2200.0)
        self.assertEqual(outcome_fs.kind, "false_start")
        self.assertTrue(outcome_fs.trial_completed)
        self.assertAlmostEqual(outcome_fs.false_start_offset_ms or 0.0, -800.0)

        # 2. Premature keypress with reset_wait policy extends wait, then user hits validly
        engine.start_trial(
            TrialConfig(
                mode="reaction",
                start_color=start_rgb,
                target_color=target_rgb,
                wait_ms=2000.0,
                shift_duration_ms=1000.0,
                false_start_policy="reset_wait",
                wait_penalty_ms=1000.0,
            ),
            now_ms=10000.0,
        )
        outcome_reset = engine.handle_keypress(11000.0)
        self.assertEqual(outcome_reset.kind, "false_start")
        self.assertFalse(outcome_reset.trial_completed)
        outcome_hit = engine.handle_keypress(14250.0)
        self.assertEqual(outcome_hit.kind, "hit")
        self.assertAlmostEqual(outcome_hit.reaction_time_ms or 0.0, 250.0)
        self.assertGreater(outcome_hit.detected_delta_e or 0.0, 0.0)

        # 3. Slow-drift threshold mode (focuses on color sensitivity Delta E)
        engine.start_trial(
            TrialConfig(
                mode="threshold",
                start_color=start_rgb,
                target_color=target_rgb,
                wait_ms=2500.0,
                shift_duration_ms=20000.0,
            ),
            now_ms=20000.0,
        )
        outcome_thresh = engine.handle_keypress(26500.0)
        self.assertEqual(outcome_thresh.kind, "hit")
        self.assertGreater(outcome_thresh.detected_delta_e or 0.0, 1.0)
        self.assertLess(
            outcome_thresh.detected_delta_e or 999.0,
            start_rgb.delta_e76(target_rgb),
        )

        summary = engine.summarize_session()
        self.assertEqual(summary["total_trials"], 3)
        self.assertEqual(summary["hit_count"], 2)
        self.assertEqual(summary["false_start_rounds"], 1)
        self.assertEqual(summary["false_start_events"], 2)
        self.assertAlmostEqual(summary["avg_reaction_time_ms"], 250.0)
        self.assertIsNotNone(summary["avg_threshold_delta_e"])

    def test_end_to_end_single_batch_and_bundle_render(self) -> None:
        storage = SQLiteHybridStorage(":memory:")
        registry = ModuleRegistry()
        collector = LightSensitivityCollector(user_id="user_42")
        view = LightSensitivityView()
        registry.register_collector(collector)
        registry.register_view(view)
        api = BackendAPI(storage=storage, registry=registry)

        api.register_user(UserInfo(user_id="user_42", display_name="Test Subject", created_at=1.0))
        api.register_app_metadata(
            AppMeta(
                module_id="light_sensitivity",
                version="1.0.0",
                config={"default_rounds": 5},
                updated_at=2.0,
            )
        )

        engine = LightSensitivityEngine()
        engine.start_trial(
            TrialConfig(
                mode="reaction",
                start_color=RGBColor(80, 100, 120),
                target_color=RGBColor(140, 100, 120),
                wait_ms=1000.0,
                shift_duration_ms=1000.0,
            ),
            now_ms=0.0,
        )
        engine.handle_keypress(1300.0)
        engine.start_trial(
            TrialConfig(
                mode="threshold",
                start_color=RGBColor(80, 100, 120),
                target_color=RGBColor(140, 100, 120),
                wait_ms=1000.0,
                shift_duration_ms=20000.0,
            ),
            now_ms=5000.0,
        )
        engine.handle_keypress(9000.0)

        collector.record_session_from_engine(engine, session_id="s1", timestamp=500.0)
        stored = api.collect_all()
        self.assertEqual(stored, {"light_sensitivity": 1})

        bundle_req = BundleRequest(
            module_ids=["light_sensitivity"],
            user_id="user_42",
            include_metadata=True,
        )
        rendered = api.render_bundle(bundle_req)["light_sensitivity"]
        self.assertEqual(rendered["user_id"], "user_42")
        self.assertEqual(rendered["app_version"], "1.0.0")
        self.assertEqual(rendered["sessions_count"], 1)
        self.assertAlmostEqual(rendered["avg_reaction_time_ms"], 300.0)
        self.assertIsNotNone(rendered["avg_threshold_delta_e"])

        bundle = api.pull_bundle(bundle_req)
        html = view.render_interactive_html(bundle)
        self.assertIn("user_42", html)
        self.assertIn("/api/v1/ingest", html)
        storage.close()


if __name__ == "__main__":
    unittest.main()
