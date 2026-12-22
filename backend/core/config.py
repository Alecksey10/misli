"""Application settings loaded from environment variables."""

from dataclasses import dataclass
import os
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
DEFAULT_DB_PATH = BACKEND_DIR / "data.db"


@dataclass(frozen=True)
class Settings:
    db_path: str
    full_token_ttl_min: int
    test_token_ttl_hours: int
    app_title: str = "Misli — Cognitive Metrics Platform API"
    app_version: str = "1.2.0"

    @classmethod
    def from_env(cls) -> "Settings":
        return cls(
            db_path=os.environ.get("MISLI_DB_PATH") or str(DEFAULT_DB_PATH),
            full_token_ttl_min=int(os.environ.get("MISLI_FULL_TOKEN_TTL_MIN", "30")),
            test_token_ttl_hours=int(os.environ.get("MISLI_TEST_TOKEN_TTL_HOURS", "72")),
        )


def get_settings() -> Settings:
    return Settings.from_env()
