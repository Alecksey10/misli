import json
import os
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

try:
    from .apps_catalog import APPS_BY_ID, APPS_REGISTRY
    from .contracts import validate_session_submission
except ImportError:
    from apps_catalog import APPS_BY_ID, APPS_REGISTRY
    from contracts import validate_session_submission

DEFAULT_DB_PATH = Path(__file__).resolve().parent / "data.db"
DB_PATH = os.environ.get("MISLI_DB_PATH") or str(DEFAULT_DB_PATH)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def init_db(db_path: Optional[str] = None) -> None:
    target = db_path or DB_PATH
    conn = sqlite3.connect(target)
    c = conn.cursor()
    c.execute(
        """
        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            username TEXT UNIQUE,
            display_name TEXT,
            api_token TEXT,
            is_guest INTEGER,
            created_at TEXT
        )
        """
    )
    c.execute(
        """
        CREATE TABLE IF NOT EXISTS sessions (
            id TEXT PRIMARY KEY,
            user_id TEXT,
            app_id TEXT,
            mode_id TEXT,
            config_json TEXT,
            status TEXT,
            summary_json TEXT,
            started_at TEXT,
            finished_at TEXT
        )
        """
    )
    c.execute(
        """
        CREATE TABLE IF NOT EXISTS session_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT,
            event_type TEXT,
            payload_json TEXT,
            t_ms INTEGER,
            created_at TEXT
        )
        """
    )
    # Индексы для быстрых выборок при росте числа пользователей и событий
    c.execute("CREATE INDEX IF NOT EXISTS idx_users_api_token ON users(api_token)")
    c.execute(
        "CREATE INDEX IF NOT EXISTS idx_sessions_user_status_finished "
        "ON sessions(user_id, status, finished_at DESC)"
    )
    c.execute("CREATE INDEX IF NOT EXISTS idx_session_events_session ON session_events(session_id)")
    conn.commit()
    conn.close()


init_db()

