"""Минимальный zero-dependency контракт данных платформы Misli.

Только stdlib Python — импортируется и в FastAPI-бэкенде, и в CI-тестах
без установки внешних пакетов.
"""

from __future__ import annotations

from typing import Any, Dict, List, Tuple

API_PREFIX = "/api/v1"

APP_REQUIRED_FIELDS: Tuple[str, ...] = (
    "app_id",
    "title",
    "version",
    "category",
    "category_title",
    "description",
    "modes",
    "default_config",
)

EVENT_REQUIRED_FIELDS: Tuple[str, ...] = ("event_type", "t_ms")

MAX_EVENTS_PER_BATCH = 50_000


def validate_app_manifest(manifest: Dict[str, Any]) -> List[str]:
    """Проверяет манифест приложения. Возвращает список ошибок (пусто = валидно)."""
    errors: List[str] = []
    if not isinstance(manifest, dict):
        return ["Manifest must be a dict"]

    for field in APP_REQUIRED_FIELDS:
        if field not in manifest:
            errors.append(f"Missing required field: {field}")

    app_id = manifest.get("app_id")
    if isinstance(app_id, str):
        if not app_id or not all(ch.islower() or ch.isdigit() or ch == "-" for ch in app_id):
            errors.append(f"app_id must be kebab-case lowercase: {app_id!r}")
    elif "app_id" in manifest:
        errors.append("app_id must be a string")

    modes = manifest.get("modes")
    if "modes" in manifest:
        if not isinstance(modes, list) or not modes:
            errors.append("modes must be a non-empty list")
        else:
            for idx, mode in enumerate(modes):
                if not isinstance(mode, dict) or not mode.get("mode_id") or not mode.get("title"):
                    errors.append(f"modes[{idx}] must contain non-empty mode_id and title")

    if "default_config" in manifest and not isinstance(manifest["default_config"], dict):
        errors.append("default_config must be a dict")

    return errors


def validate_session_submission(payload: Dict[str, Any]) -> List[str]:
    """Проверяет пакет отправки сессии (POST /api/v1/sessions/submit)."""
    errors: List[str] = []
    if not isinstance(payload, dict):
        return ["Submission payload must be a dict"]

    for field in ("app_id", "mode_id"):
        val = payload.get(field)
        if not isinstance(val, str) or not val.strip():
            errors.append(f"{field} must be a non-empty string")

    for field in ("config", "summary"):
        if field in payload and not isinstance(payload[field], dict):
            errors.append(f"{field} must be a dict")

    client_session_id = payload.get("client_session_id")
    if client_session_id is not None and (
        not isinstance(client_session_id, str) or not client_session_id.strip() or len(client_session_id) > 128
    ):
        errors.append("client_session_id must be a non-empty string up to 128 chars")

    events = payload.get("events", [])
    if not isinstance(events, list):
        errors.append("events must be a list")
    else:
        if len(events) > MAX_EVENTS_PER_BATCH:
            errors.append(f"events count exceeds limit ({MAX_EVENTS_PER_BATCH})")
        for idx, ev in enumerate(events):
            if not isinstance(ev, dict):
                errors.append(f"events[{idx}] must be a dict")
                continue
            event_type = ev.get("event_type")
            if not isinstance(event_type, str) or not event_type.strip():
                errors.append(f"events[{idx}].event_type must be a non-empty string")
            t_ms = ev.get("t_ms")
            if isinstance(t_ms, bool) or not isinstance(t_ms, (int, float)):
                errors.append(f"events[{idx}].t_ms must be a number")
            if "payload" in ev and not isinstance(ev["payload"], dict):
                errors.append(f"events[{idx}].payload must be a dict")

    return errors
