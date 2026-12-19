"""Smoke-тесты FastAPI-эндпоинтов Misli (работает и без httpx через прямые вызовы).

Запуск:
  backend/.venv/bin/python backend/test_api.py
"""

from __future__ import annotations

import os
import sqlite3
import sys
import tempfile
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(BACKEND_DIR))


def run_tests() -> None:
    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = str(Path(tmpdir) / "test.db")
        os.environ["MISLI_DB_PATH"] = db_path

        import main  # noqa: E402

        def open_db() -> sqlite3.Connection:
            conn = sqlite3.connect(db_path)
            conn.row_factory = sqlite3.Row
            return conn

        # 1. Bootstrap without token creates guest + returns apps catalog in 1 call
        db = open_db()
        try:
            boot1 = main.bootstrap(authorization=None, db=db)
            assert boot1["token_created"] is True
            assert "token" in boot1
            assert "api_token" not in boot1["user"]
            assert len(boot1["apps"]) >= 7
            assert boot1["completed_sessions_count"] == 0
            token1 = boot1["token"]
            auth_header1 = f"Bearer {token1}"

            # 2. Bootstrap with valid token reuses user without creating a new token
            boot2 = main.bootstrap(authorization=auth_header1, db=db)
            assert boot2["token_created"] is False
            assert "token" not in boot2
            assert boot2["user"]["user_id"] == boot1["user"]["user_id"]

            # 3. Single-request session submission + idempotency check
            user1 = main.get_current_user(authorization=auth_header1, db=db)
            req = main.SessionSubmitRequest(
                app_id="spatial-kbd-nav",
                mode_id="standard",
                config={"preset_name": "qwas-4", "trial_count": 2},
                events=[
                    {"event_type": "trial_shown", "t_ms": 0, "payload": {"target_x": 0.5, "target_y": 0.5}},
                    {"event_type": "key_select_correct", "t_ms": 240, "payload": {"code": "KeyQ", "cell_index": 0}},
                ],
                summary={"hitRate": 1.0, "meanTrialTimeMs": 240, "totalErrors": 0, "throughputBps": 4.17},
                client_session_id="idem-session-1",
            )
            sub1 = main.submit_session(req, current_user=user1, db=db)
            assert sub1["status"] == "completed"
            assert sub1["ingested_events"] == 2
            assert sub1["deduplicated"] is False

            # Repeat with same client_session_id -> deduplicated, no duplicate rows
            sub2 = main.submit_session(req, current_user=user1, db=db)
            assert sub2["deduplicated"] is True
            assert sub2["session_id"] == "idem-session-1"

            # 4. User isolation: another user cannot overwrite idem-session-1
            guest2 = main.auth_guest(db=db)
            user2 = main.get_current_user(authorization=f"Bearer {guest2['token']}", db=db)
            try:
                main.submit_session(req, current_user=user2, db=db)
                raise AssertionError("Expected 409 Conflict for cross-user session_id")
            except main.HTTPException as exc:
                assert exc.status_code == 409

            # 5. Legacy 3-step workflow still works
            started = main.start_session(
                main.SessionStartRequest(app_id="spatial-kbd-nav", mode_id="standard", config={"trial_count": 1}),
                current_user=user1,
                db=db,
            )
            sid = started["session_id"]
            ev_res = main.post_events(
                sid,
                main.EventBatchRequest(events=[{"event_type": "trial_shown", "t_ms": 10, "payload": {}}]),
                current_user=user1,
                db=db,
            )
            assert ev_res["ingested"] == 1
            comp = main.complete_session(sid, main.SessionCompleteRequest(summary={"hitRate": 0.5}), current_user=user1, db=db)
            assert comp["status"] == "completed"

            # 6. Stats return only user's own sessions and never leak api_token
            stats1 = main.user_stats(current_user=user1, db=db)
            assert stats1["completed_sessions_count"] == 2
            assert "api_token" not in stats1["user"]
            stats2 = main.user_stats(current_user=user2, db=db)
            assert stats2["completed_sessions_count"] == 0

            # 7. Unknown app_id returns 404
            bad_req = main.SessionSubmitRequest(app_id="nonexistent-app", mode_id="standard")
            try:
                main.submit_session(bad_req, current_user=user1, db=db)
                raise AssertionError("Expected 404 for unknown app_id")
            except main.HTTPException as exc:
                assert exc.status_code == 404

            # 8. Verify indexes exist
            cur = db.cursor()
            cur.execute("SELECT name FROM sqlite_master WHERE type='index'")
            indexes = {row[0] for row in cur.fetchall()}
            assert "idx_users_api_token" in indexes
            assert "idx_sessions_user_status_finished" in indexes
            assert "idx_session_events_session" in indexes
        finally:
            db.close()

    print("All backend API tests passed successfully!")


if __name__ == "__main__":
    run_tests()