app = FastAPI(title="Misli — Cognitive Metrics Platform API", version="1.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
    finally:
        conn.close()


def public_user(user_row: Dict[str, Any]) -> Dict[str, Any]:
    """Публичное представление пользователя без api_token."""
    return {
        "user_id": user_row["id"],
        "username": user_row["username"],
        "display_name": user_row["display_name"],
        "is_guest": bool(user_row["is_guest"]),
        "created_at": user_row["created_at"],
    }


def _extract_bearer_token(authorization: Optional[str]) -> Optional[str]:
    if not authorization:
        return None
    parts = authorization.split(" ")
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    return parts[1]


def _create_guest_user(db: sqlite3.Connection) -> Dict[str, Any]:
    user_id = str(uuid.uuid4())
    token = str(uuid.uuid4())
    username = f"guest_{user_id[:8]}"
    display_name = f"Гость #{user_id[:4]}"
    now = utc_now_iso()

    cur = db.cursor()
    cur.execute(
        "INSERT INTO users (id, username, display_name, api_token, is_guest, created_at) "
        "VALUES (?, ?, ?, ?, 1, ?)",
        (user_id, username, display_name, token, now),
    )
    db.commit()
    return {
        "id": user_id,
        "username": username,
        "display_name": display_name,
        "api_token": token,
        "is_guest": 1,
        "created_at": now,
    }


# Models
class GuestAuthResponse(BaseModel):
    user_id: str
    username: str
    display_name: str
    token: str


class SessionStartRequest(BaseModel):
    app_id: str
    mode_id: str
    config: Dict[str, Any] = Field(default_factory=dict)


class EventBatchRequest(BaseModel):
    events: List[Dict[str, Any]] = Field(default_factory=list)


class SessionCompleteRequest(BaseModel):
    summary: Dict[str, Any] = Field(default_factory=dict)


class SessionSubmitRequest(BaseModel):
    app_id: str
    mode_id: str
    config: Dict[str, Any] = Field(default_factory=dict)
    events: List[Dict[str, Any]] = Field(default_factory=list)
    summary: Dict[str, Any] = Field(default_factory=dict)
    client_session_id: Optional[str] = None
    started_at: Optional[str] = None
    finished_at: Optional[str] = None


# Auth dependency (simple token lookup)
def get_current_user(
    authorization: Optional[str] = Header(None),
    db: sqlite3.Connection = Depends(get_db),
) -> Dict[str, Any]:
    if not authorization:
        raise HTTPException(status_code=401, detail="Missing Authorization header")
    token = _extract_bearer_token(authorization)
    if not token:
        raise HTTPException(status_code=401, detail="Invalid authorization header format")

    cur = db.cursor()
    cur.execute("SELECT * FROM users WHERE api_token = ?", (token,))
    user = cur.fetchone()
    if not user:
        raise HTTPException(status_code=401, detail="Invalid token")
    return dict(user)


# --- Минимальный контракт (2 эндпоинта на весь цикл приложения) ---


@app.get("/api/v1/bootstrap")
def bootstrap(
    authorization: Optional[str] = Header(None),
    db: sqlite3.Connection = Depends(get_db),
):
    """1 запрос при старте клиента: пользователь (+ гостевая регистрация) + каталог приложений + счётчик сессий."""
    token = _extract_bearer_token(authorization)
    user_row: Optional[Dict[str, Any]] = None
    if token:
        cur = db.cursor()
        cur.execute("SELECT * FROM users WHERE api_token = ?", (token,))
        found = cur.fetchone()
        if found:
            user_row = dict(found)

    token_created = False
    new_token: Optional[str] = None
    if user_row is None:
        user_row = _create_guest_user(db)
        token_created = True
        new_token = user_row["api_token"]
        completed_count = 0
    else:
        cur = db.cursor()
        cur.execute(
            "SELECT COUNT(*) FROM sessions WHERE user_id = ? AND status = 'completed'",
            (user_row["id"],),
        )
        completed_count = int(cur.fetchone()[0])

    response: Dict[str, Any] = {
        "user": public_user(user_row),
        "apps": APPS_REGISTRY,
        "completed_sessions_count": completed_count,
        "token_created": token_created,
    }
    if new_token is not None:
        response["token"] = new_token
    return response


@app.post("/api/v1/sessions/submit")
def submit_session(
    req: SessionSubmitRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
    db: sqlite3.Connection = Depends(get_db),
):
    """1 запрос и 1 транзакция на завершённую сессию: метаданные + батч событий + summary.

    Идемпотентен по client_session_id (безопасные ретраи клиента).
    """
    payload = req.model_dump() if hasattr(req, "model_dump") else req.dict()
    errors = validate_session_submission(payload)
    if errors:
        raise HTTPException(status_code=400, detail="; ".join(errors))

    if req.app_id not in APPS_BY_ID:
        raise HTTPException(status_code=404, detail=f"App not found: {req.app_id}")

    session_id = req.client_session_id or str(uuid.uuid4())
    cur = db.cursor()

    if req.client_session_id:
        cur.execute("SELECT user_id FROM sessions WHERE id = ?", (session_id,))
        existing = cur.fetchone()
        if existing:
            if existing["user_id"] != current_user["id"]:
                raise HTTPException(status_code=409, detail="Session ID belongs to another user")
            return {
                "status": "completed",
                "session_id": session_id,
                "ingested_events": 0,
                "deduplicated": True,
            }

    now = utc_now_iso()
    started_at = req.started_at or now
    finished_at = req.finished_at or now

    cur.execute(
        "INSERT INTO sessions (id, user_id, app_id, mode_id, config_json, status, summary_json, started_at, finished_at) "
        "VALUES (?, ?, ?, ?, ?, 'completed', ?, ?, ?)",
        (
            session_id,
            current_user["id"],
            req.app_id,
            req.mode_id,
            json.dumps(req.config, ensure_ascii=False),
            json.dumps(req.summary, ensure_ascii=False),
            started_at,
            finished_at,
        ),
    )

    event_rows = [
        (
            session_id,
            ev.get("event_type", "unknown"),
            json.dumps(ev.get("payload", {}), ensure_ascii=False),
            int(ev.get("t_ms", 0)),
            now,
        )
        for ev in req.events
    ]
    if event_rows:
        cur.executemany(
            "INSERT INTO session_events (session_id, event_type, payload_json, t_ms, created_at) "
            "VALUES (?, ?, ?, ?, ?)",
            event_rows,
        )

    db.commit()
    return {
        "status": "completed",
        "session_id": session_id,
        "ingested_events": len(event_rows),
        "deduplicated": False,
    }


# --- Базовые / совместимые эндпоинты ---


@app.post("/api/v1/auth/guest", response_model=GuestAuthResponse)
def auth_guest(db: sqlite3.Connection = Depends(get_db)):
    user = _create_guest_user(db)
    return {
        "user_id": user["id"],
        "username": user["username"],
        "display_name": user["display_name"],
        "token": user["api_token"],
    }


@app.get("/api/v1/auth/me")
def auth_me(current_user: Dict[str, Any] = Depends(get_current_user)):
    return {
        "user_id": current_user["id"],
        "username": current_user["username"],
        "display_name": current_user["display_name"],
        "is_guest": bool(current_user["is_guest"]),
    }


@app.get("/api/v1/apps")
def list_apps():
    return {"apps": APPS_REGISTRY}


@app.get("/api/v1/apps/{app_id}/manifest")
def get_app_manifest(app_id: str):
    app_item = APPS_BY_ID.get(app_id)
    if app_item:
        return app_item
    raise HTTPException(status_code=404, detail="App not found")


@app.post("/api/v1/sessions")
def start_session(
    req: SessionStartRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
    db: sqlite3.Connection = Depends(get_db),
):
    session_id = str(uuid.uuid4())
    now = utc_now_iso()

    cur = db.cursor()
    cur.execute(
        "INSERT INTO sessions (id, user_id, app_id, mode_id, config_json, status, started_at) "
        "VALUES (?, ?, ?, ?, ?, 'active', ?)",
        (
            session_id,
            current_user["id"],
            req.app_id,
            req.mode_id,
            json.dumps(req.config, ensure_ascii=False),
            now,
        ),
    )
    db.commit()
    return {"session_id": session_id, "seed": "seed_12345"}


@app.post("/api/v1/sessions/{session_id}/events:batch")
def post_events(
    session_id: str,
    req: EventBatchRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
    db: sqlite3.Connection = Depends(get_db),
):
    now = utc_now_iso()
    cur = db.cursor()

    cur.execute(
        "SELECT id FROM sessions WHERE id = ? AND user_id = ?",
        (session_id, current_user["id"]),
    )
    if not cur.fetchone():
        raise HTTPException(status_code=404, detail="Session not found")

    event_rows = [
        (
            session_id,
            ev.get("event_type", "unknown"),
            json.dumps(ev.get("payload", {}), ensure_ascii=False),
            int(ev.get("t_ms", 0)),
            now,
        )
        for ev in req.events
    ]
    if event_rows:
        cur.executemany(
            "INSERT INTO session_events (session_id, event_type, payload_json, t_ms, created_at) "
            "VALUES (?, ?, ?, ?, ?)",
            event_rows,
        )
    db.commit()
    return {"status": "ok", "ingested": len(event_rows)}


@app.post("/api/v1/sessions/{session_id}/complete")
def complete_session(
    session_id: str,
    req: SessionCompleteRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
    db: sqlite3.Connection = Depends(get_db),
):
    now = utc_now_iso()
    cur = db.cursor()

    cur.execute(
        "SELECT id FROM sessions WHERE id = ? AND user_id = ?",
        (session_id, current_user["id"]),
    )
    if not cur.fetchone():
        raise HTTPException(status_code=404, detail="Session not found")

    cur.execute(
        "UPDATE sessions SET status = 'completed', summary_json = ?, finished_at = ? WHERE id = ?",
        (json.dumps(req.summary, ensure_ascii=False), now, session_id),
    )
    db.commit()
    return {"status": "completed", "session_id": session_id}


@app.get("/api/v1/user/stats")
def user_stats(
    current_user: Dict[str, Any] = Depends(get_current_user),
    db: sqlite3.Connection = Depends(get_db),
):
    cur = db.cursor()
    cur.execute(
        "SELECT * FROM sessions WHERE user_id = ? AND status = 'completed' ORDER BY finished_at DESC",
        (current_user["id"],),
    )
    rows = cur.fetchall()

    sessions = [
        {
            "session_id": r["id"],
            "app_id": r["app_id"],
            "mode_id": r["mode_id"],
            "config": json.loads(r["config_json"] or "{}"),
            "summary": json.loads(r["summary_json"] or "{}"),
            "started_at": r["started_at"],
            "finished_at": r["finished_at"],
        }
        for r in rows
    ]
    return {
        "user": public_user(current_user),
        "completed_sessions_count": len(sessions),
        "sessions": sessions,
    }
