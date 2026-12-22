"""Session lifecycle and telemetry submission schemas."""

from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field


class SessionStartRequest(BaseModel):
    app_id: str
    mode_id: str
    config: Dict[str, Any] = Field(default_factory=dict)


class SessionStartResponse(BaseModel):
    session_id: str
    seed: str


class EventBatchRequest(BaseModel):
    events: List[Dict[str, Any]] = Field(default_factory=list)


class EventBatchResponse(BaseModel):
    status: str = "ok"
    ingested: int


class SessionCompleteRequest(BaseModel):
    summary: Dict[str, Any] = Field(default_factory=dict)


class SessionCompleteResponse(BaseModel):
    status: str = "completed"
    session_id: str


class SessionSubmitRequest(BaseModel):
    app_id: str
    mode_id: str
    config: Dict[str, Any] = Field(default_factory=dict)
    events: List[Dict[str, Any]] = Field(default_factory=list)
    summary: Dict[str, Any] = Field(default_factory=dict)
    client_session_id: Optional[str] = None
    started_at: Optional[str] = None
    finished_at: Optional[str] = None


class SessionSubmitResponse(BaseModel):
    status: str = "completed"
    session_id: str
    ingested_events: int
    deduplicated: bool
