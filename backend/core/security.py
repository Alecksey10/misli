"""Cryptographic helpers, time utilities, and credential format validators."""

from datetime import datetime, timezone
import hashlib
import hmac
import re
import secrets
from typing import Optional

from core.exceptions import ValidationError


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def utc_now_iso() -> str:
    return utc_now().isoformat()


def parse_iso_datetime(dt_str: str) -> datetime:
    if dt_str.endswith("Z"):
        dt_str = dt_str[:-1] + "+00:00"
    return datetime.fromisoformat(dt_str)


def is_token_expired(expires_at: Optional[str]) -> bool:
    if not expires_at:
        return False
    try:
        exp = parse_iso_datetime(expires_at)
        return utc_now() >= exp
    except Exception:
        return True


def generate_raw_token() -> str:
    return secrets.token_urlsafe(32)


def hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
    return f"scrypt${salt.hex()}${dk.hex()}"


def verify_password(password: str, stored_hash: Optional[str]) -> bool:
    if not stored_hash:
        return False
    parts = stored_hash.split("$")
    if len(parts) != 3 or parts[0] != "scrypt":
        return False
    try:
        salt = bytes.fromhex(parts[1])
        expected = bytes.fromhex(parts[2])
        actual = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def validate_username(username: str) -> str:
    if not isinstance(username, str):
        raise ValidationError("Username must be a string")
    uname = username.strip().lower()
    if not (3 <= len(uname) <= 32):
        raise ValidationError("Username must be between 3 and 32 characters")
    if not re.match(r"^[a-z0-9._-]+$", uname):
        raise ValidationError("Username contains invalid characters")
    if uname.startswith("guest_"):
        raise ValidationError("Username cannot start with guest_")
    return uname


def validate_password(password: str) -> str:
    if not isinstance(password, str) or not (4 <= len(password) <= 128):
        raise ValidationError("Password must be between 4 and 128 characters")
    return password
