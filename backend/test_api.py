"""End-to-end ASGI smoke-тесты FastAPI-эндпоинтов Misli (работает без httpx).

Запуск:
  backend/.venv/bin/python backend/test_api.py
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
from typing import Any, Dict, Optional, Tuple

BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


async def _asgi_request(
    app: Any,
    method: str,
    path: str,
    *,
    token: Optional[str] = None,
    json_body: Optional[Dict[str, Any]] = None,
) -> Tuple[int, Any]:
    raw_headers = []
    if token is not None:
        raw_headers.append((b"authorization", f"Bearer {token}".encode("latin-1")))

    body = b""
    if json_body is not None:
        body = json.dumps(json_body).encode("utf-8")
        raw_headers.append((b"content-type", b"application/json"))
        raw_headers.append((b"content-length", str(len(body)).encode("latin-1")))

    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": method.upper(),
        "scheme": "http",
        "path": path,
        "raw_path": path.encode("ascii"),
        "query_string": b"",
        "headers": raw_headers,
        "client": ("127.0.0.1", 12345),
        "server": ("testserver", 80),
    }

    sent_body = False

    async def receive() -> Dict[str, Any]:
        nonlocal sent_body
        if not sent_body:
            sent_body = True
            return {"type": "http.request", "body": body, "more_body": False}
        return {"type": "http.disconnect"}

    status_code = 500
    chunks = []

    async def send(message: Dict[str, Any]) -> None:
        nonlocal status_code
        if message["type"] == "http.response.start":
            status_code = message["status"]
        elif message["type"] == "http.response.body":
            chunks.append(message.get("body", b""))

    await app(scope, receive, send)
    raw = b"".join(chunks).decode("utf-8")
    return status_code, json.loads(raw) if raw else None


async def _run_async_suite(db_path: str) -> None:
    import main  # noqa: E402

    app = main.create_app()

    async with app.router.lifespan_context(app):
        # 1. Bootstrap without token creates guest + returns apps catalog in 1 call
        st, boot1 = await _asgi_request(app, "GET", "/api/v1/bootstrap")
        assert st == 200, boot1
        assert boot1["token_created"] is True
        assert "token" in boot1
        assert "api_token" not in boot1["user"]
        assert len(boot1["apps"]) >= 7
        assert boot1["completed_sessions_count"] == 0
        token1 = boot1["token"]

        # 2. Bootstrap with valid guest token reuses user without creating a new token
        st, boot2 = await _asgi_request(app, "GET", "/api/v1/bootstrap", token=token1)
        assert st == 200, boot2
        assert boot2["token_created"] is False
        assert "token" not in boot2
        assert boot2["user"]["user_id"] == boot1["user"]["user_id"]

        # 3. Register account (upgrading guest on the spot)
        st, reg_res = await _asgi_request(
            app,
            "POST",
            "/api/v1/auth/register",
            token=token1,
            json_body={"username": "alex", "password": "securepassword", "display_name": "Alex Test"},
        )
        assert st == 200, reg_res
        assert reg_res["upgraded_from_guest"] is True
        assert reg_res["user"]["username"] == "alex"
        assert "full" in reg_res["tokens"]
        assert "test" in reg_res["tokens"]
        full_token = reg_res["tokens"]["full"]["token"]
        test_token = reg_res["tokens"]["test"]["token"]

        # 4. Test token allows bootstrap and session submission (idempotent), forbids stats:read (403)
        st, boot_test = await _asgi_request(app, "GET", "/api/v1/bootstrap", token=test_token)
        assert st == 200, boot_test
        assert boot_test["user"]["username"] == "alex"

        submission_payload = {
            "app_id": "spatial-kbd-nav",
            "mode_id": "standard",
            "config": {"preset_name": "qwas-4", "trial_count": 2},
            "events": [
                {"event_type": "trial_shown", "t_ms": 0, "payload": {"target_x": 0.5, "target_y": 0.5}},
                {"event_type": "key_select_correct", "t_ms": 240, "payload": {"code": "KeyQ", "cell_index": 0}},
            ],
            "summary": {"hitRate": 1.0, "meanTrialTimeMs": 240, "totalErrors": 0},
            "client_session_id": "idem-session-1",
        }
        st, sub1 = await _asgi_request(
            app, "POST", "/api/v1/sessions/submit", token=test_token, json_body=submission_payload
        )
        assert st == 200, sub1
        assert sub1["status"] == "completed"
        assert sub1["deduplicated"] is False
        assert sub1["ingested_events"] == 2

        st, sub_dup = await _asgi_request(
            app, "POST", "/api/v1/sessions/submit", token=test_token, json_body=submission_payload
        )
        assert st == 200, sub_dup
        assert sub_dup["deduplicated"] is True

        # Stats read with test token should return 403 insufficient_scope
        st, err_stats = await _asgi_request(app, "GET", "/api/v1/user/stats", token=test_token)
        assert st == 403, err_stats
        assert err_stats["detail"]["code"] == "insufficient_scope"

        # Stats read with full token should succeed
        st, stats1 = await _asgi_request(app, "GET", "/api/v1/user/stats", token=full_token)
        assert st == 200, stats1
        assert stats1["completed_sessions_count"] == 1

        # 5. Apps catalog & manifest
        st, apps_res = await _asgi_request(app, "GET", "/api/v1/apps")
        assert st == 200, apps_res
        assert len(apps_res["apps"]) >= 7
        st, manifest_res = await _asgi_request(app, "GET", "/api/v1/apps/spatial-kbd-nav/manifest")
        assert st == 200, manifest_res
        assert manifest_res["app_id"] == "spatial-kbd-nav"

        # 6. Login & profile update
        st, login_res = await _asgi_request(
            app,
            "POST",
            "/api/v1/auth/login",
            json_body={"username": "alex", "password": "securepassword"},
        )
        assert st == 200, login_res
        assert login_res["user"]["username"] == "alex"
        assert "full" in login_res["tokens"]

        st, me_upd = await _asgi_request(
            app,
            "PATCH",
            "/api/v1/user/me",
            token=full_token,
            json_body={"display_name": "Alex Updated"},
        )
        assert st == 200, me_upd
        assert me_upd["user"]["display_name"] == "Alex Updated"

        # 7. Token expiration test: set full token expires_at in the past
        conn = sqlite3.connect(db_path)
        try:
            cur = conn.cursor()
            past_time = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
            cur.execute("UPDATE auth_tokens SET expires_at = ? WHERE kind = 'full'", (past_time,))
            conn.commit()
        finally:
            conn.close()

        st, err_exp = await _asgi_request(app, "GET", "/api/v1/auth/tokens", token=full_token)
        assert st == 401, err_exp
        assert err_exp["detail"]["code"] == "token_expired"

        # Test token is still valid -> auth/me
        st, me_res = await _asgi_request(app, "GET", "/api/v1/auth/me", token=test_token)
        assert st == 200, me_res
        assert me_res["user_id"] == reg_res["user"]["user_id"]

        # 8. Elevate session with password using test token
        st, elevate_res = await _asgi_request(
            app,
            "POST",
            "/api/v1/auth/elevate",
            token=test_token,
            json_body={"password": "securepassword", "renew_test": True},
        )
        assert st == 200, elevate_res
        assert "full" in elevate_res["tokens"]
        assert "test" in elevate_res["tokens"]
        new_full_token = elevate_res["tokens"]["full"]["token"]

        # New full token works for tokens list & stats
        st, tok_list = await _asgi_request(app, "GET", "/api/v1/auth/tokens", token=new_full_token)
        assert st == 200, tok_list
        assert len(tok_list["tokens"]) >= 2

        st, stats2 = await _asgi_request(app, "GET", "/api/v1/user/stats", token=new_full_token)
        assert st == 200, stats2
        assert stats2["completed_sessions_count"] == 1

        # 9. Legacy streaming endpoints work cleanly
        st, s_start = await _asgi_request(
            app,
            "POST",
            "/api/v1/sessions",
            token=new_full_token,
            json_body={"app_id": "spatial-kbd-nav", "mode_id": "standard", "config": {}},
        )
        assert st == 200, s_start
        sid = s_start["session_id"]

        st, s_batch = await _asgi_request(
            app,
            "POST",
            f"/api/v1/sessions/{sid}/events:batch",
            token=new_full_token,
            json_body={"events": [{"event_type": "ping", "t_ms": 10, "payload": {}}]},
        )
        assert st == 200 and s_batch["ingested"] == 1, s_batch

        st, s_comp = await _asgi_request(
            app,
            "POST",
            f"/api/v1/sessions/{sid}/complete",
            token=new_full_token,
            json_body={"summary": {"hitRate": 0.5}},
        )
        assert st == 200 and s_comp["status"] == "completed", s_comp

        # 10. Logout pair test
        st, logout_res = await _asgi_request(
            app, "POST", "/api/v1/auth/logout", token=new_full_token, json_body={"scope": "pair"}
        )
        assert st == 200 and logout_res["revoked_count"] >= 1, logout_res

        st, err_after_logout = await _asgi_request(app, "GET", "/api/v1/auth/tokens", token=new_full_token)
        assert st == 401, err_after_logout

        # 11. Verify indexes exist
        conn = sqlite3.connect(db_path)
        try:
            cur = conn.cursor()
            cur.execute("SELECT name FROM sqlite_master WHERE type='index'")
            indexes = {row[0] for row in cur.fetchall()}
            assert "idx_auth_tokens_user_kind" in indexes
            assert "idx_auth_tokens_pair" in indexes
            assert "idx_auth_tokens_expires" in indexes
            assert "idx_sessions_user_status_finished" in indexes
            assert "idx_session_events_session" in indexes
        finally:
            conn.close()


def run_tests() -> None:
    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = str(Path(tmpdir) / "test.db")
        os.environ["MISLI_DB_PATH"] = db_path
        asyncio.run(_run_async_suite(db_path))

    print("All backend API tests passed successfully!")


if __name__ == "__main__":
    run_tests()
