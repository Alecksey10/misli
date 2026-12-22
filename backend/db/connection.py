"""SQLite connection factory."""

import sqlite3
from typing import Optional

from core.config import get_settings


def create_connection(db_path: Optional[str] = None) -> sqlite3.Connection:
    target = db_path or get_settings().db_path
    conn = sqlite3.connect(target, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn
