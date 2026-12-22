"""CI-тесты карты проекта, контрактов и изоляции приложений (только stdlib Python)."""

from __future__ import annotations

import json
import re
import sys
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))

from backend.apps_catalog import APPS_BY_ID, APPS_REGISTRY  # noqa: E402
from backend.contracts import validate_app_manifest, validate_session_submission  # noqa: E402


class TestProjectMap(unittest.TestCase):
    def test_project_map_paths_exist(self) -> None:
        map_path = REPO_ROOT / "PROJECT_MAP.json"
        self.assertTrue(map_path.is_file(), "PROJECT_MAP.json must exist")
        data = json.loads(map_path.read_text(encoding="utf-8"))

        for key, rel_path in data["entry_points"].items():
            full = REPO_ROOT / rel_path
            self.assertTrue(full.exists(), f"entry_points.{key} missing: {rel_path}")

        template_path = REPO_ROOT / data["apps"]["template"]
        self.assertTrue(template_path.is_file(), f"Template missing: {template_path}")

        for app_id, meta in data["apps"]["implemented"].items():
            runner_path = REPO_ROOT / meta["runner"]
            self.assertTrue(runner_path.is_file(), f"Runner missing for {app_id}: {runner_path}")
            self.assertIn(app_id, APPS_BY_ID, f"Implemented app {app_id} not in APPS_REGISTRY")


class TestContractsAndCatalog(unittest.TestCase):
    def test_all_catalog_manifests_valid_and_unique(self) -> None:
        self.assertGreaterEqual(len(APPS_REGISTRY), 1)
        seen_ids = set()
        for manifest in APPS_REGISTRY:
            errors = validate_app_manifest(manifest)
            self.assertEqual(errors, [], f"Invalid manifest {manifest.get('app_id')}: {errors}")
            app_id = manifest["app_id"]
            self.assertNotIn(app_id, seen_ids, f"Duplicate app_id: {app_id}")
            seen_ids.add(app_id)

    def test_manifest_validator_rejects_bad_input(self) -> None:
        errors = validate_app_manifest({"app_id": "Bad_ID", "modes": []})
        self.assertTrue(any("Missing required field" in e for e in errors))
        self.assertTrue(any("kebab-case" in e for e in errors))
        self.assertTrue(any("non-empty list" in e for e in errors))

    def test_submission_validator_valid_and_invalid(self) -> None:
        valid = {
            "app_id": "spatial-kbd-nav",
            "mode_id": "standard",
            "config": {"trial_count": 5},
            "events": [{"event_type": "trial_shown", "t_ms": 0, "payload": {"x": 0.5}}],
            "summary": {"hitRate": 1.0},
            "client_session_id": "abc-123",
        }
        self.assertEqual(validate_session_submission(valid), [])

        invalid = {
            "app_id": "",
            "mode_id": "standard",
            "events": [{"event_type": "bad", "t_ms": "not-a-number", "payload": []}],
            "summary": "bad",
        }
        errors = validate_session_submission(invalid)
        self.assertGreaterEqual(len(errors), 3)


class TestAppIsolationAndMinimalRequests(unittest.TestCase):
    def test_runners_have_no_sibling_imports_or_legacy_chatty_calls(self) -> None:
        apps_dir = REPO_ROOT / "frontend" / "src" / "apps"
        registry_text = (apps_dir / "registry.ts").read_text(encoding="utf-8")

        app_dirs = [p for p in apps_dir.iterdir() if p.is_dir() and (p / "Runner.tsx").is_file()]
        self.assertGreaterEqual(len(app_dirs), 1)

        import_re = re.compile(r"""from\s+['"](\.\./[^'"]+)['"]""")

        for app_dir in app_dirs:
            app_name = app_dir.name
            for ts_file in app_dir.rglob("*.ts*"):
                text = ts_file.read_text(encoding="utf-8")
                # No sibling app imports like '../other-app/...'
                for target in import_re.findall(text):
                    if target.startswith("../contract"):
                        continue
                    self.assertFalse(
                        target.startswith("../") and not target.startswith("../../"),
                        f"{ts_file} must not import sibling app path {target!r}",
                    )
                # No raw /auth/me or per-trial /events:batch inside app runners
                self.assertNotIn(
                    "/auth/me",
                    text,
                    f"{ts_file} must rely on cached auth in ../../api, not /auth/me",
                )
                self.assertNotIn(
                    "events:batch",
                    text,
                    f"{ts_file} must batch events and call submitSession() once",
                )
            if app_name != "_template":
                self.assertIn(
                    f"'{app_name}'",
                    registry_text,
                    f"App {app_name} must be registered in frontend/src/apps/registry.ts",
                )


if __name__ == "__main__":
    unittest.main()
